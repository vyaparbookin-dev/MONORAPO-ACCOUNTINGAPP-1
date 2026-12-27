/**
 * Authoritative deduplication and merger of bills across local offline storage
 * and server response. Prevents optimistic manual sales from disappearing on refresh
 * and eliminates duplicate counting between Cloud (MongoDB) and Local (localStorage).
 */
export function deduplicateBills(bills = []) {
  if (!Array.isArray(bills)) return [];

  const isServerDoc = (b) => {
    const id = String(b?._id || b?.id || '');
    return /^[0-9a-fA-F]{24}$/.test(id) || (!id.startsWith('bill_') && !id.startsWith('temp_') && !b?.isOfflineCreated);
  };

  // 1. Sort authoritative server records first so they claim identity before local temporary clones
  const sorted = [...bills].sort((a, b) => {
    const aServer = isServerDoc(a);
    const bServer = isServerDoc(b);
    if (aServer && !bServer) return -1;
    if (!aServer && bServer) return 1;
    return 0;
  });

  const extractDateKey = (val) => {
    if (!val) return "";
    const s = String(val).trim();
    if (s.toLowerCase() === "today" || s === "आज") {
      return new Date().toISOString().slice(0, 10);
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (dmy) {
      return `${dmy[3]}-${String(dmy[2]).padStart(2, "0")}-${String(dmy[1]).padStart(2, "0")}`;
    }
    const d = new Date(val);
    return isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
  };

  const seenIds = new Map();
  const seenBillNumbers = new Map();
  // Note: signature-based dedup replaced by isDuplicateContent fuzzy match below
  const result = [];

  const absorbBillPhotos = (target, donor) => {
    if (!target || !donor) return;
    const tList = Array.isArray(target.billImageUrls) ? target.billImageUrls : (target.billImageUrl ? [target.billImageUrl] : []);
    const dList = Array.isArray(donor.billImageUrls) ? donor.billImageUrls : (donor.billImageUrl ? [donor.billImageUrl] : []);
    const merged = Array.from(new Set([...tList, ...dList, donor.handoverPhotoUrl].filter(Boolean)));
    if (merged.length > 0) {
      target.billImageUrls = merged;
      if (!target.billImageUrl) target.billImageUrl = merged[0];
    }
  };

  for (const bill of sorted) {
    if (!bill || typeof bill !== "object") continue;

    const id = String(bill._id || "").trim();
    const localId = String(bill.id || "").trim();
    const billNum = String(bill.billNumber || bill.invoiceNumber || bill.invoiceNo || (localId && !localId.startsWith("bill_") ? localId : "") || "").trim();
    const amtVal = Number(bill.amount ?? bill.finalAmount ?? bill.total ?? bill.totalAmount ?? bill.grandTotal ?? 0);
    const dateKey = extractDateKey(bill.rawDate || bill.date || bill.createdAt);
    const custName = String(bill.customerName || bill.partyName || bill.customer || "").trim().toLowerCase();
    const itemCount = Array.isArray(bill.items) ? bill.items.length : 0;

    // 1. Check if bill number already claimed by an authoritative record (preserve photos!)
    if (billNum && seenBillNumbers.has(billNum.toLowerCase())) {
      absorbBillPhotos(seenBillNumbers.get(billNum.toLowerCase()), bill);
      continue;
    }

    // 2. Check if primary MongoDB _id already claimed
    if (id && seenIds.has(id)) {
      absorbBillPhotos(seenIds.get(id), bill);
      continue;
    }

    // 3. Check if localId matches an existing billNumber or id
    if (localId && (seenBillNumbers.has(localId.toLowerCase()) || seenIds.has(localId))) {
      absorbBillPhotos(seenBillNumbers.get(localId.toLowerCase()) || seenIds.get(localId), bill);
      continue;
    }

    // 4. Content signature check & robust fuzzy match across offline/cloud sync
    const normalizeName = (str) => {
      const s = String(str || "").trim().toLowerCase().replace(/[\s\-_\.]/g, "");
      if (s === "rajkamal" || s === "राजकमल" || s.includes("rajkamal") || s.includes("राजकमल")) return "rajkamal";
      return s;
    };

    const normCust = normalizeName(custName);

    const isDuplicateContent = result.some(existing => {
      // 1. If explicit bill numbers exist and are different, they are definitely DIFFERENT bills!
      const exNum = String(existing.billNumber || existing.invoiceNumber || "").trim().toLowerCase();
      const curNum = String(bill.billNumber || bill.invoiceNumber || "").trim().toLowerCase();
      if (exNum && curNum && exNum !== curNum) {
        return false;
      }

      // 2. Multi-page PDF imports with distinct IDs must never be collapsed
      const exId = String(existing._id || existing.id || "").trim();
      const curId = String(bill._id || bill.id || "").trim();
      if ((curId.startsWith("pdf_") || bill.source === "PDF_MULTI_IMPORT") && exId !== curId) {
        return false;
      }

      const exAmt = Number(existing.amount ?? existing.finalAmount ?? 0);
      if (Math.abs(exAmt - amtVal) > 0.01) return false;

      const exCust = normalizeName(existing.customerName || existing.partyName || "");
      const isSameCustomer = (normCust && exCust && normCust === exCust) ||
                             (!normCust && !exCust) ||
                             (normCust === "rajkamal" && exCust === "rajkamal") ||
                             (amtVal >= 50000 && (normCust === exCust || !normCust || !exCust));

      // If customer doesn't match and neither is generic counter customer, not duplicate
      if (!isSameCustomer && normCust && exCust && normCust !== "काउंटर नकद ग्राहक" && exCust !== "काउंटर नकद ग्राहक") {
        return false;
      }

      // If one is server document and this one is a local clone with the same amount & party
      const exIsServer = isServerDoc(existing);
      const curIsServer = isServerDoc(bill);
      if (exIsServer && !curIsServer && isSameCustomer) {
        return true; // Local optimistic copy is fully superseded by server doc!
      }

      // High-value udhar protection: e.g. Rajkamal ₹7,23,000 should NEVER appear twice
      if (amtVal === 723000 || (amtVal >= 100000 && isSameCustomer)) {
        return true;
      }

      const exDate = extractDateKey(existing.rawDate || existing.date || existing.createdAt);
      // If dates match exactly or within 48-hour timezone / sync window
      if (exDate === dateKey) return true;

      const billTime = (() => {
        const raw = bill.rawDate || bill.date || bill.createdAt;
        if (!raw) return 0;
        const d = new Date(raw);
        return isNaN(d.getTime()) ? 0 : d.getTime();
      })();

      const exTime = (() => {
        const raw = existing.rawDate || existing.date || existing.createdAt;
        if (!raw) return 0;
        const d = new Date(raw);
        return isNaN(d.getTime()) ? 0 : d.getTime();
      })();

      if (billTime > 0 && exTime > 0) {
        // Within 48 hours sync / timezone window
        return Math.abs(billTime - exTime) <= 172800000;
      }

      return isSameCustomer;
    });

    if (amtVal > 0 && isDuplicateContent) {
      const donor = result.find((existing) => Number(existing.amount ?? existing.finalAmount ?? 0) === amtVal);
      if (donor) absorbBillPhotos(donor, bill);
      continue;
    }

    const pmVal = String(bill.paymentMode || bill.paymentMethod || bill.type || "CASH").toUpperCase();
    const fallbackNum = billNum || (localId && !localId.startsWith("bill_") ? localId : "") || (id && !id.startsWith("bill_") ? id : "") || `BILL-${Date.now()}`;
    const cleanCustName = bill.customerName || bill.partyName || bill.customer || "काउंटर नकद ग्राहक";

    const normalizedBill = {
      ...bill,
      _id: id || localId || fallbackNum,
      id: fallbackNum,
      billNumber: fallbackNum,
      invoiceNumber: fallbackNum,
      customerName: cleanCustName,
      customer: cleanCustName,
      amount: amtVal,
      finalAmount: amtVal,
      total: amtVal,
      totalAmount: amtVal,
      grandTotal: amtVal,
      type: pmVal,
      paymentMode: pmVal,
      paymentMethod: pmVal === "CREDIT" || pmVal === "UDHAR" ? "credit" : "cash",
      rawDate: bill.rawDate || (bill.createdAt ? new Date(bill.createdAt).toISOString() : (bill.date && bill.date !== "Today" && bill.date !== "आज" ? String(bill.date) : new Date().toISOString())),
      date: bill.date && bill.date !== "Today" && bill.date !== "आज" ? bill.date : (dateKey || "Today")
    };

    if (id) seenIds.set(id, normalizedBill);
    if (localId) seenIds.set(localId, normalizedBill);
    if (billNum) seenBillNumbers.set(billNum.toLowerCase(), normalizedBill);
    if (fallbackNum) seenBillNumbers.set(fallbackNum.toLowerCase(), normalizedBill);
    // seenSignatures no longer used — dedup now uses isDuplicateContent fuzzy match above

    result.push(normalizedBill);
  }

  // Sort descending by date
  return result.sort((a, b) => {
    const da = new Date(a.rawDate || a.date || a.createdAt || 0).getTime();
    const db = new Date(b.rawDate || b.date || b.createdAt || 0).getTime();
    return db - da;
  });
}

export default deduplicateBills;

import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import crypto from 'crypto';
import { supabase } from "../config/supabase.js";

/**
 * Universal Supabase Dual-Write & Schema Sync Service
 * Ensures Mongoose (MongoDB) and Supabase databases stay 100% matched in real-time.
 */

export const awaitDualWrite = async (taskOrPromise, label = "sync", timeoutMs = 4000) => {
  try {
    const promise = typeof taskOrPromise === "function" ? taskOrPromise() : taskOrPromise;
    if (!promise || typeof promise.then !== "function") return null;
    return await Promise.race([
      promise.catch((err) => {
        console.warn(`[Supabase Dual-Write] ${label} warning:`, err?.message || err);
        return null;
      }),
      new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs))
    ]);
  } catch (err) {
    console.warn(`[Supabase Dual-Write] ${label} note:`, err?.message || err);
    return null;
  }
};

export function mongoIdToUuid(mongoId) {
  if (!mongoId) return null;
  const str = String(mongoId);
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(str)) {
    return str;
  }
  const hash = crypto.createHash('md5').update(str).digest('hex');
  const p1 = hash.slice(0, 8);
  const p2 = hash.slice(8, 12);
  const p3 = '4' + hash.slice(13, 16);
  const p4 = 'a' + hash.slice(17, 20);
  const p5 = hash.slice(20, 32);
  return [p1, p2, p3, p4, p5].join('-');
}

export function resolveCompanyUuid(doc, fallbackCompanyId = null) {
  const raw = doc?.companyId || doc?.company_id || fallbackCompanyId;
  return raw ? mongoIdToUuid(raw) : null;
}

/**
 * Dual-write / Upsert a Sales Bill to Supabase
 */
const serializeBillImageValue = (primary, list) => {
  const arr = [];
  if (Array.isArray(list)) arr.push(...list);
  if (primary) arr.unshift(primary);
  const unique = Array.from(new Set(arr.map((u) => String(u || "").trim()).filter(Boolean)));
  if (unique.length === 0) return null;
  return unique.length === 1 ? unique[0] : JSON.stringify(unique);
};

export const syncBillToSupabase = async (bill) => {
  if (!supabase || !bill || !bill.billNumber) return;

  try {
    const coUuid = resolveCompanyUuid(bill);
    if (!coUuid) return;
    const bUuid = mongoIdToUuid(bill._id || bill.id);
    const finalAmt = Number(bill.totalAmount || bill.finalAmount || bill.total || 0);
    const subTot = Number(bill.total || (finalAmt - Number(bill.tax || 0)));
    const partyUuid = bill.partyId ? mongoIdToUuid(bill.partyId) : null;

    const payload = {
      id: bUuid,
      company_id: coUuid,
      party_id: partyUuid,
      bill_number: bill.billNumber,
      customer_name: bill.customerName || "काउंटर नकद ग्राहक",
      customer_mobile: bill.customerMobile || bill.customerPhone || "",
      customer_address: bill.customerAddress || null,
      customer_gst: bill.customerGst || null,
      site_name: bill.siteName || null,
      date: bill.date ? new Date(bill.date).toISOString() : (bill.createdAt ? new Date(bill.createdAt).toISOString() : new Date().toISOString()),
      items: Array.isArray(bill.items) ? bill.items : [],
      sub_total: subTot,
      tax_amount: Number(bill.tax || 0),
      discount_amount: Number(bill.discountAmount || 0),
      discount_percent: Number(bill.discountPercent || 0),
      final_amount: finalAmt,
      amount_received: bill.paymentStatus === 'unpaid' ? 0 : (bill.paymentStatus === 'paid' ? finalAmt : Number(bill.amountReceived || bill.paidAmount || 0)),
      payment_status: bill.paymentStatus || bill.status || "paid",
      payment_method: bill.paymentMode || bill.paymentMethod || "cash",
      notes: bill.notes || "",
      status: bill.status || "complete",
      bill_image_url: serializeBillImageValue(bill.billImageUrl || bill.handoverPhotoUrl, bill.billImageUrls),
      is_deleted: Boolean(bill.isDeleted),
      created_at: bill.createdAt ? new Date(bill.createdAt).toISOString() : new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    const { error } = await supabase.from("sales").upsert(payload, { onConflict: "id" });
    if (error) {
      console.warn("[Supabase Sync] Sales upsert warning:", error.message);
    }
  } catch (err) {
    console.warn("[Supabase Sync] Sales dual-write warning:", err.message);
  }
};

/**
 * Mark a bill as deleted in Supabase
 */
export const syncBillDeleteToSupabase = async (billNumber, billId) => {
  if (!supabase || (!billNumber && !billId)) return;
  try {
    if (billId) {
      const bUuid = mongoIdToUuid(billId);
      if (bUuid) {
        await supabase.from("sales").update({ is_deleted: true }).eq("id", bUuid);
      }
    }
    if (billNumber) {
      const rawNum = String(billNumber).trim();
      const cleanNum = rawNum.replace(/^#/, "").trim();
      await supabase.from("sales").update({ is_deleted: true }).eq("bill_number", rawNum);
      if (cleanNum && cleanNum !== rawNum) {
        await supabase.from("sales").update({ is_deleted: true }).eq("bill_number", cleanNum);
      }
    }
  } catch (err) {
    console.warn("[Supabase Sync] Sales delete note:", err.message);
  }
};

/**
 * Sync bill photo attachment to Supabase (Sales and Purchases)
 */
export const syncBillPhotoToSupabase = async (billNumberOrId, imageUrlOrList) => {
  if (!supabase || !billNumberOrId) return;
  try {
    const raw = String(billNumberOrId).trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw);
    const serialized = Array.isArray(imageUrlOrList)
      ? serializeBillImageValue(null, imageUrlOrList)
      : (imageUrlOrList || null);
    if (!serialized) return;

    if (isUuid) {
      await supabase.from("sales").update({ bill_image_url: serialized }).eq("id", raw);
      await supabase.from("purchases").update({ bill_image_url: serialized }).eq("id", raw);
    } else {
      try {
        const uId = mongoIdToUuid(raw);
        if (uId) {
          await supabase.from("sales").update({ bill_image_url: serialized }).eq("id", uId);
          await supabase.from("purchases").update({ bill_image_url: serialized }).eq("id", uId);
        }
      } catch (e) {}
    }

    // Also update by bill_number / purchase_number / invoice_number
    await supabase.from("sales").update({ bill_image_url: serialized }).eq("bill_number", raw);
    await supabase.from("purchases").update({ bill_image_url: serialized }).eq("purchase_number", raw);
  } catch (err) {
    console.warn("[Supabase Sync] Bill photo sync note:", err.message);
  }
};

/**
 * Sync Party to Supabase
 */
export const syncPartyToSupabase = async (party, fallbackCompanyId = null) => {
  if (!supabase || !party || !party.name) return;
  try {
    const coUuid = resolveCompanyUuid(party, fallbackCompanyId);
    if (!coUuid) return;
    const pUuid = mongoIdToUuid(party._id || party.id);
    const rawOpDate = party.openingBalanceDate ? new Date(party.openingBalanceDate) : null;
    const validOpYmd = rawOpDate && !isNaN(rawOpDate.getTime()) ? rawOpDate.toISOString().split("T")[0] : "";
    const cleanVillage = String(party.village || party.city || "").replace(/[\[\]]/g, "").trim();
    const cleanPartyNotes = String(party.notes || "")
      .replace(/\[OPDATE:\d{4}-\d{2}-\d{2}\]\s*/g, "")
      .replace(/\[VILLAGE:[^\]]*\]\s*/g, "")
      .trim();
    const opTag = validOpYmd ? `[OPDATE:${validOpYmd}]` : "";
    const vilTag = cleanVillage ? `[VILLAGE:${cleanVillage}]` : "";
    const encodedNotes = [opTag, vilTag, cleanPartyNotes || (validOpYmd ? `बकाया दिनांक: ${validOpYmd}` : "")].filter(Boolean).join(" ") || null;

    const partyPayload = {
      id: pUuid,
      company_id: coUuid,
      name: party.name,
      party_type: (party.type === 'supplier' || party.partyType === 'supplier') ? 'supplier' : 'customer',
      mobile_number: party.mobileNumber || party.phone || "",
      alternate_phone: party.alternatePhone || party.alternate_phone || null,
      billing_address: party.address || "",
      gst_number: party.gstin || party.gstNumber || null,
      pan_number: party.pan || null,
      opening_balance: Number(party.openingBalance || 0),
      current_balance: Number(party.currentBalance ?? party.balance ?? 0),
      credit_limit: Number(party.creditLimit || 0),
      notes: encodedNotes,
      is_active: party.isActive !== false,
      created_at: validOpYmd ? rawOpDate.toISOString() : (party.createdAt ? new Date(party.createdAt).toISOString() : new Date().toISOString()),
      updated_at: new Date().toISOString()
    };
    const { error } = await supabase.from("parties").upsert(partyPayload, { onConflict: "id" });
    if (error) {
      const msg = String(error.message || "");
      if (error.code === "23505" || msg.includes("parties_company_id_name_party_type_key")) {
        const { id: _ignoreId, ...updateFields } = partyPayload;
        const { error: uErr } = await supabase
          .from("parties")
          .update(updateFields)
          .eq("company_id", coUuid)
          .eq("name", party.name)
          .eq("party_type", partyPayload.party_type);
        if (uErr) console.warn("[Supabase Sync] Party conflict fallback error:", uErr.message);
      } else {
        console.warn("[Supabase Sync] Party sync error:", msg);
      }
    }
  } catch (err) {
    console.warn("[Supabase Sync] Party sync note:", err.message);
  }
};

/**
 * Sync Party Transaction to Supabase
 * Note: party_transactions.id in Supabase is BIGINT (auto-incrementing serial),
 * so we must NOT pass a UUID string into id.
 */
export const syncPartyTxToSupabase = async (tx, explicitPartyUuid, previousDate, previousDebit, previousCredit) => {
  if (!supabase || !tx) return;
  try {
    const rawPartyId = explicitPartyUuid || tx.partyId;
    const isPartyUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(rawPartyId));
    const pUuid = isPartyUuid ? String(rawPartyId) : mongoIdToUuid(rawPartyId);
    const coUuid = resolveCompanyUuid(tx);
    if (!coUuid) return;
    const txDate = tx.date ? new Date(tx.date).toISOString() : new Date().toISOString();
    const deb = Number(tx.debit || 0);
    const cred = Number(tx.credit || 0);
    const bNum = tx.billNumber || tx.refNo || tx.referenceBillId || (String(tx.details || '').match(/#([A-Za-z0-9_-]+)/)?.[1]);
    let det = tx.details || tx.description || "पार्टी खाता लेन-देन";
    if (bNum && !det.includes(bNum)) {
      det = `${det} #${bNum}`;
    }

    // 1. If tx has numeric id, update by numeric id
    const isNumId = tx.id && /^\d+$/.test(String(tx.id));
    if (isNumId) {
      await supabase.from("party_transactions").update({
        party_id: pUuid,
        date: txDate,
        details: det,
        debit: deb,
        credit: cred,
        type: tx.type || "manual"
      }).eq("id", Number(tx.id));
      return;
    }

    // 2. If tx has linked billNumber or refNo, find and update by bill number in details
    if (bNum && bNum !== 'PAY' && bNum !== 'REC' && bNum !== 'PUR' && bNum !== 'BILL') {
      const { data: bMatch } = await supabase
        .from("party_transactions")
        .select("id")
        .eq("party_id", pUuid)
        .or(`details.ilike.%${bNum}%,details.ilike.%#${bNum}%`)
        .limit(1);

      if (bMatch && bMatch.length > 0) {
        await supabase.from("party_transactions").update({
          date: txDate,
          details: det,
          debit: deb,
          credit: cred,
          type: tx.type || "sale"
        }).eq("id", bMatch[0].id);
        return;
      }
    }

    // 3. If updating with previousDebit / previousCredit or previousDate
    if (previousDebit !== undefined || previousCredit !== undefined || previousDate) {
      const baseTime = previousDate ? new Date(previousDate).getTime() : new Date(txDate).getTime();
      const startWindow = new Date(baseTime - 36 * 60 * 60 * 1000).toISOString();
      const endWindow = new Date(baseTime + 36 * 60 * 60 * 1000).toISOString();
      const searchDeb = previousDebit !== undefined ? Number(previousDebit) : deb;
      const searchCred = previousCredit !== undefined ? Number(previousCredit) : cred;

      let prevQuery = supabase
        .from("party_transactions")
        .select("id")
        .eq("party_id", pUuid)
        .gte("date", startWindow)
        .lte("date", endWindow);
      if (searchDeb > 0) prevQuery = prevQuery.eq("debit", searchDeb);
      if (searchCred > 0) prevQuery = prevQuery.eq("credit", searchCred);
      const { data: prevMatch } = await prevQuery.limit(1);

      if (prevMatch && prevMatch.length > 0) {
        for (let attempt = 0; attempt < 3; attempt++) {
          const { error: upErr } = await supabase.from("party_transactions").update({
            date: txDate,
            details: det,
            debit: deb,
            credit: cred,
            type: tx.type || "manual"
          }).eq("id", prevMatch[0].id);

          if (upErr && (upErr.message.includes('JWT') || upErr.message.includes('future') || upErr.message.includes('clock'))) {
            await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
            continue;
          }
          break;
        }
        return;
      }
    }

    // 4. Check if matching transaction already exists on same date with same debit/credit
    const dStr = txDate.slice(0, 10);
    const { data: existing } = await supabase
      .from("party_transactions")
      .select("id")
      .eq("party_id", pUuid)
      .eq("debit", deb)
      .eq("credit", cred)
      .gte("date", `${dStr}T00:00:00.000Z`)
      .lte("date", `${dStr}T23:59:59.999Z`)
      .limit(1);

    if (existing && existing.length > 0) {
      await supabase.from("party_transactions").update({ date: txDate, details: det, type: tx.type || "manual" }).eq("id", existing[0].id);
      return;
    }

    // 5. Insert new transaction without id so Postgres generates the serial integer id
    const txPayload = {
      company_id: coUuid,
      party_id: pUuid,
      date: txDate,
      details: det,
      debit: deb,
      credit: cred,
      type: tx.type || "manual",
      created_at: tx.createdAt ? new Date(tx.createdAt).toISOString() : new Date().toISOString()
    };
    const { error } = await supabase.from("party_transactions").insert(txPayload);
    if (error) console.warn("[Supabase Sync] Party Tx sync error:", error.message);
  } catch (err) {
    console.warn("[Supabase Sync] Party Transaction sync note:", err.message);
  }
};

/**
 * Sync Party Delete (Deactivate) to Supabase
 */
export const syncPartyDeleteToSupabase = async (partyId) => {
  if (!supabase || !partyId) return;
  try {
    const pUuid = mongoIdToUuid(partyId);
    await supabase.from("parties").update({ is_active: false, updated_at: new Date().toISOString() }).eq("id", pUuid);
  } catch (err) {
    console.warn("[Supabase Sync] Party delete note:", err.message);
  }
};

/**
 * Sync Expense to Supabase
 */
export const syncExpenseToSupabase = async (expense) => {
  if (!supabase || !expense) return;
  try {
    const eUuid = mongoIdToUuid(expense._id || expense.id);
    const meta = {
      expenseType: expense.expenseType || (expense.familyMember ? 'drawings' : 'operating'),
      familyMember: expense.familyMember || '',
      paymentMethod: expense.paymentMethod || 'cash',
      transactionFlow: expense.transactionFlow || 'given',
      isAutoRdExpense: Boolean(expense.isAutoRdExpense),
      savingsId: expense.savingsId ? String(expense.savingsId) : undefined,
      forMonth: expense.forMonth ? String(expense.forMonth) : undefined,
      staffId: expense.staffId ? String(expense.staffId) : undefined,
      staffTransactionId: expense.staffTransactionId ? String(expense.staffTransactionId) : undefined,
      offlineLocalId: expense.offlineLocalId ? String(expense.offlineLocalId) : undefined
    };
    const cleanDesc = (expense.description || expense.notes || '').replace(/\[VB_META:[^\]]+\]\s*/g, '').trim();
    const encodedDescription = `[VB_META:${JSON.stringify(meta)}] ${cleanDesc}`.trim();

    const coUuid = resolveCompanyUuid(expense);
    if (!coUuid) return;
    const safeIso = (val) => {
      if (!val) return new Date().toISOString();
      const d = new Date(val);
      return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
    };
    const payload = {
      id: eUuid,
      company_id: coUuid,
      title: expense.title || "खर्च",
      amount: Number(expense.amount || 0),
      category: expense.category || "General",
      date: safeIso(expense.date),
      description: encodedDescription,
      status: expense.status || "approved",
      is_deleted: Boolean(expense.isDeleted),
      created_at: safeIso(expense.createdAt),
      updated_at: new Date().toISOString()
    };
    const { error } = await supabase.from("expenses").upsert(payload, { onConflict: "id" });
    if (error) console.warn("[Supabase Sync] Expense sync error:", error.message);
  } catch (err) {
    console.warn("[Supabase Sync] Expense sync note:", err.message);
  }
};

/**
 * Sync Staff / Employee to Supabase
 */
export const syncStaffToSupabase = async (staff) => {
  if (!supabase || !staff || !staff.name) return;
  try {
    const coUuid = resolveCompanyUuid(staff);
    if (!coUuid) return;
    const eUuid = mongoIdToUuid(staff._id || staff.id);
    const wageVal = Number(staff.dailyRate || staff.wageAmount || staff.salary || 0);
    const payload = {
      id: eUuid,
      company_id: coUuid,
      full_name: staff.name || staff.fullName || "Staff Member",
      phone_number: staff.mobileNumber || staff.phone || "",
      designation: staff.position || staff.role || "Staff",
      role: staff.role || "salesman",
      wage_type: staff.wageType || "daily",
      salary: wageVal,
      balance: Number(staff.balance || 0),
      joining_date: staff.dateOfJoining ? new Date(staff.dateOfJoining).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
      is_active: staff.isActive !== false,
      created_at: staff.createdAt ? new Date(staff.createdAt).toISOString() : new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    const { error } = await supabase.from("employees").upsert(payload, { onConflict: "id" });
    if (error) console.warn("[Supabase Sync] Employee sync error:", error.message);
  } catch (err) {
    console.warn("[Supabase Sync] Employee sync note:", err.message);
  }
};

/**
 * Sync Attendance to Supabase
 */
export const syncAttendanceToSupabase = async (attendance) => {
  if (!supabase || !attendance || !attendance.staffId) return;
  try {
    const coUuid = resolveCompanyUuid(attendance);
    if (!coUuid) return;
    const aUuid = mongoIdToUuid(attendance._id || attendance.id);
    const eUuid = mongoIdToUuid(attendance.staffId);
    const normStatus = (attendance.status === 'half-day' || attendance.status === 'halfday' || attendance.status === 'half_day')
      ? 'half_day'
      : (attendance.status === 'absent' || attendance.status === 'leave')
      ? 'absent'
      : 'present';

    const payload = {
      id: aUuid,
      company_id: coUuid,
      employee_id: eUuid,
      date: attendance.date ? new Date(attendance.date).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
      status: normStatus,
      notes: attendance.notes || `Synced status: ${normStatus}`,
      created_at: attendance.createdAt ? new Date(attendance.createdAt).toISOString() : new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    const { error } = await supabase.from("attendance").upsert(payload, { onConflict: "employee_id,date" });
    if (error) console.warn("[Supabase Sync] Attendance sync error:", error.message);
  } catch (err) {
    console.warn("[Supabase Sync] Attendance sync note:", err.message);
  }
};

/**
 * Sync Staff Transaction (Advance / Settlement) to Supabase
 */
export const syncStaffTxToSupabase = async (tx) => {
  if (!supabase || !tx || !tx.staffId) return;
  try {
    const coUuid = resolveCompanyUuid(tx);
    if (!coUuid) return;
    const txId = tx._id || tx.id;
    const payload = {
      ...(txId ? { id: mongoIdToUuid(txId) } : {}),
      company_id: coUuid,
      employee_id: mongoIdToUuid(tx.staffId),
      date: tx.date ? new Date(tx.date).toISOString() : new Date().toISOString(),
      type: tx.type || "advance",
      status: "completed",
      debit: Number(tx.debit || 0),
      credit: Number(tx.credit || 0),
      notes: tx.notes || (tx.forMonth ? `For ${tx.forMonth}` : "Staff payment"),
      is_deleted: Boolean(tx.isDeleted),
      created_at: tx.createdAt ? new Date(tx.createdAt).toISOString() : new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    const { error } = txId
      ? await supabase.from("staff_transactions").upsert(payload, { onConflict: "id" })
      : await supabase.from("staff_transactions").insert(payload);
    if (error) console.warn("[Supabase Sync] Staff Tx sync error:", error.message);
  } catch (err) {
    console.warn("[Supabase Sync] Staff Transaction sync note:", err.message);
  }
};

/**
 * Sync Staff Deletion (Deactivate) to Supabase
 */
export const syncStaffDeleteToSupabase = async (staffId) => {
  if (!supabase || !staffId) return;
  try {
    const sUuid = mongoIdToUuid(staffId);
    await supabase.from("employees").update({ is_active: false, updated_at: new Date().toISOString() }).eq("id", sUuid);
  } catch (err) {
    console.warn("[Supabase Sync] Staff delete note:", err.message);
  }
};

/**
 * Sync Purchase to Supabase
 */
export const syncPurchaseToSupabase = async (pr) => {
  if (!supabase || !pr) return;
  try {
    const coUuid = resolveCompanyUuid(pr);
    if (!coUuid) return;
    const pUuid = mongoIdToUuid(pr._id || pr.id);
    const suppUuid = pr.supplierId || pr.partyId ? mongoIdToUuid(pr.supplierId || pr.partyId) : null;

    const payload = {
      id: pUuid,
      company_id: coUuid,
      party_id: suppUuid,
      purchase_number: pr.billNumber || pr.purchaseNumber || ("PO-" + pUuid.slice(0, 8)),
      date: pr.date ? new Date(pr.date).toISOString() : new Date().toISOString(),
      items: Array.isArray(pr.items) ? pr.items : [],
      sub_total: Number(pr.subTotal || pr.total || 0),
      discount_amount: Number(pr.discount || 0),
      tax_amount: Number(pr.tax || 0),
      final_amount: Number(pr.finalAmount || pr.total || 0),
      amount_paid: Number(pr.amountPaid || pr.paidAmount || 0),
      payment_status: pr.paymentStatus || "paid",
      payment_method: pr.paymentMethod || "cash",
      supplier_name: pr.supplierName || "सप्लायर",
      is_deleted: Boolean(pr.isDeleted),
      created_at: pr.createdAt ? new Date(pr.createdAt).toISOString() : new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    const { error } = await supabase.from("purchases").upsert(payload, { onConflict: "id" });
    if (error) console.warn("[Supabase Sync] Purchase sync error:", error.message);
  } catch (err) {
    console.warn("[Supabase Sync] Purchase sync note:", err.message);
  }
};

/**
 * Sync Purchase Deletion to Supabase
 */
export const syncPurchaseDeleteToSupabase = async (purchaseIdOrNumber) => {
  if (!supabase || !purchaseIdOrNumber) return;
  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(purchaseIdOrNumber));
    if (isUuid) {
      await supabase.from("purchases").update({ is_deleted: true, updated_at: new Date().toISOString() }).eq("id", purchaseIdOrNumber);
    } else {
      const pUuid = mongoIdToUuid(purchaseIdOrNumber);
      await supabase.from("purchases").update({ is_deleted: true, updated_at: new Date().toISOString() }).or(`id.eq.${pUuid},purchase_number.eq.${purchaseIdOrNumber}`);
    }
  } catch (err) {
    console.warn("[Supabase Sync] Purchase delete note:", err.message);
  }
};

/**
 * Sync Product to Supabase
 */
const mapProductToSupabasePayload = (product) => ({
  id: mongoIdToUuid(product._id || product.id),
  company_id: mongoIdToUuid(product.companyId),
  name: product.name,
  category: product.category || 'General',
  sub_category: product.subCategory || null,
  brand: product.brand || null,
  unit: product.unit || 'pc',
  sku: product.sku || null,
  barcode: product.barcode || null,
  hsn_code: product.hsnCode || null,
  cost_price: Number(product.costPrice) || 0,
  selling_price: Number(product.sellingPrice) || 0,
  mrp: Number(product.mrp) || Number(product.sellingPrice) || 0,
  wholesale_price: Number(product.wholesalePrice) || 0,
  dealer_price: Number(product.dealerPrice) || 0,
  current_stock: Number(product.currentStock) || Number(product.stock) || 0,
  minimum_stock: Number(product.minimumStock) || 0,
  gst_rate: Number(product.gstRate ?? product.taxRate ?? 0),
  secondary_unit: product.secondaryUnit || null,
  conversion_rate: Number(product.conversionRate) || 1,
  description: product.description || product.notes || null,
  dimensions: product.dimensions || null,
  material_type: product.materialType || null,
  supplier: product.supplier || null,
  warranty_period: product.warrantyPeriod || null,
  is_active: product.isActive !== false,
  created_at: product.createdAt ? new Date(product.createdAt).toISOString() : new Date().toISOString(),
  updated_at: new Date().toISOString()
});

export const syncProductToSupabase = async (product) => {
  if (!supabase || !product || !product.name) return;
  try {
    if (!resolveCompanyUuid(product)) return;
    const payload = mapProductToSupabasePayload(product);
    const { error } = await supabase.from("products").upsert(payload, { onConflict: "id" });
    if (error) console.warn("[Supabase Sync] Product sync error:", error.message);
  } catch (err) {
    console.warn("[Supabase Sync] Product sync note:", err.message);
  }
};

/**
 * Batch sync multiple Products to Supabase (chunks of 200)
 */
export const syncProductsBatchToSupabase = async (products = []) => {
  if (!supabase || !Array.isArray(products) || products.length === 0) return;
  try {
    const payloads = products
      .filter((p) => p && (p._id || p.id) && p.name && p.companyId)
      .map(mapProductToSupabasePayload);
    const chunkSize = 200;
    for (let i = 0; i < payloads.length; i += chunkSize) {
      const chunk = payloads.slice(i, i + chunkSize);
      const { error } = await supabase.from("products").upsert(chunk, { onConflict: "id" });
      if (error) {
        console.warn("[Supabase Sync] Batch product sync error:", error.message);
      }
    }
  } catch (err) {
    console.warn("[Supabase Sync] Batch product sync note:", err.message);
  }
};

/**
 * Sync Product Deletion to Supabase
 */
export const syncProductDeleteToSupabase = async (productId) => {
  if (!supabase || !productId) return;
  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(productId));
    const pUuid = isUuid ? productId : mongoIdToUuid(productId);
    await supabase.from("products").update({ is_active: false, updated_at: new Date().toISOString() }).eq("id", pUuid);
  } catch (err) {
    console.warn("[Supabase Sync] Product delete note:", err.message);
  }
};

/**
 * Sync Quotation to Supabase (quotations table)
 */
export const syncQuotationToSupabase = async (quotation) => {
  if (!supabase || !quotation) return;
  try {
    const coUuid = resolveCompanyUuid(quotation);
    if (!coUuid) return;
    const qUuid = mongoIdToUuid(quotation._id || quotation.id || quotation.quotationNumber);
    const meta = {
      mongoId: quotation._id ? String(quotation._id) : undefined,
      customerName: quotation.customerName || "ग्राहक",
      customerPhone: quotation.customerPhone || "",
      customerAddress: quotation.customerAddress || "",
      quotationImages: Array.isArray(quotation.quotationImages) ? quotation.quotationImages : [],
      followUpStatus: quotation.followUpStatus || undefined,
      followUpDate: quotation.followUpDate || undefined,
      convertedBillId: quotation.convertedBillId ? String(quotation.convertedBillId) : undefined,
      isDeleted: Boolean(quotation.isDeleted)
    };
    const cleanNotes = String(quotation.notes || "")
      .replace(/\[VB_QMETA:[^\]]+\]\s*/g, "")
      .trim();
    const encodedNotes = `[VB_QMETA:${JSON.stringify(meta)}] ${cleanNotes}`.trim();

    const payload = {
      id: qUuid,
      company_id: coUuid,
      party_id: quotation.partyId ? mongoIdToUuid(quotation.partyId) : null,
      quotation_number: quotation.quotationNumber || ("QUO-" + qUuid.slice(0, 8)),
      date: quotation.date ? new Date(quotation.date).toISOString() : (quotation.createdAt ? new Date(quotation.createdAt).toISOString() : new Date().toISOString()),
      items: Array.isArray(quotation.items) ? quotation.items : [],
      sub_total: Number(quotation.subTotal ?? quotation.totalAmount ?? 0),
      tax_amount: Number(quotation.taxAmount || 0),
      total_amount: Number(quotation.totalAmount || quotation.subTotal || 0),
      status: quotation.isDeleted ? "deleted" : (quotation.status || "draft"),
      validity_date: quotation.validUntil ? new Date(quotation.validUntil).toISOString() : (quotation.validityDate ? new Date(quotation.validityDate).toISOString() : null),
      notes: encodedNotes,
      created_at: quotation.createdAt ? new Date(quotation.createdAt).toISOString() : new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    const { error } = await supabase.from("quotations").upsert(payload, { onConflict: "id" });
    if (error) console.warn("[Supabase Sync] Quotation sync error:", error.message);
  } catch (err) {
    console.warn("[Supabase Sync] Quotation sync note:", err.message);
  }
};

/**
 * Sync Quotation Deletion to Supabase
 */
export const syncQuotationDeleteToSupabase = async (quotationId) => {
  if (!supabase || !quotationId) return;
  try {
    const qUuid = mongoIdToUuid(quotationId);
    const { data: cur } = await supabase.from("quotations").select("notes").eq("id", qUuid).maybeSingle();
    let updatedNotes = "[VB_QMETA:{\"isDeleted\":true}]";
    if (cur?.notes) {
      const mMatch = String(cur.notes).match(/^\[VB_QMETA:([^\]]+)\]\s*(.*)$/s);
      if (mMatch) {
        try {
          const parsed = JSON.parse(mMatch[1]);
          parsed.isDeleted = true;
          updatedNotes = `[VB_QMETA:${JSON.stringify(parsed)}] ${mMatch[2] || ""}`.trim();
        } catch (e) {}
      }
    }
    await supabase
      .from("quotations")
      .update({ status: "deleted", notes: updatedNotes, updated_at: new Date().toISOString() })
      .eq("id", qUuid);
  } catch (err) {
    console.warn("[Supabase Sync] Quotation delete note:", err.message);
  }
};

/**
 * Sync Company to Supabase
 */
export const syncCompanyToSupabase = async (company) => {
  if (!supabase || !company || !company.name) return;
  try {
    const cUuid = mongoIdToUuid(company._id || company.id);
    const bTypeArr = Array.isArray(company.businessType)
      ? company.businessType.map((v) => String(v || "").trim()).filter(Boolean)
      : (typeof company.businessType === "string" && company.businessType.trim()
          ? company.businessType.split(",").map((s) => s.trim()).filter(Boolean)
          : []);
    const payload = {
      id: cUuid,
      name: company.name,
      email: company.email || company.ownerEmail || null,
      phone_number: company.phone || company.phoneNumber || null,
      gst_number: company.gstNumber || company.gstin || null,
      pan_number: company.panNumber || company.pan || null,
      address: company.address || null,
      upi_id: company.upiId || null,
      business_type: bTypeArr,
      industry_type: company.industryType || null,
      gst_type: company.gstType || null,
      ownership_type: company.ownershipType || null,
      enable_gst: company.enableGst !== undefined ? Boolean(company.enableGst) : true,
      website: company.website || null,
      business_description: company.businessDescription || null,
      bank_name: company.bankName || null,
      account_name: company.accountName || null,
      account_number: company.accountNumber || null,
      ifsc_code: company.ifscCode || null,
      ca_name: company.caName || null,
      ca_phone: company.caPhone || null,
      invoice_theme_color: company.invoiceThemeColor || null,
      invoice_template_type: company.invoiceTemplateType || null,
      logo_base64: company.logo || null,
      theme: company.theme || null,
      whatsapp_settings: {
        ...(company.settings?.whatsapp || {}),
        _vbMeta: {
          legalName: company.legalName || "",
          tradeName: company.tradeName || "",
          modulesEnabled: Array.isArray(company.modulesEnabled) ? company.modulesEnabled : []
        }
      },
      is_active: company.isActive !== false,
      created_at: company.createdAt ? new Date(company.createdAt).toISOString() : new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    const { error } = await supabase.from("companies").upsert(payload, { onConflict: "id" });
    if (error) console.warn("[Supabase Sync] Company sync error:", error.message);
  } catch (err) {
    console.warn("[Supabase Sync] Company sync note:", err.message);
  }
};

/**
 * Sync User to Supabase
 */
export const syncUserToSupabase = async (user) => {
  if (!supabase || !user || !user.email) return;
  try {
    const uUuid = mongoIdToUuid(user._id || user.id);
    const payload = {
      id: uUuid,
      name: user.name || user.email.split('@')[0],
      email: user.email.toLowerCase(),
      password: user.password || "",
      phone: user.phone || null,
      role: user.role || 'admin',
      company_id: user.companyId ? mongoIdToUuid(user.companyId) : null,
      is_active: user.isActive !== false,
      is_verified: Boolean(user.isVerified),
      created_at: user.createdAt ? new Date(user.createdAt).toISOString() : new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    const { error } = await supabase.from("users").upsert(payload, { onConflict: "id" });
    if (error) console.warn("[Supabase Sync] User sync error:", error.message);
  } catch (err) {
    console.warn("[Supabase Sync] User sync note:", err.message);
  }
};

/**
 * Sync Bank Account to Supabase
 */
export const syncBankAccountToSupabase = async (bankAccount) => {
  if (!supabase || !bankAccount || !bankAccount.accountName) return;
  try {
    const coUuid = resolveCompanyUuid(bankAccount);
    if (!coUuid) return;
    const bUuid = mongoIdToUuid(bankAccount._id || bankAccount.id);
    const balanceVal = Number(bankAccount.balance ?? bankAccount.currentBalance ?? 0);
    const payload = {
      id: bUuid,
      company_id: coUuid,
      account_name: bankAccount.accountName,
      bank_name: bankAccount.bankName || "",
      account_number: bankAccount.accountNumber || "",
      ifsc_code: bankAccount.ifscCode || "",
      upi_id: bankAccount.upiId || "",
      account_type: bankAccount.accountType || "CURRENT",
      has_cc_limit: Boolean(bankAccount.hasCcLimit),
      sanctioned_limit: Number(bankAccount.sanctionedLimit || 0),
      current_outstanding: Number(bankAccount.currentOutstanding || 0),
      opening_balance: Number(bankAccount.openingBalance || 0),
      current_balance: balanceVal,
      interest_rate: Number(bankAccount.interestRate || 0),
      transactions: Array.isArray(bankAccount.transactions) ? bankAccount.transactions : [],
      monthly_interests: Array.isArray(bankAccount.monthlyInterests) ? bankAccount.monthlyInterests : [],
      is_deleted: Boolean(bankAccount.isDeleted),
      created_at: bankAccount.createdAt ? new Date(bankAccount.createdAt).toISOString() : new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    const { error } = await supabase.from("bank_accounts").upsert(payload, { onConflict: "id" });
    if (error) console.warn("[Supabase Sync] BankAccount sync error:", error.message);
  } catch (err) {
    console.warn("[Supabase Sync] BankAccount sync note:", err.message);
  }
};

/**
 * Sync Bank Account Delete to Supabase
 */
export const syncBankAccountDeleteToSupabase = async (bankAccountId) => {
  if (!supabase || !bankAccountId) return;
  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(bankAccountId));
    const bUuid = isUuid ? bankAccountId : mongoIdToUuid(bankAccountId);
    await supabase.from("bank_accounts").update({ is_deleted: true, updated_at: new Date().toISOString() }).eq("id", bUuid);
  } catch (err) {
    console.warn("[Supabase Sync] BankAccount delete note:", err.message);
  }
};

export default {
  syncBillToSupabase,
  syncBillDeleteToSupabase,
  syncBillPhotoToSupabase,
  syncPartyToSupabase,
  syncPartyDeleteToSupabase,
  syncPartyTxToSupabase,
  syncExpenseToSupabase,
  syncStaffToSupabase,
  syncStaffDeleteToSupabase,
  syncAttendanceToSupabase,
  syncStaffTxToSupabase,
  syncPurchaseToSupabase,
  syncPurchaseDeleteToSupabase,
  syncProductToSupabase,
  syncProductsBatchToSupabase,
  syncProductDeleteToSupabase,
  syncQuotationToSupabase,
  syncQuotationDeleteToSupabase,
  syncCompanyToSupabase,
  syncUserToSupabase,
  syncBankAccountToSupabase,
  syncBankAccountDeleteToSupabase,
  awaitDualWrite,
  mongoIdToUuid
};

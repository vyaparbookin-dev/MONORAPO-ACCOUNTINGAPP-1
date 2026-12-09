import PDFDocument from "pdfkit";
import { getCompanyBrandInfo, formatCompanyContactsInline } from "./companyContacts.js";

/**
 * Convert common Hindi accounting phrases & sanitize non-Latin1 text so built-in
 * Helvetica fonts in PDFKit render cleanly without missing-glyph boxes.
 */
const DEVANAGARI_ROMAN_MAP = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
  "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ऋ": "ri", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au",
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n", "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r", "ल": "l", "व": "v",
  "श": "sh", "ष": "sh", "स": "s", "ह": "h", "क्ष": "ksh", "त्र": "tr", "ज्ञ": "gy",
  "ा": "a", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au",
  "ं": "n", "ँ": "n", "ः": "h", "्": "", "़": "", "।": "."
};

function transliterateDevanagari(str = "") {
  if (!/[\u0900-\u097F]/.test(str)) return str;
  return Array.from(str)
    .map((ch) => (DEVANAGARI_ROMAN_MAP[ch] !== undefined ? DEVANAGARI_ROMAN_MAP[ch] : ch))
    .join("");
}

function toPdfSafeText(input = "") {
  let s = String(input || "");
  const replacements = [
    [/प्रारंभिक शेष \(Opening Balance\)/g, "Opening Balance"],
    [/प्रारंभिक शेष/g, "Opening Balance"],
    [/बिक्री बिल/g, "Sale Bill"],
    [/खरीद बिल/g, "Purchase Bill"],
    [/खरीद इनवॉइस/g, "Purchase Invoice"],
    [/खरीद सामान/g, "Purchase Item"],
    [/किस्त भुगतान \(Payment Given\)/g, "Payment Given"],
    [/किस्त वसूली \(Payment Received\)/g, "Payment Received"],
    [/भुगतान दिया \(Payment\)/g, "Payment Given"],
    [/भुगतान दिया/g, "Payment Given"],
    [/भुगतान प्राप्त/g, "Payment Received"],
    [/मुझे मिले \(जमा\)/g, "Payment Received (Jama)"],
    [/मैंने दिए \(उधार\)/g, "Payment Given (Udhar)"],
    [/मुझे मिले/g, "Payment Received"],
    [/मैंने दिए/g, "Payment Given"],
    [/बिल पर नकद\/UPI जमा \(Payment Received\)/g, "Cash/UPI Payment Received on Bill"],
    [/नकद\/UPI जमा/g, "Cash/UPI Received"],
    [/संपादित प्रविष्टि/g, "Edited Entry"],
    [/सामान/g, "Saman"],
    [/जमा/g, "Jama"],
    [/उधार/g, "Udhar"],
    [/नकद/g, "Cash"],
    [/₹/g, "Rs. "]
  ];
  for (const [pattern, rep] of replacements) {
    s = s.replace(pattern, rep);
  }
  s = transliterateDevanagari(s);
  s = s.replace(/[^\x20-\x7E]/g, " ").replace(/\s+/g, " ").trim();
  return s || "-";
}

function formatInr(num) {
  const n = Number(num || 0);
  return `Rs. ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function formatDateDmy(d) {
  if (!d) return "-";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "-";
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const yyyy = dt.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Generate a multi-page A4 Statement of Account PDF Buffer using PDFKit.
 */
export async function buildStatementPdfBuffer({
  party = {},
  company = {},
  transactions = [],
  openingBalance = 0,
  currentBalance = 0,
  siteFilter = "all",
  periodLabel = "All Dates",
  includeItems = true,
  includeBillPhotos = true
}) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: "A4", margin: 36, bufferPages: true });
      const chunks = [];
      doc.on("data", (c) => chunks.push(c));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const brand = getCompanyBrandInfo(company);
      const shopName = toPdfSafeText(brand.brandName || company?.name || "VyaparBook");
      const shopAddress = toPdfSafeText(company?.address || "");
      const shopContacts = toPdfSafeText(formatCompanyContactsInline(company) || company?.whatsappBusinessNumber || company?.phone || "");
      const shopGstin = toPdfSafeText(company?.gstNumber || company?.gstin || "");
      const upiId = toPdfSafeText(company?.upiId || "");

      const partyName = toPdfSafeText(party?.name || party?.partyName || "Party");
      const partyPhone = toPdfSafeText(party?.mobileNumber || party?.phone || "");
      const partyAddress = toPdfSafeText(party?.address || "");
      const isSupplier = party?.partyType === "supplier" || party?.type === "supplier";

      const sortedAsc = [...(transactions || [])].sort(
        (a, b) => new Date(a.date || a.createdAt || 0) - new Date(b.date || b.createdAt || 0)
      );
      const hasOpeningRow = sortedAsc.some(
        (t) =>
          t.refNo === "OPENING" ||
          String(t._id || "").startsWith("open_") ||
          String(t.source || "") === "OpeningBalance"
      );
      const rawOpen = Number(openingBalance ?? party?.openingBalance ?? 0);
      let running = hasOpeningRow ? 0 : isSupplier ? -Math.abs(rawOpen) : Math.abs(rawOpen);
      let totalDebit = 0;
      let totalCredit = 0;

      const computedRows = sortedAsc.map((tx, idx) => {
        const deb = Number(tx.debit || 0);
        const cred = Number(tx.credit || 0);
        totalDebit += deb;
        totalCredit += cred;
        running += deb - cred;
        const txItems = Array.isArray(tx.items)
          ? tx.items.filter(it => it && (it.name || it.itemName || it.productName))
          : [];
        const imgs = Array.isArray(tx.billImageUrls) && tx.billImageUrls.length > 0
          ? tx.billImageUrls
          : (tx.billImageUrl ? [tx.billImageUrl] : []);
        const photoCount = imgs.filter(Boolean).length;
        return {
          sn: idx + 1,
          date: formatDateDmy(tx.date || tx.createdAt),
          ref: toPdfSafeText(tx.refNo || tx.billNumber || "-").slice(0, 14),
          site: toPdfSafeText(tx.siteName || tx.site || "").slice(0, 12),
          details: toPdfSafeText(tx.details || (deb > 0 ? "Bill / Debit" : "Payment / Credit")).slice(0, 48),
          debit: deb,
          credit: cred,
          balance: running,
          items: txItems,
          photoCount
        };
      });
      const totalAttachedPhotos = computedRows.reduce((s, r) => s + (r.photoCount || 0), 0);

      const finalBal =
        computedRows.length > 0
          ? computedRows[computedRows.length - 1].balance
          : Number(currentBalance ?? rawOpen ?? 0);

      // Header Banner
      doc.rect(36, 32, 523, 66).fill("#1e3a8a");
      doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(16).text(shopName, 48, 42, { width: 320 });
      doc.font("Helvetica").fontSize(8.5).text(shopAddress !== "-" ? shopAddress : "Statement of Account", 48, 62, { width: 320 });
      if (shopContacts && shopContacts !== "-") {
        doc.text(`Contact: ${shopContacts}${shopGstin && shopGstin !== "-" ? ` | GSTIN: ${shopGstin}` : ""}`, 48, 75, { width: 320 });
      }
      doc.font("Helvetica-Bold").fontSize(12).text("STATEMENT OF ACCOUNT", 370, 44, { width: 177, align: "right" });
      doc.font("Helvetica").fontSize(8.5).text(`Generated: ${formatDateDmy(new Date())}`, 370, 62, { width: 177, align: "right" });
      doc.text(`Period: ${toPdfSafeText(periodLabel)}`, 370, 75, { width: 177, align: "right" });

      // Party & Summary Box
      doc.rect(36, 106, 523, 62).fillAndStroke("#f8fafc", "#cbd5e1");
      doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(10.5).text(`Party: ${partyName} (${isSupplier ? "Supplier" : "Customer"})`, 46, 114, { width: 300 });
      doc.font("Helvetica").fontSize(8.5).fillColor("#334155");
      if (partyPhone && partyPhone !== "-") doc.text(`Phone: ${partyPhone}`, 46, 130);
      if (partyAddress && partyAddress !== "-") doc.text(`Address: ${partyAddress}`, 46, 143, { width: 300 });
      if (siteFilter && siteFilter !== "all") doc.text(`Site Filter: ${toPdfSafeText(siteFilter)}`, 46, 155);

      doc.font("Helvetica-Bold").fontSize(9.5).fillColor("#0f172a").text(`Total Debit: ${formatInr(totalDebit)}`, 360, 114, { width: 187, align: "right" });
      doc.fillColor("#15803d").text(`Total Credit: ${formatInr(totalCredit)}`, 360, 129, { width: 187, align: "right" });
      doc.fillColor(finalBal > 0 ? "#b91c1c" : "#15803d").fontSize(10.5).text(
        `Net Balance: ${formatInr(Math.abs(finalBal))} ${finalBal > 0 ? "(Dr)" : finalBal < 0 ? "(Cr)" : "(Settled)"}`,
        340,
        146,
        { width: 207, align: "right" }
      );

      // Table Column Positions (Total width = 523: x=36..559)
      const cols = {
        sn: { x: 38, w: 24 },
        date: { x: 64, w: 56 },
        ref: { x: 122, w: 58 },
        details: { x: 182, w: 178 },
        debit: { x: 362, w: 62 },
        credit: { x: 426, w: 62 },
        bal: { x: 490, w: 67 }
      };

      const drawTableHeader = (yPos) => {
        doc.rect(36, yPos, 523, 20).fill("#e2e8f0");
        doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8);
        doc.text("#", cols.sn.x, yPos + 6, { width: cols.sn.w });
        doc.text("Date", cols.date.x, yPos + 6, { width: cols.date.w });
        doc.text("Ref / Site", cols.ref.x, yPos + 6, { width: cols.ref.w });
        doc.text("Particulars", cols.details.x, yPos + 6, { width: cols.details.w });
        doc.text("Debit (-)", cols.debit.x, yPos + 6, { width: cols.debit.w, align: "right" });
        doc.text("Credit (+)", cols.credit.x, yPos + 6, { width: cols.credit.w, align: "right" });
        doc.text("Balance", cols.bal.x, yPos + 6, { width: cols.bal.w, align: "right" });
        return yPos + 22;
      };

      let y = drawTableHeader(178);
      const bottomLimit = 770;

      if (computedRows.length === 0) {
        doc.font("Helvetica").fontSize(9.5).fillColor("#64748b").text("No transactions found for this filter.", 36, y + 14, { width: 523, align: "center" });
        y += 36;
      } else {
        for (let i = 0; i < computedRows.length; i++) {
          const r = computedRows[i];
          if (y + 22 > bottomLimit) {
            doc.addPage();
            y = drawTableHeader(40);
          }
          if (i % 2 === 1) {
            doc.rect(36, y, 523, 19).fill("#f8fafc");
          }
          const refLabel = r.site && r.site !== "-" ? `${r.ref} (${r.site})` : r.ref;
          doc.font("Helvetica").fontSize(7.8).fillColor("#334155");
          doc.text(String(r.sn), cols.sn.x, y + 5, { width: cols.sn.w });
          doc.text(r.date, cols.date.x, y + 5, { width: cols.date.w });
          doc.text(refLabel, cols.ref.x, y + 5, { width: cols.ref.w, lineBreak: false });
          doc.fillColor("#0f172a").text(r.details, cols.details.x, y + 5, { width: cols.details.w, lineBreak: false });
          doc.fillColor(r.debit > 0 ? "#b91c1c" : "#94a3b8").font("Helvetica-Bold").text(r.debit > 0 ? formatInr(r.debit) : "-", cols.debit.x, y + 5, { width: cols.debit.w, align: "right" });
          doc.fillColor(r.credit > 0 ? "#15803d" : "#94a3b8").text(r.credit > 0 ? formatInr(r.credit) : "-", cols.credit.x, y + 5, { width: cols.credit.w, align: "right" });
          doc.fillColor("#0f172a").text(`${formatInr(Math.abs(r.balance))} ${r.balance >= 0 ? "Dr" : "Cr"}`, cols.bal.x, y + 5, { width: cols.bal.w, align: "right" });

          doc.moveTo(36, y + 19).lineTo(559, y + 19).strokeColor("#e2e8f0").lineWidth(0.5).stroke();
          y += 19;

          if (includeItems && r.items.length > 0) {
            for (const it of r.items) {
              if (y + 13 > bottomLimit) {
                doc.addPage();
                y = drawTableHeader(40);
              }
              const iName = toPdfSafeText(it.name || it.itemName || it.productName || "Item").slice(0, 34);
              const iQty = Number(it.quantity ?? it.qty ?? 1);
              const iUnit = toPdfSafeText(it.unit || "");
              const iRate = Number(it.rate ?? it.price ?? 0);
              const iTotal = Number(it.total ?? it.amount ?? (iQty * iRate));
              const qtyPart = `${iQty}${iUnit && iUnit !== "-" ? " " + iUnit : ""}${iRate > 0 ? " x " + formatInr(iRate) : ""}`;
              doc.rect(36, y, 523, 12).fill("#f8fafc");
              doc.font("Helvetica").fontSize(6.8).fillColor("#475569");
              doc.text(`- ${iName} (${qtyPart})`, cols.details.x + 4, y + 2.5, { width: cols.details.w - 4, lineBreak: false });
              if (iTotal > 0) {
                doc.text(formatInr(iTotal), cols.debit.x, y + 2.5, { width: cols.debit.w, align: "right" });
              }
              y += 12;
            }
          }
          if (includeBillPhotos && r.photoCount > 0) {
            if (y + 12 > bottomLimit) {
              doc.addPage();
              y = drawTableHeader(40);
            }
            doc.font("Helvetica-Oblique").fontSize(6.6).fillColor("#0369a1");
            doc.text(`[${r.photoCount} Bill Photo(s) Attached — see online statement link below]`, cols.details.x + 4, y + 2, { width: cols.details.w + 120, lineBreak: false });
            y += 11;
          }
        }
      }

      if (y + 52 > bottomLimit) {
        doc.addPage();
        y = 40;
      }

      // Totals Row
      doc.rect(36, y + 2, 523, 22).fill("#e2e8f0");
      doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8.5).text("TOTAL:", cols.details.x, y + 8, { width: cols.details.w, align: "right" });
      doc.fillColor("#b91c1c").text(formatInr(totalDebit), cols.debit.x, y + 8, { width: cols.debit.w, align: "right" });
      doc.fillColor("#15803d").text(formatInr(totalCredit), cols.credit.x, y + 8, { width: cols.credit.w, align: "right" });
      doc.fillColor("#0f172a").text(`${formatInr(Math.abs(finalBal))} ${finalBal >= 0 ? "Dr" : "Cr"}`, cols.bal.x, y + 8, { width: cols.bal.w, align: "right" });

      // Footer
      y += 32;
      const pId = String(party?._id || party?.id || "").trim();
      const onlineUrlNote = (includeBillPhotos && totalAttachedPhotos > 0 && pId)
        ? `Attached Bill Photos (${totalAttachedPhotos}): https://monorapo-accountingapp-1-web.vercel.app/statement/${pId}   |   `
        : "";
      doc.font("Helvetica").fontSize(7.5).fillColor("#475569").text(
        `${onlineUrlNote}${upiId && upiId !== "-" ? `UPI Payment ID: ${upiId}  |  ` : ""}Computer-generated Statement of Account - ${shopName}`,
        36,
        y,
        { width: 523, align: "center" }
      );

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

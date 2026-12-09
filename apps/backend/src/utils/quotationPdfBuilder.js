import PDFDocument from "pdfkit";
import { getCompanyBrandInfo, formatCompanyContactsInline } from "./companyContacts.js";

function toPdfSafeText(input = "") {
  let s = String(input || "");
  const replacements = [
    [/कोटेशन/g, "Quotation"],
    [/एस्टीमेट/g, "Estimate"],
    [/अनाम ग्राहक/g, "Walk-in Customer"],
    [/नकद \/ अनाम ग्राहक/g, "Cash / Walk-in Customer"],
    [/नकद ग्राहक/g, "Cash Customer"],
    [/सम्मानित ग्राहक/g, "Valued Customer"],
    [/ग्राहक/g, "Customer"],
    [/हमारी दुकान/g, "Our Store"],
    [/रेट A/g, "Rate A (Retail)"],
    [/रेट B/g, "Rate B (Wholesale)"],
    [/रेट C/g, "Rate C (Dealer)"],
    [/₹/g, "Rs. "]
  ];
  for (const [pattern, rep] of replacements) {
    s = s.replace(pattern, rep);
  }
  s = s.replace(/[^\x20-\x7E]/g, " ").replace(/\s+/g, " ").trim();
  return s || "-";
}

function formatInr(num) {
  const n = Number(num || 0);
  return `Rs. ${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDateDmy(d) {
  if (!d) return "-";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "-";
  return `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")}/${dt.getFullYear()}`;
}

/**
 * Generate a crisp A4 Paper (Kagaj) Style Quotation PDF Buffer using PDFKit
 * featuring the Firm Name banner, customer details, boxed items table & signature.
 */
export async function buildQuotationPdfBuffer({ quotation = {}, company = {} }) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: "A4", margin: 36, bufferPages: true });
      const chunks = [];
      doc.on("data", (c) => chunks.push(c));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const brand = getCompanyBrandInfo(company);
      const shopName = toPdfSafeText(brand.brandName || company?.name || "VyaparBook");
      const legalName = brand.hasDistinctLegal ? toPdfSafeText(brand.legalName) : "";
      const shopAddress = toPdfSafeText(company?.address || "");
      const shopContacts = toPdfSafeText(
        formatCompanyContactsInline(company) || company?.whatsappBusinessNumber || company?.phone || ""
      );
      const shopGstin = toPdfSafeText(company?.gstNumber || company?.gstin || "");

      const qNo = toPdfSafeText(quotation.quotationNumber || `QUO-${Date.now().toString().slice(-4)}`);
      const cName = toPdfSafeText(quotation.customerName || quotation.partyId?.name || "Walk-in / Cash Customer");
      const cPhone = toPdfSafeText(quotation.customerPhone || quotation.partyId?.mobileNumber || "");
      const cAddr = toPdfSafeText(quotation.customerAddress || quotation.partyId?.address || "");
      const qDate = formatDateDmy(quotation.date || quotation.createdAt || new Date());
      const validUntil = quotation.validUntil ? formatDateDmy(quotation.validUntil) : "-";
      const rateTierLabel = quotation.rateTier ? `Rate Tier ${quotation.rateTier}` : "";

      const items = Array.isArray(quotation.items) ? quotation.items : [];
      const subTotal = Number(
        quotation.subTotal ??
          items.reduce((s, it) => s + Number(it.quantity || 1) * Number(it.rate || 0), 0)
      );
      const totalTax = Number(quotation.totalTax || 0);
      const totalAmount = Number(quotation.totalAmount ?? (subTotal + totalTax));

      const left = 36;
      const right = doc.page.width - 36;
      const contentWidth = right - left;

      // Top Firm Header Banner (Paper Bill Style)
      doc.rect(left, 32, contentWidth, 82).fillAndStroke("#f8fafc", "#334155");
      doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(17).text(shopName.toUpperCase(), left + 12, 42, {
        width: contentWidth - 190
      });
      let hy = 63;
      if (legalName) {
        doc.font("Helvetica").fontSize(8.5).fillColor("#475569").text(`Proprietor / Legal Firm: ${legalName}`, left + 12, hy);
        hy += 12;
      }
      if (shopAddress && shopAddress !== "-") {
        doc.font("Helvetica").fontSize(8.5).fillColor("#334155").text(shopAddress, left + 12, hy, {
          width: contentWidth - 200
        });
        hy += 12;
      }
      const contactLineParts = [];
      if (shopContacts && shopContacts !== "-") contactLineParts.push(`Mob: ${shopContacts}`);
      if (shopGstin && shopGstin !== "-") contactLineParts.push(`GSTIN: ${shopGstin}`);
      if (contactLineParts.length > 0) {
        doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#1e293b").text(contactLineParts.join("  |  "), left + 12, hy);
      }

      // Document Type Badge Box on Right
      doc.rect(right - 165, 40, 155, 66).fillAndStroke("#1e3a8a", "#1e3a8a");
      doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(13).text("QUOTATION", right - 160, 48, {
        width: 145,
        align: "center"
      });
      doc.font("Helvetica").fontSize(8.5).fillColor("#e0e7ff").text(`No: #${qNo}`, right - 160, 67, {
        width: 145,
        align: "center"
      });
      doc.text(`Date: ${qDate}`, right - 160, 80, { width: 145, align: "center" });
      if (rateTierLabel) {
        doc.text(rateTierLabel, right - 160, 92, { width: 145, align: "center" });
      }

      // Customer & Metadata Box
      let y = 122;
      doc.rect(left, y, contentWidth, 54).stroke("#94a3b8");
      doc.fillColor("#475569").font("Helvetica-Bold").fontSize(8).text("QUOTATION FOR / CUSTOMER:", left + 10, y + 7);
      doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text(cName, left + 10, y + 19, {
        width: contentWidth * 0.58
      });
      const custSub = [cPhone && cPhone !== "-" ? `Phone: ${cPhone}` : "", cAddr && cAddr !== "-" ? `Addr: ${cAddr}` : ""]
        .filter(Boolean)
        .join("  •  ");
      if (custSub) {
        doc.fillColor("#334155").font("Helvetica").fontSize(8.5).text(custSub, left + 10, y + 36, {
          width: contentWidth * 0.62
        });
      }

      doc.fillColor("#334155").font("Helvetica").fontSize(8.5)
        .text(`Valid Until: ${validUntil}`, right - 170, y + 12, { width: 160, align: "right" })
        .text(`Total Items: ${items.length}`, right - 170, y + 26, { width: 160, align: "right" });

      // Table Header
      y = 186;
      const colX = {
        sr: left + 6,
        name: left + 32,
        qty: left + 275,
        unit: left + 325,
        rate: left + 368,
        gst: left + 425,
        total: left + 462
      };

      const drawTableHeader = (rowY) => {
        doc.rect(left, rowY, contentWidth, 22).fillAndStroke("#1e293b", "#1e293b");
        doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8.5)
          .text("#", colX.sr, rowY + 7, { width: 22 })
          .text("ITEM DESCRIPTION / BRAND", colX.name, rowY + 7, { width: 235 })
          .text("QTY", colX.qty, rowY + 7, { width: 45, align: "right" })
          .text("UNIT", colX.unit, rowY + 7, { width: 38, align: "center" })
          .text("RATE", colX.rate, rowY + 7, { width: 52, align: "right" })
          .text("GST", colX.gst, rowY + 7, { width: 32, align: "right" })
          .text("AMOUNT", colX.total, rowY + 7, { width: 55, align: "right" });
      };

      drawTableHeader(y);
      y += 22;

      items.forEach((it, idx) => {
        if (y > doc.page.height - 135) {
          doc.addPage();
          y = 36;
          drawTableHeader(y);
          y += 22;
        }
        const rowH = 21;
        doc.rect(left, y, contentWidth, rowH)
          .fillAndStroke(idx % 2 === 0 ? "#ffffff" : "#f8fafc", "#cbd5e1");

        const rawItemName = toPdfSafeText(it.name || it.itemName || `Item ${idx + 1}`);
        const brandTag = it.brand ? ` (${toPdfSafeText(it.brand)})` : "";
        const label = `${rawItemName}${brandTag !== " (-)" ? brandTag : ""}`.slice(0, 48);
        const qty = Number(it.quantity || 1);
        const rate = Number(it.rate || 0);
        const gst = Number(it.taxRate || it.gstRate || 0);
        const lineTot = Number(it.total || qty * rate);

        doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(8.5)
          .text(String(idx + 1), colX.sr, y + 6, { width: 22 })
          .text(label, colX.name, y + 6, { width: 235 });
        doc.font("Helvetica").fontSize(8.5).fillColor("#1e293b")
          .text(String(qty), colX.qty, y + 6, { width: 45, align: "right" })
          .text(toPdfSafeText(it.unit || "Pcs"), colX.unit, y + 6, { width: 38, align: "center" })
          .text(rate.toFixed(2), colX.rate, y + 6, { width: 52, align: "right" })
          .text(gst > 0 ? `${gst}%` : "-", colX.gst, y + 6, { width: 32, align: "right" });
        doc.font("Helvetica-Bold").fillColor("#0f172a")
          .text(lineTot.toFixed(2), colX.total, y + 6, { width: 55, align: "right" });

        y += rowH;
      });

      if (y > doc.page.height - 130) {
        doc.addPage();
        y = 40;
      }

      // Summary Totals + Notes + Firm Signature
      y += 12;
      const summaryBoxW = 205;
      const summaryLeft = right - summaryBoxW;
      doc.rect(summaryLeft, y, summaryBoxW, 64).fillAndStroke("#f1f5f9", "#64748b");

      doc.fillColor("#334155").font("Helvetica").fontSize(9)
        .text("Sub Total:", summaryLeft + 10, y + 8)
        .text(formatInr(subTotal), summaryLeft + 80, y + 8, { width: 115, align: "right" })
        .text("GST / Tax:", summaryLeft + 10, y + 23)
        .text(formatInr(totalTax), summaryLeft + 80, y + 23, { width: 115, align: "right" });

      doc.moveTo(summaryLeft, y + 39).lineTo(right, y + 39).stroke("#64748b");
      doc.fillColor("#1e3a8a").font("Helvetica-Bold").fontSize(11)
        .text("GRAND TOTAL:", summaryLeft + 10, y + 45)
        .text(formatInr(totalAmount), summaryLeft + 85, y + 45, { width: 110, align: "right" });

      // Terms Box on Left
      const notesRaw = toPdfSafeText(quotation.notes || "");
      if (notesRaw && notesRaw !== "-") {
        doc.fillColor("#334155").font("Helvetica-Bold").fontSize(8.5).text("Terms & Notes:", left, y);
        doc.font("Helvetica").fontSize(8).fillColor("#475569").text(notesRaw, left, y + 12, {
          width: contentWidth - summaryBoxW - 20
        });
      }

      // Optional Post-Total Comparisons (e.g. 40 Sch vs 80 Sch, excluded from main Grand Total)
      const cmpBlocks = (Array.isArray(quotation.comparisonOptions) ? quotation.comparisonOptions : []).filter(
        (b) => b && Array.isArray(b.items) && b.items.length > 0
      );
      let nextY = y + 78;
      for (const blk of cmpBlocks) {
        if (nextY > doc.page.height - 135) {
          doc.addPage();
          nextY = 40;
        }
        doc.rect(left, nextY, contentWidth, 20).fillAndStroke("#eef2ff", "#6366f1");
        doc.fillColor("#1e3a8a").font("Helvetica-Bold").fontSize(8.5).text(
          `OPTIONAL COMPARISON (Not in Grand Total): ${toPdfSafeText(blk.title || blk.specKeyword || "Alternate Spec")}`,
          left + 8,
          nextY + 6,
          { width: contentWidth - 16 }
        );
        nextY += 20;
        for (const r of blk.items) {
          if (nextY > doc.page.height - 95) {
            doc.addPage();
            nextY = 40;
          }
          doc.rect(left, nextY, contentWidth, 18).stroke("#cbd5e1");
          const cText = `${toPdfSafeText(r.sourceName || "")} -> ${toPdfSafeText(r.altName || "")}`.slice(0, 56);
          doc.fillColor("#0f172a").font("Helvetica").fontSize(8)
            .text(cText, left + 8, nextY + 5, { width: 280 })
            .text(`${Number(r.quantity || 1)} ${toPdfSafeText(r.unit || "Pcs")}`, left + 292, nextY + 5, { width: 55, align: "right" })
            .text(`Alt: ${Number(r.altRate || 0).toFixed(2)}`, left + 355, nextY + 5, { width: 70, align: "right" })
            .text(Number(r.altTotal || 0).toFixed(2), left + 432, nextY + 5, { width: 82, align: "right" });
          nextY += 18;
        }
        doc.rect(left, nextY, contentWidth, 20).fillAndStroke("#f8fafc", "#94a3b8");
        const diffNum = Number(blk.difference || 0);
        doc.fillColor("#1e3a8a").font("Helvetica-Bold").fontSize(8.5).text(
          `Common: ${formatInr(blk.commonItemsTotal || 0)} + Alt: ${formatInr(blk.altSelectedTotal || 0)} = Complete Package Estimate: ${formatInr(blk.combinedPackageTotal || 0)} (${diffNum >= 0 ? "+" : ""}${diffNum.toFixed(2)})`,
          left + 8,
          nextY + 6,
          { width: contentWidth - 16 }
        );
        nextY += 28;
      }

      // Bottom Authorized Signatory
      const sigY = Math.max(nextY + 12, doc.page.height - 85);
      doc.fillColor("#64748b").font("Helvetica").fontSize(8)
        .text("This is a Quotation / Estimate & not a Tax Invoice.", left, sigY + 12);
      doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(9)
        .text(`For ${shopName}`, right - 180, sigY, { width: 180, align: "right" });
      doc.fillColor("#475569").font("Helvetica").fontSize(8)
        .text("Authorized Signatory", right - 180, sigY + 26, { width: 180, align: "right" });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * quotationPdfGenerator.js
 * Kagaj (A4 Paper Bill) Style Quotation Generator, Printable Sheet & WhatsApp PDF Sender
 * Shows complete Firm Name, Legal Name, Address, GSTIN, Phone, Item Table & Signatory.
 */

import { formatCompanyContactsInline, getCompanyBrandInfo } from "@repo/shared";

const escapeHtml = (str = "") =>
  String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export const generateA4QuotationHtml = (quotation = {}, company = {}) => {
  const brand = getCompanyBrandInfo(company || {});
  const firmName = brand.brandName || company?.name || "हमारी दुकान";
  const legalSub = brand.hasDistinctLegal ? `Operated by: ${brand.legalName}` : "";
  const contacts = formatCompanyContactsInline(company) || company?.whatsappBusinessNumber || company?.phone || "";
  const address = company?.address || "";
  const gstin = brand.gstNumber || company?.gstin || "";

  const qNo = quotation.quotationNumber || `EST-${new Date().getFullYear()}`;
  const cName = quotation.customerName || quotation.partyId?.name || "अनाम / नकद ग्राहक";
  const cPhone = quotation.customerPhone || quotation.partyId?.mobileNumber || "";
  const cAddr = quotation.customerAddress || quotation.partyId?.address || "";
  const qDate = quotation.date ? new Date(quotation.date).toLocaleDateString("en-IN") : new Date().toLocaleDateString("en-IN");
  const validUntil = quotation.validUntil ? new Date(quotation.validUntil).toLocaleDateString("en-IN") : "-";
  const items = Array.isArray(quotation.items) ? quotation.items : [];

  const subTotal = Number(
    quotation.subTotal ?? items.reduce((s, it) => s + Number(it.quantity || 1) * Number(it.rate || 0), 0)
  );
  const totalTax = Number(quotation.totalTax || 0);
  const totalAmount = Number(quotation.totalAmount ?? (subTotal + totalTax));

  const rowsHtml = items
    .map((it, idx) => {
      const qty = Number(it.quantity || 1);
      const rate = Number(it.rate || 0);
      const gst = Number(it.taxRate || it.gstRate || 0);
      const rowTot = Number(it.total || qty * rate);
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>
            <strong>${escapeHtml(it.name || it.itemName || `सामान ${idx + 1}`)}</strong>
            ${it.brand ? `<span style="color:#64748b;font-size:11px;"> (${escapeHtml(it.brand)})</span>` : ""}
          </td>
          <td style="text-align:right;font-weight:700;">${qty}</td>
          <td style="text-align:center;">${escapeHtml(it.unit || "Pcs")}</td>
          <td style="text-align:right;">₹${rate.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
          <td style="text-align:center;">${gst > 0 ? `${gst}%` : "-"}</td>
          <td style="text-align:right;font-weight:800;">₹${rowTot.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
        </tr>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="hi">
<head>
<meta charset="UTF-8" />
<title>Quotation #${escapeHtml(qNo)} - ${escapeHtml(firmName)}</title>
<style>
  @page { size: A4; margin: 12mm; }
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 0; padding: 16px; background: #fff; }
  .sheet { max-width: 780px; margin: 0 auto; border: 2px solid #1e293b; border-radius: 6px; overflow: hidden; }
  .header { display: flex; justify-content: space-between; align-items: stretch; border-bottom: 2px solid #1e293b; background: #f8fafc; }
  .firm-box { padding: 14px 16px; flex: 1; }
  .firm-title { font-size: 21px; font-weight: 900; color: #0f172a; margin: 0 0 4px 0; text-transform: uppercase; letter-spacing: 0.3px; }
  .firm-meta { font-size: 12px; color: #334155; margin: 2px 0; line-height: 1.4; }
  .doc-badge { width: 210px; background: #1e3a8a; color: #fff; padding: 14px 16px; display: flex; flex-direction: column; justify-content: center; text-align: right; border-left: 2px solid #1e293b; }
  .doc-badge h2 { margin: 0 0 6px 0; font-size: 17px; letter-spacing: 0.8px; }
  .doc-badge p { margin: 2px 0; font-size: 12px; color: #e0e7ff; }
  .party-row { display: flex; justify-content: space-between; padding: 10px 16px; border-bottom: 1.5px solid #cbd5e1; background: #fff; font-size: 12px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { background: #1e293b; color: #fff; padding: 8px 8px; text-align: left; font-weight: 800; border: 1px solid #1e293b; }
  td { padding: 7px 8px; border: 1px solid #cbd5e1; }
  tbody tr:nth-child(even) { background: #f8fafc; }
  .footer-grid { display: flex; justify-content: space-between; gap: 16px; padding: 14px 16px; border-top: 2px solid #1e293b; background: #f8fafc; }
  .notes { flex: 1; font-size: 11px; color: #475569; white-space: pre-line; }
  .totals { width: 250px; border: 1.5px solid #64748b; background: #fff; padding: 10px 12px; border-radius: 4px; font-size: 12px; }
  .tot-line { display: flex; justify-content: space-between; margin: 4px 0; }
  .grand { border-top: 2px solid #1e293b; margin-top: 6px; padding-top: 6px; font-size: 15px; font-weight: 900; color: #1e3a8a; }
  .sign-row { display: flex; justify-content: space-between; align-items: flex-end; padding: 18px 16px 14px; font-size: 11px; color: #475569; }
  .sign-box { text-align: right; }
  .sign-box strong { display: block; color: #0f172a; font-size: 12px; margin-bottom: 24px; }
  .print-actions { text-align: center; margin-bottom: 12px; }
  .btn-print { background: #1e3a8a; color: #fff; border: none; padding: 8px 18px; border-radius: 6px; font-weight: 800; cursor: pointer; font-size: 13px; }
  @media print { .print-actions { display: none; } body { padding: 0; } }
</style>
</head>
<body>
  <div class="print-actions">
    <button class="btn-print" onclick="window.print()">🖨️ प्रिंट करें / PDF सेव करें</button>
  </div>
  <div class="sheet">
    <div class="header">
      <div class="firm-box">
        <div style="display:flex;align-items:center;gap:10px;">
          ${brand.logo ? `<img src="${escapeHtml(brand.logo)}" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:6px;border:1px solid #cbd5e1;" />` : ""}
          <div>
            <h1 class="firm-title">${escapeHtml(firmName)}</h1>
            ${legalSub ? `<div class="firm-meta" style="font-weight:700;color:#4f46e5;">${escapeHtml(legalSub)}</div>` : ""}
          </div>
        </div>
        ${address ? `<div class="firm-meta">${escapeHtml(address)}</div>` : ""}
        <div class="firm-meta">
          ${contacts ? `<strong>फोन:</strong> ${escapeHtml(contacts)}` : ""}
          ${contacts && gstin ? " &nbsp;|&nbsp; " : ""}
          ${gstin ? `<strong>GSTIN:</strong> ${escapeHtml(gstin)}` : ""}
        </div>
      </div>
      <div class="doc-badge">
        <h2>कोटेशन / QUOTATION</h2>
        <p><strong>सं.:</strong> #${escapeHtml(qNo)}</p>
        <p><strong>दिनांक:</strong> ${escapeHtml(qDate)}</p>
        ${quotation.rateTier ? `<p><strong>रेट टियर:</strong> रेट ${escapeHtml(quotation.rateTier)}</p>` : ""}
      </div>
    </div>

    <div class="party-row">
      <div>
        <div style="font-size:10px;color:#64748b;font-weight:800;text-transform:uppercase;">ग्राहक विवरण (Quotation For):</div>
        <div style="font-size:14px;font-weight:900;color:#0f172a;margin-top:2px;">${escapeHtml(cName)}</div>
        ${cPhone ? `<div>📞 ${escapeHtml(cPhone)}</div>` : ""}
        ${cAddr ? `<div>📍 ${escapeHtml(cAddr)}</div>` : ""}
      </div>
      <div style="text-align:right;">
        <div><strong>वैधता:</strong> ${escapeHtml(validUntil)}</div>
        <div><strong>कुल सामान:</strong> ${items.length}</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:32px;text-align:center;">क्र.</th>
          <th>सामान का विवरण (Item & Brand)</th>
          <th style="width:58px;text-align:right;">मात्रा</th>
          <th style="width:52px;text-align:center;">इकाई</th>
          <th style="width:82px;text-align:right;">दर (₹)</th>
          <th style="width:48px;text-align:center;">GST</th>
          <th style="width:92px;text-align:right;">कुल राशि (₹)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    <div class="footer-grid">
      <div class="notes">
        ${quotation.notes ? `<strong>नियम व शर्तें:</strong><br/>${escapeHtml(quotation.notes)}` : ""}
      </div>
      <div class="totals">
        <div class="tot-line"><span>उप-योग (Sub Total):</span><strong>₹${subTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong></div>
        <div class="tot-line"><span>टैक्स (GST):</span><strong>₹${totalTax.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong></div>
        <div class="tot-line grand"><span>कुल राशि:</span><span>₹${totalAmount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span></div>
      </div>
    </div>

    <div class="sign-row">
      <div>यह केवल कोटेशन/अनुमान है, पक्का टैक्स बिल नहीं।</div>
      <div class="sign-box">
        <strong>For ${escapeHtml(firmName)}</strong>
        अधिकृत हस्ताक्षर (Authorized Signatory)
      </div>
    </div>
  </div>
</body>
</html>`;
};

export const openKagajQuotationPrint = (quotation = {}, company = {}) => {
  const html = generateA4QuotationHtml(quotation, company);
  const win = window.open("", "_blank", "width=900,height=780");
  if (!win) {
    alert("⚠️ प्रिंट विंडो ब्लॉक हो गई है — कृपया ब्राउज़र में Popups की अनुमति दें।");
    return false;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => {
    try { win.focus(); win.print(); } catch (e) {}
  }, 300);
  return true;
};

export const downloadKagajQuotationPdf = async (api, quotation = {}, company = {}) => {
  try {
    const blobData = await api.post(
      "/api/whatsapp/quotation-pdf",
      { quotation, company },
      { responseType: "blob" }
    );
    const blob = blobData instanceof Blob ? blobData : new Blob([blobData], { type: "application/pdf" });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    const qNo = String(quotation.quotationNumber || "Quotation").replace(/[^a-zA-Z0-9_-]+/g, "_");
    a.href = url;
    a.download = `Quotation_${qNo}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => window.URL.revokeObjectURL(url), 5000);
    return true;
  } catch (err) {
    // Clean offline fallback: open Kagaj-style Print / Save as PDF window
    return openKagajQuotationPrint(quotation, company);
  }
};

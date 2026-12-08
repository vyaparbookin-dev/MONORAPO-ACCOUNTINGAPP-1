/**
 * statementPdfGenerator.js
 * High-Quality, Professional A4 Printable & Downloadable Statement Engine
 * Formats multi-page accounting ledgers with clean typography, borders, and running balance.
 */

import { formatCompanyContactsInline, getCompanyBrandInfo } from "@repo/shared";
import { getWebSafeImageUrl, isPdfUrl } from "./photoStorage";

export const generateA4StatementHtml = (party = {}, statementData = {}, rawTransactions = [], company = {}, options = {}) => {
  const {
    includeItems = true,
    includeBillPhotos = true,
  } = options || {};
  const effectiveComp = { ...(statementData?.company || {}), ...(company || {}) };
  const brand = getCompanyBrandInfo(effectiveComp);
  const shopName = brand.brandName || effectiveComp?.name || "VyaparBook";
  const roleContactsLine = formatCompanyContactsInline(effectiveComp);
  const shopPhone = roleContactsLine || effectiveComp?.whatsappBusinessNumber || effectiveComp?.phone || "";
  const shopCalling = roleContactsLine ? "" : (effectiveComp?.callingContactNumber || "");
  const shopAddress = company?.address || statementData?.company?.address || "";
  const shopGstin = company?.gstNumber || company?.gstin || statementData?.company?.gstNumber || statementData?.company?.gstin || "";
  const shopEmail = company?.email || statementData?.company?.email || "";
  const upiId = company?.upiId || statementData?.company?.upiId || "";

  const partyName = party?.name || statementData?.party?.name || "ग्राहक / पार्टी";
  const partyPhone = party?.phone || party?.mobileNumber || statementData?.party?.phone || statementData?.party?.mobileNumber || "";
  const partyAddress = party?.address || statementData?.party?.address || "";
  const partyGstin = party?.gstin || statementData?.party?.gstin || "";
  const isSupplier = (party?.type === 'supplier' || party?.partyType === 'supplier' || statementData?.party?.partyType === 'supplier');

  // Compute transactions and running balance
  const txList = (rawTransactions && rawTransactions.length > 0)
    ? rawTransactions
    : (statementData?.transactions || []);

  const sortedAsc = [...txList].sort((a, b) => new Date(a.date || a.createdAt || 0) - new Date(b.date || b.createdAt || 0));
  
  const hasOpeningTx = sortedAsc.some(t => t.refNo === 'OPENING' || String(t._id || '').startsWith('open_') || String(t.details || '').includes('प्रारंभिक'));
  let initialBal = Number(party?.openingBalance || statementData?.party?.openingBalance || 0);
  let running = hasOpeningTx ? 0 : initialBal;

  let totalDebit = 0;
  let totalCredit = 0;

  const rows = sortedAsc.map((tx, idx) => {
    const debit = Number(tx.debit || 0);
    const credit = Number(tx.credit || 0);
    totalDebit += debit;
    totalCredit += credit;
    running = running + debit - credit;

    const tDate = tx.date ? new Date(tx.date) : (tx.createdAt ? new Date(tx.createdAt) : null);
    const dateStr = tDate ? tDate.toLocaleDateString('hi-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : "-";
    const ref = tx.billNumber || tx.refNo || "-";
    const site = tx.siteName || tx.site || "";
    const desc = tx.details || (isSupplier ? (credit > 0 ? "माल आवक (Purchase)" : "भुगतान दिया (Payment)") : (debit > 0 ? "बिल / माल बिक्री (Sale)" : "भुगतान प्राप्त (Received)"));
    const txItems = Array.isArray(tx.items) ? tx.items.filter(it => it && (it.name || it.itemName || it.productName)) : [];
    const rawImgs = Array.isArray(tx.billImageUrls) && tx.billImageUrls.length > 0
      ? tx.billImageUrls
      : (tx.billImageUrl ? [tx.billImageUrl] : []);
    const txPhotos = Array.from(new Set(rawImgs.filter(Boolean).map(u => getWebSafeImageUrl(u)).filter(u => u && !isPdfUrl(u))));

    return {
      sn: idx + 1,
      date: dateStr,
      details: desc,
      ref,
      site,
      debit,
      credit,
      running,
      items: txItems,
      photos: txPhotos
    };
  });

  const allPhotoEntries = includeBillPhotos
    ? rows.flatMap(r => r.photos.map((url, pIdx) => ({
        url,
        sn: r.sn,
        date: r.date,
        ref: r.ref,
        amount: r.debit > 0 ? r.debit : r.credit,
        typeLabel: r.debit > 0 ? 'बिल / नाम' : 'जमा / भुगतान',
        imgIdx: pIdx + 1
      })))
    : [];

  const finalBalance = Number(party?.balance ?? party?.currentBalance ?? statementData?.currentBalance ?? (rows.length > 0 ? rows[rows.length - 1].running : initialBal));
  const absBal = Math.abs(finalBalance);
  const genDateStr = new Date().toLocaleString('hi-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  return `<!DOCTYPE html>
<html lang="hi">
<head>
  <meta charset="UTF-8">
  <title>खाता विवरण - ${partyName} (${new Date().toISOString().slice(0, 10)})</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm 12mm 12mm 12mm;
    }
    @media print {
      body {
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
        background: #ffffff !important;
      }
      .no-print {
        display: none !important;
      }
      .page-break {
        page-break-after: always;
      }
    }
    * {
      box-sizing: border-box;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans Devanagari", Arial, sans-serif;
      color: #0f172a;
      background: #f1f5f9;
      margin: 0;
      padding: 16px;
      font-size: 11.5px;
      line-height: 1.4;
    }
    .a4-container {
      max-width: 820px;
      margin: 0 auto;
      background: #ffffff;
      padding: 24px;
      border-radius: 8px;
      box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
      border: 1px solid #e2e8f0;
    }
    /* Action Bar (Only on Screen) */
    .action-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #1e3a8a;
      color: #ffffff;
      padding: 12px 18px;
      border-radius: 8px;
      margin-bottom: 16px;
      box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
    }
    .action-btn {
      background: #22c55e;
      color: #ffffff;
      border: none;
      padding: 8px 16px;
      font-size: 13px;
      font-weight: 800;
      border-radius: 6px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .action-btn:hover {
      background: #16a34a;
    }
    .close-btn {
      background: rgba(255,255,255,0.2);
      color: #ffffff;
      border: none;
      padding: 8px 14px;
      font-size: 12px;
      font-weight: 700;
      border-radius: 6px;
      cursor: pointer;
    }

    /* Document Header */
    .doc-header {
      border-bottom: 2px solid #1e3a8a;
      padding-bottom: 12px;
      margin-bottom: 14px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .shop-title {
      font-size: 22px;
      font-weight: 900;
      color: #1e3a8a;
      margin: 0 0 4px 0;
      text-transform: uppercase;
      letter-spacing: -0.5px;
    }
    .shop-meta {
      font-size: 11px;
      color: #475569;
      margin: 2px 0;
    }
    .doc-title-badge {
      text-align: right;
    }
    .doc-badge {
      display: inline-block;
      background: #eff6ff;
      color: #1e40af;
      border: 1.5px solid #bfdbfe;
      font-weight: 800;
      font-size: 12px;
      padding: 4px 10px;
      border-radius: 6px;
      margin-bottom: 6px;
    }
    .doc-date {
      font-size: 10px;
      color: #64748b;
    }

    /* Party Details & KPI Grid */
    .details-grid {
      display: grid;
      grid-template-columns: 1.4fr 1fr;
      gap: 12px;
      margin-bottom: 14px;
    }
    .party-card {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 10px 12px;
    }
    .card-label {
      font-size: 9.5px;
      font-weight: 800;
      text-transform: uppercase;
      color: #64748b;
      margin-bottom: 2px;
    }
    .party-name {
      font-size: 15px;
      font-weight: 900;
      color: #0f172a;
      margin: 0 0 4px 0;
    }
    .kpi-card {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .kpi-row {
      display: flex;
      justify-content: space-between;
      margin-bottom: 4px;
      font-size: 11px;
    }
    .balance-highlight {
      margin-top: 6px;
      padding-top: 6px;
      border-top: 1.5px solid #cbd5e1;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .due-text {
      color: #b91c1c;
      font-weight: 900;
      font-size: 15px;
    }
    .advance-text {
      color: #15803d;
      font-weight: 900;
      font-size: 15px;
    }
    .cleared-text {
      color: #0f172a;
      font-weight: 900;
      font-size: 15px;
    }

    /* Ledger Table */
    .ledger-table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 8px;
      font-size: 11px;
    }
    .ledger-table th {
      background: #1e3a8a;
      color: #ffffff;
      font-weight: 800;
      padding: 7px 6px;
      border: 1px solid #1e3a8a;
      text-align: left;
      font-size: 10px;
      text-transform: uppercase;
    }
    .ledger-table td {
      border: 1px solid #cbd5e1;
      padding: 6px;
      vertical-align: middle;
    }
    .ledger-table tr:nth-child(even) {
      background: #f8fafc;
    }
    .text-center { text-align: center; }
    .text-right { text-align: right; }
    .font-bold { font-weight: 700; }
    .debit-val { color: #b91c1c; font-weight: 700; }
    .credit-val { color: #15803d; font-weight: 700; }
    .balance-val { font-weight: 800; color: #0f172a; }

    /* Summary Row in Table */
    .summary-row td {
      background: #f1f5f9;
      font-weight: 800;
      border-top: 2px solid #1e3a8a;
    }

    /* Footer & Signatures */
    .doc-footer {
      margin-top: 24px;
      padding-top: 14px;
      border-top: 1px dashed #cbd5e1;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
    }
    .terms-box {
      max-width: 480px;
      font-size: 9.5px;
      color: #64748b;
      line-height: 1.35;
    }
    .sig-box {
      text-align: center;
      border-top: 1px solid #94a3b8;
      padding-top: 4px;
      width: 170px;
      font-weight: 700;
      font-size: 11px;
      color: #334155;
    }
    .upi-box {
      display: inline-block;
      margin-top: 6px;
      padding: 4px 8px;
      background: #f0fdf4;
      border: 1px solid #bbf7d0;
      border-radius: 4px;
      font-size: 10px;
      font-weight: 700;
      color: #166534;
    }
  </style>
</head>
<body>

  <!-- Screen Top Bar with Instant Print/Save Button (Hidden in Print) -->
  <div class="a4-container no-print" style="margin-bottom: 12px; padding: 10px 16px;">
    <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
      <div>
        <strong style="color: #1e3a8a; font-size: 14px;">📄 A4 साइज खाता विवरण (Statement of Account)</strong>
        <p style="margin: 0; font-size: 11px; color: #64748b;">यह पेज A4 पेपर पर सेव या प्रिंट करने हेतु पूरी तरह तैयार है।</p>
      </div>
      <div style="display: flex; gap: 8px;">
        <button onclick="window.print()" class="action-btn">
          🖨️ A4 PDF के रूप में सेव करें (Save as PDF)
        </button>
        <button onclick="window.close()" class="close-btn" style="background: #e2e8f0; color: #334155;">
          ✕ बंद करें
        </button>
      </div>
    </div>
  </div>

  <div class="a4-container">
    <!-- Header -->
    <div class="doc-header">
      <div style="display: flex; align-items: flex-start; gap: 12px;">
        ${brand.logo ? `<img src="${brand.logo}" alt="" style="width: 48px; height: 48px; border-radius: 8px; object-fit: cover; border: 1px solid #cbd5e1;" />` : ''}
        <div>
          <h1 class="shop-title">${shopName}</h1>
          ${brand.hasDistinctLegal ? `<p class="shop-meta" style="font-weight: 700; color: #3730a3; margin-bottom: 3px;">${brand.legalSubline}</p>` : ''}
          ${shopAddress ? `<p class="shop-meta">📍 पता: ${shopAddress}</p>` : ''}
          ${shopPhone ? `<p class="shop-meta">📞 फ़ोन / WhatsApp: ${shopPhone} ${shopCalling && shopCalling !== shopPhone ? `| कॉल: ${shopCalling}` : ''}</p>` : ''}
          ${shopGstin ? `<p class="shop-meta"><strong>GSTIN:</strong> ${shopGstin}</p>` : ''}
          ${shopEmail ? `<p class="shop-meta">✉️ ${shopEmail}</p>` : ''}
        </div>
      </div>
      <div class="doc-title-badge">
        <div class="doc-badge">खाता विवरण (STATEMENT)</div>
        <div class="doc-date">तारीख: ${genDateStr}</div>
        <div class="doc-date">कुल प्रविष्टियाँ: ${rows.length}</div>
      </div>
    </div>

    <!-- Party Details & Financial Summary -->
    <div class="details-grid">
      <div class="party-card">
        <div class="card-label">${isSupplier ? 'सप्लायर / वेंडर विवरण' : 'ग्राहक / पार्टी विवरण'}</div>
        <h2 class="party-name">${partyName}</h2>
        ${partyPhone ? `<div style="font-size: 11px; color: #334155;">📞 मोबाइल: <strong>${partyPhone}</strong></div>` : ''}
        ${partyAddress ? `<div style="font-size: 11px; color: #475569;">📍 पता: ${partyAddress}</div>` : ''}
        ${partyGstin ? `<div style="font-size: 11px; color: #475569;">GSTIN: <strong>${partyGstin}</strong></div>` : ''}
        ${party?.priceLevel ? `<div style="font-size: 10px; color: #4338ca; margin-top: 2px;">रेट स्तर: <strong>${party.priceLevel}</strong></div>` : ''}
      </div>

      <div class="kpi-card">
        <div>
          <div class="card-label">वित्तीय सारांश (Financial Summary)</div>
          <div class="kpi-row">
            <span style="color: #64748b;">कुल नामे (Total Debit):</span>
            <span style="color: #b91c1c; font-weight: 700;">₹${totalDebit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
          <div class="kpi-row">
            <span style="color: #64748b;">कुल जमा (Total Credit):</span>
            <span style="color: #15803d; font-weight: 700;">₹${totalCredit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
        </div>
        <div class="balance-highlight">
          <span style="font-size: 11px; font-weight: 800;">
            ${isSupplier ? (finalBalance < 0 ? '🔴 कुल देय (देने हैं):' : '🟢 कुल अग्रिम (Advance):') : (finalBalance > 0 ? '🔴 शुद्ध बकाया (लेने हैं):' : finalBalance < 0 ? '🟢 अग्रिम जमा (Advance):' : '⚪ शेष बाकी:')}
          </span>
          <span class="${finalBalance > 0 ? (isSupplier ? 'advance-text' : 'due-text') : finalBalance < 0 ? (isSupplier ? 'due-text' : 'advance-text') : 'cleared-text'}">
            ₹${absBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
      </div>
    </div>

    <!-- Ledger Table -->
    <table class="ledger-table">
      <thead>
        <tr>
          <th style="width: 32px;" class="text-center">क्र.</th>
          <th style="width: 75px;">दिनांक</th>
          <th>विवरण (Particulars)</th>
          <th style="width: 90px;">बिल / रिफरेंस</th>
          ${rows.some(r => r.site) ? '<th style="width: 80px;">साइट</th>' : ''}
          <th style="width: 80px;" class="text-right">डेबिट ₹ (नामे)</th>
          <th style="width: 80px;" class="text-right">क्रेडिट ₹ (जमा)</th>
          <th style="width: 95px;" class="text-right">शेष बाकी ₹</th>
        </tr>
      </thead>
      <tbody>
        ${rows.length === 0 ? `
          <tr>
            <td colspan="${rows.some(r => r.site) ? 8 : 7}" class="text-center" style="padding: 24px; color: #64748b;">
              कोई लेन-देन प्रविष्टि दर्ज नहीं है।
            </td>
          </tr>
        ` : rows.map(r => `
          <tr>
            <td class="text-center" style="color: #64748b; vertical-align: top;">${r.sn}</td>
            <td style="vertical-align: top;">${r.date}</td>
            <td style="vertical-align: top;">
              <strong>${r.details}</strong>
              ${r.photos.length > 0 ? `<div style="margin-top:2px;font-size:9.5px;color:#0369a1;font-weight:700;">📷 ${r.photos.length} बिल पर्ची / फ़ोटो संलग्न</div>` : ''}
              ${includeItems && r.items.length > 0 ? `
                <div style="margin-top:4px;padding:4px 7px;background:#f8fafc;border-left:2px solid #4338ca;border-radius:3px;font-size:9.5px;color:#334155;">
                  ${r.items.map((it, iIdx) => {
                    const iName = it.name || it.itemName || it.productName || `आइटम #${iIdx + 1}`;
                    const iQty = Number(it.quantity ?? it.qty ?? 1);
                    const iUnit = it.unit || '';
                    const iRate = Number(it.rate ?? it.price ?? 0);
                    const iTotal = Number(it.total ?? it.amount ?? (iQty * iRate));
                    return `<div style="display:flex;justify-content:space-between;gap:8px;padding:1px 0;${iIdx > 0 ? 'border-top:1px dashed #e2e8f0;' : ''}">
                      <span>• <strong>${iName}</strong> (${iQty}${iUnit ? ' ' + iUnit : ''}${iRate > 0 ? ' × ₹' + iRate.toLocaleString('en-IN') : ''})</span>
                      <span style="font-weight:700;white-space:nowrap;">${iTotal > 0 ? '₹' + iTotal.toLocaleString('en-IN') : ''}</span>
                    </div>`;
                  }).join('')}
                </div>
              ` : ''}
            </td>
            <td style="color: #334155; font-family: monospace; vertical-align: top;">${r.ref}</td>
            ${rows.some(x => x.site) ? `<td style="color: #4338ca; font-size: 10px; vertical-align: top;">${r.site || '-'}</td>` : ''}
            <td class="text-right ${r.debit > 0 ? 'debit-val' : ''}" style="vertical-align: top;">${r.debit > 0 ? '₹' + r.debit.toLocaleString('en-IN') : '-'}</td>
            <td class="text-right ${r.credit > 0 ? 'credit-val' : ''}" style="vertical-align: top;">${r.credit > 0 ? '₹' + r.credit.toLocaleString('en-IN') : '-'}</td>
            <td class="text-right balance-val" style="vertical-align: top;">₹${Math.abs(r.running).toLocaleString('en-IN')} ${r.running > 0 ? 'Dr' : r.running < 0 ? 'Cr' : ''}</td>
          </tr>
        `).join('')}
      </tbody>
      <tfoot>
        <tr class="summary-row">
          <td colspan="${rows.some(r => r.site) ? 5 : 4}" class="text-right">कुल योग (Total):</td>
          <td class="text-right debit-val">₹${totalDebit.toLocaleString('en-IN')}</td>
          <td class="text-right credit-val">₹${totalCredit.toLocaleString('en-IN')}</td>
          <td class="text-right balance-val" style="font-size: 12px; color: ${finalBalance > 0 ? '#b91c1c' : '#15803d'};">
            ₹${absBal.toLocaleString('en-IN')} ${finalBalance > 0 ? 'Dr' : finalBalance < 0 ? 'Cr' : ''}
          </td>
        </tr>
      </tfoot>
    </table>

    ${allPhotoEntries.length > 0 ? `
      <div style="margin-top: 16px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 12px; background: #f8fafc;">
        <div style="font-size: 11px; font-weight: 800; color: #1e3a8a; margin-bottom: 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px;">
          📸 संलग्न बिल पर्चियाँ व फ़ोटो (Attached Bill Photos: ${allPhotoEntries.length})
        </div>
        <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px;">
          ${allPhotoEntries.map(pe => `
            <div style="background: #ffffff; border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px; break-inside: avoid; page-break-inside: avoid;">
              <div style="font-size: 9.5px; font-weight: 700; color: #0f172a; margin-bottom: 4px; display: flex; justify-content: space-between;">
                <span>#${pe.sn} • ${pe.date} (${pe.ref})</span>
                <span>₹${Number(pe.amount || 0).toLocaleString('en-IN')}</span>
              </div>
              <img src="${pe.url}" alt="Bill ${pe.ref}" style="width: 100%; max-height: 240px; object-fit: contain; border-radius: 4px; background: #f1f5f9;" />
            </div>
          `).join('')}
        </div>
      </div>
    ` : ''}

    <!-- Footer Notes & Signature -->
    <div class="doc-footer">
      <div class="terms-box">
        <p style="margin: 0 0 3px 0;"><strong>शर्तें एवं निर्देश:</strong></p>
        <p style="margin: 0 0 2px 0;">1. यह कंप्यूटर द्वारा जनरेट किया गया वैध डिजिटल खाता विवरण है।</p>
        <p style="margin: 0 0 2px 0;">2. कृपया प्रविष्टियों का मिलान कर लें। किसी भी त्रुटि की स्थिति में 7 दिनों के भीतर संपर्क करें।</p>
        ${upiId ? `<div class="upi-box">💳 UPI पेमेंट ID: <strong>${upiId}</strong> (PhonePe/GPay/Paytm द्वारा भुगतान स्वीकार्य)</div>` : ''}
      </div>
      <div class="sig-box">
        <p style="margin: 0 0 45px 0; font-size: 10px; color: #64748b;">वास्ते: <strong>${shopName}</strong></p>
        <span>अधिकृत हस्ताक्षर / मुहर</span>
      </div>
    </div>
  </div>

  <script>
    // Auto-focus and prompt print when opened
    window.onload = function() {
      // Delay slightly for smooth rendering on mobile devices
      setTimeout(function() {
        window.print();
      }, 300);
    };
  </script>
</body>
</html>`;
};

/**
 * Trigger seamless A4 PDF download / print dialog
 */
export const downloadOrPrintA4Statement = (party, statementData, rawTransactions, company, options = {}) => {
  const html = generateA4StatementHtml(party, statementData, rawTransactions, company, options);
  
  // Try popup window first
  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    return true;
  }

  // Fallback: Use hidden iframe if popup blocker is active on mobile
  let frame = document.getElementById('a4_statement_iframe');
  if (!frame) {
    frame = document.createElement('iframe');
    frame.id = 'a4_statement_iframe';
    frame.style.position = 'fixed';
    frame.style.top = '-9999px';
    frame.style.left = '-9999px';
    frame.style.width = '100%';
    frame.style.height = '100%';
    frame.style.border = 'none';
    document.body.appendChild(frame);
  }

  const frameDoc = frame.contentWindow.document;
  frameDoc.open();
  frameDoc.write(html);
  frameDoc.close();
  setTimeout(() => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
  }, 400);

  return true;
};

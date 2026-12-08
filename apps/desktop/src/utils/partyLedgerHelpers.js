import * as XLSX from 'xlsx';

/**
 * Extract normalized village/city label for grouping, filtering, and reporting.
 */
export const getPartyVillageLabel = (party, fallback = '') => {
  const v = String(
    party?.village ||
    party?.city ||
    (party?.address && String(party.address).trim().toLowerCase() !== 'local' ? party.address : '') ||
    ''
  ).trim();
  return v || fallback;
};

/**
 * Extract normalized signed current balance (positive = To Collect, negative = To Pay).
 */
export const getPartyNetBalance = (party) =>
  Number(party?.currentBalance ?? party?.balance ?? party?.openingBalance ?? 0);

const toValidMs = (val) => {
  if (!val) return 0;
  const d = new Date(val);
  const t = d.getTime();
  return !isNaN(t) && d.getFullYear() >= 2000 ? t : 0;
};

/**
 * Compute authoritative timestamp for Newer vs Oldest sorting.
 */
export const getPartyActivityTime = (party, mode = 'newest') => {
  if (mode === 'oldest') {
    const candidates = [
      toValidMs(party?.openingBalanceDate),
      toValidMs(party?.oldestActivityDate),
      toValidMs(party?.createdAt),
      toValidMs(party?.created_at),
      toValidMs(party?.lastActivityDate),
      toValidMs(party?.updatedAt),
      toValidMs(party?.updated_at)
    ].filter(t => t > 0);
    return candidates.length > 0 ? Math.min(...candidates) : 0;
  }
  const candidates = [
    toValidMs(party?.lastActivityDate),
    toValidMs(party?.updatedAt),
    toValidMs(party?.updated_at),
    toValidMs(party?.createdAt),
    toValidMs(party?.created_at),
    toValidMs(party?.openingBalanceDate)
  ].filter(t => t > 0);
  return candidates.length > 0 ? Math.max(...candidates) : 0;
};

/**
 * Return integer days old for a party's pending balance/activity.
 */
export const getPartyDaysOld = (party) => {
  if (typeof party?.daysOld === 'number' && !isNaN(party.daysOld)) {
    return Math.max(0, party.daysOld);
  }
  const refTime = getPartyActivityTime(party, 'oldest') || getPartyActivityTime(party, 'newest');
  if (!refTime) return 0;
  return Math.max(0, Math.floor((Date.now() - refTime) / (1000 * 60 * 60 * 24)));
};

/**
 * Match a party against date presets ('all', 'today', '7d', 'month', 'custom').
 */
export const matchesPartyDateFilter = (party, preset = 'all', startDate = '', endDate = '') => {
  if (!preset || preset === 'all') return true;
  if (preset === 'custom' && typeof party?.hasActivityInPeriod === 'boolean' && (startDate || endDate)) {
    return party.hasActivityInPeriod;
  }

  const now = new Date();
  let fromMs = null;
  let toMs = null;

  if (preset === 'today') {
    const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const e = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    fromMs = s.getTime();
    toMs = e.getTime();
  } else if (preset === '7d') {
    const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
    const e = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    fromMs = s.getTime();
    toMs = e.getTime();
  } else if (preset === 'month') {
    const s = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const e = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    fromMs = s.getTime();
    toMs = e.getTime();
  } else if (preset === 'custom') {
    if (startDate) {
      const s = new Date(startDate);
      if (!isNaN(s.getTime())) {
        s.setHours(0, 0, 0, 0);
        fromMs = s.getTime();
      }
    }
    if (endDate) {
      const e = new Date(endDate);
      if (!isNaN(e.getTime())) {
        e.setHours(23, 59, 59, 999);
        toMs = e.getTime();
      }
    }
    if (!fromMs && !toMs) return true;
  }

  const timestamps = [
    toValidMs(party?.lastActivityDate),
    toValidMs(party?.updatedAt),
    toValidMs(party?.updated_at),
    toValidMs(party?.openingBalanceDate),
    toValidMs(party?.createdAt),
    toValidMs(party?.created_at),
    toValidMs(party?.oldestActivityDate)
  ].filter(t => t > 0);

  if (timestamps.length === 0) return false;
  return timestamps.some(t => (!fromMs || t >= fromMs) && (!toMs || t <= toMs));
};

/**
 * Sort parties deterministically by Newer, Oldest, Highest Balance, Lowest Balance, or Name.
 */
export const sortPartiesByMode = (list, sortMode = 'newest') => {
  const arr = [...(list || [])];
  arr.sort((a, b) => {
    if (sortMode === 'oldest') {
      const ta = getPartyActivityTime(a, 'oldest');
      const tb = getPartyActivityTime(b, 'oldest');
      if (ta !== tb) {
        if (!ta) return 1;
        if (!tb) return -1;
        return ta - tb;
      }
    } else if (sortMode === 'highest_bal') {
      const diff = Math.abs(getPartyNetBalance(b)) - Math.abs(getPartyNetBalance(a));
      if (Math.abs(diff) > 0.01) return diff;
    } else if (sortMode === 'lowest_bal') {
      const diff = Math.abs(getPartyNetBalance(a)) - Math.abs(getPartyNetBalance(b));
      if (Math.abs(diff) > 0.01) return diff;
    } else if (sortMode === 'name_asc') {
      const nameA = String(a?.partyName || a?.name || '');
      const nameB = String(b?.partyName || b?.name || '');
      const cmp = nameA.localeCompare(nameB, 'hi', { sensitivity: 'base' });
      if (cmp !== 0) return cmp;
    } else {
      // 'newest' (default)
      const ta = getPartyActivityTime(a, 'newest');
      const tb = getPartyActivityTime(b, 'newest');
      if (ta !== tb) return tb - ta;
    }
    return String(a?.partyName || a?.name || '').localeCompare(String(b?.partyName || b?.name || ''), 'hi', { sensitivity: 'base' });
  });
  return arr;
};

/**
 * Group parties into Village/City summary buckets including party counts, balances,
 * min-max days old span, and New (<=30d) vs Old (>30d / 90+d) breakdown.
 */
export const buildCityWiseSummary = (list) => {
  const map = new Map();
  (list || []).forEach((p) => {
    const rawVillage = getPartyVillageLabel(p, 'अन्य / शहर दर्ज नहीं');
    const key = rawVillage.toLowerCase();
    if (!map.has(key)) {
      map.set(key, {
        village: rawVillage,
        totalParties: 0,
        dueParties: 0,
        payParties: 0,
        settledParties: 0,
        totalToCollect: 0,
        totalToPay: 0,
        netBalance: 0,
        minDaysOld: Infinity,
        maxDaysOld: 0,
        newBalance30d: 0,
        oldBalanceOver30d: 0,
        veryOldBalance90d: 0
      });
    }
    const row = map.get(key);
    const bal = getPartyNetBalance(p);
    const days = getPartyDaysOld(p);
    row.totalParties += 1;
    if (bal > 0.01) {
      row.dueParties += 1;
      row.totalToCollect += bal;
      if (days <= 30) row.newBalance30d += bal;
      else row.oldBalanceOver30d += bal;
      if (days >= 90) row.veryOldBalance90d += bal;
    } else if (bal < -0.01) {
      row.payParties += 1;
      row.totalToPay += Math.abs(bal);
    } else {
      row.settledParties += 1;
    }
    row.netBalance += bal;
    if (bal !== 0) {
      if (days < row.minDaysOld) row.minDaysOld = days;
      if (days > row.maxDaysOld) row.maxDaysOld = days;
    }
  });

  return Array.from(map.values())
    .map(r => ({
      ...r,
      minDaysOld: r.minDaysOld === Infinity ? 0 : r.minDaysOld
    }))
    .sort((a, b) => b.totalToCollect - a.totalToCollect || b.totalParties - a.totalParties);
};

/**
 * Export filtered parties list (Detailed or Only-Balance) + City-Wise Summary as Excel (.xlsx)
 * or open formatted Print/PDF sheet.
 */
export const exportPartiesListExcelOrPrint = ({
  parties = [],
  mode = 'detailed',
  title = 'पार्टी हिसाब सूची',
  villageLabel = 'सभी गाँव / शहर',
  dateLabel = 'सभी तारीख',
  sortLabel = 'लेटेस्ट पहले',
  shopName = 'गणेश हार्डवेयर (Ganesh Hardware)',
  action = 'excel'
}) => {
  const safeList = Array.isArray(parties) ? parties : [];
  const citySummary = buildCityWiseSummary(safeList);
  const totalCollect = safeList.filter(p => getPartyNetBalance(p) > 0.01).reduce((s, p) => s + getPartyNetBalance(p), 0);
  const totalPay = Math.abs(safeList.filter(p => getPartyNetBalance(p) < -0.01).reduce((s, p) => s + getPartyNetBalance(p), 0));
  const netSum = totalCollect - totalPay;

  if (action === 'print') {
    const win = window.open('', '_blank', 'width=960,height=720');
    if (!win) return;
    const isBalanceOnly = mode === 'balance';
    const rowsHtml = safeList.map((p, idx) => {
      const name = p.partyName || p.name || '-';
      const vil = getPartyVillageLabel(p, '-');
      const phone = p.phone || p.mobileNumber || '-';
      const addr = p.address || '-';
      const bal = getPartyNetBalance(p);
      const days = bal !== 0 ? getPartyDaysOld(p) : 0;
      const actDate = getPartyActivityTime(p, 'oldest') || getPartyActivityTime(p, 'newest');
      const dStr = actDate ? new Date(actDate).toLocaleDateString('hi-IN') : '-';
      const statusText = bal > 0.01 ? 'लेने हैं (Due)' : bal < -0.01 ? 'देने हैं (Pay)' : 'चुकता (₹0)';
      const balFmt = `${bal < 0 ? '-' : ''}₹${Math.abs(bal).toLocaleString('en-IN')}`;
      if (isBalanceOnly) {
        return `<tr>
          <td style="text-align:center">${idx + 1}</td>
          <td><b>${name}</b></td>
          <td>${vil}</td>
          <td>${phone}</td>
          <td style="text-align:center">${bal !== 0 ? `${days} दिन` : '-'}</td>
          <td style="text-align:right;font-weight:bold;color:${bal > 0 ? '#047857' : bal < 0 ? '#be123c' : '#475569'}">${balFmt}</td>
          <td>${statusText}</td>
        </tr>`;
      }
      return `<tr>
        <td style="text-align:center">${idx + 1}</td>
        <td><b>${name}</b></td>
        <td>${vil}</td>
        <td>${addr}</td>
        <td>${phone}</td>
        <td>${p.partyType || p.type || 'customer'}</td>
        <td style="text-align:center">${bal !== 0 ? `${days} दिन (${dStr})` : dStr}</td>
        <td style="text-align:right">₹${Number(p.openingBalance || 0).toLocaleString('en-IN')}</td>
        <td style="text-align:right">₹${Number(p.totalSales || p.periodSales || 0).toLocaleString('en-IN')}</td>
        <td style="text-align:right;font-weight:bold;color:${bal > 0 ? '#047857' : bal < 0 ? '#be123c' : '#475569'}">${balFmt}</td>
        <td>${statusText}</td>
      </tr>`;
    }).join('');

    const cityHtml = citySummary.map(c => `<tr>
      <td><b>${c.village}</b></td>
      <td style="text-align:center">${c.totalParties} (${c.dueParties} लेने / ${c.payParties} देने)</td>
      <td style="text-align:center">${c.minDaysOld} – ${c.maxDaysOld} दिन</td>
      <td style="text-align:right">₹${c.newBalance30d.toLocaleString('en-IN')}</td>
      <td style="text-align:right">₹${c.oldBalanceOver30d.toLocaleString('en-IN')}</td>
      <td style="text-align:right;color:#047857;font-weight:bold">₹${c.totalToCollect.toLocaleString('en-IN')}</td>
      <td style="text-align:right;color:#be123c;font-weight:bold">₹${c.totalToPay.toLocaleString('en-IN')}</td>
    </tr>`).join('');

    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
      <style>
        body{font-family:Arial,sans-serif;padding:18px;color:#0f172a;font-size:12px}
        h2{margin:0 0 4px}
        .meta{color:#475569;font-size:11px;margin-bottom:12px}
        .cards{display:flex;gap:12px;margin-bottom:14px;flex-wrap:wrap}
        .card{border:1px solid #cbd5e1;border-radius:8px;padding:8px 12px;min-width:140px}
        table{width:100%;border-collapse:collapse;margin-bottom:18px;font-size:11px}
        th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left}
        th{background:#f1f5f9;font-weight:bold}
        @media print{button{display:none}}
      </style></head><body>
      <h2>${shopName} — ${title} (${isBalanceOnly ? 'केवल बैलेंस सूची' : 'विस्तृत सूची'})</h2>
      <div class="meta">गाँव/शहर: <b>${villageLabel}</b> | तारीख: <b>${dateLabel}</b> | क्रम: <b>${sortLabel}</b> | कुल पार्टियां: <b>${safeList.length}</b></div>
      <div class="cards">
        <div class="card">कुल लेने हैं: <b style="color:#047857">₹${totalCollect.toLocaleString('en-IN')}</b></div>
        <div class="card">कुल देने हैं: <b style="color:#be123c">₹${totalPay.toLocaleString('en-IN')}</b></div>
        <div class="card">शुद्ध शेष: <b>₹${Math.abs(netSum).toLocaleString('en-IN')} ${netSum >= 0 ? '(लेने हैं)' : '(देने हैं)'}</b></div>
      </div>
      <table><thead><tr>${
        isBalanceOnly
          ? '<th>#</th><th>पार्टी नाम</th><th>गाँव / शहर</th><th>मोबाइल</th><th>पुराना दिन</th><th style="text-align:right">बकाया राशि (₹)</th><th>स्थिति</th>'
          : '<th>#</th><th>पार्टी नाम</th><th>गाँव / शहर</th><th>पूरा पता</th><th>मोबाइल</th><th>प्रकार</th><th>दिन / तारीख</th><th style="text-align:right">शुरुआती ₹</th><th style="text-align:right">कुल बिक्री ₹</th><th style="text-align:right">वर्तमान शेष ₹</th><th>स्थिति</th>'
      }</tr></thead><tbody>${rowsHtml}</tbody></table>
      <h3>🏘️ गाँव / शहर-वार सारांश (City-Wise Summary)</h3>
      <table><thead><tr><th>गाँव / शहर</th><th>कुल पार्टियां</th><th>पुराना रेंज (दिन)</th><th style="text-align:right">नया बकाया (≤30 दिन)</th><th style="text-align:right">पुराना बकाया (>30 दिन)</th><th style="text-align:right">कुल लेने हैं ₹</th><th style="text-align:right">कुल देने हैं ₹</th></tr></thead><tbody>${cityHtml}</tbody></table>
      <script>window.onload=function(){window.print();}</script>
      </body></html>`);
    win.document.close();
    return;
  }

  const isBalanceOnly = mode === 'balance';
  const headerRows = [
    [`${shopName} — ${title} (${isBalanceOnly ? 'केवल बैलेंस सूची' : 'विस्तृत सूची'})`],
    ['गाँव / शहर:', villageLabel, 'तारीख / अवधि:', dateLabel, 'क्रम:', sortLabel],
    ['कुल पार्टियां:', safeList.length, 'कुल लेने हैं (₹):', totalCollect, 'कुल देने हैं (₹):', totalPay],
    []
  ];

  const colHeaders = isBalanceOnly
    ? ['क्र.', 'पार्टी का नाम', 'गाँव / शहर', 'मोबाइल नंबर', 'कितने दिन पुराना', 'बकाया राशि (₹)', 'स्थिति']
    : ['क्र.', 'पार्टी का नाम', 'गाँव / शहर', 'पूरा पता', 'मोबाइल नंबर', 'प्रकार', 'दिन पुराना', 'तारीख', 'शुरुआती शेष (₹)', 'कुल बिक्री / अवधि बिल (₹)', 'वर्तमान शुद्ध बकाया (₹)', 'स्थिति'];

  const dataRows = safeList.map((p, idx) => {
    const bal = getPartyNetBalance(p);
    const days = bal !== 0 ? getPartyDaysOld(p) : 0;
    const actTime = getPartyActivityTime(p, 'oldest') || getPartyActivityTime(p, 'newest');
    const dateStr = actTime ? new Date(actTime).toLocaleDateString('en-IN') : '-';
    const statusText = bal > 0.01 ? 'लेने हैं' : bal < -0.01 ? 'देने हैं' : 'चुकता (₹0)';
    if (isBalanceOnly) {
      return [
        idx + 1,
        p.partyName || p.name || '-',
        getPartyVillageLabel(p, '-'),
        p.phone || p.mobileNumber || '-',
        days,
        bal,
        statusText
      ];
    }
    return [
      idx + 1,
      p.partyName || p.name || '-',
      getPartyVillageLabel(p, '-'),
      p.address || '-',
      p.phone || p.mobileNumber || '-',
      p.partyType || p.type || 'customer',
      days,
      dateStr,
      Number(p.openingBalance || 0),
      Number(p.periodSales ?? p.totalSales ?? 0),
      bal,
      statusText
    ];
  });

  const ws1 = XLSX.utils.aoa_to_sheet([...headerRows, colHeaders, ...dataRows]);
  ws1['!cols'] = isBalanceOnly
    ? [{ wch: 6 }, { wch: 28 }, { wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 14 }]
    : [{ wch: 6 }, { wch: 28 }, { wch: 18 }, { wch: 24 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 15 }, { wch: 18 }, { wch: 18 }, { wch: 14 }];

  const cityRows = [
    ['गाँव / शहर', 'कुल पार्टियां', 'लेने हैं (पार्टियां)', 'देने हैं (पार्टियां)', '₹0 चुकता', 'सबसे नया (दिन)', 'सबसे पुराना (दिन)', 'नया बकाया <=30 दिन (₹)', 'पुराना बकाया >30 दिन (₹)', 'बहुत पुराना 90+ दिन (₹)', 'कुल लेने हैं (₹)', 'कुल देने हैं (₹)', 'शुद्ध योग (₹)'],
    ...citySummary.map(c => [
      c.village,
      c.totalParties,
      c.dueParties,
      c.payParties,
      c.settledParties,
      c.minDaysOld,
      c.maxDaysOld,
      c.newBalance30d,
      c.oldBalanceOver30d,
      c.veryOldBalance90d,
      c.totalToCollect,
      c.totalToPay,
      c.netBalance
    ])
  ];
  const ws2 = XLSX.utils.aoa_to_sheet(cityRows);
  ws2['!cols'] = Array(13).fill({ wch: 18 });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, isBalanceOnly ? 'Only_Balance_List' : 'Detailed_Parties_List');
  XLSX.utils.book_append_sheet(wb, ws2, 'City_Village_Summary');
  const tag = isBalanceOnly ? 'Only_Balance' : 'Detailed_List';
  const vSlug = String(villageLabel || 'All').replace(/[^a-zA-Z0-9\u0900-\u097F_-]/g, '_').slice(0, 24);
  XLSX.writeFile(wb, `Parties_${tag}_${vSlug}_${new Date().toISOString().slice(0, 10)}.xlsx`);
};


/**
 * Group a sorted list of parties under their normalized Village/City headings,
 * computing total parties, collect/pay totals, and min-max aging span per village.
 */
export const buildVillageGroupedParties = (list = []) => {
  const map = new Map();
  (list || []).forEach((p) => {
    const rawVillage = getPartyVillageLabel(p, 'अन्य / शहर दर्ज नहीं');
    const key = rawVillage.toLowerCase();
    if (!map.has(key)) {
      map.set(key, {
        village: rawVillage,
        totalParties: 0,
        dueParties: 0,
        payParties: 0,
        settledParties: 0,
        totalToCollect: 0,
        totalToPay: 0,
        netBalance: 0,
        minDaysOld: Infinity,
        maxDaysOld: 0,
        parties: []
      });
    }
    const grp = map.get(key);
    const bal = getPartyNetBalance(p);
    const days = bal !== 0 ? getPartyDaysOld(p) : 0;
    grp.totalParties += 1;
    if (bal > 0.01) {
      grp.dueParties += 1;
      grp.totalToCollect += bal;
    } else if (bal < -0.01) {
      grp.payParties += 1;
      grp.totalToPay += Math.abs(bal);
    } else {
      grp.settledParties += 1;
    }
    grp.netBalance += bal;
    if (bal !== 0) {
      if (days < grp.minDaysOld) grp.minDaysOld = days;
      if (days > grp.maxDaysOld) grp.maxDaysOld = days;
    }
    grp.parties.push(p);
  });

  return Array.from(map.values())
    .map(g => ({ ...g, minDaysOld: g.minDaysOld === Infinity ? 0 : g.minDaysOld }))
    .sort((a, b) => b.totalToCollect - a.totalToCollect || b.totalParties - a.totalParties);
};

/**
 * Format or print Village-Grouped Party List (1 Village or All Villages;
 * Only Balance or Detailed mode). Returns shareable WhatsApp text when action === 'whatsapp'.
 */
export const exportVillageGroupedHtmlOrWhatsApp = ({
  groups = [],
  mode = 'balance',
  showDetailsInline = true,
  scopeLabel = 'सभी गाँव / शहर',
  shopName = 'गणेश हार्डवेयर (Ganesh Hardware)',
  action = 'print'
}) => {
  const safeGroups = Array.isArray(groups) ? groups : [];
  const isDetailed = mode === 'detailed' || showDetailsInline;
  const totalPartiesAll = safeGroups.reduce((s, g) => s + (g.totalParties || 0), 0);
  const totalCollectAll = safeGroups.reduce((s, g) => s + (g.totalToCollect || 0), 0);
  const totalPayAll = safeGroups.reduce((s, g) => s + (g.totalToPay || 0), 0);

  if (action === 'whatsapp') {
    let text = `🏢 *${shopName}*\n` +
      `🏘️ *गाँव-वार पार्टी हिसाब (${mode === 'detailed' ? 'विस्तृत / Detailed' : 'केवल बैलेंस'})*\n` +
      `📍 क्षेत्र: *${scopeLabel}* | 👥 पार्टियां: *${totalPartiesAll}*\n` +
      `🟢 कुल लेने हैं: *₹${Math.round(totalCollectAll).toLocaleString('en-IN')}*` +
      (totalPayAll > 0 ? ` | 🔴 देने हैं: *₹${Math.round(totalPayAll).toLocaleString('en-IN')}*` : '') +
      `\n📅 दिनांक: ${new Date().toLocaleDateString('hi-IN')}\n` +
      `━━━━━━━━━━━━━━━━━━━━━\n`;

    safeGroups.forEach((g) => {
      text += `\n🏘️ *${g.village}* (${g.totalParties} पार्टियां • लेने हैं: *₹${Math.round(g.totalToCollect).toLocaleString('en-IN')}*`;
      if (g.maxDaysOld > 0) text += ` • ⏳ ${g.minDaysOld}–${g.maxDaysOld} दिन`;
      text += `)\n`;
      g.parties.forEach((p, idx) => {
        const bal = getPartyNetBalance(p);
        const days = bal !== 0 ? getPartyDaysOld(p) : 0;
        const phone = p.mobileNumber || p.phone || '';
        const addr = p.address && String(p.address).trim().toLowerCase() !== 'local' && p.address !== g.village ? p.address : '';
        const balLabel = bal > 0.01
          ? `₹${Math.round(bal).toLocaleString('en-IN')} लेने`
          : bal < -0.01
            ? `₹${Math.round(Math.abs(bal)).toLocaleString('en-IN')} देने`
            : '₹0 चुकता';
        const ageStr = bal !== 0 ? (days > 0 ? ` (${days} दिन)` : ' (आज)') : '';
        text += `${idx + 1}. *${p.partyName || p.name || '-'}* — *${balLabel}*${ageStr}\n`;
        if (isDetailed) {
          const detParts = [
            phone ? `📞 ${phone}` : '',
            addr ? `📍 ${addr}` : '',
            p.notes ? `📝 ${p.notes}` : ''
          ].filter(Boolean);
          if (detParts.length > 0) text += `   _${detParts.join(' | ')}_\n`;
        }
      });
    });
    return text.trim();
  }

  const win = window.open('', '_blank', 'width=980,height=740');
  if (!win) return '';

  const sectionsHtml = safeGroups.map((g) => {
    const rowsHtml = g.parties.map((p, idx) => {
      const bal = getPartyNetBalance(p);
      const days = bal !== 0 ? getPartyDaysOld(p) : 0;
      const phone = p.mobileNumber || p.phone || '-';
      const addr = p.address && String(p.address).trim().toLowerCase() !== 'local' ? p.address : '-';
      const balColor = bal > 0.01 ? '#047857' : bal < -0.01 ? '#be123c' : '#475569';
      const statusTxt = bal > 0.01 ? 'लेने हैं' : bal < -0.01 ? 'देने हैं' : 'चुकता (₹0)';
      const detailsParts = [
        p.notes ? `नोट्स: ${p.notes}` : '',
        p.profession ? `काम: ${p.profession}` : '',
        p.openingBalanceDate ? `प्रारंभ: ${new Date(p.openingBalanceDate).toLocaleDateString('hi-IN')}` : ''
      ].filter(Boolean).join(' • ');

      return `<tr>
        <td style="text-align:center;width:34px;">${idx + 1}</td>
        <td>
          <b>${p.partyName || p.name || '-'}</b>
          ${isDetailed && detailsParts ? `<div style="font-size:10px;color:#475569;margin-top:2px;">${detailsParts}</div>` : ''}
        </td>
        ${isDetailed ? `<td>${phone}</td><td>${addr}</td>` : ''}
        <td style="text-align:center;">${bal !== 0 ? `${days} दिन` : '-'}</td>
        <td style="text-align:right;font-weight:bold;color:${balColor};">${bal < 0 ? '-' : ''}₹${Math.round(Math.abs(bal)).toLocaleString('en-IN')}</td>
        <td style="text-align:center;">${statusTxt}</td>
      </tr>`;
    }).join('');

    return `
      <div class="village-block">
        <div class="village-header">
          <span>🏘️ <b>${g.village}</b> (${g.totalParties} पार्टियां • ⏳ ${g.minDaysOld}–${g.maxDaysOld} दिन पुराना)</span>
          <span>लेने हैं: <b style="color:#047857;">₹${Math.round(g.totalToCollect).toLocaleString('en-IN')}</b>${g.totalToPay > 0 ? ` &nbsp;|&nbsp; देने हैं: <b style="color:#be123c;">₹${Math.round(g.totalToPay).toLocaleString('en-IN')}</b>` : ''}</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>पार्टी का नाम</th>
              ${isDetailed ? '<th>मोबाइल</th><th>पूरा पता / विवरण</th>' : ''}
              <th style="text-align:center;">कितना पुराना</th>
              <th style="text-align:right;">बकाया राशि (₹)</th>
              <th style="text-align:center;">स्थिति</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }).join('');

  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${scopeLabel} — गाँव-वार हिसाब</title>
    <style>
      body{font-family:Arial,sans-serif;padding:18px;color:#0f172a;font-size:12px}
      h2{margin:0 0 4px}
      .meta{color:#475569;font-size:11px;margin-bottom:12px}
      .summary{display:flex;gap:12px;margin-bottom:14px;flex-wrap:wrap}
      .pill{border:1px solid #cbd5e1;border-radius:8px;padding:6px 12px;background:#f8fafc}
      .village-block{margin-bottom:16px;break-inside:avoid-page}
      .village-header{background:#e0e7ff;color:#1e1b4b;padding:7px 10px;border:1px solid #c7d2fe;border-bottom:none;border-radius:6px 6px 0 0;display:flex;justify-content:space-between;font-size:12px}
      table{width:100%;border-collapse:collapse;font-size:11px}
      th,td{border:1px solid #cbd5e1;padding:5px 8px;text-align:left}
      th{background:#f1f5f9;font-weight:bold}
      @media print{body{padding:8px}}
    </style></head><body>
    <h2>${shopName} — गाँव-वार पार्टी सूची (${isDetailed ? 'विस्तृत / Detailed' : 'केवल बैलेंस'})</h2>
    <div class="meta">क्षेत्र: <b>${scopeLabel}</b> | कुल गाँव: <b>${safeGroups.length}</b> | कुल पार्टियां: <b>${totalPartiesAll}</b> | दिनांक: <b>${new Date().toLocaleDateString('hi-IN')}</b></div>
    <div class="summary">
      <div class="pill">कुल लेने हैं: <b style="color:#047857;">₹${Math.round(totalCollectAll).toLocaleString('en-IN')}</b></div>
      <div class="pill">कुल देने हैं: <b style="color:#be123c;">₹${Math.round(totalPayAll).toLocaleString('en-IN')}</b></div>
    </div>
    ${sectionsHtml}
    <script>window.onload=function(){setTimeout(function(){window.print();},250);}</script>
  </body></html>`);
  win.document.close();
  return 'printed';
};

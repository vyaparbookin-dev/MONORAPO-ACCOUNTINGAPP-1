/**
 * Bridge service from VyaparBook ERP to DealClose AI (Live Voice Dialer + Zero-Click Real-Time Auto-Sync).
 */

const getBridgeConfig = () => ({
  baseUrl: String(process.env.DEALCLOSE_API_URL || 'https://dealcloseai.in').replace(/\/+$/, ''),
  bridgeKey: String(process.env.DEALCLOSE_BRIDGE_SECRET || process.env.VYAPARBOOK_AI_API_KEY || 'vyaparbook-ai-secret-key-2026').trim()
});

export async function dispatchLiveCallToDealClose({
  phone,
  name = 'Customer',
  partyId = null,
  quotationId = null,
  quotationNumber = '',
  contactType = 'customer',
  dueAmount = 0,
  totalAmount = 0,
  demandDetails = '',
  customGoal = '',
  notes = '',
  mode = 'platform'
}) {
  const { baseUrl, bridgeKey } = getBridgeConfig();

  try {
    const response = await fetch(`${baseUrl}/api/vyaparbook/dispatch-call`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'x-api-key': bridgeKey
      },
      body: JSON.stringify({
        phone,
        name,
        partyId,
        quotationId,
        quotationNumber,
        contactType,
        dueAmount,
        totalAmount,
        demandDetails,
        customGoal,
        notes,
        mode
      }),
      signal: AbortSignal.timeout(25000)
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        dispatched: false,
        carrier: 'none',
        message: data?.message || `DealClose bridge HTTP ${response.status}`
      };
    }

    return {
      dispatched: Boolean(data?.dispatched),
      carrier: data?.carrier || 'none',
      callId: data?.callId || null,
      blockedByVyaparBook: Boolean(data?.blockedByVyaparBook),
      message: data?.message || ''
    };
  } catch (err) {
    return {
      dispatched: false,
      carrier: 'none',
      message: `DealClose AI se connect nahi ho paaya: ${err.message}`
    };
  }
}

/**
 * Low-level fire-and-forget sync push to DealClose AI (/api/vyaparbook/auto-sync-record).
 * Never throws or slows down VyaparBook HTTP responses.
 */
export function syncEventToDealClose(payload) {
  const { baseUrl, bridgeKey } = getBridgeConfig();
  return fetch(`${baseUrl}/api/vyaparbook/auto-sync-record`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'x-api-key': bridgeKey
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000)
  }).catch((err) => {
    console.warn('[DealClose Auto-Sync Warning]:', err.message);
  });
}

export function autoSyncPartyToDealClose(party, eventType = 'party_updated') {
  if (!party) return;
  const partyId = party._id ? String(party._id) : (party.id ? String(party.id) : '');
  const bal = Number(party.currentBalance ?? party.balance ?? 0) || 0;
  return syncEventToDealClose({
    eventType,
    partyId,
    name: party.name || 'Party',
    phone: party.mobileNumber || party.phone || party.alternatePhone || '',
    partyType: party.partyType || party.type || 'customer',
    contactType: party.contactCategory || party.partyType || 'customer',
    currentBalance: bal,
    dueAmount: bal,
    notes: party.notes || ''
  });
}

export function autoSyncBillToDealClose(bill, linkedParty = null, eventType = 'bill_created', quotationNumber = '') {
  if (!bill) return;
  const pMode = String(bill.paymentMode || '').toUpperCase();
  const isPaid = String(bill.paymentStatus || '').toLowerCase() === 'paid' && !['CREDIT', 'UDHAR'].includes(pMode);
  const partyBal = linkedParty
    ? (Number(linkedParty.currentBalance ?? linkedParty.balance ?? 0) || 0)
    : (isPaid ? 0 : Number(bill.finalAmount || bill.total || 0));

  const itemSummary = Array.isArray(bill.items)
    ? bill.items.slice(0, 8).map((i) => `${i.name || 'Item'} (${i.quantity || 1})`).join(', ')
    : '';

  return syncEventToDealClose({
    eventType,
    partyId: linkedParty?._id ? String(linkedParty._id) : (bill.partyId ? String(bill.partyId) : ''),
    name: linkedParty?.name || bill.customerName || 'Customer',
    phone: linkedParty?.mobileNumber || bill.customerMobile || bill.customerPhone || '',
    partyType: linkedParty?.partyType || 'customer',
    invoiceNumber: bill.billNumber || '',
    invoiceDate: bill.date ? new Date(bill.date).toISOString().split('T')[0] : '',
    quotationNumber: quotationNumber || '',
    paymentStatus: isPaid ? 'paid' : 'pending',
    currentBalance: partyBal,
    dueAmount: partyBal,
    totalAmount: Number(bill.finalAmount || bill.total || 0),
    demandDetails: itemSummary,
    notes: itemSummary ? `Bill #${bill.billNumber || ''}: ${itemSummary}` : ''
  });
}

export function autoSyncQuotationToDealClose(quotation, eventType = 'quotation_created') {
  if (!quotation) return;
  const itemSummary = Array.isArray(quotation.items)
    ? quotation.items.slice(0, 8).map((i) => `${i.name || 'Item'} (${i.quantity || 1})`).join(', ')
    : '';
  return syncEventToDealClose({
    eventType,
    partyId: quotation.partyId ? String(quotation.partyId) : '',
    quotationNumber: quotation.quotationNumber || '',
    name: quotation.customerName || 'Customer',
    phone: quotation.customerPhone || '',
    partyType: 'QuotationLead',
    contactType: 'quotation',
    totalAmount: Number(quotation.totalAmount || 0),
    demandDetails: itemSummary,
    notes: quotation.notes || `Quotation #${quotation.quotationNumber || ''}: ${itemSummary}`
  });
}

export function autoSyncPaymentToDealClose({ party, amountReceived = 0, billNumber = '', eventType = 'payment_received', notes = '' }) {
  if (!party) return;
  const remaining = Math.max(0, Number(party.currentBalance ?? party.balance ?? 0) || 0);
  return syncEventToDealClose({
    eventType,
    partyId: party._id ? String(party._id) : (party.id ? String(party.id) : ''),
    name: party.name || 'Party',
    phone: party.mobileNumber || party.phone || party.alternatePhone || '',
    partyType: party.partyType || party.type || 'customer',
    invoiceNumber: billNumber || '',
    amountReceived: Math.max(0, Number(amountReceived || 0) || 0),
    currentBalance: remaining,
    dueAmount: remaining,
    isSettled: remaining <= 0 || eventType === 'balance_cleared',
    notes: notes || ''
  });
}

export async function fetchAiCallReportFromDealClose(userEmail = '') {
  const { baseUrl, bridgeKey } = getBridgeConfig();
  try {
    const qs = userEmail ? `?userEmail=${encodeURIComponent(userEmail)}` : '';
    const response = await fetch(`${baseUrl}/api/vyaparbook/ai-call-report${qs}`, {
      method: 'GET',
      headers: {
        'Accept': 'application/json',
        'x-api-key': bridgeKey
      },
      signal: AbortSignal.timeout(15000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.success) {
      return { success: false, report: null, message: data?.message || `HTTP ${response.status}` };
    }
    return { success: true, report: data.report };
  } catch (err) {
    return { success: false, report: null, message: err.message };
  }
}

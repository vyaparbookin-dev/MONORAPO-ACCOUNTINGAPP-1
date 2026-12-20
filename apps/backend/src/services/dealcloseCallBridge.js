/**
 * Bridge service from VyaparBook ERP to DealClose AI Live Voice Dialer (Plivo + OpenAI Realtime / SIM Gateway).
 */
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
  const baseUrl = String(process.env.DEALCLOSE_API_URL || 'https://dealcloseai.in').replace(/\/+$/, '');
  const bridgeKey = String(process.env.DEALCLOSE_BRIDGE_SECRET || process.env.VYAPARBOOK_AI_API_KEY || 'vyaparbook-ai-secret-key-2026').trim();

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

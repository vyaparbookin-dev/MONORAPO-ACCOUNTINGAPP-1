/**
 * Deduplicates an array of expense records across local storage optimistic IDs
 * and authoritative server IDs (MongoDB ObjectId / Supabase UUID).
 */
import { toExpenseLocalDateKey, isPersonalGharKharchExpense } from "@repo/shared";

const normalizeTypeForFp = (item) => {
  if (isPersonalGharKharchExpense(item)) return "drawings";
  return "operating";
};

export function deduplicateExpenses(items = []) {
  if (!Array.isArray(items)) return [];

  const seenIds = new Set();
  const seenOfflineIds = new Set();
  const seenServerFingerprints = new Set();
  const seenItemsByFp = new Map();
  const result = [];

  // Sort so that real server records (ObjectId or UUID) come before temporary local ones (exp_ or temp_)
  const sorted = [...items].sort((a, b) => {
    const aId = String(a?._id || a?.id || '');
    const bId = String(b?._id || b?.id || '');
    const aIsTemp = aId.startsWith('exp_') || aId.startsWith('temp_') || aId.startsWith('mock_') || !aId;
    const bIsTemp = bId.startsWith('exp_') || bId.startsWith('temp_') || bId.startsWith('mock_') || !bId;
    if (aIsTemp && !bIsTemp) return 1;
    if (!aIsTemp && bIsTemp) return -1;
    return 0;
  });

  for (const item of sorted) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item._id || item.id || '').trim();
    const offlineId = String(item.offlineLocalId || '').trim();
    const isTemp = id.startsWith('exp_') || id.startsWith('temp_') || id.startsWith('mock_') || !id;

    const dateStr = toExpenseLocalDateKey(item.date || item.createdAt);
    const titleNorm = String(item.title || '').trim().toLowerCase();
    const amtNorm = Number(item.amount || 0).toFixed(2);
    const flowNorm = String(item.transactionFlow || 'given').toLowerCase();
    const typeNorm = normalizeTypeForFp(item);

    // Fingerprint represents business identity of the transaction
    const fp = [titleNorm, amtNorm, dateStr, flowNorm, typeNorm].join("|");

    // 1. If we have already seen this exact ID or linked offlineLocalId, skip
    if (id && (seenIds.has(id) || seenOfflineIds.has(id))) {
      continue;
    }
    if (offlineId && (seenIds.has(offlineId) || seenOfflineIds.has(offlineId))) {
      continue;
    }

    // 2. Always collapse an unedited optimistic/temp item (exp_/temp_) if its authoritative server record is already present
    if (isTemp && !item.hasLocalEdits && seenServerFingerprints.has(fp)) {
      continue;
    }

    // 3. Only collapse accidental double-submits (within 20s) for temporary/un-synced items (exp_/temp_);
    // NEVER drop two distinct real database records (!isTemp) with different server IDs.
    const existingList = seenItemsByFp.get(fp);
    if (isTemp && !item.hasLocalEdits && existingList && existingList.length > 0) {
      const timeA = new Date(item.createdAt || item.date || 0).getTime() || 0;
      const isAccidentalDup = existingList.some((existing) => {
        const timeB = new Date(existing.createdAt || existing.date || 0).getTime() || 0;
        return timeA > 0 && timeB > 0 && Math.abs(timeA - timeB) < 20000;
      });
      if (isAccidentalDup) {
        continue;
      }
    }

    if (id) seenIds.add(id);
    if (offlineId) seenOfflineIds.add(offlineId);
    if (!isTemp) seenServerFingerprints.add(fp);
    if (!existingList) {
      seenItemsByFp.set(fp, [item]);
    } else {
      existingList.push(item);
    }
    result.push(item);
  }

  // Return sorted by date/createdAt descending (newest first)
  return result.sort((a, b) => {
    const da = new Date(a?.date || a?.createdAt || 0).getTime() || 0;
    const db = new Date(b?.date || b?.createdAt || 0).getTime() || 0;
    return db - da;
  });
}

export default deduplicateExpenses;

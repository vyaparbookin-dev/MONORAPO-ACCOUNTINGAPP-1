/**
 * Sync Queue (Web/Desktop Version)
 * --------------------------------
 * This service queues up API requests made while the user is offline.
 * Once the connection is restored, it processes the queue.
 * This version uses localStorage for persistence in web/desktop environments.
 */
import api, { readLocalJson, writeLocalJson } from './api';

let isProcessing = false;

const isElectron = typeof window !== 'undefined' && !!window.electron;

const getQueue = async () => {
  try {
    if (isElectron && window.electron?.db?.getSyncQueue) {
      try {
        const ipcQueue = await window.electron.db.getSyncQueue();
        if (Array.isArray(ipcQueue) && ipcQueue.length > 0) return ipcQueue;
      } catch (ipcErr) {}
    }

    const queue = readLocalJson(['sync_queue', 'vb_offline_sync_queue'], []);
    return Array.isArray(queue) ? queue : [];
  } catch (e) {
    console.error("Failed to get sync queue", e);
    return [];
  }
};

const saveQueue = async (queue) => {
  const safeQueue = Array.isArray(queue) ? queue : [];
  try {
    // Always keep localStorage mirrored as resilient secondary backup
    writeLocalJson(['sync_queue', 'vb_offline_sync_queue'], safeQueue);
    if (isElectron && window.electron?.db?.saveSyncQueue) {
      try {
        await window.electron.db.saveSyncQueue(safeQueue);
      } catch (ipcErr) {}
    }
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('vb-sync-queue-changed', { detail: { count: safeQueue.length } }));
      } catch (evErr) {}
    }
  } catch (e) {
    console.error("Failed to save sync queue", e);
  }
};

const isOfflineOrNetworkError = (err) => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!err) return false;
  if (err.isNetworkFailure || err.isOfflineError) return true;
  if (!err.response && !err.status) return true;
  const code = String(err.code || '').toUpperCase();
  if (code === 'ERR_NETWORK' || code === 'ECONNABORTED' || code === 'ETIMEDOUT') return true;
  const msg = String(err.message || err.error || '').toLowerCase();
  return msg.includes('network error') || msg.includes('failed to fetch') || msg.includes('timeout') || msg.includes('err_internet_disconnected');
};

const getDeletedEntryIdsSet = () => {
  if (typeof localStorage === 'undefined') return new Set();
  try {
    const arr = JSON.parse(localStorage.getItem('vb_deleted_entry_ids') || '[]');
    if (Array.isArray(arr)) {
      return new Set(arr.map(x => String(x || '').trim().toLowerCase()).filter(Boolean));
    }
  } catch (e) {}
  return new Set();
};

const itemMatchesEntityId = (item, targetId, entity) => {
  if (!item || !targetId) return false;
  const tgt = String(targetId).trim();
  const itemEntity = String(item.entity || (item.type === 'CREATE_EXPENSE' ? 'expense' : '')).trim();
  if (entity && itemEntity && itemEntity !== entity) return false;
  return String(item.entityId || '') === tgt || String(item.localId || '') === tgt;
};

const pushToQueue = async (rawRequest) => {
  const request = {
    ...rawRequest,
    id: rawRequest.id || `sq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    queuedAt: rawRequest.queuedAt || new Date().toISOString()
  };
  let queue = await getQueue();

  // Handle DELETE cancelling any pending offline POST/PUT/PATCH for the same record
  if (request.method === 'DELETE' && request.entityId) {
    let hadPendingCreate = false;
    queue = queue.filter(item => {
      if (!itemMatchesEntityId(item, request.entityId, request.entity)) return true;
      const m = String(item.method || (String(item.type || '').startsWith('CREATE_') ? 'POST' : '')).toUpperCase();
      if (m === 'POST') hadPendingCreate = true;
      return false;
    });
    if (hadPendingCreate || isTempOfflineId(request.entityId)) {
      await saveQueue(queue);
      return { success: true, cancelledOfflineCreate: true, queued: false, queueLength: queue.length };
    }
  }

  // Only deduplicate when BOTH items carry an explicit non-empty entityId
  const existingIndex = (request.entityId && request.entity)
    ? queue.findIndex(item => itemMatchesEntityId(item, request.entityId, request.entity))
    : -1;

  if (existingIndex > -1) {
    const existing = queue[existingIndex];
    const existingMethod = String(existing.method || (String(existing.type || '').startsWith('CREATE_') ? 'POST' : '')).toUpperCase();
    if (existingMethod === 'POST' && request.method === 'DELETE') {
      queue.splice(existingIndex, 1);
    } else if (existingMethod === 'POST' && (request.method === 'PUT' || request.method === 'PATCH')) {
      // Keep original POST create URL while merging latest edited fields
      queue[existingIndex] = {
        ...existing,
        payload: { ...(existing.payload || {}), ...(request.data || request.payload || {}) },
        data: { ...(existing.data || {}), ...(request.data || {}) },
        queuedAt: request.queuedAt
      };
    } else if (request.method === existingMethod) {
      queue[existingIndex] = request;
    } else {
      queue.push(request);
    }
  } else {
    queue.push(request);
  }

  await saveQueue(queue);
  console.log(`Offline: Queued ${request.method || 'POST'} request for ${request.url}`);
  return { success: true, queued: true, queueLength: queue.length, item: request };
};

const enqueue = async (request) => {
  const isOnline = typeof navigator === 'undefined' || navigator.onLine;

  if (!isOnline || request?.forceQueue) {
    return pushToQueue(request);
  }

  try {
    return await api({ method: request.method, url: request.url, data: request.data });
  } catch (err) {
    if (isOfflineOrNetworkError(err)) {
      return pushToQueue(request);
    }
    throw err;
  }
};

const isTempOfflineId = (id) => {
  const s = String(id || '');
  return s.startsWith('pty_') || s.startsWith('temp_') || s.startsWith('party_') || s.startsWith('tx_') || s.startsWith('staff_') || s.startsWith('exp_') || s.startsWith('quot_') || s.startsWith('pur_') || s.startsWith('offline_');
};

const remapQueuedTempId = (queue, tempId, serverId) => {
  if (!tempId || !serverId || String(tempId) === String(serverId)) return;
  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (!item) continue;
    if (item.url && String(item.url).includes(tempId)) {
      item.url = String(item.url).replaceAll(tempId, serverId);
    }
    if (item.entityId && String(item.entityId) === String(tempId)) {
      item.entityId = serverId;
    }
    if (item.data && typeof item.data === 'object') {
      if (item.data.partyId && String(item.data.partyId) === String(tempId)) {
        item.data = { ...item.data, partyId: serverId };
      }
      if (item.data.customerId && String(item.data.customerId) === String(tempId)) {
        item.data = { ...item.data, customerId: serverId };
      }
      if (item.data.staffId && String(item.data.staffId) === String(tempId)) {
        item.data = { ...item.data, staffId: serverId };
      }
    }
  }
};

const processQueue = async () => {
  const isOnline = typeof navigator === 'undefined' || navigator.onLine;
  if (isProcessing || !isOnline) return { syncedCount: 0 };
  if (typeof window !== 'undefined' && window.__vbSyncQueueLock) return { syncedCount: 0 };
  isProcessing = true;
  if (typeof window !== 'undefined') window.__vbSyncQueueLock = true;

  let syncedCount = 0;
  let queue = await getQueue();
  if (queue.length === 0) {
    isProcessing = false;
    if (typeof window !== 'undefined') window.__vbSyncQueueLock = false;
    return { syncedCount: 0 };
  }

  console.log(`Connection restored. Processing ${queue.length} items from sync queue...`);

  const deferredCustomItems = [];
  // We process one-by-one to maintain order
  while (queue.length > 0) {
    const request = queue.shift();
    if (!request || !request.url) {
      // Custom-typed mobile offline queue item handled by MobileVyaparApp's own processor
      if (request && request.type) deferredCustomItems.push(request);
      await saveQueue([...deferredCustomItems, ...queue]);
      continue;
    }
    try {
      // Skip any queued create/update for an item that was deleted while offline
      const reqMethod = String(request.method || (String(request.type || '').startsWith('CREATE_') ? 'POST' : '')).toUpperCase();
      const reqTargetId = String(request.entityId || request.localId || '').trim().toLowerCase();
      if (reqMethod !== 'DELETE' && reqTargetId && getDeletedEntryIdsSet().has(reqTargetId)) {
        await saveQueue([...deferredCustomItems, ...queue]);
        continue;
      }

      // Avoid double-posting a payment/receipt if MobileVyaparApp already synced it via vb_local_party_txs
      if (request.entity === 'payment' && request.entityId && typeof localStorage !== 'undefined') {
        const localTxs = readLocalJson('vb_local_party_txs', []);
        if (Array.isArray(localTxs) && localTxs.some(t => t && String(t._id || t.id) === String(request.entityId) && t.isSynced === true)) {
          await saveQueue([...deferredCustomItems, ...queue]);
          continue;
        }
      }

      const rawReqData = request.data || request.payload;
      const reqData = (rawReqData && typeof rawReqData === 'object' && (request.entity === 'expense' || request.type === 'CREATE_EXPENSE' || String(request.url || '').includes('/expense')))
        ? { ...rawReqData, ...(request.localId || request.entityId ? { offlineLocalId: rawReqData.offlineLocalId || String(request.localId || request.entityId) } : {}) }
        : rawReqData;
      const res = await api({ method: request.method || 'POST', url: request.url, data: reqData });
      const createdEntity = res?.data?.party || res?.party || res?.data?.staff || res?.staff || res?.data?.expense || res?.expense || res?.data?.transaction || res?.transaction || res?.data || res;
      const serverId = createdEntity?._id || createdEntity?.id;
      const isExpenseReq = request.entity === 'expense' || request.type === 'CREATE_EXPENSE' || request.type === 'UPDATE_EXPENSE' || String(request.url || '').includes('/expense');
      if (isExpenseReq && serverId && reqMethod !== 'DELETE') {
        const freshDel = getDeletedEntryIdsSet();
        const srvKey = String(serverId).trim().toLowerCase();
        const locKey = String(request.entityId || request.localId || '').trim().toLowerCase();
        if ((srvKey && freshDel.has(srvKey)) || (locKey && freshDel.has(locKey))) {
          await api.delete(`/api/expenses/${serverId}`).catch(() => {});
          await saveQueue([...deferredCustomItems, ...queue]);
          continue;
        }
      }
      if (serverId && isExpenseReq) {
        if (typeof window !== 'undefined') {
          try {
            window.dispatchEvent(new CustomEvent('vb-expense-synced', { detail: { localId: request.entityId || request.localId || serverId, serverExpense: createdEntity } }));
          } catch (e) {}
        }
      }
      if (request.entityId && isTempOfflineId(request.entityId) && serverId) {
        remapQueuedTempId(queue, request.entityId, serverId);
        // Mirror tempId -> serverId & synced flag into vb_local_party_txs to keep mobile ledger & sync idempotent
        if (typeof localStorage !== 'undefined') {
          try {
            const localTxs = readLocalJson('vb_local_party_txs', []);
            if (Array.isArray(localTxs) && localTxs.length > 0) {
              let touched = false;
              const updatedTxs = localTxs.map(t => {
                if (!t) return t;
                if (request.entity === 'payment' && (String(t._id || t.id) === String(request.entityId))) {
                  touched = true;
                  return { ...t, _id: serverId, id: serverId, isSynced: true, isOfflineCreated: false };
                }
                if (request.entity === 'party' && String(t.partyId?._id || t.partyId?.id || t.partyId || '') === String(request.entityId)) {
                  touched = true;
                  return { ...t, partyId: serverId };
                }
                return t;
              });
              if (touched) writeLocalJson('vb_local_party_txs', updatedTxs);
            }
          } catch (txErr) {}
        }
      }
      syncedCount++;
      console.log(`Successfully synced: ${request.method} ${request.url}`);
      await saveQueue([...deferredCustomItems, ...queue]); // Save after each successful request
    } catch (error) {
      const status = Number(error?.status || error?.response?.status || 0);
      const isPermanentClientError = status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
      if (isPermanentClientError) {
        console.warn(`Dropping permanent ${status} sync item (${request.method} ${request.url}):`, error?.message || error?.error);
        await saveQueue([...deferredCustomItems, ...queue]);
        continue;
      }
      console.error(`Failed to sync: ${request.method} ${request.url}. Re-queuing.`, error);
      queue.unshift(request); // Add it back to the front
      await saveQueue([...deferredCustomItems, ...queue]);
      isProcessing = false;
      if (typeof window !== 'undefined') window.__vbSyncQueueLock = false;
      if (syncedCount > 0 && typeof window !== 'undefined') {
        try {
          window.dispatchEvent(new CustomEvent('vb-sync-complete', { detail: { syncedCount } }));
        } catch (e) {}
      }
      return { syncedCount }; // Stop processing on network/server failure to avoid data loss
    }
  }

  isProcessing = false;
  if (typeof window !== 'undefined') window.__vbSyncQueueLock = false;
  console.log("Sync queue processed.");
  if (syncedCount > 0 && typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('vb-sync-complete', { detail: { syncedCount } }));
    } catch (e) {}
  }
  return { syncedCount };
};

// Listen for online/offline status changes and run periodic background retry
if (typeof window !== 'undefined') {
  window.addEventListener('online', processQueue);
  setInterval(() => {
    if (typeof navigator === 'undefined' || navigator.onLine) {
      processQueue();
    }
  }, 30000);
}

// Initial check
if (typeof navigator !== 'undefined' && navigator.onLine) {
  setTimeout(processQueue, 2000); // Process queue shortly after app start if online
}

export const syncQueue = {
  enqueue,
  processQueue,
  getQueue,
};
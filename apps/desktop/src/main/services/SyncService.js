import { db } from '../database/db.js';
import axios from 'axios';

const CLOUD_BASE_URL = process.env.VITE_API_URL || process.env.API_BASE_URL || 'https://monorapo-accountingapp-1.onrender.com';

const api = axios.create({
  baseURL: CLOUD_BASE_URL,
  timeout: 15000,
});

export const startSyncService = () => {
  console.log('🚀 Desktop Background Sync Service Started ->', CLOUD_BASE_URL);
  setInterval(runSync, 30 * 1000);
  setTimeout(runSync, 5000);
};

const runSync = async () => {
  try {
    if (!db) return;

    // Check if auth context exists in local SQLite settings before pushing unauthenticated records
    let authHeaders = {};
    try {
      const tokenRow = db.prepare("SELECT value FROM settings WHERE key = 'auth_token'").get();
      const coRow = db.prepare("SELECT value FROM settings WHERE key = 'active_company_id'").get();
      if (!tokenRow?.value) return; // Renderer syncQueue handles active authenticated sessions
      authHeaders = {
        Authorization: `Bearer ${tokenRow.value}`,
        ...(coRow?.value ? { 'x-company-id': coRow.value } : {})
      };
    } catch (e) {
      return;
    }

    const unsyncedCustomers = db.prepare('SELECT * FROM customers WHERE is_synced = 0 AND is_deleted = 0').all();
    for (const customer of unsyncedCustomers) {
      try {
        const response = await api.post('/api/party', {
          name: customer.name,
          mobileNumber: customer.phone || '',
          billingAddress: customer.address || '',
          gstNumber: customer.gstin || '',
          partyType: customer.party_type || 'customer',
          openingBalance: Number(customer.balance || 0)
        }, { headers: authHeaders });

        if (response.status >= 200 && response.status < 300) {
          db.prepare('UPDATE customers SET is_synced = 1 WHERE uuid = ?').run(customer.uuid);
        }
      } catch (apiError) {
        console.warn(`⚠️ Background sync paused for ${customer.name}:`, apiError?.message);
      }
    }
  } catch (error) {
    console.error('❌ Background Sync Service Notice:', error?.message || error);
  }
};

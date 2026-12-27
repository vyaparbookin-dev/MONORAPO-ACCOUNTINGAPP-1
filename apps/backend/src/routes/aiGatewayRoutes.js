// apps/backend/src/routes/aiGatewayRoutes.js

import express from 'express';
import {
  searchProductByName,
  getProductStock,
  getCustomerHistoryByPhone,
  checkCallEligibility,
  getDebtorCallingQueue,
  getCrmLeadsCallingQueue,
  logAICallResult,
  getContactsDirectory,
  createTradeContact,
  createQuotationForAI
} from '../controllers/aiGatewayController.js';
import { protectAIGateway } from '../middleware/authmiddleware.js';

const router = express.Router();

// Protected with internal API token / API key
router.use(protectAIGateway);

// 🔍 1. Product & Stock Lookup
router.get('/products/search', searchProductByName);
router.get('/products/stock', getProductStock);

// 📞 2. AI Calling Agent: Live Balance, Eligibility Check & Queue
router.get('/customer/balance', checkCallEligibility);
router.get('/customer/call-eligibility', checkCallEligibility);
router.get('/calling/debtor-queue', getDebtorCallingQueue);
router.get('/calling/leads-queue', getCrmLeadsCallingQueue);
router.get('/calling/crm-queue', getCrmLeadsCallingQueue);
router.post('/calling/call-log', logAICallResult);

// 📇 3. Unified All-in-One Contacts & Calling Directory (Customers, Debtors, Suppliers, Tradesmen)
router.get('/contacts', getContactsDirectory);
router.get('/contacts/directory', getContactsDirectory);
router.post('/contacts/create', createTradeContact);

// 📜 4. Customer History & Quotation
router.get('/customers/history', getCustomerHistoryByPhone);
router.post('/quotations/create', createQuotationForAI);

export default router;

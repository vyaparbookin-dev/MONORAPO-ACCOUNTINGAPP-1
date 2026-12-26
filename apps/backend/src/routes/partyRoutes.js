import express from "express";
import {
  createParty,
  bulkCreateParties,
  bulkTagTradeContacts,
  aiCallPartyCommand,
  getAiCallDailyReport,
  listParties,
  getPartyById,
  updateParty,
  deleteParty,
  getPartyStatement,
  getPublicPartyStatement,
  getPartyQuickSummary,
  attachPartyTransactionImage,
  deletePartyTransaction,
  updatePartyTransaction,
  clearPartyBalance,
  syncPartyBalance,
  setPartyOpeningBalance,
  triggerPartyAiCall
} from "../controllers/partyController.js";
import { protect, requireCompany } from "../middleware/authmiddleware.js";

const router = express.Router();

// 🌐 PUBLIC ROUTE: Customer Statement & Instant UPI Payment (No login required)
router.get("/public/:partyId/statement", getPublicPartyStatement);

// 🚀 SAAS LOCK
router.use(protect);
router.use(requireCompany);

router.post("/bulk-create", bulkCreateParties);
router.post("/bulk-trade-tag", bulkTagTradeContacts);
router.post("/ai-call-command", aiCallPartyCommand);
router.get("/ai-call-report", getAiCallDailyReport);
router.post("/", createParty);
router.get("/", listParties);
router.post("/attach-image", attachPartyTransactionImage);
router.delete("/transaction/:id", deletePartyTransaction);
router.put("/transaction/:id", updatePartyTransaction);
router.post("/:id/opening-balance", setPartyOpeningBalance);
router.put("/:id/opening-balance", setPartyOpeningBalance);
router.post("/:id/ai-call", triggerPartyAiCall);
router.post("/:id/clear-balance", clearPartyBalance);
router.post("/:id/sync-balance", syncPartyBalance);
router.get("/:id/quick-summary", getPartyQuickSummary);
router.get("/:id/statement", getPartyStatement);
router.get("/:id", getPartyById);
router.put("/:id", updateParty);
router.delete("/:id", deleteParty);


export default router;

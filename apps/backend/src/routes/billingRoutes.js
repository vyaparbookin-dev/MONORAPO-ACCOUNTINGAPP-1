import express from "express";
import { 
  createBill, 
  listBills, 
  getBillById, 
  updateBill, 
  deleteBill, 
  parseBillImage, 
  createNonGstBill, 
  addDispatchRecord, 
  importBills, 
  downloadBillPDF, 
  exportBillsCSV,
  verifyUdharOtp,
  resendUdharOtp,
  bypassUdharOtp,
  linkItemAlias,
  getPublicBillApproval,
  acceptPublicBillApproval,
  getBillApprovalStatus
} from "../controllers/billingController.js";
import { protect, requireCompany } from "../middleware/authmiddleware.js";
import { validateRequest } from "../middleware/validateData.js";
import { createBillSchema } from "../utils/validators.js";
import { createReturn } from "../controllers/returnController.js";

const router = express.Router();

// 🌐 PUBLIC ROUTES: Customer Magic Link Udhar Approval (No merchant login required)
router.get("/public/approval/:token", getPublicBillApproval);
router.post("/public/approval/:token", acceptPublicBillApproval);

// 🚀 SAAS LOCK
router.use(protect);
router.use(requireCompany);

router.route("/").post(validateRequest(createBillSchema), createBill).get(listBills);
router.post("/create", validateRequest(createBillSchema), createBill);
router.post("/return", createReturn);

// 🛡️ LEGAL UDHAR OTP & HANDOVER ROUTES
router.get("/:id/approval-status", getBillApprovalStatus);
router.post("/:id/verify-udhar-otp", verifyUdharOtp);
router.post("/:id/resend-udhar-otp", resendUdharOtp);
router.post("/:id/bypass-udhar-otp", bypassUdharOtp);

// GET /api/billing/export/csv - Download all bills as CSV
router.get("/export/csv", exportBillsCSV);

router.route("/:id").get(getBillById).put(updateBill).delete(deleteBill);

// GET /api/billing/pdf/:id - Download bill as PDF
router.get("/pdf/:id", downloadBillPDF);

// POST /api/billing/parse-image - accepts JSON { image: base64 }
router.post("/parse-image", parseBillImage);
router.post("/link-item-alias", linkItemAlias);
router.post("/nongst", createNonGstBill);
router.post("/dispatch", addDispatchRecord);
router.post("/import", importBills); // Note: Should handle multipart/form-data via multer if needed

export default router;
import express from "express";
import {
  createProgram,
  listPrograms,
  updateProgram,
  deleteProgram,
  getCustomerStampStatus,
  awardStamp,
  redeemReward,
  listCustomerStampCards,
  publicRegisterWalkinStamp,
  publicGetCompanyStampPass
} from "../controllers/stampController.js";
import { protect, requireCompany } from "../../../middleware/authmiddleware.js";

const router = express.Router();

// 🌐 Public Walk-in QR Registration & Digital Pass View (Standalone VyaparBook)
router.post("/public/register/:companyId", publicRegisterWalkinStamp);
router.get("/public/pass/:companyId/:phone", publicGetCompanyStampPass);

router.use(protect);
router.use(requireCompany);

// Program CRUD
router.route("/programs")
  .post(createProgram)
  .get(listPrograms);

router.route("/programs/:id")
  .put(updateProgram)
  .delete(deleteProgram);

// Customer Stamps & Rewards
router.get("/customer-status", getCustomerStampStatus);
router.post("/award-stamp", awardStamp);
router.post("/redeem-reward", redeemReward);
router.get("/customer-cards", listCustomerStampCards);

export default router;

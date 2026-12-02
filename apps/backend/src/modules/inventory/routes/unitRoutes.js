import express from "express";
import { getUnits, createUnit, updateUnit, deleteUnit } from "../controllers/unitController.js";
import { protect, requireCompany } from "../../../middleware/authmiddleware.js";

const router = express.Router();

router.route("/")
  .get(protect, requireCompany, getUnits)
  .post(protect, requireCompany, createUnit);

router.route("/:id")
  .put(protect, requireCompany, updateUnit)
  .delete(protect, requireCompany, deleteUnit);

export default router;

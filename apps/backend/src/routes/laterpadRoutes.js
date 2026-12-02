import express from "express";
import { addLaterpad, listLaterpads, deleteLaterpad } from "../controllers/laterpadController.js";
import { protect } from "../middleware/authmiddleware.js";
const router = express.Router();

router.route("/").post(protect, addLaterpad).get(protect, listLaterpads);
router.route("/:id").delete(protect, deleteLaterpad);

export default router;
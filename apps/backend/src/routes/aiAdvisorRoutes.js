import express from "express";
import { askAiAdvisor, getAiUsageStats, parseVoiceWithAI } from "../controllers/aiAdvisorController.js";
import { protect } from "../middleware/authmiddleware.js";

const router = express.Router();

router.use(protect);

router.post("/ask", askAiAdvisor);
router.post("/voice-parse", parseVoiceWithAI);
router.get("/usage-stats", getAiUsageStats);

export default router;

import express from "express";
import { 
  register, 
  login, 
  magicLogin,
  quickResetPassword, 
  verifyOtp, 
  forgotPassword, 
  resetPassword, 
  googleAuth, 
  changePassword,
  getMyProfile,
  updateMyProfile
} from "../controllers/authController.js";
import { protect } from "../middleware/authmiddleware.js";
const router = express.Router();

router.post("/register", register);
router.post("/login", login);
router.post("/magic-login", magicLogin);
router.post("/quick-reset-password", quickResetPassword);
router.post("/verify-otp", verifyOtp);
router.post("/forgot-password", forgotPassword);
router.post("/reset-password", resetPassword);
router.post("/change-password", protect, changePassword);
router.get("/profile", protect, getMyProfile);
router.put("/profile", protect, updateMyProfile);
router.post("/link-email", protect, updateMyProfile);
router.post("/google", googleAuth);

export default router;

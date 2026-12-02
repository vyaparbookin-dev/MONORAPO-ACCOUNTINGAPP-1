import express from "express";
import {
  getHalls,
  createHall,
  getBookings,
  checkSlotAvailability,
  createBooking,
  updateBooking,
  getCalendarMatrix,
  generateKitchenIndent,
  lookupCustomerHistory,
  savePlateAudit,
  recordEventExpense,
  cancelBookingWithRefund,
  getInquiries,
  createInquiry,
  updateInquiry,
  reconcileLeftoverMaterial,
  updateHotelRoomAllotment,
  updateDepartmentalManagers,
  updateEventItinerary,
  getCelebrationReminders,
  updateCelebrationFollowup
} from "../controllers/banquetController.js";

import { protect, requireCompany } from "../../../middleware/authmiddleware.js";

const router = express.Router();

router.use(protect);
router.use(requireCompany);

// Hall registry routes
router.get("/halls", getHalls);
router.post("/halls", createHall);

// Booking & Slot Locking routes
router.get("/bookings", getBookings);
router.post("/bookings", createBooking);
router.put("/bookings/:id", updateBooking);
router.get("/check-slot", checkSlotAvailability);
router.get("/calendar", getCalendarMatrix);

// Kitchen Raw Material Indent
router.post("/bookings/:bookingId/kitchen-indent", generateKitchenIndent);

// Customer Diner & Banquet History Lookup
router.get("/customer-history", lookupCustomerHistory);

// Plate Audit & Host Sign-Off
router.post("/bookings/:bookingId/plate-audit", savePlateAudit);

// Event Dedicated Expenses (Groceries, Gas Cylinders, External Freelancers)
router.post("/bookings/:bookingId/record-expense", recordEventExpense);

// Leftover Raw Material Reconciliation (Return to Vendor or Transfer to Restaurant Central Kitchen)
router.post("/bookings/:bookingId/leftover-reconciliation", reconcileLeftoverMaterial);

// Hotel Room Blocks & PMS Allotment
router.post("/bookings/:bookingId/room-blocks", updateHotelRoomAllotment);

// Departmental Managers & SPOC Matrix
router.post("/bookings/:bookingId/managers-matrix", updateDepartmentalManagers);

// Multi-day Event Itinerary Rundown
router.post("/bookings/:bookingId/itinerary", updateEventItinerary);

// Cancellation & Refund
router.post("/bookings/:bookingId/cancel", cancelBookingWithRefund);

// Celebration CRM Reminders (30 & 15 Days Before Annual Events)
router.get("/celebration-reminders", getCelebrationReminders);
router.put("/celebration-reminders/:id", updateCelebrationFollowup);

// Inquiry & Leads CRM
router.get("/inquiries", getInquiries);
router.post("/inquiries", createInquiry);
router.put("/inquiries/:id", updateInquiry);

export default router;


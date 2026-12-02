import BanquetHall from "../models/banquetHall.js";
import BanquetBooking from "../models/banquetBooking.js";
import BanquetInquiry from "../models/banquetInquiry.js";
import Bill from "../../../model/bill.js";
import Expense from "../../../model/expenses.js";
import { syncExpenseToSupabase, awaitDualWrite } from "../../../services/supabaseSyncService.js";

// 1. GET ALL HALLS (Auto-seed per company if empty)
export const getHalls = async (req, res) => {
  try {
    let halls = await BanquetHall.find({ companyId: req.companyId, isActive: true }).sort({ capacitySeated: -1 });

    if (!halls || halls.length === 0) {
      const defaultHalls = [
        {
          companyId: req.companyId,
          name: "Grand Royal Ballroom (सेंट्रल AC)",
          code: "HALL-ROYAL",
          venueType: "hall",
          capacitySeated: 200,
          capacityFloating: 350,
          baseRent: 15000,
          minPaxGuaranteed: 75,
          freeHallMinPax: 75,
          lowPaxHallRent: 12000,
          amenities: ["Central AC", "Bridal Green Room", "Crystal Stage Lighting", "Surround Sound DJ", "Generator Backup", "Valet Parking"]
        },
        {
          companyId: req.companyId,
          name: "Crystal Celebration Lounge (पार्टी हॉल)",
          code: "HALL-CRYSTAL",
          venueType: "hall",
          capacitySeated: 80,
          capacityFloating: 140,
          baseRent: 8000,
          minPaxGuaranteed: 40,
          freeHallMinPax: 50,
          lowPaxHallRent: 7000,
          amenities: ["AC", "Lounge Sofas", "Mood Lighting", "Sound System", "Dedicated Washrooms"]
        },
        {
          companyId: req.companyId,
          name: "Emerald Green Party Lawn (खुला लॉन)",
          code: "LAWN-EMERALD",
          venueType: "lawn",
          capacitySeated: 300,
          capacityFloating: 600,
          baseRent: 20000,
          minPaxGuaranteed: 100,
          freeHallMinPax: 120,
          lowPaxHallRent: 15000,
          amenities: ["Open Air Theme", "Live Tandoor & Chaat Pavilion", "Stage Setup", "Gazebo Seating", "High-Power Flood Lights"]
        }
      ];

      halls = await BanquetHall.insertMany(defaultHalls);
    }

    res.json({ success: true, halls });
  } catch (error) {
    console.error("Error fetching banquet halls:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// 2. CREATE HALL
export const createHall = async (req, res) => {
  try {
    const hall = new BanquetHall({ ...req.body, companyId: req.companyId });
    await hall.save();
    res.status(201).json({ success: true, hall });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// 3. GET BOOKINGS WITH FILTERS
export const getBookings = async (req, res) => {
  try {
    const { startDate, endDate, status, hallId } = req.query;
    const filter = { companyId: req.companyId };

    if (status) filter.status = status;
    if (hallId) filter.hallId = hallId;

    if (startDate && endDate) {
      filter.eventDate = { $gte: startDate, $lte: endDate };
    } else if (startDate) {
      filter.eventDate = { $gte: startDate };
    }

    const bookings = await BanquetBooking.find(filter).sort({ eventDate: 1, timeSlot: 1 });
    res.json({ success: true, bookings });
  } catch (error) {
    console.error("Error fetching banquet bookings:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// 4. CHECK SLOT AVAILABILITY (Prevent Double Booking)
export const checkSlotAvailability = async (req, res) => {
  try {
    const { eventDate, timeSlot, hallId } = req.query;

    if (!eventDate || !timeSlot || !hallId) {
      return res.status(400).json({ success: false, message: "Date, slot and hallId required" });
    }

    // A slot is locked if an active booking exists for the same hall on that date
    // Note: 'full_day' locks both morning and evening slots!
    const conflictQuery = {
      companyId: req.companyId,
      hallId,
      eventDate,
      status: { $in: ["confirmed", "ongoing", "inquiry"] },
      $or: [
        { timeSlot },
        { timeSlot: "full_day" },
        ...(timeSlot === "full_day" ? [{ timeSlot: "morning" }, { timeSlot: "evening" }] : [])
      ]
    };

    const existingBooking = await BanquetBooking.findOne(conflictQuery);

    if (existingBooking) {
      return res.json({
        available: false,
        lockedBy: {
          bookingNo: existingBooking.bookingNo,
          customerName: existingBooking.customerName,
          customerMobile: existingBooking.customerMobile,
          eventName: existingBooking.eventName,
          timeSlot: existingBooking.timeSlot,
          status: existingBooking.status
        }
      });
    }

    res.json({ available: true });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// 5. CREATE BANQUET BOOKING
export const createBooking = async (req, res) => {
  try {
    const data = req.body;

    // Strict slot lock verification (per company)
    const conflictQuery = {
      companyId: req.companyId,
      hallId: data.hallId,
      eventDate: data.eventDate,
      status: { $in: ["confirmed", "ongoing"] },
      $or: [
        { timeSlot: data.timeSlot },
        { timeSlot: "full_day" },
        ...(data.timeSlot === "full_day" ? [{ timeSlot: "morning" }, { timeSlot: "evening" }] : [])
      ]
    };

    const existing = await BanquetBooking.findOne(conflictQuery);
    if (existing) {
      return res.status(400).json({
        success: false,
        message: `यह स्लॉट पहले से ही '${existing.customerName}' (${existing.bookingNo}) के लिए लॉक है! कृपया दूसरा हॉल या तारीख चुनें।`
      });
    }

    // Auto-generate unique booking number (per company, collision-safe timestamp suffix if needed)
    const count = await BanquetBooking.countDocuments({ companyId: req.companyId });
    const dateStr = data.eventDate.replace(/-/g, "").slice(2);
    const bookingNo = `BKT-${dateStr}-${(count + 1).toString().padStart(3, "0")}-${Math.floor(10 + Math.random() * 89)}`;

    // Calculate smart financials
    const pax = Number(data.minGuaranteedPax) || 50;
    const plateRate = Number(data.finalRatePerPlate) || Number(data.baseRatePerPlate) || 500;
    const foodCostTotal = pax * plateRate;

    // Minimum plate vs hall rent rule
    let calculatedHallRent = Number(data.hallRent) || 0;
    const freePaxThreshold = Number(data.freeHallMinPax) || 75;
    if (pax >= freePaxThreshold) {
      calculatedHallRent = 0; // Free hall rent!
    }

    // Addons calculation
    const addonsTotal = (data.addons || []).reduce((sum, a) => sum + (a.isIncluded ? Number(a.price || 0) : 0), 0);
    const totalEst = foodCostTotal + calculatedHallRent + addonsTotal;
    const advPaid = Number(data.advancePaid) || 0;
    const balDue = Math.max(0, totalEst - advPaid);

    const booking = new BanquetBooking({
      ...data,
      companyId: req.companyId,
      bookingNo,
      celebrantName: data.celebrantName || data.customerName,
      celebrantMobile: data.celebrantMobile || data.customerMobile,
      celebrantDobOrAnniversary: data.celebrantDobOrAnniversary || data.eventDate,
      bookerName: data.isBookerDifferentFromCelebrant ? (data.bookerName || data.customerName) : data.customerName,
      bookerMobile: data.isBookerDifferentFromCelebrant ? (data.bookerMobile || data.customerMobile) : data.customerMobile,
      bookerRelation: data.isBookerDifferentFromCelebrant ? (data.bookerRelation || "रिश्तेदार") : "स्वयं (Self)",
      hallRent: calculatedHallRent,
      totalEstimatedAmount: totalEst,
      balanceDue: balDue,
      paymentStatus: advPaid >= totalEst ? "fully_settled" : advPaid > 0 ? "advance_paid" : "unpaid",
      status: data.status || "confirmed"
    });

    await booking.save();

    res.status(201).json({
      success: true,
      message: `बैंक्वेट बुकिंग '${bookingNo}' सफलतापूर्वक लॉक व दर्ज हो गई!`,
      booking
    });
  } catch (error) {
    console.error("Error creating banquet booking:", error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// 6. UPDATE BOOKING OR RECORD SETTLEMENT
export const updateBooking = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await BanquetBooking.findOne({ _id: id, companyId: req.companyId });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Booking not found" });
    }

    const updates = { ...req.body };

    // Recalculate balances preserving existing totalEstimatedAmount / finalSettlementAmount
    if (updates.advancePaid !== undefined || updates.totalEstimatedAmount !== undefined || updates.finalSettlementAmount !== undefined) {
      const tot = Number(
        updates.finalSettlementAmount ??
        updates.totalEstimatedAmount ??
        existing.finalSettlementAmount ??
        existing.totalEstimatedAmount ??
        0
      );
      const adv = Number(updates.advancePaid ?? existing.advancePaid ?? 0);
      updates.balanceDue = Math.max(0, tot - adv);
      updates.paymentStatus = adv >= tot && tot > 0 ? "fully_settled" : adv > 0 ? "advance_paid" : "unpaid";
    }

    updates.updatedAt = new Date();

    const booking = await BanquetBooking.findOneAndUpdate(
      { _id: id, companyId: req.companyId },
      updates,
      { new: true }
    );

    res.json({ success: true, booking });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// 7. GET MONTHLY CALENDAR MATRIX
export const getCalendarMatrix = async (req, res) => {
  try {
    const { month, year } = req.query;
    const curYear = Number(year) || new Date().getFullYear();
    const curMonth = Number(month) || (new Date().getMonth() + 1);

    const monthStr = curMonth.toString().padStart(2, "0");
    const startPattern = `${curYear}-${monthStr}-01`;
    const endPattern = `${curYear}-${monthStr}-31`;

    const bookings = await BanquetBooking.find({
      companyId: req.companyId,
      eventDate: { $gte: startPattern, $lte: endPattern },
      status: { $ne: "cancelled" }
    });

    const halls = await BanquetHall.find({ companyId: req.companyId, isActive: true });

    res.json({
      success: true,
      year: curYear,
      month: curMonth,
      halls,
      bookings
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// 8. GENERATE KITCHEN INDENT (Central Kitchen Grocery Requisition)
export const generateKitchenIndent = async (req, res) => {
  try {
    const { bookingId } = req.params;
    const booking = await BanquetBooking.findOne({ _id: bookingId, companyId: req.companyId });

    if (!booking) {
      return res.status(404).json({ success: false, message: "Booking not found" });
    }

    const pax = Number(booking.minGuaranteedPax) || 50;

    // Standard Catering Recipe Estimator per 100 pax
    const indentItems = [
      { rawMaterialName: "ताजा पनीर (Fresh Dairy Paneer)", estimatedQty: Math.round(pax * 0.12), unit: "kg", costAllocated: Math.round(pax * 0.12 * 360) },
      { rawMaterialName: "बासमती बिरयानी चावल (Basmati Rice)", estimatedQty: Math.round(pax * 0.08), unit: "kg", costAllocated: Math.round(pax * 0.08 * 95) },
      { rawMaterialName: "शुद्ध देसी घी व बटर (Pure Ghee & Butter)", estimatedQty: Math.round(pax * 0.04), unit: "kg", costAllocated: Math.round(pax * 0.04 * 550) },
      { rawMaterialName: "मैदा व गेहूं आटा (Flour for Naan/Roti)", estimatedQty: Math.round(pax * 0.10), unit: "kg", costAllocated: Math.round(pax * 0.10 * 38) },
      { rawMaterialName: "काली दाल व राजमा (Dal Makhani Raw)", estimatedQty: Math.round(pax * 0.05), unit: "kg", costAllocated: Math.round(pax * 0.05 * 140) },
      { rawMaterialName: "ताजी हरी सब्जियां व सलाद (Veggies & Salad)", estimatedQty: Math.round(pax * 0.15), unit: "kg", costAllocated: Math.round(pax * 0.15 * 50) },
      { rawMaterialName: "कमर्शियल रसोई गैस सिलेंडर (LPG Cylinders)", estimatedQty: pax >= 150 ? 2 : 1, unit: "Cylinder", costAllocated: (pax >= 150 ? 2 : 1) * 1850 }
    ];

    booking.kitchenIndent = indentItems;
    booking.kitchenSyncMode = "shared_restaurant";
    await booking.save();

    res.json({
      success: true,
      message: "केंद्रीय रसोई मांग-पत्र (Kitchen Indent) सफलतापूर्वक जनरेट हो गया!",
      indent: indentItems,
      totalEstimatedRawCost: indentItems.reduce((s, i) => s + i.costAllocated, 0)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// 9. LOOKUP CUSTOMER HISTORY (Restaurant Diner + Banquet Repeat Host)
export const lookupCustomerHistory = async (req, res) => {
  try {
    const { mobile } = req.query;
    if (!mobile || mobile.trim().length < 6) {
      return res.status(400).json({ success: false, message: "वैध मोबाइल नंबर आवश्यक है।" });
    }

    const cleanMobile = mobile.trim();

    // 1. Restaurant Diner History
    const bills = await Bill.find({ companyId: req.companyId, customerMobile: cleanMobile, isDeleted: { $ne: true } });
    const dinerVisitsCount = bills.length;
    const dinerTotalSpend = bills.reduce((s, b) => s + (Number(b.finalAmount) || 0), 0);

    // Calculate favorite dish
    const dishMap = {};
    bills.forEach(b => {
      (b.items || []).forEach(item => {
        if (item && item.name) {
          dishMap[item.name] = (dishMap[item.name] || 0) + (Number(item.quantity) || 1);
        }
      });
    });
    const sortedDishes = Object.entries(dishMap).sort((a, b) => b[1] - a[1]);
    const favoriteDish = sortedDishes.length > 0 ? sortedDishes[0][0] : null;

    // 2. Previous Banquet Bookings
    const pastBookings = await BanquetBooking.find({ companyId: req.companyId, customerMobile: cleanMobile }).sort({ eventDate: -1 });

    res.json({
      success: true,
      mobile: cleanMobile,
      isRepeatDiner: dinerVisitsCount > 0,
      dinerVisitsCount,
      dinerTotalSpend,
      favoriteDish,
      isRepeatBanquetHost: pastBookings.length > 0,
      previousBanquetsCount: pastBookings.length,
      previousBanquets: pastBookings.map(b => ({
        bookingNo: b.bookingNo,
        eventName: b.eventName,
        eventDate: b.eventDate,
        pax: b.minGuaranteedPax,
        hallName: b.hallName,
        totalAmount: b.totalEstimatedAmount,
        status: b.status
      }))
    });
  } catch (error) {
    console.error("Error looking up customer history:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// 10. SAVE PHYSICAL PLATE COUNT AUDIT & HOST SIGN-OFF
export const savePlateAudit = async (req, res) => {
  try {
    const { bookingId } = req.params;
    const {
      actualPlatesCounted,
      verifiedByHostName,
      verifiedByHostPhone,
      hostRelation,
      hostSignatureNotes,
      isSigned
    } = req.body;

    const booking = await BanquetBooking.findOne({ _id: bookingId, companyId: req.companyId });
    if (!booking) {
      return res.status(404).json({ success: false, message: "बुकिंग नहीं मिली।" });
    }

    const agreed = Number(booking.minGuaranteedPax) || 50;
    const counted = Number(actualPlatesCounted) || agreed;
    const extra = Math.max(0, counted - agreed);
    const extraRate = Number(booking.finalRatePerPlate) || Number(booking.baseRatePerPlate) || 600;
    const extraCost = extra * extraRate;

    booking.actualCountedPax = counted;
    booking.plateAudit = {
      agreedPlates: agreed,
      actualPlatesCounted: counted,
      extraPlatesUsed: extra,
      extraPlateRate: extraRate,
      extraPlatesTotalCost: extraCost,
      verifiedByHostName: verifiedByHostName || booking.customerName,
      verifiedByHostPhone: verifiedByHostPhone || booking.customerMobile,
      hostRelation: hostRelation || "Host",
      hostSignatureNotes: hostSignatureNotes || "Buffet plate count verified by host.",
      auditTimestamp: new Date(),
      isSigned: Boolean(isSigned)
    };

    // Update final settlement
    booking.finalSettlementAmount = (Number(booking.totalEstimatedAmount) || 0) + extraCost;
    booking.balanceDue = Math.max(0, booking.finalSettlementAmount - (Number(booking.advancePaid) || 0));

    await booking.save();

    res.json({
      success: true,
      message: "प्लेट गिनती सत्यापन व होस्ट साइन-ऑफ सफलतापूर्वक सुरक्षित हो गया!",
      booking
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// 11. RECORD EVENT EXPENSE (Dedicated Groceries, Cylinders, External Labor + Sync to Main Expenses & DayBook)
export const recordEventExpense = async (req, res) => {
  try {
    const { bookingId } = req.params;
    const { expenseType, data } = req.body; // expenseType: 'grocery' | 'gas' | 'external_staff'

    const booking = await BanquetBooking.findOne({ _id: bookingId, companyId: req.companyId });
    if (!booking) {
      return res.status(404).json({ success: false, message: "बुकिंग नहीं मिली।" });
    }

    let expenseTitle = "";
    let expenseCategory = "Banquet Event";
    let expenseAmount = 0;

    if (expenseType === "grocery") {
      expenseAmount = Number(data.cost) || 0;
      expenseTitle = `Banquet किराना (${booking.bookingNo}): ${data.itemName || 'Grocery'}`;
      expenseCategory = "Banquet Kitchen Material";
      booking.eventGroceryExpenses.push({
        itemName: data.itemName,
        qty: Number(data.qty) || 1,
        unit: data.unit || "kg",
        cost: expenseAmount,
        vendorName: data.vendorName || "Local Mandi Vendor",
        billNo: data.billNo || `MANDI-${Date.now().toString().slice(-4)}`,
        isDirectExpense: Boolean(data.isDirectExpense !== false),
        isSharedKitchenStock: Boolean(data.isSharedKitchenStock),
        date: new Date()
      });
    } else if (expenseType === "gas") {
      const count = Number(data.cylinderCount) || 1;
      const rate = Number(data.ratePerCylinder) || 1850;
      expenseAmount = count * rate;
      expenseTitle = `Banquet LPG गैस (${booking.bookingNo}): ${count} सिलेंडर`;
      expenseCategory = "Gas & Fuel";
      booking.gasCylinderUsage.push({
        cylinderCount: count,
        ratePerCylinder: rate,
        totalCost: expenseAmount,
        supplierName: data.supplierName || "Commercial Gas Agency",
        date: new Date()
      });
    } else if (expenseType === "external_staff") {
      const staffCount = Number(data.staffCount) || 1;
      const wagePerPerson = Number(data.wagePerPerson) || 600;
      expenseAmount = staffCount * wagePerPerson;
      expenseTitle = `Banquet स्टाफ/हलवाई (${booking.bookingNo}): ${data.role || 'Waiter'} x${staffCount}`;
      expenseCategory = "Staff Wages";
      booking.staffingRoster.externalStaff.push({
        role: data.role || "Waiter",
        vendorOrAgency: data.vendorOrAgency || "Catering Labor Union",
        staffCount,
        wagePerPerson,
        totalWage: expenseAmount,
        isPaid: Boolean(data.isPaid)
      });
    }

    await booking.save();

    if (expenseAmount > 0) {
      const exp = await Expense.create({
        companyId: req.companyId,
        title: expenseTitle,
        amount: expenseAmount,
        category: expenseCategory,
        expenseType: "operating",
        paymentMethod: "cash",
        date: new Date(),
        description: `Banquet Booking ${booking.bookingNo} (${booking.customerName})`
      }).catch(() => null);
      if (exp) awaitDualWrite(syncExpenseToSupabase(exp), "banquetEventExpense").catch(() => {});
    }

    res.json({
      success: true,
      message: "इवेंट खर्च सफलतापूर्वक लेजर व DayBook में दर्ज हो गया!",
      booking
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// 12. CANCEL BOOKING WITH REFUND SLAB
export const cancelBookingWithRefund = async (req, res) => {
  try {
    const { bookingId } = req.params;
    const { cancellationReason } = req.body;

    const booking = await BanquetBooking.findOne({ _id: bookingId, companyId: req.companyId });
    if (!booking) {
      return res.status(404).json({ success: false, message: "बुकिंग नहीं मिली।" });
    }

    const eventDate = new Date(booking.eventDate);
    const today = new Date();
    const diffTime = eventDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    const advance = Number(booking.advancePaid) || 0;
    let refundPercent = 0;

    if (diffDays >= 30) {
      refundPercent = booking.cancellationPolicy?.noticeDays30PlusRefundPercent ?? 90;
    } else if (diffDays >= 15) {
      refundPercent = booking.cancellationPolicy?.noticeDays15To30RefundPercent ?? 50;
    } else {
      refundPercent = booking.cancellationPolicy?.noticeDaysBelow15RefundPercent ?? 0;
    }

    const refundAmount = Math.round((advance * refundPercent) / 100);
    const deductionAmount = advance - refundAmount;

    booking.status = "cancelled";
    booking.cancellationPolicy = {
      ...booking.cancellationPolicy,
      isCancelled: true,
      cancellationDate: new Date(),
      refundAmount,
      deductionAmount,
      cancellationReason: cancellationReason || "Host requested cancellation."
    };

    await booking.save();

    res.json({
      success: true,
      message: `बुकिंग निरस्त कर दी गई। नियम अनुसार ${diffDays} दिन पूर्व सूचना पर ${refundPercent}% रिफंड (₹${refundAmount}) बनेगा और ₹${deductionAmount} टोकन कटौती रहेगी।`,
      refundAmount,
      deductionAmount,
      refundPercent,
      diffDays,
      booking
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// 13. INQUIRY / CRM ENDPOINTS
export const getInquiries = async (req, res) => {
  try {
    const inquiries = await BanquetInquiry.find({ companyId: req.companyId }).sort({ createdAt: -1 });
    res.json({ success: true, inquiries });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const createInquiry = async (req, res) => {
  try {
    const count = await BanquetInquiry.countDocuments({ companyId: req.companyId });
    const inquiryNo = `INQ-${new Date().getFullYear()}-${(count + 1).toString().padStart(4, "0")}-${Math.floor(10 + Math.random() * 89)}`;

    const inquiry = new BanquetInquiry({
      inquiryNo,
      ...req.body,
      companyId: req.companyId
    });

    await inquiry.save();
    res.status(201).json({ success: true, inquiry });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

export const updateInquiry = async (req, res) => {
  try {
    const { id } = req.params;
    const updated = await BanquetInquiry.findOneAndUpdate(
      { _id: id, companyId: req.companyId },
      req.body,
      { new: true }
    );
    res.json({ success: true, inquiry: updated });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// 14. LEFTOVER RAW MATERIAL RECONCILIATION & RETURN/TRANSFER
export const reconcileLeftoverMaterial = async (req, res) => {
  try {
    const { bookingId } = req.params;
    const { reconciledBy, items, notes } = req.body;

    const booking = await BanquetBooking.findOne({ _id: bookingId, companyId: req.companyId });
    if (!booking) {
      return res.status(404).json({ success: false, message: "बुकिंग नहीं मिली।" });
    }

    let totalCredit = 0;
    const mappedItems = (items || []).map((it) => {
      const lineVal = Math.round((Number(it.quantity) || 0) * (Number(it.unitRate) || 0));
      totalCredit += lineVal;
      return {
        itemName: it.itemName,
        category: it.category || "GROCERY",
        leftoverQty: Number(it.leftoverQty ?? it.quantity) || 0,
        quantity: Number(it.quantity ?? it.leftoverQty) || 0,
        unit: it.unit || "kg",
        unitRate: Number(it.unitRate) || 0,
        totalCreditValue: lineVal,
        disposition: it.disposition || (it.destination === "RETURNED_TO_VENDOR" ? "returned_to_vendor" : "transferred_to_restaurant"),
        destination: it.destination || "RESTAURANT_KITCHEN",
        recipientOrVendor: it.recipientOrVendor || it.vendorName || it.receivedBy || "",
        vendorName: it.vendorName || "",
        receivedBy: it.receivedBy || ""
      };
    });

    booking.leftoverReconciliation = {
      isReconciled: true,
      reconciledAt: new Date(),
      reconciledBy: reconciledBy || "स्टोर कीपर / शेफ",
      items: mappedItems,
      totalCreditValue: totalCredit,
      notes: notes || "इवेंट उपरांत बचे माल का सत्यापन व रेस्टोरेंट किचन / वेंडर रिटर्न क्रेडिट"
    };

    await booking.save();

    res.json({
      success: true,
      message: `बचे हुए सामान का समायोजन (Reconciliation) सफल रहा। कुल ₹${totalCredit} का क्रेडिट दर्ज किया गया।`,
      reconciliation: booking.leftoverReconciliation,
      booking
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// 15. HOTEL ROOM ALLOTMENTS & PMS
export const updateHotelRoomAllotment = async (req, res) => {
  try {
    const { bookingId } = req.params;
    const { hotelRoomBlocks } = req.body;

    const booking = await BanquetBooking.findOne({ _id: bookingId, companyId: req.companyId });
    if (!booking) {
      return res.status(404).json({ success: false, message: "बुकिंग नहीं मिली।" });
    }

    booking.hotelRoomBlocks = hotelRoomBlocks || [];
    await booking.save();

    res.json({
      success: true,
      message: `होटल रूम्स व PMS आवंटन सफलतापूर्वक अपडेट कर दिया गया। कुल ${booking.hotelRoomBlocks.length} कमरे आवंटित।`,
      hotelRoomBlocks: booking.hotelRoomBlocks,
      booking
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// 16. DEPARTMENTAL MANAGERS & SPOC DIRECTORY
export const updateDepartmentalManagers = async (req, res) => {
  try {
    const { bookingId } = req.params;
    const { departmentalManagers } = req.body;

    const booking = await BanquetBooking.findOne({ _id: bookingId, companyId: req.companyId });
    if (!booking) {
      return res.status(404).json({ success: false, message: "बुकिंग नहीं मिली।" });
    }

    booking.departmentalManagers = departmentalManagers || [];
    await booking.save();

    res.json({
      success: true,
      message: `डिपार्टमेंटल SPOC और मैनेजर डायरेक्टरी सुरक्षित की गई।`,
      departmentalManagers: booking.departmentalManagers,
      booking
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// 17. MULTI-DAY EVENT ITINERARY RUNDOWN
export const updateEventItinerary = async (req, res) => {
  try {
    const { bookingId } = req.params;
    const { eventItineraryRundown } = req.body;

    const booking = await BanquetBooking.findOne({ _id: bookingId, companyId: req.companyId });
    if (!booking) {
      return res.status(404).json({ success: false, message: "बुकिंग नहीं मिली।" });
    }

    booking.eventItineraryRundown = eventItineraryRundown || [];
    await booking.save();

    res.json({
      success: true,
      message: `इवेंट रनडाउन व मल्टी-डे कार्यक्रम शेड्यूल अपडेट किया गया।`,
      eventItineraryRundown: booking.eventItineraryRundown,
      booking
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// 18. CELEBRATION CRM REMINDERS (30 & 15 DAYS BEFORE ANNUAL EVENTS)
export const getCelebrationReminders = async (req, res) => {
  try {
    const bookings = await BanquetBooking.find({
      companyId: req.companyId,
      status: { $ne: "cancelled" },
      annualReminderEnabled: { $ne: false }
    }).lean();

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const currentYear = today.getFullYear();

    const reminders = [];

    for (const b of bookings) {
      const rawDateStr = b.celebrantDobOrAnniversary || b.eventDate;
      if (!rawDateStr) continue;

      const parts = rawDateStr.split("-");
      if (parts.length < 3) continue;

      const month = parseInt(parts[1], 10) - 1; // 0-indexed
      const day = parseInt(parts[2], 10);

      // Check upcoming celebration date in current year or next year
      let nextCelebration = new Date(currentYear, month, day);
      if (nextCelebration < today) {
        nextCelebration = new Date(currentYear + 1, month, day);
      }

      const diffMs = nextCelebration.getTime() - today.getTime();
      const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));

      // Staff follow-up window (events coming up in next 45 days)
      if (diffDays <= 45) {
        let reminderStage = "upcoming";
        if (diffDays <= 7) {
          reminderStage = "urgent_today_or_week";
        } else if (diffDays <= 15) {
          reminderStage = "15_days_alert";
        } else if (diffDays <= 30) {
          reminderStage = "30_days_alert";
        }

        reminders.push({
          bookingId: b._id,
          bookingNo: b.bookingNo,
          hallName: b.hallName,
          eventName: b.eventName,
          eventType: b.eventType || "birthday",
          eventDateOriginal: b.eventDate,
          nextCelebrationDate: nextCelebration.toISOString().split("T")[0],
          daysRemaining: diffDays,
          reminderStage,
          // Direct Celebrant contact details (whose celebration it is)
          celebrantName: b.celebrantName || b.customerName,
          celebrantMobile: b.celebrantMobile || b.customerMobile,
          // Booker / Relative contact details
          isBookerDifferent: !!b.isBookerDifferentFromCelebrant,
          bookerName: b.isBookerDifferentFromCelebrant ? b.bookerName : b.customerName,
          bookerMobile: b.isBookerDifferentFromCelebrant ? b.bookerMobile : b.customerMobile,
          bookerRelation: b.bookerRelation || (b.isBookerDifferentFromCelebrant ? "रिश्तेदार" : "स्वयं"),
          // Followup CRM state
          followupStatus: b.followupStatus || "pending",
          followupNotes: b.followupNotes || "",
          lastFollowupDate: b.lastFollowupDate,
          totalAmount: b.totalEstimatedAmount,
          pax: b.minGuaranteedPax
        });
      }
    }

    // Sort by daysRemaining ascending (nearest first)
    reminders.sort((a, b) => a.daysRemaining - b.daysRemaining);

    res.json({
      success: true,
      count: reminders.length,
      reminders
    });
  } catch (error) {
    console.error("Error fetching celebration reminders:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// 19. UPDATE CELEBRATION FOLLOWUP STATUS & NOTES
export const updateCelebrationFollowup = async (req, res) => {
  try {
    const { id } = req.params;
    const { followupStatus, followupNotes } = req.body;

    const booking = await BanquetBooking.findOneAndUpdate(
      { _id: id, companyId: req.companyId },
      {
        followupStatus,
        followupNotes,
        lastFollowupDate: new Date()
      },
      { new: true }
    );

    if (!booking) {
      return res.status(404).json({ success: false, message: "बुकिंग नहीं मिली।" });
    }

    res.json({
      success: true,
      message: "फॉलो-अप स्थिति सफलतापूर्वक सुरक्षित की गई!",
      booking
    });
  } catch (error) {
    console.error("Error updating celebration followup:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};




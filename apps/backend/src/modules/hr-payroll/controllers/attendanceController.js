import mongoose from "mongoose";
import Attendance from "../models/attendance.js";
import Staff from "../models/staff.js";
import { mongoIdToUuid } from "../../../services/supabaseSyncService.js";

const resolveStaffForCompany = async (companyId, staffId) => {
  if (!staffId || !companyId) return null;
  if (mongoose.Types.ObjectId.isValid(String(staffId))) {
    return Staff.findOne({ _id: staffId, companyId });
  }
  const allStaff = await Staff.find({ companyId }).select("_id").lean();
  const matched = allStaff.find((s) => mongoIdToUuid(s._id) === String(staffId));
  return matched ? Staff.findById(matched._id) : null;
};

export const markAttendance = async (req, res) => {
  try {
    const { staffId, date, status, checkInTime, checkOutTime, hoursWorked, notes } = req.body;

    if (!staffId || !date || !status) {
      return res.status(400).json({ success: false, error: "Staff ID, Date, and Status are required" });
    }

    // Check if staff belongs to the requested company (supports Mongo ObjectId or Supabase UUID)
    const staff = await resolveStaffForCompany(req.companyId, staffId);
    if (!staff) return res.status(404).json({ success: false, error: "Staff not found" });

    // Parse date range cleanly so records saved with UTC/IST timestamps never duplicate
    const dateStr = String(date).slice(0, 10);
    const dayStart = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? new Date(`${dateStr}T00:00:00.000+05:30`) : new Date(date);
    const dayEnd = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? new Date(`${dateStr}T23:59:59.999+05:30`) : new Date(dayStart.getTime() + 86399999);

    let attendance = await Attendance.findOne({
      staffId: staff._id,
      date: { $gte: dayStart, $lte: dayEnd },
    });

    if (attendance) {
      // Update existing
      attendance.status = status;
      attendance.checkInTime = checkInTime;
      attendance.checkOutTime = checkOutTime;
      attendance.hoursWorked = hoursWorked;
      attendance.notes = notes;
      if (!attendance.companyId) attendance.companyId = req.companyId;
      await attendance.save();
    } else {
      // Create new
      attendance = new Attendance({
        staffId: staff._id,
        companyId: req.companyId,
        date: /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? new Date(`${dateStr}T06:30:00.000Z`) : new Date(date),
        status,
        checkInTime,
        checkOutTime,
        hoursWorked,
        notes,
      });
      await attendance.save();
    }

    res.status(201).json({ success: true, attendance, message: "Attendance marked successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getAttendance = async (req, res) => {
  try {
    const { staffId, startDate, endDate } = req.query;

    const filter = {};
    if (startDate || endDate) {
      filter.date = {};
      if (startDate) filter.date.$gte = new Date(startDate);
      if (endDate) filter.date.$lte = new Date(endDate);
    }

    // Resolve company staff safely (supports Mongo ObjectId and Supabase UUID)
    let companyStaffIds = [];
    if (mongoose.Types.ObjectId.isValid(String(req.companyId))) {
      const staffDocs = await Staff.find({ companyId: req.companyId }).select('_id').lean();
      companyStaffIds = staffDocs.map(s => s._id);
    } else {
      const targetCoUuid = mongoIdToUuid(String(req.companyId));
      const allStaff = await Staff.find({}).select('_id companyId').lean();
      companyStaffIds = allStaff
        .filter(s => String(s.companyId) === String(req.companyId) || mongoIdToUuid(s.companyId) === targetCoUuid)
        .map(s => s._id);
    }

    if (staffId) {
      const resolved = await resolveStaffForCompany(req.companyId, staffId);
      if (!resolved) {
        return res.json({ success: true, attendance: [] });
      }
      filter.staffId = resolved._id;
    } else {
      filter.staffId = { $in: companyStaffIds };
    }

    const attendance = await Attendance.find(filter)
      .populate("staffId", "name position department")
      .sort({ date: -1 });

    res.json({ success: true, attendance });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getMonthlyReport = async (req, res) => {
  try {
    const { month, year } = req.query;
    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0);

    const report = await Attendance.aggregate([
      { $match: { date: { $gte: startDate, $lte: endDate } } },
      { $lookup: { from: "staffs", localField: "staffId", foreignField: "_id", as: "staff" } },
      { $unwind: "$staff" },
      // Security: Only match staff belonging to the logged-in company
      { $match: { "staff.companyId": mongoose.Types.ObjectId.isValid(req.companyId) ? { $in: [req.companyId, new mongoose.Types.ObjectId(req.companyId)] } : req.companyId } },
      {
        $group: {
          _id: "$staffId",
          totalPresent: { $sum: { $cond: [{ $eq: ["$status", "present"] }, 1, 0] } },
          totalAbsent: { $sum: { $cond: [{ $eq: ["$status", "absent"] }, 1, 0] } },
          totalLeave: { $sum: { $cond: [{ $eq: ["$status", "leave"] }, 1, 0] } },
          totalHalfDay: { $sum: { $cond: [{ $eq: ["$status", "half-day"] }, 1, 0] } },
          totalHoursWorked: { $sum: "$hoursWorked" },
          staff: { $first: "$staff" }
        },
      },
    ]);

    res.json({ success: true, report, month, year });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

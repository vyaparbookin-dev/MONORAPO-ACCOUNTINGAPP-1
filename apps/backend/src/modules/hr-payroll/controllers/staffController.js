import mongoose from "mongoose";
import Expense from "../../../model/expenses.js";
import BankAccount from "../../../model/bankAccount.js";
import Staff from "../models/staff.js";
import StaffTransaction from "../models/StaffTransaction.js";
import Attendance from "../models/attendance.js";
import User from "../../../model/user.js";
import bcryptjs from "bcryptjs";
import { syncStaffToSupabase, syncStaffDeleteToSupabase, syncAttendanceToSupabase, syncStaffTxToSupabase, syncExpenseToSupabase, syncBankAccountToSupabase, mongoIdToUuid, awaitDualWrite } from "../../../services/supabaseSyncService.js";
import { getStaffFromSupabase, getStaffByIdFromSupabase, getStaffTransactionsFromSupabase } from "../../../services/supabaseReadService.js";

async function resolveCompanyStaffDocs(companyId) {
  if (!companyId) return [];
  const coStr = String(companyId).trim();
  const isCoObjectId = mongoose.Types.ObjectId.isValid(coStr);
  if (isCoObjectId) {
    return Staff.find({ companyId: coStr, isActive: { $ne: false } }).sort({ name: 1 });
  }
  const targetCoUuid = mongoIdToUuid(coStr);
  const allActive = await Staff.find({ isActive: { $ne: false } }).sort({ name: 1 });
  return allActive.filter((s) => {
    const cid = String(s.companyId || '').trim();
    return cid === coStr || (cid && mongoIdToUuid(cid) === targetCoUuid);
  });
}

async function resolveStaffForCompany(companyId, staffId) {
  if (!companyId || !staffId) return null;
  const coStr = String(companyId).trim();
  const stStr = String(staffId).trim();
  const isCoObjectId = mongoose.Types.ObjectId.isValid(coStr);
  const isStObjectId = mongoose.Types.ObjectId.isValid(stStr);

  if (isCoObjectId && isStObjectId) {
    const exact = await Staff.findOne({ _id: stStr, companyId: coStr });
    if (exact) return exact;
  }

  if (isCoObjectId) {
    const all = await Staff.find({ companyId: coStr }).select("_id").lean();
    const matched = all.find((s) => String(s._id) === stStr || mongoIdToUuid(s._id) === stStr);
    return matched ? Staff.findById(matched._id) : null;
  }

  // UUID / non-ObjectId companyId: avoid Mongoose CastError on companyId filter
  const targetCoUuid = mongoIdToUuid(coStr);
  const candidates = isStObjectId
    ? await Staff.find({ _id: stStr }).select("_id companyId").lean()
    : await Staff.find({}).select("_id companyId").lean();
  const matched = candidates.find((s) => {
    const coMatches = String(s.companyId) === coStr || mongoIdToUuid(s.companyId) === targetCoUuid;
    const idMatches = String(s._id) === stStr || mongoIdToUuid(s._id) === stStr;
    return coMatches && idMatches;
  });
  return matched ? Staff.findById(matched._id) : null;
}

async function deductBankForStaffExpense(companyId, paymentMode, amount, title, staffId, linkedExpense) {
  const pm = String(paymentMode || "cash").toLowerCase();
  if (!["online", "upi", "bank", "cheque", "card"].includes(pm) || !(Number(amount) > 0)) return;
  let bank = null;
  if (pm === "upi") {
    bank = await BankAccount.findOne({ companyId, isDefaultUPI: true, isDeleted: { $ne: true } })
      || await BankAccount.findOne({ companyId, upiId: { $exists: true, $ne: "" }, isDeleted: { $ne: true } });
  }
  if (!bank) {
    bank = await BankAccount.findOne({ companyId, accountType: "CURRENT", isDeleted: { $ne: true } })
      || await BankAccount.findOne({ companyId, isDeleted: { $ne: true } });
  }
  if (!bank) return;
  const amt = Number(amount);
  if (bank.accountType === "CC_OVERDRAFT") {
    bank.currentOutstanding = (Number(bank.currentOutstanding) || 0) + amt;
  } else {
    bank.currentBalance = (Number(bank.currentBalance) || 0) - amt;
    bank.balance = bank.currentBalance;
  }
  bank.transactions.push({
    date: new Date(),
    type: "withdrawal",
    amount: amt,
    note: title || `Staff payment (${staffId})`,
    referenceNo: `STF-${linkedExpense?._id || staffId}`,
  });
  await bank.save();
  if (linkedExpense) {
    linkedExpense.bankAccountId = bank._id;
    await linkedExpense.save();
  }
  syncBankAccountToSupabase(bank).catch(() => {});
}

export const createStaff = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const { 
      name, salary, wageAmount, dailyRate, monthlySalary, 
      wageType, mobileNumber, mobile, position, role, password,
      overtimeRatePerHour, salesTarget, commissionPercent, paidLeavesAllowed 
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, error: "Staff Name is required" });
    }

    const phone = (mobileNumber || mobile || '').trim();
    if (phone) {
      const existingStaff = await Staff.findOne({ mobileNumber: phone, companyId: req.companyId, isActive: true });
      if (existingStaff) {
        return res.status(400).json({ success: false, error: "Staff with this mobile already exists" });
      }
    }

    const isDaily = wageType === 'daily';
    let finalWageAmount = 0;
    let finalMonthlySalary = 0;

    if (isDaily) {
      finalWageAmount = Number(dailyRate || wageAmount || salary || 0);
      finalMonthlySalary = finalWageAmount * 30;
    } else {
      finalWageAmount = Number(monthlySalary || wageAmount || salary || 0);
      finalMonthlySalary = finalWageAmount;
    }

    const assignedRole = (role || 'salesman').toLowerCase();

    const staff = new Staff({
      ...req.body,
      name: name.trim(),
      mobileNumber: phone,
      salary: finalMonthlySalary,
      wageAmount: finalWageAmount,
      wageType: isDaily ? 'daily' : 'monthly',
      paidLeavesAllowed: Number(paidLeavesAllowed || 0),
      position: position || (assignedRole === 'godown' ? 'गोदाम / इन्वेंटरी स्टाफ' : assignedRole === 'accountant' ? 'अकाउंटेंट / मुनीम' : assignedRole === 'manager' ? 'मैनेजर' : 'सेल्समैन'),
      role: assignedRole,
      overtimeRatePerHour: Number(overtimeRatePerHour || 0),
      salesTarget: Number(salesTarget || 0),
      commissionPercent: Number(commissionPercent || 0),
      companyId: req.companyId
    });

    await staff.save();

    // Auto-create / sync User login credentials for Staff with assigned role
    if (phone) {
      try {
        let userDoc = await User.findOne({ phone });
        if (!userDoc) {
          userDoc = await User.findOne({ email: `${phone}@vyaparbook.local` });
        }
        const rawPass = password || phone.slice(-4) || "1234";
        const salt = await bcryptjs.genSalt(10);
        const hashedPassword = await bcryptjs.hash(rawPass, salt);

        if (!userDoc) {
          await User.create({
            name: name.trim(),
            phone,
            email: `${phone}@vyaparbook.local`,
            password: hashedPassword,
            role: assignedRole,
            companyId: req.companyId,
            isActive: true,
            isVerified: true
          });
        } else {
          userDoc.role = assignedRole;
          userDoc.companyId = req.companyId;
          if (password) {
            userDoc.password = hashedPassword;
          }
          await userDoc.save();
        }
      } catch (userErr) {
        console.warn("Staff user account sync warning:", userErr);
      }
    }

    await awaitDualWrite(syncStaffToSupabase(staff), "createStaff");
    res.status(201).json({ success: true, staff, message: `Staff ${name} added successfully!` });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Auto-backfill existing expenses that were added for staff before 2-way sync
export const autoBackfillStaffExpenses = async (companyId) => {
  if (!companyId) return;
  try {
    const staffMembers = await Staff.find({ companyId, isActive: true });
    if (staffMembers.length === 0) return;

    const staffIdMap = new Map();
    staffMembers.forEach(s => {
      staffIdMap.set(s._id.toString(), s);
    });

    // STRICT: Only operating business expenses with an EXPLICIT staffId can be linked to staff.
    // NEVER touch drawings / ghar_kharch / personal / personal_investment / capital / deposits.
    // NEVER guess or assume staff based on generic category, description, or 'advance' word.
    const query = {
      companyId,
      isDeleted: { $ne: true },
      expenseType: "operating",
      familyMember: { $in: [null, "", undefined] },
      staffId: { $exists: true, $ne: null }
    };

    const candidateExpenses = await Expense.find(query);
    for (const exp of candidateExpenses) {
      // STRICT SAFETY: Check if ANY StaffTransaction (active or soft-deleted) was ever linked to this expense
      const anyLinkedTx = await StaffTransaction.findOne({
        $or: [
          ...(exp.staffTransactionId ? [{ _id: exp.staffTransactionId }] : []),
          { expenseId: exp._id },
          { referenceExpenseId: exp._id }
        ]
      });

      // If user deliberately deleted this transaction earlier, NEVER recreate or resurrect it!
      if (anyLinkedTx && anyLinkedTx.isDeleted) {
        continue;
      }

      let existingTx = anyLinkedTx;

      if (existingTx) {
        const expAmt = Number(exp.amount) || 0;
        const textToAnalyze = `${exp.title || ''} ${exp.category || ''} ${exp.description || ''} ${exp.notes || ''} ${existingTx.notes || ''}`;
        const isBonus = existingTx.type === 'bonus' || /इनाम|inam|bonus|बोनस|gift|गिफ्ट|dewali|diwali|दिवाली|त्योहार|festival|reward/i.test(textToAnalyze);
        if (isBonus) {
          existingTx.type = 'bonus';
          existingTx.debit = 0;
          existingTx.amount = expAmt || existingTx.amount || 0;
          await existingTx.save();
        } else {
          if (expAmt > 0 && (!existingTx.debit || existingTx.debit === 0)) {
            existingTx.debit = expAmt;
            existingTx.amount = expAmt;
            await existingTx.save();
          }
        }
        if (!exp.staffTransactionId || String(exp.staffTransactionId) !== String(existingTx._id)) {
          exp.staffTransactionId = existingTx._id;
          await exp.save();
        }
        continue;
      }

      const targetStaff = (exp.staffId && staffIdMap.has(exp.staffId.toString()))
        ? staffIdMap.get(exp.staffId.toString())
        : null;

      if (targetStaff) {
        const amt = Number(exp.amount) || 0;
        if (amt > 0) {
          const expDate = exp.date ? new Date(exp.date) : (exp.createdAt ? new Date(exp.createdAt) : new Date());
          const forMonthStr = `${expDate.getFullYear()}-${String(expDate.getMonth() + 1).padStart(2, '0')}`;
          const textToAnalyze = `${exp.title || ''} ${exp.category || ''} ${exp.description || ''} ${exp.notes || ''}`;
          const isBonus = /इनाम|inam|bonus|बोनस|gift|गिफ्ट|dewali|diwali|दिवाली|त्योहार|festival|reward/i.test(textToAnalyze);
          const isSettlement = /salary|वेतन|settle|चुक्ता/i.test(textToAnalyze);
          const txType = isBonus ? 'bonus' : (isSettlement ? 'salary_settlement' : 'advance');
          const debitAmt = isBonus ? 0 : amt;

          const stTx = await StaffTransaction.create({
            staffId: targetStaff._id,
            companyId,
            type: txType,
            date: expDate,
            forMonth: forMonthStr,
            debit: debitAmt,
            amount: amt,
            credit: 0,
            paymentMode: exp.paymentMode || 'cash',
            notes: (exp.description || exp.title || `${isBonus ? 'बोनस / इनाम' : 'दुकान खर्च से बैकफिल्ड स्टाफ भुगतान'}: ${targetStaff.name}`).trim(),
            expenseId: exp._id,
            referenceExpenseId: exp._id
          });
          exp.staffTransactionId = stTx._id;
          exp.staffId = targetStaff._id;
          await exp.save();

          syncStaffTxToSupabase(stTx).catch(e => console.warn("[Supabase Dual-Write] Staff tx note:", e.message));
        }
      }
    }
  } catch (err) {
    console.warn("[Auto-backfill Staff Expenses Error]:", err.message);
  }
};

// --- PAGARBOOK SUMMARY & DASHBOARD (Includes Day-by-Day Attendance Map for 30/31 Days) ---
export const getPagarBookSummary = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID missing" });
    }

    // Auto-sync unlinked historical expenses before calculating summaries
    await autoBackfillStaffExpenses(req.companyId);

    const now = new Date();
    const month = parseInt(req.query.month) || (now.getMonth() + 1); // 1-12
    const year = parseInt(req.query.year) || now.getFullYear();

    const daysInMonth = new Date(year, month, 0).getDate();
    const startDate = new Date(year, month - 1, 1, 0, 0, 0);
    const endDate = new Date(year, month - 1, daysInMonth, 23, 59, 59);

    const isCurrentMonth = (now.getFullYear() === year && (now.getMonth() + 1) === month);
    const daysConsidered = isCurrentMonth ? Math.min(now.getDate(), daysInMonth) : daysInMonth;

    let allStaff = await resolveCompanyStaffDocs(req.companyId);
    const staffIds = allStaff.map(s => s._id);

    // Fetch all active transactions & attendance scoped safely by resolved staffIds (supports UUID companyId cleanly)
    const allTransactions = staffIds.length > 0
      ? await StaffTransaction.find({ staffId: { $in: staffIds }, isDeleted: { $ne: true } }).sort({ date: -1 })
      : [];

    const allAttendance = staffIds.length > 0
      ? await Attendance.find({ staffId: { $in: staffIds } }).sort({ updatedAt: -1, date: -1 })
      : [];

    // Fallback to Supabase employees if Mongo collection had 0 staff for this company
    if (allStaff.length === 0) {
      try {
        const sbStaff = await getStaffFromSupabase({ companyId: req.companyId });
        if (Array.isArray(sbStaff) && sbStaff.length > 0) {
          allStaff = sbStaff.map(s => ({
            ...s,
            _id: s._id || s.id,
            toString() { return String(this._id); }
          }));
        }
      } catch (sbErr) {
        console.warn("[getPagarBookSummary] Supabase fallback warning:", sbErr.message);
      }
    }

    const getTxMonthStr = (t) => {
      if (t.forMonth && /^\d{4}-\d{2}$/.test(t.forMonth)) return t.forMonth;
      const d = new Date(t.date || t.createdAt);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    };

    const targetMonthStr = `${year}-${String(month).padStart(2, '0')}`;
    const todayStr = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toDateString();

    const staffSummaries = allStaff.map(s => {
      const staffIdStr = s._id.toString();
      const staffAtt = allAttendance.filter(a => a.staffId.toString() === staffIdStr);
      const staffTx = allTransactions.filter(t => 
        t.staffId.toString() === staffIdStr && getTxMonthStr(t) === targetMonthStr
      );
      const priorStaffTx = allTransactions.filter(t => 
        t.staffId.toString() === staffIdStr && getTxMonthStr(t) < targetMonthStr
      );

      // Check today status
      const todayDayNum = now.getDate();
      const todayMonthNum = now.getMonth() + 1;
      const todayYearNum = now.getFullYear();
      const todayRecord = staffAtt.find(a => {
        const ad = new Date(a.date);
        const matchesUtc = ad.getUTCDate() === todayDayNum && (ad.getUTCMonth() + 1) === todayMonthNum && ad.getUTCFullYear() === todayYearNum;
        const matchesLocal = ad.getDate() === todayDayNum && (ad.getMonth() + 1) === todayMonthNum && ad.getFullYear() === todayYearNum;
        return matchesUtc || matchesLocal;
      });
      const todayRaw = todayRecord ? todayRecord.status : 'present';
      const todayStatus = (todayRaw === 'half-day' || todayRaw === 'halfday' || todayRaw === 'half_day') 
        ? 'half_day' 
        : (todayRaw === 'absent' || todayRaw === 'leave') 
        ? 'absent' 
        : 'present';

      // Build Day-by-Day Attendance Map for elapsed days (1 to daysConsidered)
      const dailyAttendanceMap = {};
      let absentCount = 0;
      let halfDayCount = 0;
      let presentCount = 0;

      for (let day = 1; day <= daysConsidered; day++) {
        const matchingRecord = staffAtt.find(a => {
          const ad = new Date(a.date);
          const matchesUtc = ad.getUTCDate() === day && (ad.getUTCMonth() + 1) === month && ad.getUTCFullYear() === year;
          const matchesLocal = ad.getDate() === day && (ad.getMonth() + 1) === month && ad.getFullYear() === year;
          return matchesUtc || matchesLocal;
        });

        const rawStatus = matchingRecord ? matchingRecord.status : 'present';
        const status = (rawStatus === 'half-day' || rawStatus === 'halfday' || rawStatus === 'half_day') 
          ? 'half_day' 
          : (rawStatus === 'absent' || rawStatus === 'leave') 
          ? 'absent' 
          : 'present';

        dailyAttendanceMap[day] = status;

        if (status === 'absent') absentCount++;
        else if (status === 'half_day') halfDayCount++;
        else presentCount++;
      }

      // Worked effective days: Present + (HalfDay * 0.5)
      const workedEffectiveDays = presentCount + (halfDayCount * 0.5);

      // Paid Leaves allowance
      const allowedPaidLeaves = Number(s.paidLeavesAllowed || 0);
      const paidLeavesBenefited = Math.min(absentCount, allowedPaidLeaves);
      const unpaidAbsentDays = Math.max(0, absentCount - paidLeavesBenefited);

      // Total Payable Days (e.g. 6.5)
      const payableDays = Math.round((workedEffectiveDays + paidLeavesBenefited) * 10) / 10;

      // Salary Calculation
      const isDaily = (s.wageType === 'daily');
      const dailyRateVal = Number(s.dailyRate || s.wageAmount || s.salary || 0);
      const monthlySalaryVal = Number(s.monthlySalary || s.salary || s.wageAmount || 0);

      let perDaySalary = 0;
      let earnedSalary = 0;
      let monthlyEquivalent = 0;

      if (isDaily) {
        perDaySalary = dailyRateVal;
        earnedSalary = Math.round(perDaySalary * payableDays);
        monthlyEquivalent = dailyRateVal * daysInMonth;
      } else {
        perDaySalary = daysInMonth > 0 ? (monthlySalaryVal / daysInMonth) : 0;
        earnedSalary = Math.round(perDaySalary * payableDays);
        monthlyEquivalent = monthlySalaryVal;
      }

      // Cumulative Previous Balance (Month-by-Month Settlement from prior months)
      const monthNamesHi = [
        "जनवरी", "फरवरी", "मार्च", "अप्रैल", "मई", "जून",
        "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"
      ];
      let cumulativePreviousDue = 0;
      let priorUnpaidMonths = [];
      const joinDate = s.dateOfJoining ? new Date(s.dateOfJoining) : new Date(year, month - 2, 1);
      let curY = joinDate.getFullYear();
      let curM = joinDate.getMonth(); // 0-11

      // Guard: do not go further back than 12 months
      const minDate = new Date(year, month - 13, 1);
      if (new Date(curY, curM, 1) < minDate) {
        curY = minDate.getFullYear();
        curM = minDate.getMonth();
      }

      while (curY < year || (curY === year && curM < (month - 1))) {
        const pmMonthStr = `${curY}-${String(curM + 1).padStart(2, '0')}`;
        const pmDaysInMonth = new Date(curY, curM + 1, 0).getDate();

        const pmMonthAtt = staffAtt.filter(a => {
          const ad = new Date(a.date);
          return (ad.getMonth() === curM && ad.getFullYear() === curY) || (ad.getUTCMonth() === curM && ad.getUTCFullYear() === curY);
        });

        const pmTx = priorStaffTx.filter(t => getTxMonthStr(t) === pmMonthStr);

        // Only calculate if staff had attendance or transactions in this month
        if (pmMonthAtt.length > 0 || pmTx.length > 0) {
          let pmPresent = 0;
          let pmHalfDay = 0;
          let pmAbsent = 0;

          for (let day = 1; day <= pmDaysInMonth; day++) {
            const match = pmMonthAtt.find(a => {
              const ad = new Date(a.date);
              const matchesUtc = ad.getUTCDate() === day && ad.getUTCMonth() === curM && ad.getUTCFullYear() === curY;
              const matchesLocal = ad.getDate() === day && ad.getMonth() === curM && ad.getFullYear() === curY;
              return matchesUtc || matchesLocal;
            });
            const rawSt = match ? match.status : (pmMonthAtt.length > 0 ? 'present' : 'absent');
            const st = (rawSt === 'half-day' || rawSt === 'halfday' || rawSt === 'half_day')
              ? 'half_day'
              : (rawSt === 'absent' || rawSt === 'leave')
              ? 'absent'
              : 'present';

            if (st === 'absent') pmAbsent++;
            else if (st === 'half_day') pmHalfDay++;
            else pmPresent++;
          }

          const pmWorked = pmPresent + (pmHalfDay * 0.5);
          const pmPaidLeaves = Math.min(pmAbsent, allowedPaidLeaves);
          const pmPayable = pmWorked + pmPaidLeaves;
          const pmEarned = isDaily ? Math.round(dailyRateVal * pmPayable) : (pmDaysInMonth > 0 ? Math.round((monthlySalaryVal / pmDaysInMonth) * pmPayable) : 0);

          const pmCredits = pmTx.filter(t => ['overtime', 'commission', 'incentive'].includes(t.type))
            .reduce((sum, t) => sum + (Number(t.credit) || 0), 0);

          const seenPmDebits = new Set();
          const pmDebits = pmTx
            .filter(t => ['advance', 'salary_settlement', 'deduction', 'loan_emi', 'payment'].includes(t.type))
            .reduce((sum, t) => {
              const amt = Number(t.debit) || Number(t.amount) || 0;
              const dedupKey = t.expenseId ? `exp_${t.expenseId}` : String(t._id || Math.random());
              if (seenPmDebits.has(dedupKey)) return sum;
              seenPmDebits.add(dedupKey);
              return sum + amt;
            }, 0);

          const pmMonthDue = (pmEarned + pmCredits) - pmDebits;
          const hasSalarySettlement = pmTx.some(t => t.type === 'salary_settlement' || t.salarySettlement);
          const runningAfterPm = cumulativePreviousDue + pmMonthDue;

          if (pmMonthDue > 0) {
            priorUnpaidMonths.push({
              monthStr: pmMonthStr,
              monthLabel: `${monthNamesHi[curM]} ${curY}`,
              earned: pmEarned + pmCredits,
              paid: pmDebits,
              dueAmount: pmMonthDue
            });
          } else if (pmMonthDue < 0) {
            // Excess settlement / payment in a prior month clears earlier unpaid months FIFO
            let creditLeft = Math.abs(pmMonthDue);
            for (const um of priorUnpaidMonths) {
              if (creditLeft <= 0) break;
              if (um.dueAmount > 0) {
                const applied = Math.min(um.dueAmount, creditLeft);
                um.dueAmount = Math.max(0, um.dueAmount - applied);
                creditLeft -= applied;
              }
            }
          }

          if (hasSalarySettlement && Math.abs(runningAfterPm) <= 5) {
            cumulativePreviousDue = 0;
            priorUnpaidMonths = [];
          } else if (hasSalarySettlement && pmMonthDue <= 5 && runningAfterPm <= 5) {
            cumulativePreviousDue = 0;
            priorUnpaidMonths = [];
          } else {
            cumulativePreviousDue = runningAfterPm;
          }
        }

        curM++;
        if (curM > 11) {
          curM = 0;
          curY++;
        }
      }

      const activePriorUnpaidMonths = cumulativePreviousDue > 0
        ? priorUnpaidMonths.filter(m => m.dueAmount > 0)
        : [];
      const previousBalance = cumulativePreviousDue;

      // Overtime & Commission for current month
      const otTransactions = staffTx.filter(t => t.type === 'overtime');
      const otEarnings = otTransactions.reduce((sum, t) => sum + (Number(t.credit) || 0), 0);
      const overtimeHours = otTransactions.reduce((sum, t) => sum + (Number(t.hours || 0) || 0), 0);

      const commTransactions = staffTx.filter(t => t.type === 'commission' || t.type === 'incentive');
      const commEarnings = commTransactions.reduce((sum, t) => sum + (Number(t.credit) || 0), 0);

      // Bonuses & Festival Rewards for current month (Do NOT deduct from salary)
      const bonusTransactions = staffTx.filter(t => t.type === 'bonus');
      const totalBonus = bonusTransactions.reduce((sum, t) => sum + (Number(t.amount) || Number(t.credit) || Number(t.debit) || 0), 0);

      // Debits in current month (deduplicate only exact duplicate linked documents, never two same-day entries)
      const seenCurDebits = new Set();
      const uniqueDebits = staffTx
        .filter(t => ['advance', 'salary_settlement', 'deduction', 'loan_emi', 'payment'].includes(t.type))
        .filter(t => {
          const dedupKey = t.expenseId ? `exp_${t.expenseId}` : String(t._id || Math.random());
          if (seenCurDebits.has(dedupKey)) return false;
          seenCurDebits.add(dedupKey);
          return true;
        });

      // Split debits into Advances/Loans vs Salary Payments (Settlements)
      const advanceTransactions = uniqueDebits.filter(t => 
        t.type === 'advance' || t.type === 'loan_emi' || t.type === 'deduction'
      );
      const salaryPaymentTransactions = uniqueDebits.filter(t => 
        t.type === 'salary_settlement' || t.type === 'payment' || t.salarySettlement
      );

      const totalAdvance = advanceTransactions.reduce((sum, t) => sum + (Number(t.debit) || Number(t.amount) || 0), 0);
      const totalSalaryPaid = salaryPaymentTransactions.reduce((sum, t) => sum + (Number(t.debit) || Number(t.amount) || 0), 0);
      const totalPaid = totalAdvance + totalSalaryPaid;

      const grossSalary = earnedSalary + otEarnings + commEarnings;
      const currentMonthDue = Math.max(0, grossSalary - totalAdvance - totalSalaryPaid);
      // Net payable carries forward previous balance, adds current earnings, subtracts advances and salary payments
      const totalDueBeforePayments = previousBalance + grossSalary - totalAdvance;
      const netPayable = Math.max(0, totalDueBeforePayments - totalSalaryPaid);
      const isSettled = (totalPaid > 0 && netPayable === 0) || (salaryPaymentTransactions.length > 0 && netPayable === 0);

      return {
        _id: s._id,
        name: s.name,
        mobileNumber: s.mobileNumber || '',
        position: s.position || 'Staff',
        wageType: s.wageType || 'daily',
        dailyRate: dailyRateVal,
        monthlySalary: monthlySalaryVal,
        isDaily,
        baseSalary: isDaily ? dailyRateVal : monthlySalaryVal,
        monthlyEquivalent,
        perDaySalary: Math.round(perDaySalary),
        daysInMonth,
        daysConsidered,
        todayStatus,
        dailyAttendanceMap,
        presentCount,
        presentDays: presentCount,
        halfDayCount,
        halfDays: halfDayCount,
        absentCount,
        absentDays: absentCount,
        allowedPaidLeaves,
        paidLeavesAllowed: allowedPaidLeaves,
        paidLeavesBenefited,
        paidLeavesCount: paidLeavesBenefited,
        unpaidAbsentDays,
        workedEffectiveDays,
        payableDays,
        earnedSalary,
        overtimeHours,
        otEarnings,
        overtimeEarnings: otEarnings,
        commEarnings,
        commissionEarnings: commEarnings,
        grossSalary,
        totalBonus,
        bonusList: bonusTransactions.map(t => ({
          _id: t._id,
          amount: Number(t.amount) || Number(t.credit) || Number(t.debit) || 0,
          date: t.date,
          paymentMode: t.paymentMode || 'cash',
          type: 'bonus',
          notes: t.notes || 'त्योहार बोनस/इनाम (सैलरी से नहीं कटेगा)',
          forMonth: t.forMonth
        })),
        totalAdvance,
        totalSalaryPaid,
        totalPaid,
        previousBalance,
        currentMonthDue,
        priorUnpaidMonths: activePriorUnpaidMonths,
        oldestUnpaidMonth: activePriorUnpaidMonths[0] || null,
        netPayable,
        isSettled,
        advancesList: advanceTransactions.map(t => ({
          _id: t._id,
          amount: t.debit || t.amount,
          date: t.date,
          paymentMode: t.paymentMode || 'cash',
          type: t.type,
          notes: t.notes || 'Advance',
          forMonth: t.forMonth
        })),
        paymentsList: salaryPaymentTransactions.map(t => ({
          _id: t._id,
          amount: t.debit || t.amount,
          date: t.date,
          paymentMode: t.paymentMode || 'cash',
          type: t.type || 'salary_settlement',
          notes: t.notes || 'वेतन भुगतान',
          forMonth: t.forMonth
        })),
        salesTarget: Number(s.salesTarget || 0),
        commissionPercent: Number(s.commissionPercent || 0),
        overtimeRatePerHour: Number(s.overtimeRatePerHour || 0),
        transactions: staffTx
      };
    });

    const totalStaffCount = staffSummaries.length;
    const totalCompanySalaryEarned = staffSummaries.reduce((sum, s) => sum + s.earnedSalary, 0);
    const totalCompanyAdvanceGiven = staffSummaries.reduce((sum, s) => sum + s.totalAdvance, 0);
    const totalCompanySalaryPaid = staffSummaries.reduce((sum, s) => sum + (s.totalSalaryPaid || 0), 0);
    const totalCompanyBonusGiven = staffSummaries.reduce((sum, s) => sum + (s.totalBonus || 0), 0);
    const totalCompanyPreviousBalance = staffSummaries.reduce((sum, s) => sum + (s.previousBalance || 0), 0);
    const totalCompanyNetPayable = staffSummaries.reduce((sum, s) => sum + s.netPayable, 0);
    res.json({
      success: true,
      month,
      year,
      daysInMonth,
      daysConsidered,
      totalStaffCount,
      totalCompanySalaryEarned,
      totalCompanyAdvanceGiven,
      totalCompanySalaryPaid,
      totalCompanyBonusGiven,
      totalCompanyPreviousBalance,
      totalCompanyNetPayable,
      staff: staffSummaries
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// 1-Tap Quick Mark Attendance for ANY specific date of the month
export const quickMarkAttendance = async (req, res) => {
  try {
    const { staffId, status, date, day, month, year } = req.body;
    if (!staffId || !status) {
      return res.status(400).json({ success: false, error: "Staff ID and status are required" });
    }

    const staff = await resolveStaffForCompany(req.companyId, staffId);
    if (!staff) return res.status(404).json({ success: false, error: "Staff not found" });

    // Normalize status to clean format
    const normStatus = (status === 'half-day' || status === 'halfday' || status === 'half_day') 
      ? 'half_day' 
      : (status === 'absent' || status === 'leave') 
      ? 'absent' 
      : 'present';

    const attDate = date ? new Date(date) : new Date();
    const dNum = Number(day) || attDate.getDate();
    const mNum = Number(month) || (attDate.getMonth() + 1);
    const yNum = Number(year) || attDate.getFullYear();

    // Standard record date at noon UTC
    const recordDate = new Date(Date.UTC(yNum, mNum - 1, dNum, 6, 30, 0));

    // Match any record on this calendar day in either UTC or Local time
    const startOfDayUtc = new Date(Date.UTC(yNum, mNum - 1, dNum, 0, 0, 0));
    const endOfDayUtc = new Date(Date.UTC(yNum, mNum - 1, dNum, 23, 59, 59, 999));
    const startOfDayLocal = new Date(yNum, mNum - 1, dNum, 0, 0, 0);
    const endOfDayLocal = new Date(yNum, mNum - 1, dNum, 23, 59, 59, 999);

    let attendance = await Attendance.findOne({
      staffId: staff._id,
      $or: [
        { date: { $gte: startOfDayUtc, $lte: endOfDayUtc } },
        { date: { $gte: startOfDayLocal, $lte: endOfDayLocal } }
      ]
    }).sort({ updatedAt: -1, date: -1 });

    if (attendance) {
      attendance.status = normStatus;
      attendance.date = recordDate;
      attendance.updatedAt = new Date();
      await attendance.save();
    } else {
      attendance = new Attendance({
        staffId: staff._id,
        companyId: req.companyId,
        date: recordDate,
        status: normStatus
      });
      await attendance.save();
    }

    // Async Supabase Dual-Write
    syncAttendanceToSupabase(attendance).catch(sbErr => console.warn("[Supabase Dual-Write] Attendance sync note:", sbErr.message));

    res.status(200).json({ 
      success: true, 
      message: `तारीख ${dNum} को हाजिरी सुरक्षित हुई: ${normStatus}`, 
      attendance 
    });
  } catch (error) {
    console.error("quickMarkAttendance error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
};

// 1-Tap Record Staff Advance or Salary Settlement
export const addStaffAdvance = async (req, res) => {
  try {
    const { staffId, amount, notes, date, type, forMonth, paymentMode, isSettlement, allocations } = req.body;
    if (!staffId || !amount || Number(amount) <= 0) {
      return res.status(400).json({ success: false, error: "Valid staff ID and amount are required" });
    }

    const staff = await resolveStaffForCompany(req.companyId, staffId);
    if (!staff) return res.status(404).json({ success: false, error: "Staff not found" });

    const isSalarySettlement = (type === 'salary_settlement' || isSettlement === true);
    const txType = isSalarySettlement ? 'salary_settlement' : (type || 'advance');

    const txDate = date ? new Date(date) : new Date();
    const effectiveForMonth = forMonth && /^\d{4}-\d{2}$/.test(forMonth)
      ? forMonth
      : `${txDate.getFullYear()}-${String(txDate.getMonth() + 1).padStart(2, '0')}`;

    const defaultNotes = isSalarySettlement 
      ? `वेतन भुगतान (${effectiveForMonth})` 
      : (type === 'loan' ? 'स्टाफ लोन' : 'Advance Payment');

    const validAllocations = Array.isArray(allocations)
      ? allocations.filter(a => a && /^\d{4}-\d{2}$/.test(a.forMonth) && Number(a.amount) > 0)
      : [];

    const createdTransactions = [];
    if (isSalarySettlement && validAllocations.length > 0) {
      for (const alloc of validAllocations) {
        const subTx = new StaffTransaction({
          staffId: staff._id,
          companyId: req.companyId,
          type: 'salary_settlement',
          date: txDate,
          debit: Number(alloc.amount),
          credit: 0,
          notes: (alloc.notes || `${notes || 'पिछला बकाया चुकता'} (${alloc.forMonth})`).trim(),
          forMonth: alloc.forMonth,
          paymentMode: (paymentMode || 'cash').toLowerCase(),
          salarySettlement: true
        });
        await subTx.save();
        createdTransactions.push(subTx);
      }
    }

    const advanceTx = createdTransactions[0] || new StaffTransaction({
      staffId: staff._id,
      companyId: req.companyId,
      type: txType,
      date: txDate,
      debit: Number(amount),
      credit: 0,
      notes: (notes || defaultNotes).trim(),
      forMonth: effectiveForMonth,
      paymentMode: (paymentMode || 'cash').toLowerCase(),
      salarySettlement: isSalarySettlement
    });

    if (createdTransactions.length === 0) {
      await advanceTx.save();
      createdTransactions.push(advanceTx);
    }

    // Auto-record as Shop Expense (Operating) under Salary category for 2-way sync
    let linkedExpense = null;
    try {
      const expTitle = isSalarySettlement 
        ? `वेतन भुगतान - ${staff.name}` 
        : `स्टाफ एडवांस - ${staff.name}`;

      linkedExpense = await Expense.create({
        companyId: req.companyId,
        title: expTitle,
        amount: Number(amount),
        category: "Salary",
        expenseType: "operating",
        familyMember: "",
        date: txDate,
        paymentMethod: (paymentMode || 'cash').toLowerCase(),
        description: `PagarBook से दर्ज ${isSalarySettlement ? 'वेतन भुगतान' : 'एडवांस'}: ${staff.name} (${(notes || defaultNotes).trim()}) [माह: ${validAllocations.length > 0 ? validAllocations.map(a => a.forMonth).join(', ') : effectiveForMonth}]`,
        staffId: staff._id,
        staffTransactionId: advanceTx._id
      });
      await deductBankForStaffExpense(req.companyId, paymentMode, amount, expTitle, staff._id, linkedExpense);
      for (const txDoc of createdTransactions) {
        txDoc.expenseId = linkedExpense._id;
        await txDoc.save();
      }
      await awaitDualWrite(syncExpenseToSupabase(linkedExpense), "addStaffAdvanceExpense");
    } catch (expErr) {
      console.warn("Auto shop expense creation warning for staff advance/settlement:", expErr.message);
    }

    // Update staff balance (Advance reduces net payable)
    staff.balance = (Number(staff.balance) || 0) - Number(amount);
    staff.updatedAt = new Date();
    await staff.save();

    // Async Supabase Dual-Write
    for (const txDoc of createdTransactions) {
      syncStaffTxToSupabase(txDoc).catch(e => console.warn("[Supabase Dual-Write] Staff tx note:", e.message));
    }
    syncStaffToSupabase(staff).catch(e => console.warn("[Supabase Dual-Write] Staff sync note:", e.message));

    res.status(201).json({ 
      success: true, 
      message: `₹${amount} ${isSalarySettlement ? 'वेतन भुगतान' : 'एडवांस'} सफलतापूर्वक दर्ज हुआ!`, 
      transaction: advanceTx,
      linkedExpense
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// 1-Tap Record Overtime Pay
export const addStaffOvertime = async (req, res) => {
  try {
    const { staffId, hours, amount, notes, date } = req.body;
    if (!staffId || (!hours && !amount)) {
      return res.status(400).json({ success: false, error: "Staff ID and hours or amount are required" });
    }

    const staff = await resolveStaffForCompany(req.companyId, staffId);
    if (!staff) return res.status(404).json({ success: false, error: "Staff not found" });

    const totalOtPay = Number(amount) || (Number(hours) * (Number(staff.overtimeRatePerHour) || (staff.salary / (30 * 8))));

    const effectiveCompanyId = staff.companyId || req.companyId;
    const otTx = new StaffTransaction({
      staffId: staff._id,
      companyId: effectiveCompanyId,
      type: 'overtime',
      date: date ? new Date(date) : new Date(),
      debit: 0,
      credit: Math.round(totalOtPay),
      notes: notes || `Overtime: ${hours || ''} hrs`
    });

    await otTx.save();

    // Update staff balance (Overtime increases net payable)
    staff.balance = (Number(staff.balance) || 0) + Math.round(totalOtPay);
    staff.updatedAt = new Date();
    await staff.save();

    // Async Supabase Dual-Write
    syncStaffTxToSupabase(otTx).catch(e => console.warn("[Supabase Dual-Write] Staff tx note:", e.message));
    syncStaffToSupabase(staff).catch(e => console.warn("[Supabase Dual-Write] Staff sync note:", e.message));

    res.status(201).json({ success: true, message: `₹${Math.round(totalOtPay)} ओवरटाइम दर्ज हुआ!`, transaction: otTx });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// 1-Tap Record Sales Commission / Incentive
export const addStaffCommission = async (req, res) => {
  try {
    const { staffId, amount, salesAchieved, notes, date } = req.body;
    if (!staffId || !amount) {
      return res.status(400).json({ success: false, error: "Staff ID and commission amount are required" });
    }

    const staff = await resolveStaffForCompany(req.companyId, staffId);
    if (!staff) return res.status(404).json({ success: false, error: "Staff not found" });

    const effectiveCompanyId = staff.companyId || req.companyId;
    const commTx = new StaffTransaction({
      staffId: staff._id,
      companyId: effectiveCompanyId,
      type: 'commission',
      date: date ? new Date(date) : new Date(),
      debit: 0,
      credit: Number(amount),
      notes: notes || `Commission on sales: ₹${salesAchieved || ''}`
    });

    await commTx.save();

    // Update staff balance (Commission increases net payable)
    staff.balance = (Number(staff.balance) || 0) + Number(amount);
    staff.updatedAt = new Date();
    await staff.save();

    // Async Supabase Dual-Write
    syncStaffTxToSupabase(commTx).catch(e => console.warn("[Supabase Dual-Write] Staff tx note:", e.message));
    syncStaffToSupabase(staff).catch(e => console.warn("[Supabase Dual-Write] Staff sync note:", e.message));

    res.status(201).json({ success: true, message: `₹${amount} कमीशन दर्ज हुआ!`, transaction: commTx });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// 1-Tap Record Staff Bonus / Festival Reward (Does NOT deduct from salary)
export const addStaffBonus = async (req, res) => {
  try {
    const { staffId, amount, notes, date, paymentMode, forMonth } = req.body;
    if (!staffId || !amount || Number(amount) <= 0) {
      return res.status(400).json({ success: false, error: "Valid staff ID and amount are required" });
    }

    const staff = await resolveStaffForCompany(req.companyId, staffId);
    if (!staff) return res.status(404).json({ success: false, error: "Staff not found" });

    const txDate = date ? new Date(date) : new Date();
    const effectiveForMonth = forMonth && /^\d{4}-\d{2}$/.test(forMonth)
      ? forMonth
      : `${txDate.getFullYear()}-${String(txDate.getMonth() + 1).padStart(2, '0')}`;

    const defaultNotes = 'त्योहार बोनस / इनाम (सैलरी से नहीं कटेगा)';

    const effectiveCompanyId = staff.companyId || req.companyId;
    const bonusTx = new StaffTransaction({
      staffId: staff._id,
      companyId: effectiveCompanyId,
      type: 'bonus',
      date: txDate,
      debit: 0, // IMPORTANT: Bonus does not deduct from salary!
      credit: 0,
      amount: Number(amount),
      notes: (notes || defaultNotes).trim(),
      forMonth: effectiveForMonth,
      paymentMode: (paymentMode || 'cash').toLowerCase()
    });

    await bonusTx.save();

    // Auto-record as Shop Expense (Operating) under Salary category for 2-way sync
    let linkedExpense = null;
    try {
      linkedExpense = await Expense.create({
        companyId: effectiveCompanyId,
        title: `स्टाफ बोनस / इनाम - ${staff.name}`,
        amount: Number(amount),
        category: "Salary",
        expenseType: "operating",
        familyMember: "",
        date: txDate,
        paymentMethod: (paymentMode || 'cash').toLowerCase(),
        description: `PagarBook से दर्ज बोनस/इनाम: ${staff.name} (${(notes || defaultNotes).trim()}) [सैलरी से कटौती नहीं होगी]`,
        staffId: staff._id,
        staffTransactionId: bonusTx._id
      });
      await deductBankForStaffExpense(req.companyId, paymentMode, amount, `स्टाफ बोनस - ${staff.name}`, staff._id, linkedExpense);
      bonusTx.expenseId = linkedExpense._id;
      bonusTx.referenceExpenseId = linkedExpense._id;
      await bonusTx.save();
      await awaitDualWrite(syncExpenseToSupabase(linkedExpense), "addStaffBonusExpense");
    } catch (expErr) {
      console.warn("Auto shop expense creation warning for staff bonus:", expErr.message);
    }

    // Note: staff.balance is NOT decremented because bonus is an extra gift/reward, not an advance!
    staff.updatedAt = new Date();
    await staff.save();

    // Async Supabase Dual-Write
    syncStaffTxToSupabase(bonusTx).catch(e => console.warn("[Supabase Dual-Write] Staff tx note:", e.message));
    syncStaffToSupabase(staff).catch(e => console.warn("[Supabase Dual-Write] Staff sync note:", e.message));

    res.status(201).json({ 
      success: true, 
      message: `₹${amount} बोनस/इनाम सफलतापूर्वक दर्ज हुआ! (सैलरी से नहीं कटेगा)`, 
      transaction: bonusTx,
      linkedExpense
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const addPayment = async (req, res) => {
  try {
    const { staffId, amount, paymentType, notes, forMonth, paymentMode, date } = req.body;
    if (!staffId || !amount || Number(amount) <= 0) {
      return res.status(400).json({ success: false, message: "Valid staff ID and positive amount required" });
    }
    const staff = await resolveStaffForCompany(req.companyId, staffId);
    if (!staff) return res.status(404).json({ message: "Staff not found" });

    let debit = 0, credit = 0;
    if (['advance', 'salary_settlement', 'deduction', 'loan_emi', 'payment'].includes(paymentType)) {
      debit = Number(amount);
      staff.balance -= debit;
    } else if (paymentType === 'incentive' || paymentType === 'commission' || paymentType === 'overtime') {
      credit = Number(amount);
      staff.balance += credit;
    }

    const txDate = date ? new Date(date) : new Date();
    const isSalarySettlement = (paymentType === 'salary_settlement' || req.body.salarySettlement === true);
    const effectiveForMonth = forMonth && /^\d{4}-\d{2}$/.test(forMonth)
      ? forMonth
      : `${txDate.getFullYear()}-${String(txDate.getMonth() + 1).padStart(2, '0')}`;

    const transaction = new StaffTransaction({ 
      staffId: staff._id, 
      companyId: req.companyId, 
      type: paymentType, 
      date: txDate, 
      debit, 
      credit, 
      notes,
      forMonth: effectiveForMonth,
      paymentMode: (paymentMode || req.body.paymentMode || 'cash').toLowerCase(),
      salarySettlement: isSalarySettlement
    });
    await transaction.save();

    // 2-Way Sync: Create linked Expense for debit transactions
    let linkedExpense = null;
    if (debit > 0) {
      try {
        const typeLabels = {
          advance: 'स्टाफ एडवांस',
          salary_settlement: 'वेतन भुगतान',
          payment: 'वेतन भुगतान',
          deduction: 'स्टाफ कटौती'
        };
        const expTitle = `${typeLabels[paymentType] || 'स्टाफ भुगतान'} - ${staff.name}`;
        linkedExpense = await Expense.create({
          companyId: req.companyId,
          title: expTitle,
          amount: Number(amount),
          category: "Salary",
          expenseType: "operating",
          familyMember: "",
          date: txDate,
          paymentMethod: (paymentMode || req.body.paymentMode || 'cash').toLowerCase(),
          description: `PagarBook भुगतान: ${staff.name} (${(notes || paymentType).trim()}) [माह: ${effectiveForMonth}]`,
          staffId: staff._id,
          staffTransactionId: transaction._id
        });
        await deductBankForStaffExpense(req.companyId, paymentMode, amount, expTitle, staff._id, linkedExpense);
        transaction.expenseId = linkedExpense._id;
        await transaction.save();
        await awaitDualWrite(syncExpenseToSupabase(linkedExpense), "addStaffPaymentExpense");
      } catch (expErr) {
        console.warn("Auto expense creation warning for staff payment:", expErr.message);
      }
    }

    await staff.save();
    syncStaffTxToSupabase(transaction).catch(() => {});
    syncStaffToSupabase(staff).catch(() => {});
    res.status(201).json({ success: true, transaction, linkedExpense });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const markAttendance = async (req, res) => {
  try {
    const { staffId, status, startDate, endDate, notes } = req.body;
    const staff = await resolveStaffForCompany(req.companyId, staffId);
    if (!staff) return res.status(404).json({ success: false, error: "Staff not found" });
    
    let start = new Date(startDate || new Date());
    let end = new Date(endDate || start);
    
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      await Attendance.findOneAndUpdate(
        { staffId: staff._id, date: { $gte: new Date(d.setHours(0,0,0,0)), $lte: new Date(d.setHours(23,59,59,999)) } },
        { staffId: staff._id, date: new Date(d), status, notes, companyId: req.companyId },
        { upsert: true, new: true }
      );
    }

    res.status(201).json({ success: true, message: "Attendance marked successfully" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getStaffStatement = async (req, res) => {
  try {
    // --- PHASE 2: SUPABASE PRIMARY READ ---
    try {
      const sbTransactions = await getStaffTransactionsFromSupabase({ staffId: req.params.id, companyId: req.companyId });
      if (sbTransactions && sbTransactions.length > 0) {
        return res.status(200).json({ success: true, transactions: sbTransactions, source: "supabase" });
      }
    } catch (sbErr) {
      console.warn("[Staff Controller] getStaffStatement fallback to Mongo:", sbErr.message);
    }

    const transactions = await StaffTransaction.find({ staffId: req.params.id, companyId: req.companyId, isDeleted: { $ne: true } }).sort({ date: -1 });
    res.status(200).json({ success: true, transactions });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// 📊 MULTI-MONTH & CUSTOM DATE RANGE STATEMENT & AUDIT (3-6 माह हिसाब व पाई-पाई का ऑडिट)
export const getStaffMultiMonthStatement = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const staffId = req.params.id || req.query.staffId;
    if (!staffId) {
      return res.status(400).json({ success: false, message: "Staff ID is required" });
    }

    // Auto-sync unlinked historical expenses before calculating statements
    await autoBackfillStaffExpenses(req.companyId);

    // Fetch staff (supports Mongo ObjectId or Supabase UUID)
    let staff = await resolveStaffForCompany(req.companyId, staffId);
    if (!staff) {
      try {
        staff = await getStaffByIdFromSupabase(staffId, req.companyId);
      } catch (err) {
        console.warn("[getStaffMultiMonthStatement] Supabase staff fetch error:", err.message);
      }
    }
    if (!staff) {
      return res.status(404).json({ success: false, message: "Staff not found" });
    }

    const now = new Date();
    const monthsCount = parseInt(req.query.months) || 6;
    let endMonth = parseInt(req.query.endMonth) || (now.getMonth() + 1);
    let endYear = parseInt(req.query.endYear) || now.getFullYear();

    let startMonth = parseInt(req.query.startMonth);
    let startYear = parseInt(req.query.startYear);

    if (!startMonth || !startYear) {
      // Default: back `monthsCount` months from endMonth/endYear
      let d = new Date(endYear, endMonth - 1, 1);
      d.setMonth(d.getMonth() - (monthsCount - 1));
      startMonth = d.getMonth() + 1;
      startYear = d.getFullYear();
    }

    // Fetch all attendance and transactions for this staff
    const allAtt = await Attendance.find({ staffId: staff._id, companyId: req.companyId });
    const allTx = await StaffTransaction.find({ staffId: staff._id, companyId: req.companyId, isDeleted: { $ne: true } });

    // Determine start of cumulative calculation (joining date or up to 12 months prior)
    const joinDate = staff.dateOfJoining ? new Date(staff.dateOfJoining) : new Date(startYear, startMonth - 2, 1);
    let curY = joinDate.getFullYear();
    let curM = joinDate.getMonth();

    const minDate = new Date(startYear, startMonth - 13, 1);
    if (new Date(curY, curM, 1) < minDate) {
      curY = minDate.getFullYear();
      curM = minDate.getMonth();
    }

    let cumulativePreviousDue = 0;
    const monthNamesHindi = [
      "जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून",
      "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"
    ];

    const monthsReport = [];

    const getTxMonthStr = (t) => {
      if (t.forMonth) return t.forMonth;
      if (t.date) {
        const d = new Date(t.date);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      }
      return '';
    };

    const isDaily = (staff.wageType === 'daily');
    const dailyRateVal = Number(staff.dailyRate || staff.wageAmount || staff.salary || 0);
    const monthlySalaryVal = Number(staff.monthlySalary || staff.salary || staff.wageAmount || 0);
    const allowedPaidLeaves = Number(staff.paidLeavesAllowed || 0);

    while (curY < endYear || (curY === endYear && curM <= (endMonth - 1))) {
      const monthNum = curM + 1;
      const yearNum = curY;
      const mMonthStr = `${yearNum}-${String(monthNum).padStart(2, '0')}`;
      const daysInMonth = new Date(yearNum, monthNum, 0).getDate();
      const isCurrentMonth = (now.getFullYear() === yearNum && (now.getMonth() + 1) === monthNum);
      const daysConsidered = isCurrentMonth ? Math.min(now.getDate(), daysInMonth) : daysInMonth;

      // Filter attendance for this month
      const mAtt = allAtt.filter(a => {
        const ad = new Date(a.date);
        return (ad.getFullYear() === yearNum && ad.getMonth() === curM) ||
               (ad.getUTCFullYear() === yearNum && ad.getUTCMonth() === curM);
      });

      // Filter transactions for this month
      const mTx = allTx.filter(t => getTxMonthStr(t) === mMonthStr);

      const dailyAttendanceMap = {};
      const presentDates = [];
      const halfDayDates = [];
      const absentDates = [];
      let presentCount = 0;
      let halfDayCount = 0;
      let absentCount = 0;

      for (let day = 1; day <= daysConsidered; day++) {
        const match = mAtt.find(a => {
          const ad = new Date(a.date);
          return (ad.getUTCDate() === day && (ad.getUTCMonth() + 1) === monthNum && ad.getUTCFullYear() === yearNum) ||
                 (ad.getDate() === day && (ad.getMonth() + 1) === monthNum && ad.getFullYear() === yearNum);
        });

        const rawSt = match ? match.status : (mAtt.length > 0 ? 'present' : (isCurrentMonth ? 'present' : 'absent'));
        const st = (rawSt === 'half-day' || rawSt === 'halfday' || rawSt === 'half_day')
          ? 'half_day'
          : (rawSt === 'absent' || rawSt === 'leave')
          ? 'absent'
          : 'present';

        dailyAttendanceMap[day] = st;

        if (st === 'absent') {
          absentCount++;
          absentDates.push(day);
        } else if (st === 'half_day') {
          halfDayCount++;
          halfDayDates.push(day);
        } else {
          presentCount++;
          presentDates.push(day);
        }
      }

      const workedDays = presentCount + (halfDayCount * 0.5);
      const paidLeaves = Math.min(absentCount, allowedPaidLeaves);
      const payableDays = workedDays + paidLeaves;

      let earnedSalary = 0;
      let perDaySalary = 0;
      if (isDaily) {
        perDaySalary = dailyRateVal;
        earnedSalary = Math.round(dailyRateVal * payableDays);
      } else {
        perDaySalary = daysInMonth > 0 ? Math.round(monthlySalaryVal / daysInMonth) : 0;
        earnedSalary = Math.round(perDaySalary * payableDays);
      }

      // Overtime & Commission
      const otTx = mTx.filter(t => t.type === 'overtime');
      const otEarnings = otTx.reduce((sum, t) => sum + (Number(t.credit) || 0), 0);
      const commTx = mTx.filter(t => t.type === 'commission' || t.type === 'incentive');
      const commEarnings = commTx.reduce((sum, t) => sum + (Number(t.credit) || 0), 0);
      const bonusTx = mTx.filter(t => t.type === 'bonus');
      const bonusGiven = bonusTx.reduce((sum, t) => sum + (Number(t.amount) || Number(t.credit) || Number(t.debit) || 0), 0);

      // Unique debits
      const seenDebits = new Set();
      const uniqueDebits = mTx
        .filter(t => ['advance', 'salary_settlement', 'deduction', 'loan_emi', 'payment'].includes(t.type))
        .filter(t => {
          const dedupKey = t.expenseId ? `exp_${t.expenseId}` : String(t._id || Math.random());
          if (seenDebits.has(dedupKey)) return false;
          seenDebits.add(dedupKey);
          return true;
        });

      const advanceTx = uniqueDebits.filter(t => ['advance', 'loan_emi', 'deduction'].includes(t.type));
      const advanceGiven = advanceTx.reduce((sum, t) => sum + (Number(t.debit) || Number(t.amount) || 0), 0);

      const salarySettlementTx = uniqueDebits.filter(t => t.type === 'salary_settlement' || t.type === 'payment' || t.salarySettlement);
      const salaryPaid = salarySettlementTx.reduce((sum, t) => sum + (Number(t.debit) || Number(t.amount) || 0), 0);

      const openingBalance = cumulativePreviousDue;
      const netPayable = (earnedSalary + otEarnings + commEarnings + openingBalance) - (advanceGiven + salaryPaid);

      const hasSalarySettlement = salarySettlementTx.length > 0;
      const isSettled = hasSalarySettlement || netPayable <= 0;

      let auditNote = "";
      if (mAtt.length === 0 && mTx.length === 0) {
        auditNote = "इस माह कोई उपस्थिति या लेनदेन दर्ज नहीं है।";
      } else if (hasSalarySettlement) {
        auditNote = `वेतन पूर्ण चुकता (कुल भुगतान: ₹${salaryPaid})। शेष ₹0 चुकता।`;
      } else if (netPayable > 0) {
        auditNote = `बकाया शुद्ध देय: ₹${netPayable} (हाजिरी: ${payableDays} दिन @ ₹${perDaySalary}/दिन)।`;
      } else {
        auditNote = `हिसाब बराबर / चुकता।`;
      }

      // Check if within requested [startYear/startMonth .. endYear/endMonth]
      const isInRange = (
        (curY > startYear || (curY === startYear && monthNum >= startMonth)) &&
        (curY < endYear || (curY === endYear && monthNum <= endMonth))
      );

      if (isInRange) {
        monthsReport.push({
          month: monthNum,
          year: yearNum,
          label: `${monthNamesHindi[curM]} ${yearNum}`,
          daysInMonth,
          daysConsidered,
          presentDays: presentCount,
          halfDays: halfDayCount,
          absentDays: absentCount,
          dailyAttendanceMap,
          presentDates,
          halfDayDates,
          absentDates,
          paidLeaves,
          payableDays,
          rate: perDaySalary,
          wageType: staff.wageType || 'daily',
          earnedSalary,
          overtimeEarnings: otEarnings,
          commissionEarnings: commEarnings,
          grossSalary: earnedSalary + otEarnings + commEarnings,
          openingBalance,
          advanceGiven,
          salaryPaid,
          bonusGiven,
          netPayable: Math.max(0, netPayable),
          isSettled,
          auditNote,
          transactions: mTx.map(t => ({
            _id: t._id,
            date: t.date,
            amount: Number(t.amount || t.debit || t.credit || 0),
            type: t.type,
            paymentMode: t.paymentMode || 'cash',
            notes: t.notes || ''
          }))
        });
      }

      // Carry forward (never double-add previous cumulative balance; only zero exact/rounding settlements)
      if (isSettled) {
        if (hasSalarySettlement && Math.abs(netPayable) <= 5) {
          cumulativePreviousDue = 0;
        } else if (netPayable < 0) {
          cumulativePreviousDue = netPayable;
        } else {
          cumulativePreviousDue = Math.max(0, netPayable);
        }
      } else {
        cumulativePreviousDue = netPayable;
      }

      curM++;
      if (curM > 11) {
        curM = 0;
        curY++;
      }
    }

    const totalEarnedSalary = monthsReport.reduce((s, m) => s + m.earnedSalary, 0);
    const totalAdvanceGiven = monthsReport.reduce((s, m) => s + m.advanceGiven, 0);
    const totalSalaryPaid = monthsReport.reduce((s, m) => s + m.salaryPaid, 0);
    const totalBonusGiven = monthsReport.reduce((s, m) => s + m.bonusGiven, 0);
    const totalPaidOut = totalAdvanceGiven + totalSalaryPaid + totalBonusGiven;
    const currentMonthReport = monthsReport[monthsReport.length - 1];
    const netCurrentDue = currentMonthReport ? currentMonthReport.netPayable : 0;

    res.json({
      success: true,
      staff: {
        _id: staff._id,
        name: staff.name,
        position: staff.position || staff.role || "Worker / Staff",
        wageType: staff.wageType || "daily",
        dailyRate: dailyRateVal,
        monthlySalary: monthlySalaryVal,
        mobile: staff.mobileNumber || staff.mobile || ""
      },
      range: {
        startMonth,
        startYear,
        endMonth,
        endYear,
        monthsCount: monthsReport.length
      },
      summary: {
        totalMonths: monthsReport.length,
        totalPresentDays: monthsReport.reduce((s, m) => s + m.presentDays, 0),
        totalAbsentDays: monthsReport.reduce((s, m) => s + m.absentDays, 0),
        totalPayableDays: monthsReport.reduce((s, m) => s + m.payableDays, 0),
        totalEarnedSalary,
        totalAdvanceGiven,
        totalSalaryPaid,
        totalBonusGiven,
        totalPaidOut,
        netCurrentDue,
        auditVerdict: (() => {
          const priorUnpaid = monthsReport.slice(0, -1).some(m => (m.netPayable || 0) > 0 && !m.isSettled);
          const openingPriorDue = monthsReport.length > 0 ? Math.max(0, Number(monthsReport[monthsReport.length - 1]?.openingBalance || 0)) : 0;
          if (netCurrentDue > 0) {
            return (priorUnpaid || openingPriorDue > 0)
              ? `⏳ पिछले माह का बकाया (₹${openingPriorDue.toLocaleString("en-IN")}) व चालू माह मिलाकर कुल शुद्ध देय: ₹${netCurrentDue.toLocaleString("en-IN")} है।`
              : `✅ सभी पूर्व माह पूर्णतः समायोजित हैं। केवल चालू माह का शुद्ध शेष देय: ₹${netCurrentDue.toLocaleString("en-IN")} है।`;
          }
          return "✅ सभी पूर्व एवं चालू माह का हिसाब पूर्णतः चुकता है।";
        })()
      },
      months: monthsReport
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const listStaff = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    // --- PHASE 2: SUPABASE PRIMARY READ (Instant & High Speed) ---
    try {
      const sbStaff = await getStaffFromSupabase({ companyId: req.companyId });
      if (sbStaff && sbStaff.length > 0) {
        return res.json({ success: true, staff: sbStaff, source: "supabase" });
      }
    } catch (sbErr) {
      console.warn("[Staff Controller] Supabase read fallback to Mongo:", sbErr.message);
    }

    // Auto-sync unlinked historical expenses before returning Mongo staff
    await autoBackfillStaffExpenses(req.companyId);

    const mongoStaff = await resolveCompanyStaffDocs(req.companyId);
    const sanitized = mongoStaff.map((doc) => {
      const obj = doc.toObject ? doc.toObject() : { ...doc };
      delete obj.bankDetails;
      delete obj.aadharNumber;
      return obj;
    });
    res.json({ success: true, staff: sanitized });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getStaffById = async (req, res) => {
  try {
    const { id } = req.params;
    const isMongoId = /^[0-9a-fA-F]{24}$/.test(id);

    // --- PHASE 2: SUPABASE PRIMARY READ ---
    try {
      const sbStaff = await getStaffByIdFromSupabase(id, req.companyId);
      if (sbStaff) {
        return res.json({ success: true, staff: sbStaff, source: "supabase" });
      }
    } catch (sbErr) {
      console.warn("[Staff Controller] getStaffById fallback to Mongo:", sbErr.message);
    }

    let staff = null;
    if (isMongoId) {
      staff = await Staff.findOne({ _id: id, companyId: req.companyId });
    }
    if (!staff) return res.status(404).json({ success: false, error: "Staff not found" });
    res.json({ success: true, staff });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const updateStaff = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const { id } = req.params;
    const isMongoId = /^[0-9a-fA-F]{24}$/.test(id);
    const { wageType, dailyRate, monthlySalary, salary, wageAmount, paidLeavesAllowed } = req.body;
    const isDaily = wageType === 'daily';

    let finalWageAmount = req.body.wageAmount;
    let finalSalary = req.body.salary;

    if (wageType) {
      if (isDaily) {
        finalWageAmount = Number(dailyRate || wageAmount || salary || 0);
        finalSalary = finalWageAmount * 30;
      } else {
        finalWageAmount = Number(monthlySalary || wageAmount || salary || 0);
        finalSalary = finalWageAmount;
      }
    }

    const updatePayload = {
      ...req.body,
      ...(wageType && { wageType: isDaily ? 'daily' : 'monthly', wageAmount: finalWageAmount, salary: finalSalary }),
      ...(paidLeavesAllowed !== undefined && { paidLeavesAllowed: Number(paidLeavesAllowed) }),
      updatedAt: new Date()
    };

    let staff = null;
    if (isMongoId) {
      staff = await Staff.findOneAndUpdate(
        { _id: id, companyId: req.companyId },
        { $set: updatePayload },
        { new: true }
      );
    } else {
      const phone = (req.body.mobileNumber || '').trim();
      const name = (req.body.name || '').trim();
      if (phone || name) {
        staff = await Staff.findOneAndUpdate(
          {
            companyId: req.companyId,
            $or: [
              ...(phone ? [{ mobileNumber: phone }] : []),
              ...(name ? [{ name }] : [])
            ]
          },
          { $set: updatePayload },
          { new: true }
        );
      }
    }

    const staffObj = staff ? staff.toObject() : { ...updatePayload, _id: id, id, companyId: req.companyId };

    // Sync credentials & role with User login record for mobile access
    if (req.body.role || req.body.password || req.body.mobileNumber || req.body.name) {
      try {
        const phone = (staffObj.mobileNumber || req.body.mobileNumber || '').trim();
        if (phone) {
          const userDoc = await User.findOne({ phone, companyId: req.companyId });
          if (userDoc) {
            if (req.body.name) userDoc.name = req.body.name.trim();
            if (req.body.role) userDoc.role = req.body.role.toLowerCase();
            if (req.body.password) {
              const salt = await bcryptjs.genSalt(10);
              userDoc.password = await bcryptjs.hash(req.body.password, salt);
            }
            await userDoc.save();
          } else {
            const rawPass = req.body.password || phone.slice(-4) || "1234";
            const salt = await bcryptjs.genSalt(10);
            const hashedPassword = await bcryptjs.hash(rawPass, salt);
            await User.create({
              name: staffObj.name,
              phone,
              email: `${phone}@vyaparbook.local`,
              password: hashedPassword,
              role: (req.body.role || staffObj.role || 'salesman').toLowerCase(),
              companyId: req.companyId,
              isActive: true,
              isVerified: true
            });
          }
        }
      } catch (userErr) {
        console.warn("Staff user account update sync warning:", userErr);
      }
    }

    await awaitDualWrite(syncStaffToSupabase(staffObj), "updateStaff");
    res.json({ success: true, staff: staffObj, message: "Staff updated successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const deleteStaff = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const { id } = req.params;
    const staff = await resolveStaffForCompany(req.companyId, id);
    if (staff) {
      await Staff.findByIdAndUpdate(
        staff._id,
        { $set: { isActive: false, updatedAt: new Date() } },
        { new: true }
      );
    }

    // Wait briefly for Supabase delete sync so immediate listStaff reads reflect removal
    await awaitDualWrite(syncStaffDeleteToSupabase(staff?._id || id), "deleteStaff");

    res.json({ success: true, message: "Staff deleted successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const deleteStaffTransaction = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }
    
    // Idempotency: only find non-deleted transactions
    const tx = await StaffTransaction.findOne(
      { _id: req.params.id, companyId: req.companyId, isDeleted: { $ne: true } }
    );
    if (!tx) return res.status(404).json({ success: false, error: "Transaction not found or already deleted" });

    // Soft delete the transaction
    tx.isDeleted = true;
    await tx.save();
    syncStaffTxToSupabase(tx).catch(e => console.warn("[Supabase Sync] staff tx delete note:", e.message));

    // Revert staff balance
    try {
      const staff = await Staff.findById(tx.staffId);
      if (staff) {
        if (tx.debit > 0) staff.balance += tx.debit;    // Was deducted, add back
        if (tx.credit > 0) staff.balance -= tx.credit;  // Was credited, remove
        await staff.save();
        syncStaffToSupabase(staff).catch(e => console.warn("[Supabase Sync] staff balance revert note:", e.message));
      }
    } catch (balErr) {
      console.warn("Staff balance revert warning:", balErr.message);
    }

    // Delete or unlink linked expense (2-way sync)
    try {
      let linkedExpense = null;
      if (tx.expenseId) {
        linkedExpense = await Expense.findOne({ _id: tx.expenseId, companyId: req.companyId });
      } else if (tx.staffId && tx.debit > 0) {
        linkedExpense = await Expense.findOne({ staffTransactionId: tx._id, companyId: req.companyId, isDeleted: { $ne: true } })
          || await Expense.findOne({ staffId: tx.staffId, companyId: req.companyId, amount: tx.debit, isDeleted: { $ne: true } });
      }

      if (linkedExpense) {
        const isPersonal = linkedExpense.expenseType === 'drawings' 
          || linkedExpense.expenseType === 'ghar_kharch' 
          || linkedExpense.expenseType === 'personal' 
          || Boolean(linkedExpense.familyMember);

        if (isPersonal) {
          // STRICT SAFETY: Do NOT delete the user's personal / ghar kharch expense!
          // Only unlink the staff transaction reference so personal expense remains intact.
          linkedExpense.staffId = undefined;
          linkedExpense.staffTransactionId = undefined;
          linkedExpense.isDeleted = false;
          await linkedExpense.save();
          syncExpenseToSupabase(linkedExpense).catch(e => console.warn("[Supabase Sync] unlinked expense note:", e.message));
        } else {
          // Operating staff expense: soft delete it
          linkedExpense.isDeleted = true;
          await linkedExpense.save();
          syncExpenseToSupabase(linkedExpense).catch(e => console.warn("[Supabase Sync] expense delete note:", e.message));

          // Revert bank balance if expense was bank-linked
          if (linkedExpense.bankAccountId && Number(linkedExpense.amount) > 0) {
            const bank = await BankAccount.findOne({ _id: linkedExpense.bankAccountId, companyId: req.companyId });
            if (bank) {
              const revAmt = Number(linkedExpense.amount);
              if (bank.accountType === "CC_OVERDRAFT") {
                bank.currentOutstanding = Math.max(0, (Number(bank.currentOutstanding) || 0) - revAmt);
              } else {
                bank.currentBalance = (Number(bank.currentBalance) || 0) + revAmt;
                bank.balance = bank.currentBalance;
              }
              bank.transactions.push({
                date: new Date(),
                type: "deposit",
                amount: revAmt,
                note: `स्टाफ लेनदेन हटाया (रिफंड): ${linkedExpense.title || 'खर्च'}`,
                referenceNo: `REV-STF-${tx._id}`
              });
              await bank.save();
              syncBankAccountToSupabase(bank).catch(() => {});
            }
          }
        }
      }
    } catch (expDelErr) {
      console.warn("Linked expense deletion warning:", expDelErr.message);
    }

    res.json({ success: true, message: "Transaction deleted successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

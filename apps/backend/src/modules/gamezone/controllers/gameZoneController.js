import mongoose from 'mongoose';
import GameZoneItem from '../models/gameZoneItem.js';
import GameZoneState from '../models/gameZoneState.js';
import Bill from '../../../model/bill.js';
import Company from '../../../model/company.js';
import { syncBillToSupabase, awaitDualWrite } from '../../../services/supabaseSyncService.js';

const invalidRequest = (error) => error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError;

const sendGameZoneError = (res, error) => {
  const status = invalidRequest(error) ? 400 : 500;
  res.status(status).json({
    success: false,
    message: status === 400 ? 'Invalid game zone item data' : 'Unable to process game zone item request',
    error: error.message,
  });
};

export const getGameZoneItems = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) {
      return res.status(400).json({ success: false, message: 'Company ID is missing' });
    }

    const items = await GameZoneItem.find({ companyId }).sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: items });
  } catch (error) {
    sendGameZoneError(res, error);
  }
};

export const getGameZoneItemById = async (req, res) => {
  try {
    const item = await GameZoneItem.findOne({ _id: req.params.id, companyId: req.companyId });
    if (!item) {
      return res.status(404).json({ success: false, message: 'Game zone item not found' });
    }

    res.status(200).json({ success: true, data: item });
  } catch (error) {
    sendGameZoneError(res, error);
  }
};

export const createGameZoneItem = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) {
      return res.status(400).json({ success: false, message: 'Company ID is missing' });
    }

    const item = await GameZoneItem.create({ ...req.body, companyId });
    res.status(201).json({ success: true, message: 'Game zone item created successfully', data: item });
  } catch (error) {
    sendGameZoneError(res, error);
  }
};

export const updateGameZoneItem = async (req, res) => {
  try {
    const item = await GameZoneItem.findOneAndUpdate(
      { _id: req.params.id, companyId: req.companyId },
      req.body,
      { new: true, runValidators: true }
    );

    if (!item) {
      return res.status(404).json({ success: false, message: 'Game zone item not found' });
    }

    res.status(200).json({ success: true, message: 'Game zone item updated successfully', data: item });
  } catch (error) {
    sendGameZoneError(res, error);
  }
};

export const deleteGameZoneItem = async (req, res) => {
  try {
    const item = await GameZoneItem.findOneAndDelete({ _id: req.params.id, companyId: req.companyId });
    if (!item) {
      return res.status(404).json({ success: false, message: 'Game zone item not found' });
    }

    res.status(200).json({ success: true, message: 'Game zone item deleted successfully' });
  } catch (error) {
    sendGameZoneError(res, error);
  }
};

export const getGameZoneSummary = async (req, res) => {
  try {
    const [total, active, maintenance] = await Promise.all([
      GameZoneItem.countDocuments({ companyId: req.companyId }),
      GameZoneItem.countDocuments({ companyId: req.companyId, status: 'active' }),
      GameZoneItem.countDocuments({ companyId: req.companyId, status: 'maintenance' }),
    ]);

    res.status(200).json({ success: true, data: { total, active, maintenance } });
  } catch (error) {
    sendGameZoneError(res, error);
  }
};

export const getGameZoneState = async (req, res) => {
  try {
    const doc = await GameZoneState.findOne({ companyId: req.companyId }).lean();
    res.status(200).json({ success: true, state: doc || null });
  } catch (error) {
    sendGameZoneError(res, error);
  }
};

export const saveGameZoneState = async (req, res) => {
  try {
    const allowed = ['branches', 'machines', 'selectedCard', 'cards', 'prizes', 'wristbandInventory', 'activePlaySessions', 'securityLogs'];
    const updates = {};
    for (const k of allowed) {
      if (req.body[k] !== undefined) updates[k] = req.body[k];
    }
    const doc = await GameZoneState.findOneAndUpdate(
      { companyId: req.companyId },
      { $set: updates },
      { new: true, upsert: true }
    );
    res.status(200).json({ success: true, state: doc });
  } catch (error) {
    sendGameZoneError(res, error);
  }
};

export const postGameZoneToDaybook = async (req, res) => {
  try {
    const {
      amount,
      gstRate = 18,
      paymentMethod = 'cash',
      customerName = 'GameZone Walk-in Customer',
      customerMobile = '',
      description = 'GameZone Daily Counter & Arcade Collection',
      items
    } = req.body;

    const grossAmt = Number(amount || 0);
    if (!Number.isFinite(grossAmt) || grossAmt <= 0) {
      return res.status(400).json({ success: false, message: 'Valid positive revenue amount is required' });
    }

    const rate = Number(gstRate ?? 18);
    const company = await Company.findById(req.companyId).lean();
    const isGstRegistered = company?.enableGst !== false && String(company?.gstType || '').toLowerCase() !== 'unregistered';
    const effectiveRate = isGstRegistered ? rate : 0;
    const taxable = effectiveRate > 0 ? +(grossAmt / (1 + effectiveRate / 100)).toFixed(2) : grossAmt;
    const taxAmt = +(grossAmt - taxable).toFixed(2);

    const billNo = `GZ-${Date.now().toString().slice(-6)}`;
    const normalizedItems = Array.isArray(items) && items.length > 0
      ? items.map((it) => ({
          name: it.name || description,
          quantity: Number(it.quantity || 1),
          rate: Number(it.rate || taxable),
          price: Number(it.rate || taxable),
          unit: it.unit || 'Session',
          gstRate: effectiveRate,
          taxable: Number(it.taxable || taxable),
          total: Number(it.total || grossAmt)
        }))
      : [{
          name: description,
          quantity: 1,
          rate: taxable,
          price: taxable,
          unit: 'Day Batch',
          gstRate: effectiveRate,
          taxable,
          total: grossAmt
        }];

    const pMode = String(paymentMethod || 'cash').toUpperCase() === 'UPI' ? 'UPI' : 'CASH';
    const bill = new Bill({
      companyId: req.companyId,
      billNumber: billNo,
      customerName,
      customerMobile,
      date: new Date(),
      orderType: 'gamezone',
      items: normalizedItems,
      total: taxable,
      tax: taxAmt,
      finalAmount: grossAmt,
      receivedAmount: grossAmt,
      balanceAmount: 0,
      paymentMode: pMode,
      paymentMethod: pMode === 'UPI' ? 'online' : 'cash',
      paymentStatus: 'paid',
      status: 'paid',
      notes: `GameZone Hub Auto-Post (${effectiveRate}% GST)`
    });

    await bill.save();
    await awaitDualWrite(syncBillToSupabase(bill), 'gamezonePostDaybook');

    await GameZoneState.findOneAndUpdate(
      { companyId: req.companyId },
      { $inc: { totalPostedRevenue: grossAmt }, $set: { lastPostedAt: new Date() } },
      { upsert: true }
    );

    res.status(201).json({
      success: true,
      message: `₹${grossAmt.toLocaleString('en-IN')} सफलतापूर्वक DayBook व GST (Tax: ₹${taxAmt}) में पोस्ट हो गया!`,
      bill
    });
  } catch (error) {
    sendGameZoneError(res, error);
  }
};

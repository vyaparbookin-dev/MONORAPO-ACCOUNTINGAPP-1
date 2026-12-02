import Return from "../model/return.js";
import Bill from "../model/bill.js";
import Party from "../model/party.js";
import PartyTransaction from "../model/PartyTransaction.js";
import { adjustStockForLineItems } from "../utils/stockUnitHelper.js";
import {
  syncPartyToSupabase,
  syncPartyTxToSupabase,
  awaitDualWrite
} from "../services/supabaseSyncService.js";

export const createReturn = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) return res.status(400).json({ success: false, message: "Company ID missing" });

    // Normalize both standard Return payloads and frontend Sales/Purchase Return screen aliases
    let {
      type,
      partyId,
      items = [],
      totalAmount,
      totalRefund,
      originalBillId,
      originalInvoiceNo,
      supplierName,
      reason,
      returnDate,
      date
    } = req.body;

    if (!type) {
      if (originalBillId) type = "sales_return";
      else if (supplierName || originalInvoiceNo) type = "purchase_return";
      else type = "sales_return";
    }

    let resolvedPartyId = partyId || null;
    if (!resolvedPartyId && originalBillId) {
      const origBill = await Bill.findOne({ _id: originalBillId, companyId }).lean().catch(() => null);
      if (origBill?.partyId) resolvedPartyId = origBill.partyId;
    }
    if (!resolvedPartyId && supplierName) {
      const escaped = String(supplierName).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const supParty = await Party.findOne({ companyId, name: { $regex: new RegExp(`^${escaped}$`, "i") } }).lean();
      if (supParty?._id) resolvedPartyId = supParty._id;
    }

    const cleanItems = (Array.isArray(items) ? items : []).map((it) => {
      const qty = Number(it.quantity || it.qty || 1);
      const rate = Number(it.rate || it.price || 0);
      return {
        productId: it.productId || undefined,
        name: it.name || "Item",
        quantity: qty,
        rate,
        unit: it.unit || "Pcs",
        total: Number(it.total ?? qty * rate)
      };
    });

    const resolvedTotal = Number(
      totalAmount ??
      totalRefund ??
      cleanItems.reduce((sum, it) => sum + Number(it.total || 0), 0)
    );

    // 1. Create Return Entry
    const returnEntry = new Return({
      ...req.body,
      type,
      partyId: resolvedPartyId || undefined,
      items: cleanItems,
      totalAmount: resolvedTotal,
      date: date || returnDate || new Date(),
      returnNumber: req.body.returnNumber || `RET-${Date.now().toString().slice(-6)}`,
      companyId
    });
    await returnEntry.save();

    // 2. Adjust Stock & BOM Raw Materials based on Return Type + Dual-Write Product stock to Supabase
    // Sales Return: +1 (stock restored). Purchase Return: -1 (stock returned to supplier).
    const stockSign = type === "sales_return" ? 1 : -1;
    await adjustStockForLineItems({
      companyId,
      items: cleanItems,
      sign: stockSign,
      contextLabel: "createReturnStock"
    });

    // 3. Party Ledger Update + Dual-Write to Supabase
    // Customer balances are positive (receivable): sales return reduces receivable (-)
    // Supplier payables are negative: purchase return reduces payable (+)
    if (resolvedPartyId && resolvedTotal > 0) {
      const balanceChange = type === "purchase_return" ? resolvedTotal : -resolvedTotal;

      const updatedParty = await Party.findByIdAndUpdate(
        resolvedPartyId,
        { $inc: { currentBalance: balanceChange } },
        { new: true }
      );

      // Add Ledger Transaction
      const retTx = await PartyTransaction.create({
        partyId: resolvedPartyId,
        companyId,
        date: date || returnDate || new Date(),
        details: `${type === "sales_return" ? "Sales Return" : "Purchase Return"} #${returnEntry.returnNumber}${reason ? ` - ${reason}` : ""}`,
        debit: type === "purchase_return" ? resolvedTotal : 0,
        credit: type === "sales_return" ? resolvedTotal : 0,
        type: "manual"
      });

      await Promise.all([
        updatedParty ? awaitDualWrite(syncPartyToSupabase(updatedParty), "returnParty") : Promise.resolve(),
        retTx ? awaitDualWrite(syncPartyTxToSupabase(retTx), "returnPartyTx") : Promise.resolve()
      ]);
    }

    res.status(201).json({ success: true, message: "Return processed & stock adjusted successfully", data: returnEntry });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getReturns = async (req, res) => {
  try {
    const returns = await Return.find({ companyId: req.companyId, isDeleted: { $ne: true } })
      .populate("partyId", "name")
      .sort({ date: -1 });
    res.status(200).json({ success: true, returns });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

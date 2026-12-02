import mongoose from "mongoose";
import Purchase from "../model/purchase.js";
import Product from "../model/product.js";
import Party from "../model/party.js";
import BankAccount from "../model/bankAccount.js";
import PartyTransaction from "../model/PartyTransaction.js";
import { Parser } from "json2csv";
import { logActivity } from "../utils/logger.js";
import { adjustStockForLineItems } from "../utils/stockUnitHelper.js";
import { syncPurchaseToSupabase, syncPurchaseDeleteToSupabase, syncPartyToSupabase, syncPartyTxToSupabase, awaitDualWrite, mongoIdToUuid } from "../services/supabaseSyncService.js";
import { supabase } from "../config/supabase.js";
import { getPurchasesFromSupabase, getPurchaseByIdFromSupabase } from "../services/supabaseReadService.js";

// Create a new Purchase Bill (Stock Inward)
export const createPurchase = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) return res.status(400).json({ success: false, message: "Company ID missing" });

    const { partyId, items = [], finalAmount, amountPaid = 0, paymentMethod } = req.body;

    // Resilient party resolution: handle Mongo ObjectId, Supabase UUID, or local offline party ID
    let matchedParty = null;
    const isMongoId = partyId && mongoose.Types.ObjectId.isValid(partyId);
    if (isMongoId) {
      matchedParty = await Party.findOne({ _id: partyId, companyId });
    }
    if (!matchedParty && partyId && supabase) {
      try {
        const pUuid = mongoIdToUuid(partyId);
        const { data: sbParty } = await supabase
          .from("parties")
          .select("*")
          .or(`id.eq.${pUuid},mongo_id.eq.${partyId}`)
          .maybeSingle();
        if (sbParty) {
          matchedParty = await Party.findOne({
            companyId,
            $or: [
              { name: new RegExp(`^${sbParty.name?.trim()}$`, "i") },
              ...(sbParty.phone ? [{ mobileNumber: sbParty.phone }] : [])
            ]
          });
        }
      } catch (e) {}
    }
    if (!matchedParty && (req.body.supplierName || req.body.supplier)) {
      const sName = (req.body.supplierName || req.body.supplier || "").trim();
      const escapedName = sName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      matchedParty = await Party.findOne({ companyId, name: { $regex: new RegExp("^" + escapedName + "$", "i") } });
    }
    if (!matchedParty) {
      const sName = (req.body.supplierName || req.body.supplier || "Supplier").trim();
      matchedParty = await Party.create({
        companyId,
        name: sName,
        mobileNumber: req.body.phone || req.body.mobileNumber || "9999999999",
        partyType: "supplier",
        currentBalance: 0,
        openingBalance: 0
      });
    }

    const resolvedPartyId = matchedParty._id;
    const supplierName = matchedParty.name || req.body.supplierName || req.body.supplier || "Supplier";
    const purNum = (req.body.purchaseNumber || req.body.billNumber || req.body.invoiceNo || req.body.invoiceNumber || `PUR-${Date.now().toString().slice(-6)}`).trim();
    const finalAmt = Number(finalAmount ?? req.body.totalAmount ?? req.body.total ?? 0);
    const amtPaid = Number(amountPaid ?? 0);
    const pendingAmount = finalAmt - amtPaid;

    const cleanItems = (Array.isArray(items) ? items : []).map(it => {
      const qty = Number(it.quantity || it.qty || 1);
      const rate = Number(it.rate || it.price || it.unitPrice || 0);
      const tot = Number(it.total || it.totalPrice || (qty * rate));
      return {
        productId: it.productId && mongoose.Types.ObjectId.isValid(it.productId) ? it.productId : undefined,
        name: it.name || "माल",
        quantity: qty,
        rate: rate,
        unit: it.unit || "Pcs",
        total: tot
      };
    });

    const pMethodClean = String(paymentMethod || (amtPaid > 0 ? "cash" : "credit")).toLowerCase();
    let targetBank = null;
    if (amtPaid > 0 && (req.body.bankAccountId || ["upi", "online", "bank", "cheque"].includes(pMethodClean))) {
      if (req.body.bankAccountId && mongoose.Types.ObjectId.isValid(req.body.bankAccountId)) {
        targetBank = await BankAccount.findOne({ _id: req.body.bankAccountId, companyId, isDeleted: { $ne: true } });
      } else if (pMethodClean === "upi" || pMethodClean === "online") {
        targetBank = await BankAccount.findOne({ companyId, isDefaultUPI: true, isDeleted: { $ne: true } })
          || await BankAccount.findOne({ companyId, isDeleted: { $ne: true } });
      } else {
        targetBank = await BankAccount.findOne({ companyId, accountType: "CURRENT", isDeleted: { $ne: true } })
          || await BankAccount.findOne({ companyId, isDeleted: { $ne: true } });
      }
    }

    // 1. UPDATE INVENTORY FIRST (resolves name-matched items so cleanItems carries exact productId)
    const { resolvedItemIds } = await adjustStockForLineItems({
      companyId,
      items: cleanItems,
      sign: 1,
      updateCostOnPurchase: true,
      contextLabel: "createPurchaseStock"
    });
    resolvedItemIds.forEach((pid, idx) => {
      if (cleanItems[idx] && !cleanItems[idx].productId) {
        cleanItems[idx].productId = pid;
      }
    });

    // 2. Create Purchase Bill Record
    const purchase = new Purchase({
      ...req.body,
      companyId,
      partyId: resolvedPartyId,
      supplierName,
      purchaseNumber: purNum,
      items: cleanItems,
      finalAmount: finalAmt,
      totalAmount: Number(req.body.totalAmount ?? finalAmt),
      amountPaid: amtPaid,
      bankAccountId: targetBank?._id || undefined,
      paymentStatus: amtPaid >= finalAmt ? "paid" : amtPaid > 0 ? "partial" : "unpaid",
      paymentMethod: ["cash", "cheque", "online", "credit", "upi", "bank"].includes(pMethodClean) ? pMethodClean : (amtPaid > 0 ? "cash" : "credit")
    });

    await purchase.save();

    // Deduct BankAccount if purchase payment made via Bank/UPI
    if (targetBank && amtPaid > 0) {
      targetBank.transactions.push({
        date: purchase.date || new Date(),
        type: "withdrawal",
        amount: amtPaid,
        note: `सप्लायर खरीद भुगतान #${purchase.purchaseNumber} (${supplierName})`,
        referenceNo: `PUR-${purchase._id}`
      });
      if (targetBank.accountType === "CC_OVERDRAFT") {
        targetBank.currentOutstanding = (Number(targetBank.currentOutstanding) || 0) + amtPaid;
      } else {
        targetBank.currentBalance = (Number(targetBank.currentBalance) || 0) - amtPaid;
      }
      await targetBank.save();
    }

    // 3. UPDATE SUPPLIER LEDGER (Accounts Payable)
    const updatedParty = await Party.findByIdAndUpdate(
      resolvedPartyId,
      { $inc: { currentBalance: -pendingAmount } },
      { new: true }
    );

    // Transaction entry for full purchase
    const purchaseTx = await PartyTransaction.create({
      partyId: resolvedPartyId,
      companyId,
      date: req.body.date || new Date(),
      details: `Purchase Bill #${purchase.purchaseNumber}`,
      debit: 0,
      credit: finalAmt,
      type: 'bill',
      billImageUrl: req.body.billImageUrl || "",
      billNumber: purchase.purchaseNumber,
      referenceBillId: purchase._id
    });

    // If immediate partial/full payment was made at time of purchase
    let advanceTx = null;
    if (amtPaid > 0) {
      advanceTx = await PartyTransaction.create({
        partyId: resolvedPartyId,
        companyId,
        date: req.body.date || new Date(),
        details: `Advance Payment for Purchase Bill #${purchase.purchaseNumber}`,
        debit: amtPaid,
        credit: 0,
        type: 'manual',
        billImageUrl: req.body.billImageUrl || "",
        referenceBillId: purchase._id
      });
    }

    // Audit Trail: Log this action
    await logActivity(req, `Recorded new Purchase #${purchase.purchaseNumber || purchase._id} for amount ₹${finalAmt}`);

    // Awaited Supabase Dual-Write across Purchase, Party & Transactions (products already synced above)
    await awaitDualWrite(
      Promise.all([
        syncPurchaseToSupabase(purchase),
        updatedParty ? syncPartyToSupabase(updatedParty) : Promise.resolve(),
        purchaseTx ? syncPartyTxToSupabase(purchaseTx, resolvedPartyId) : Promise.resolve(),
        advanceTx ? syncPartyTxToSupabase(advanceTx, resolvedPartyId) : Promise.resolve(),
      ]),
      "createPurchase"
    );

    res.status(201).json({ success: true, message: "Purchase recorded and stock updated successfully!", purchase });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Export all purchases to CSV format
export const exportPurchasesCSV = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing." });
    }
    
    // Fetch all non-deleted purchases for this company
    const purchases = await Purchase.find({ companyId: req.companyId, isDeleted: false })
                                    .populate("partyId", "name")
                                    .sort({ date: -1 });

    // Define columns for CSV
    const fields = ['Purchase Number', 'Date', 'Supplier Name', 'Payment Status', 'Payment Method', 'Total Amount', 'Amount Paid'];
    
    // Map database data to CSV columns
    const csvData = purchases.map(p => ({
      'Purchase Number': p.purchaseNumber || 'N/A',
      'Date': new Date(p.date || p.createdAt).toLocaleDateString(),
      'Supplier Name': p.partyId ? p.partyId.name : 'Unknown',
      'Payment Status': p.paymentStatus?.toUpperCase() || 'N/A',
      'Payment Method': p.paymentMethod || 'N/A',
      'Total Amount': p.finalAmount || 0,
      'Amount Paid': p.amountPaid || 0
    }));

    const json2csvParser = new Parser({ fields });
    const csv = json2csvParser.parse(csvData);

    // Send file to client
    res.header('Content-Type', 'text/csv');
    res.attachment(`Purchases_Export_${Date.now()}.csv`);
    return res.send(csv);
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Update an existing Purchase (with Stock & Supplier Ledger diffing)
export const updatePurchase = async (req, res) => {
  try {
    const { id } = req.params;
    const { companyId } = req;
    const isMongoId = /^[0-9a-fA-F]{24}$/.test(id);
    if (!isMongoId) return res.status(400).json({ success: false, message: "Valid Purchase ID required for update" });

    const oldPurchase = await Purchase.findOne({ _id: id, companyId, isDeleted: { $ne: true } });
    if (!oldPurchase) return res.status(404).json({ success: false, message: "Purchase not found" });

    // 1. Revert old stock & old supplier balance & old bank payment
    if (Array.isArray(oldPurchase.items) && oldPurchase.items.length > 0) {
      await adjustStockForLineItems({ companyId, items: oldPurchase.items, sign: -1, contextLabel: "updatePurchaseRevert" });
    }
    const oldPending = Number(oldPurchase.finalAmount || 0) - Number(oldPurchase.amountPaid || 0);
    if (oldPurchase.partyId && oldPending !== 0) {
      await Party.findByIdAndUpdate(oldPurchase.partyId, { $inc: { currentBalance: oldPending } });
    }
    if (oldPurchase.bankAccountId && Number(oldPurchase.amountPaid || 0) > 0) {
      const oldBank = await BankAccount.findOne({ _id: oldPurchase.bankAccountId, companyId });
      if (oldBank) {
        const revAmt = Number(oldPurchase.amountPaid);
        if (oldBank.accountType === "CC_OVERDRAFT") oldBank.currentOutstanding = Math.max(0, (Number(oldBank.currentOutstanding) || 0) - revAmt);
        else oldBank.currentBalance = (Number(oldBank.currentBalance) || 0) + revAmt;
        await oldBank.save();
      }
    }

    // 2. Apply new items & amounts
    const newItems = Array.isArray(req.body.items) ? req.body.items : oldPurchase.items;
    const cleanItems = newItems.map((it) => {
      const qty = Number(it.quantity || it.qty || 1);
      const rate = Number(it.rate || it.price || 0);
      return {
        productId: it.productId && mongoose.Types.ObjectId.isValid(it.productId) ? it.productId : undefined,
        name: it.name || "माल",
        quantity: qty,
        rate,
        unit: it.unit || "Pcs",
        total: Number(it.total ?? qty * rate)
      };
    });
    const { resolvedItemIds } = await adjustStockForLineItems({
      companyId,
      items: cleanItems,
      sign: 1,
      updateCostOnPurchase: true,
      contextLabel: "updatePurchaseApply"
    });
    resolvedItemIds.forEach((pid, idx) => {
      if (cleanItems[idx] && !cleanItems[idx].productId) cleanItems[idx].productId = pid;
    });

    const newFinal = Number(req.body.finalAmount ?? oldPurchase.finalAmount ?? 0);
    const newPaid = Number(req.body.amountPaid ?? oldPurchase.amountPaid ?? 0);
    const newPending = newFinal - newPaid;
    const updated = await Purchase.findByIdAndUpdate(
      id,
      {
        $set: {
          ...req.body,
          items: cleanItems,
          finalAmount: newFinal,
          amountPaid: newPaid,
          paymentStatus: newPaid >= newFinal ? "paid" : newPaid > 0 ? "partial" : "unpaid",
          updatedAt: new Date()
        }
      },
      { new: true }
    );

    let updatedParty = null;
    if (updated?.partyId) {
      updatedParty = await Party.findByIdAndUpdate(updated.partyId, { $inc: { currentBalance: -newPending } }, { new: true });
    }

    await awaitDualWrite(
      Promise.all([
        updated ? syncPurchaseToSupabase(updated) : Promise.resolve(),
        updatedParty ? syncPartyToSupabase(updatedParty) : Promise.resolve(),
      ]),
      "updatePurchase"
    );

    res.json({ success: true, purchase: updated });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Soft Delete a Purchase (with Stock, Bank & Supplier Ledger Revert)
export const deletePurchase = async (req, res) => {
  try {
    const { id } = req.params;
    const isMongoId = /^[0-9a-fA-F]{24}$/.test(id);

    let oldPurchase = null;
    if (isMongoId) {
      oldPurchase = await Purchase.findOne({ 
        _id: id, 
        companyId: req.companyId, 
        isDeleted: { $ne: true } 
      });
    } else {
      const candidates = await Purchase.find({ companyId: req.companyId, isDeleted: { $ne: true } }).lean();
      oldPurchase = candidates.find((c) => mongoIdToUuid(c._id) === id) || await getPurchaseByIdFromSupabase(id, req.companyId);
    }
    if (!oldPurchase) return res.status(404).json({ success: false, error: "Purchase not found or already deleted" });

    const resolvedMongoPurchaseId = oldPurchase._id && /^[0-9a-fA-F]{24}$/.test(String(oldPurchase._id)) ? oldPurchase._id : null;
    if (resolvedMongoPurchaseId) {
      await Purchase.findOneAndUpdate(
        { _id: resolvedMongoPurchaseId, companyId: req.companyId },
        { isDeleted: true },
        { new: true }
      );
    }

    // 1. REVERT INVENTORY (Reduce stock added on purchase, supporting name-matched items, UUIDs & unit conversion)
    if (Array.isArray(oldPurchase.items) && oldPurchase.items.length > 0) {
      await adjustStockForLineItems({
        companyId: req.companyId,
        items: oldPurchase.items,
        sign: -1,
        contextLabel: "deletePurchaseStock"
      });
    }

    // 1B. Revert Bank deduction if paid via Bank/UPI
    if (oldPurchase.bankAccountId && Number(oldPurchase.amountPaid || 0) > 0) {
      try {
        const bank = await BankAccount.findOne({ _id: oldPurchase.bankAccountId, companyId: req.companyId });
        if (bank) {
          const revAmt = Number(oldPurchase.amountPaid);
          if (bank.accountType === "CC_OVERDRAFT") bank.currentOutstanding = Math.max(0, (Number(bank.currentOutstanding) || 0) - revAmt);
          else bank.currentBalance = (Number(bank.currentBalance) || 0) + revAmt;
          bank.transactions.push({
            date: new Date(),
            type: "deposit",
            amount: revAmt,
            note: `खरीद बिल डिलीट (रिफंड): #${oldPurchase.purchaseNumber || id}`,
            referenceNo: `REV-PUR-${oldPurchase._id || id}`
          });
          await bank.save();
        }
      } catch (bErr) {
        console.warn("Purchase bank revert note:", bErr.message);
      }
    }

    // 2. REVERT SUPPLIER BALANCE & LEDGER
    let resolvedPartyObjId = (oldPurchase.partyId && /^[0-9a-fA-F]{24}$/.test(String(oldPurchase.partyId))) ? oldPurchase.partyId : null;
    if (!resolvedPartyObjId && oldPurchase.partyId) {
      const allParties = await Party.find({ companyId: req.companyId }).select("_id").lean();
      const matchedP = allParties.find((p) => mongoIdToUuid(p._id) === String(oldPurchase.partyId));
      if (matchedP) resolvedPartyObjId = matchedP._id;
    }
    if (resolvedPartyObjId) {
      const finalAmt = Number(oldPurchase.finalAmount || 0);
      const paidAmt = Number(oldPurchase.amountPaid || 0);
      const pendingAmt = finalAmt - paidAmt;

      if (pendingAmt !== 0) {
        const updatedParty = await Party.findByIdAndUpdate(
          resolvedPartyObjId,
          { $inc: { currentBalance: pendingAmt } },
          { new: true }
        );
        if (updatedParty) {
          await awaitDualWrite(syncPartyToSupabase(updatedParty), "deletePurchaseParty");
        }
      }

      if (resolvedMongoPurchaseId) {
        await PartyTransaction.updateMany(
          { referenceBillId: resolvedMongoPurchaseId, companyId: req.companyId },
          { $set: { isDeleted: true } }
        );
      }
      if (supabase && oldPurchase.purchaseNumber) {
        const coUuid = mongoIdToUuid(req.companyId);
        await awaitDualWrite(
          supabase
            .from('party_transactions')
            .delete()
            .eq('company_id', coUuid)
            .ilike('details', `%#${oldPurchase.purchaseNumber}%`),
          "deletePurchaseTx"
        );
      }
    }

    // Supabase Dual-Write Deletion
    await awaitDualWrite(syncPurchaseDeleteToSupabase(id), "deletePurchase");

    await logActivity(req, `Deleted Purchase #${oldPurchase.purchaseNumber || id} | Supplier: ${oldPurchase?.supplierName || 'Unknown'}, Amount was: ₹${oldPurchase?.finalAmount || 0}`);

    res.json({ success: true, message: "Purchase deleted and inventory/supplier ledger reverted successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Get all Purchases for a company
export const getPurchases = async (req, res) => {
  try {
    // Pagination parameters URL query se nikalenge (e.g., ?page=1&limit=50)
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const skip = (page - 1) * limit;

    // --- PHASE 2: SUPABASE PRIMARY READ ---
    try {
      const sbPurchases = await getPurchasesFromSupabase({ companyId: req.companyId, limit: req.query.limit || 100 });
      if (sbPurchases && sbPurchases.length > 0) {
        const total = sbPurchases.length;
        const paged = limit === 'all' ? sbPurchases : sbPurchases.slice(skip, skip + limit);
        return res.status(200).json({ 
          success: true, 
          purchases: paged,
          pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
          source: "supabase"
        });
      }
    } catch (sbErr) {
      console.warn("[Purchase Controller] getPurchases fallback to Mongo:", sbErr.message);
    }

    const filter = { companyId: req.companyId, isDeleted: false };

    // Promise.all se data aur count dono ek saath fetch honge (Speed double ho jayegi)
    const [purchases, totalPurchases] = await Promise.all([
      Purchase.find(filter)
        .populate("partyId", "name mobileNumber")
        .sort({ date: -1 })
        .skip(skip)
        .limit(limit),
      Purchase.countDocuments(filter)
    ]);

    res.status(200).json({ 
      success: true, 
      purchases,
      pagination: { total: totalPurchases, page, limit, totalPages: Math.ceil(totalPurchases / limit) }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Get single Purchase details
export const getPurchaseById = async (req, res) => {
  try {
    const { id } = req.params;
    const isMongoId = /^[0-9a-fA-F]{24}$/.test(id);

    // --- PHASE 2: SUPABASE PRIMARY READ ---
    try {
      const sbPurchase = await getPurchaseByIdFromSupabase(id, req.companyId);
      if (sbPurchase) {
        return res.status(200).json({ success: true, purchase: sbPurchase, source: "supabase" });
      }
    } catch (sbErr) {
      console.warn("[Purchase Controller] getPurchaseById fallback to Mongo:", sbErr.message);
    }

    if (!isMongoId) {
      return res.status(404).json({ success: false, message: "Purchase not found" });
    }

    const purchase = await Purchase.findOne({ _id: id, companyId: req.companyId })
                                   .populate("partyId", "name address gstNumber");
    if (!purchase) return res.status(404).json({ success: false, message: "Purchase not found" });
    res.status(200).json({ success: true, purchase });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
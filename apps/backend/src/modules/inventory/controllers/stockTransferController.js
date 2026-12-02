import StockTransfer from "../models/stockTransfer.js";
import Product from "../models/product.js";
import Warehouse from "../models/warehouse.js";
import Company from "../../../model/company.js";
import { mongoIdToUuid, syncProductToSupabase, awaitDualWrite } from "../../../services/supabaseSyncService.js";
import { resolveProductForCompany } from "../../../utils/stockUnitHelper.js";
import mongoose from "mongoose";

const ACTIVE_MOVE_STATUSES = ["completed", "dispatched", "received"];

async function applyTransferStockDelta(transfer, companyId, direction = 1) {
  const fromWh = transfer.fromWarehouseId ? String(transfer.fromWarehouseId) : "";
  const toWh = transfer.toWarehouseId ? String(transfer.toWarehouseId) : "";
  const updatedProds = [];

  for (const item of transfer.items || []) {
    if (!item.productId) continue;
    const product = await Product.findOne({ _id: item.productId, companyId });
    if (!product) continue;

    if (!Array.isArray(product.stockLocations)) product.stockLocations = [];
    const curTotalStock = Number(product.currentStock ?? product.stock ?? 0);

    if (fromWh) {
      const fIdx = product.stockLocations.findIndex((l) => String(l.warehouseId) === fromWh);
      if (fIdx >= 0) {
        product.stockLocations[fIdx].quantity = Math.max(0, Number(product.stockLocations[fIdx].quantity || 0) - direction * item.quantity);
      } else if (direction > 0) {
        const allocatedOther = product.stockLocations.reduce((s, l) => s + Number(l.quantity || 0), 0);
        const remainingInSource = Math.max(0, curTotalStock - allocatedOther - item.quantity);
        product.stockLocations.push({ warehouseId: transfer.fromWarehouseId, quantity: remainingInSource });
      }
    }

    if (toWh) {
      const tIdx = product.stockLocations.findIndex((l) => String(l.warehouseId) === toWh);
      if (tIdx >= 0) {
        product.stockLocations[tIdx].quantity = Math.max(0, Number(product.stockLocations[tIdx].quantity || 0) + direction * item.quantity);
      } else if (direction > 0) {
        product.stockLocations.push({ warehouseId: transfer.toWarehouseId, quantity: item.quantity });
      }
    }

    await product.save();
    updatedProds.push(product);
  }

  if (updatedProds.length > 0) {
    await awaitDualWrite(Promise.all(updatedProds.map((p) => syncProductToSupabase(p))), "stockTransfer");
  }
}

const getCompanyObjectId = async (coId) => {
  const coIdStr = String(coId || "");
  if (mongoose.Types.ObjectId.isValid(coIdStr)) {
    return new mongoose.Types.ObjectId(coIdStr);
  }
  try {
    const allCompanies = await Company.find({}, { _id: 1 }).lean();
    for (const c of allCompanies) {
      if (mongoIdToUuid(c._id) === coIdStr) {
        return c._id;
      }
    }
  } catch (e) {}
  return coId;
};

// Auto-generate sequential Challan number (e.g. STC-2026-0001)
const generateChallanNumber = async (companyId) => {
  const year = new Date().getFullYear();
  const prefix = `STC-${year}-`;
  
  const lastTransfer = await StockTransfer.findOne({
    companyId,
    transferNumber: { $regex: `^${prefix}` }
  }).sort({ createdAt: -1 }).lean();

  let nextSeq = 1;
  if (lastTransfer && lastTransfer.transferNumber) {
    const parts = lastTransfer.transferNumber.split("-");
    const lastNum = parseInt(parts[parts.length - 1], 10);
    if (!isNaN(lastNum)) {
      nextSeq = lastNum + 1;
    }
  }

  return `${prefix}${String(nextSeq).padStart(4, "0")}`;
};

export const initiateTransfer = async (req, res) => {
  try {
    const rawCoId = req.companyId;
    if (!rawCoId) return res.status(400).json({ success: false, message: "Company ID is missing" });

    const companyId = await getCompanyObjectId(rawCoId);
    const {
      fromWarehouseId,
      toWarehouseId,
      fromBranchId,
      toBranchId,
      fromLocationName,
      toLocationName,
      vehicleNumber,
      driverName,
      driverPhone,
      ewayBillNumber,
      items,
      notes,
      date,
      status = "completed"
    } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: "कृपया ट्रांसफर करने के लिए कम से कम एक उत्पाद जोड़ें" });
    }

    if (fromWarehouseId && toWarehouseId && String(fromWarehouseId) === String(toWarehouseId)) {
      return res.status(400).json({ success: false, message: "भेजने वाला गोदाम और प्राप्तकर्ता गोदाम अलग-अलग होने चाहिए" });
    }

    // Resolve & enforce companyId ownership on warehouses
    let resolvedFromName = fromLocationName || "";
    let resolvedToName = toLocationName || "";

    if (fromWarehouseId) {
      if (!mongoose.Types.ObjectId.isValid(fromWarehouseId)) {
        return res.status(400).json({ success: false, message: "अमान्य स्रोत गोदाम ID" });
      }
      const whFrom = await Warehouse.findOne({ _id: fromWarehouseId, companyId }).lean();
      if (!whFrom) return res.status(404).json({ success: false, message: "स्रोत गोदाम नहीं मिला" });
      resolvedFromName = whFrom.name;
    }
    if (toWarehouseId) {
      if (!mongoose.Types.ObjectId.isValid(toWarehouseId)) {
        return res.status(400).json({ success: false, message: "अमान्य गंतव्य गोदाम ID" });
      }
      const whTo = await Warehouse.findOne({ _id: toWarehouseId, companyId }).lean();
      if (!whTo) return res.status(404).json({ success: false, message: "गंतव्य गोदाम नहीं मिला" });
      resolvedToName = whTo.name;
    }

    const challanNumber = await generateChallanNumber(companyId);

    // Calculate totals and enrich item data (supports Mongo ObjectId or Supabase UUID)
    let totalQty = 0;
    let totalAmt = 0;
    const enrichedItems = [];

    for (const item of items) {
      const qty = Math.max(0, Number(item.quantity || 0));
      if (qty <= 0) continue;

      let pName = item.name || "Unknown Product";
      let pRate = Number(item.rate || item.purchasePrice || item.sellingPrice || 0);
      let pUnit = item.unit || "Pcs";
      let resolvedProdId = mongoose.Types.ObjectId.isValid(item.productId) ? item.productId : undefined;

      const prod = await resolveProductForCompany(companyId, item.productId, item.name);
      if (prod) {
        resolvedProdId = prod._id;
        pName = prod.name;
        pRate = pRate || Number(prod.purchasePrice ?? prod.costPrice ?? prod.sellingPrice ?? 0);
        pUnit = prod.unit || pUnit;

        if (ACTIVE_MOVE_STATUSES.includes(status) && fromWarehouseId) {
          const locs = Array.isArray(prod.stockLocations) ? prod.stockLocations : [];
          const fromLoc = locs.find((l) => String(l.warehouseId) === String(fromWarehouseId));
          const otherStock = locs.filter((l) => String(l.warehouseId) !== String(fromWarehouseId)).reduce((s, l) => s + Number(l.quantity || 0), 0);
          const avail = fromLoc ? Number(fromLoc.quantity || 0) : Math.max(0, Number(prod.currentStock ?? prod.stock ?? 0) - otherStock);
          if (avail < qty) {
            return res.status(400).json({
              success: false,
              message: `स्रोत गोदाम में "${prod.name}" का पर्याप्त स्टॉक नहीं है (उपलब्ध: ${avail}, मांगा: ${qty})`
            });
          }
        }
      }

      const itemTotal = Math.round(qty * pRate * 100) / 100;
      totalQty += qty;
      totalAmt += itemTotal;

      enrichedItems.push({
        productId: resolvedProdId,
        name: pName,
        quantity: qty,
        unit: pUnit,
        rate: pRate,
        total: itemTotal,
        notes: item.notes || ""
      });
    }

    if (enrichedItems.length === 0) {
      return res.status(400).json({ success: false, message: "कोई मान्य उत्पाद मात्रा नहीं मिली" });
    }

    // Create Stock Transfer Challan
    const transfer = new StockTransfer({
      transferNumber: challanNumber,
      companyId,
      fromBranchId: fromBranchId && mongoose.Types.ObjectId.isValid(fromBranchId) ? fromBranchId : undefined,
      toBranchId: toBranchId && mongoose.Types.ObjectId.isValid(toBranchId) ? toBranchId : undefined,
      fromWarehouseId: fromWarehouseId && mongoose.Types.ObjectId.isValid(fromWarehouseId) ? fromWarehouseId : undefined,
      toWarehouseId: toWarehouseId && mongoose.Types.ObjectId.isValid(toWarehouseId) ? toWarehouseId : undefined,
      fromLocationName: resolvedFromName || "मुख्य दुकान",
      toLocationName: resolvedToName || "अन्य गोदाम",
      vehicleNumber: vehicleNumber || "",
      driverName: driverName || "",
      driverPhone: driverPhone || "",
      ewayBillNumber: ewayBillNumber || "",
      items: enrichedItems,
      totalQuantity: totalQty,
      totalAmount: totalAmt,
      date: date ? new Date(date) : new Date(),
      notes: notes || "",
      status: status || "completed",
      isDeleted: false
    });

    await transfer.save();

    // LIVE STOCK ADJUSTMENT: Update Product stockLocations
    if (ACTIVE_MOVE_STATUSES.includes(status)) {
      await applyTransferStockDelta(transfer, companyId, 1);
    }

    const populated = await StockTransfer.findById(transfer._id)
      .populate("fromWarehouseId", "name location address")
      .populate("toWarehouseId", "name location address")
      .lean();

    res.status(201).json({
      success: true,
      message: `स्टॉक ट्रांसफर चालान #${challanNumber} सफलतापूर्वक जनरेट हुआ`,
      data: populated || transfer
    });
  } catch (error) {
    console.error("[initiateTransfer] Error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getTransfers = async (req, res) => {
  try {
    const rawCoId = req.companyId;
    if (!rawCoId) return res.status(400).json({ success: false, message: "Company ID missing" });

    const companyId = await getCompanyObjectId(rawCoId);
    const { status, search, startDate, endDate } = req.query;

    const filter = { companyId, isDeleted: { $ne: true } };

    if (status && status !== 'all') {
      filter.status = status;
    }

    if (startDate && endDate) {
      filter.date = {
        $gte: new Date(startDate),
        $lte: new Date(new Date(endDate).setHours(23, 59, 59, 999))
      };
    }

    let transfers = await StockTransfer.find(filter)
      .populate("fromWarehouseId", "name location address managerName phone")
      .populate("toWarehouseId", "name location address managerName phone")
      .sort({ date: -1, createdAt: -1 })
      .lean();

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      transfers = transfers.filter(t => 
        (t.transferNumber && t.transferNumber.toLowerCase().includes(q)) ||
        (t.fromLocationName && t.fromLocationName.toLowerCase().includes(q)) ||
        (t.toLocationName && t.toLocationName.toLowerCase().includes(q)) ||
        (t.vehicleNumber && t.vehicleNumber.toLowerCase().includes(q)) ||
        (t.driverName && t.driverName.toLowerCase().includes(q))
      );
    }

    res.status(200).json({
      success: true,
      data: transfers,
      count: transfers.length
    });
  } catch (error) {
    console.error("[getTransfers] Error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getTransferById = async (req, res) => {
  try {
    const rawCoId = req.companyId;
    const { id } = req.params;
    const companyId = await getCompanyObjectId(rawCoId);

    const transfer = await StockTransfer.findOne({ _id: id, companyId, isDeleted: { $ne: true } })
      .populate("fromWarehouseId", "name location address managerName phone")
      .populate("toWarehouseId", "name location address managerName phone")
      .populate("items.productId", "name sku unit barcode")
      .lean();

    if (!transfer) {
      return res.status(404).json({ success: false, message: "चालान नहीं मिला" });
    }

    res.status(200).json({ success: true, data: transfer });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const updateTransferStatus = async (req, res) => {
  try {
    const rawCoId = req.companyId;
    const { id } = req.params;
    const { status, receivedBy, notes } = req.body;
    const companyId = await getCompanyObjectId(rawCoId);

    const transfer = await StockTransfer.findOne({ _id: id, companyId });
    if (!transfer) {
      return res.status(404).json({ success: false, message: "चालान नहीं मिला" });
    }

    const wasMoved = ACTIVE_MOVE_STATUSES.includes(transfer.status);
    const willMove = ACTIVE_MOVE_STATUSES.includes(status);

    // Reverse only if stock had actually been moved previously
    if (status === 'cancelled' && wasMoved) {
      await applyTransferStockDelta(transfer, companyId, -1);
    } else if (!wasMoved && willMove) {
      await applyTransferStockDelta(transfer, companyId, 1);
    }

    transfer.status = status || transfer.status;
    if (status === 'received' || status === 'completed') {
      transfer.receivedDate = new Date();
      if (receivedBy) transfer.receivedBy = receivedBy;
    }
    if (notes) transfer.notes = notes;

    await transfer.save();
    res.status(200).json({ success: true, message: "चालान स्थिति अपडेट हो गई", data: transfer });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const deleteTransfer = async (req, res) => {
  try {
    const rawCoId = req.companyId;
    const { id } = req.params;
    const companyId = await getCompanyObjectId(rawCoId);

    const existing = await StockTransfer.findOne({ _id: id, companyId, isDeleted: { $ne: true } });
    if (existing && ACTIVE_MOVE_STATUSES.includes(existing.status)) {
      await applyTransferStockDelta(existing, companyId, -1);
    }
    await StockTransfer.findOneAndUpdate({ _id: id, companyId }, { isDeleted: true, status: 'cancelled' });
    res.status(200).json({ success: true, message: "चालान हटा दिया गया" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

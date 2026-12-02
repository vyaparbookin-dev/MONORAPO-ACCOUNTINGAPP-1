import mongoose from "mongoose";
import Product from "../model/product.js";
import { syncProductToSupabase, awaitDualWrite, mongoIdToUuid } from "../services/supabaseSyncService.js";

const UNIT_GROUPS = {
  weight: { KG: 1, KGS: 1, KILOGRAM: 1, GM: 0.001, G: 0.001, GRAM: 0.001, GRAMS: 0.001, QTL: 100, QUINTAL: 100, TON: 1000, MT: 1000 },
  volume: { LTR: 1, L: 1, LITRE: 1, LITER: 1, ML: 0.001, MILLILITRE: 0.001 },
  length: { MTR: 1, M: 1, METER: 1, METRE: 1, CM: 0.01, MM: 0.001, FT: 0.3048, FEET: 0.3048, INCH: 0.0254, IN: 0.0254 },
  area: { SQFT: 1, SQM: 10.7639104, BRASS: 100 },
  count: { PCS: 1, PC: 1, PIECE: 1, PIECES: 1, NOS: 1, NO: 1, NAG: 1, DZN: 12, DOZEN: 12 },
};

const normUnit = (u) => String(u || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Converts a line/recipe quantity into the target product's base stock unit.
 * Supports product-specific compound units (secondaryUnit + conversionRate) as well as metric/imperial families.
 */
export function convertQtyToProductUnit(qty, fromUnitRaw, product) {
  const numQty = Number(qty || 0);
  if (!Number.isFinite(numQty) || numQty === 0) return 0;

  const fromU = normUnit(fromUnitRaw);
  const toU = normUnit(product?.unit || "PCS");
  if (!fromU || !toU || fromU === toU) return numQty;

  const secU = normUnit(product?.secondaryUnit);
  const convRate = Number(product?.conversionRate || 1);
  if (secU && convRate > 0) {
    if (fromU === secU && toU === normUnit(product.unit)) return numQty * convRate;
    if (fromU === normUnit(product.unit) && toU === secU) return numQty / convRate;
  }

  // Handle composite volume/weight packs like "20L Pack" / "10L" / "5KG Bag" -> base LTR or KG
  const packVolMatch = String(fromUnitRaw || "").trim().match(/^(\d+(?:\.\d+)?)\s*(?:L|LTR|LITRE|LITER)\s*(?:PACK|CAN|BUCKET|TIN|DRUM)?$/i);
  if (packVolMatch && UNIT_GROUPS.volume[toU] !== undefined) {
    const litres = numQty * parseFloat(packVolMatch[1]);
    return litres / UNIT_GROUPS.volume[toU];
  }
  const packWtMatch = String(fromUnitRaw || "").trim().match(/^(\d+(?:\.\d+)?)\s*(?:KG|KGS)\s*(?:BAG|PACK|SACK)?$/i);
  if (packWtMatch && UNIT_GROUPS.weight[toU] !== undefined) {
    const kgs = numQty * parseFloat(packWtMatch[1]);
    return kgs / UNIT_GROUPS.weight[toU];
  }

  for (const group of Object.values(UNIT_GROUPS)) {
    if (group[fromU] !== undefined && group[toU] !== undefined) {
      return (numQty * group[fromU]) / group[toU];
    }
  }

  return numQty;
}

/**
 * Resolves a Product belonging to companyId from ObjectId, UUID, or exact trimmed name.
 */
export async function resolveProductForCompany(companyId, productId, name) {
  if (productId && mongoose.Types.ObjectId.isValid(String(productId))) {
    const byId = await Product.findOne({ _id: productId, companyId });
    if (byId) return byId;
  }
  if (productId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(productId))) {
    const allProds = await Product.find({ companyId }).select("_id").lean();
    const matched = allProds.find((p) => mongoIdToUuid(p._id) === String(productId));
    if (matched) return Product.findById(matched._id);
  }
  if (name && String(name).trim()) {
    const escaped = String(name).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return Product.findOne({ companyId, name: { $regex: new RegExp(`^${escaped}$`, "i") } });
  }
  return null;
}

/**
 * Adjusts Product & BOM raw material stock uniformly and syncs all affected products to Supabase.
 * @param {Object} opts
 * @param {String|ObjectId} opts.companyId
 * @param {Array} opts.items - Line items ({ productId, name, quantity, qty, unit, rate })
 * @param {Number} opts.sign - -1 to deduct stock (sale/purchase return), +1 to add/restore stock (purchase/sales return/bill revert)
 * @param {Boolean} opts.updateCostOnPurchase - Optional: update product.costPrice from item.rate when > 0
 * @param {String} opts.contextLabel - Log context tag
 * @returns {Promise<{ updatedProducts: Array, resolvedItemIds: Map }>}
 */
export async function adjustStockForLineItems({
  companyId,
  items = [],
  sign = -1,
  updateCostOnPurchase = false,
  contextLabel = "stockAdjust"
}) {
  if (!companyId || !Array.isArray(items) || items.length === 0) {
    return { updatedProducts: [], resolvedItemIds: new Map() };
  }

  const touchedMap = new Map();
  const resolvedItemIds = new Map();

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;

    const prod = await resolveProductForCompany(companyId, item.productId, item.name);
    if (!prod) continue;

    resolvedItemIds.set(i, prod._id);
    const rawQty = Number(item.quantity ?? item.qty ?? 1);
    const baseQty = convertQtyToProductUnit(rawQty, item.unit || prod.unit, prod);
    if (!Number.isFinite(baseQty) || baseQty === 0) continue;

    // On purchase: only update direct stocked product & its latest costPrice (do not explode BOM)
    const hasRecipe = sign < 0 || contextLabel.includes("Return") || contextLabel.includes("Revert")
      ? Array.isArray(prod.recipe) && prod.recipe.length > 0
      : false;

    const validRecipeRows = hasRecipe
      ? prod.recipe.filter((r) => r && r.rawMaterialId && Number(r.quantity) > 0)
      : [];

    if (validRecipeRows.length > 0 && !updateCostOnPurchase) {
      for (const reqMat of validRecipeRows) {
        const rawProd = await Product.findOne({ _id: reqMat.rawMaterialId, companyId });
        if (!rawProd) continue;
        const rawNeed = convertQtyToProductUnit(Number(reqMat.quantity) * baseQty, reqMat.unit || rawProd.unit, rawProd);
        const upRaw = await Product.findByIdAndUpdate(
          rawProd._id,
          { $inc: { currentStock: sign * rawNeed } },
          { new: true }
        );
        if (upRaw) touchedMap.set(String(upRaw._id), upRaw);
      }
    } else {
      const updateOp = { $inc: { currentStock: sign * baseQty } };
      if (updateCostOnPurchase) {
        const unitCost = Number(item.rate || item.price || 0);
        if (unitCost > 0) {
          const factor = baseQty !== 0 ? rawQty / baseQty : 1;
          updateOp.$set = { costPrice: +(unitCost * factor).toFixed(2) };
        }
      }
      const upProd = await Product.findByIdAndUpdate(prod._id, updateOp, { new: true });
      if (upProd) touchedMap.set(String(upProd._id), upProd);
    }
  }

  const updatedProducts = Array.from(touchedMap.values());
  if (updatedProducts.length > 0) {
    await awaitDualWrite(
      Promise.all(updatedProducts.map((p) => syncProductToSupabase(p))),
      contextLabel
    );
  }

  return { updatedProducts, resolvedItemIds };
}

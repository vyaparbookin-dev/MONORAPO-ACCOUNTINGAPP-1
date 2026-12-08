import SubCategory from "../models/subCategory.js";
import Product from "../models/product.js";
import { getProductsFromSupabase } from "../../../services/supabaseReadService.js";

export const createSubCategory = async (req, res) => {
  try {
    const existingSub = await SubCategory.findOne({ name: req.body.name, companyId: req.companyId });
    if (existingSub) return res.status(400).json({ success: false, error: "SubCategory already exists" });

    const subCategory = new SubCategory({ ...req.body, companyId: req.companyId });
    await subCategory.save();
    res.status(201).json({ success: true, subCategory });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const listSubCategories = async (req, res) => {
  try {
    const [masterSubs, distinctProdSubs] = await Promise.all([
      SubCategory.find({ companyId: req.companyId, isActive: { $ne: false } }).lean(),
      Product.distinct("subCategory", { companyId: req.companyId, isActive: true }).catch(() => [])
    ]);

    const merged = [...masterSubs];
    const seen = new Set(masterSubs.map((s) => String(s.name || "").trim().toLowerCase()).filter(Boolean));

    let extraValues = Array.isArray(distinctProdSubs) ? distinctProdSubs : [];
    if (extraValues.length === 0) {
      const sbProducts = await getProductsFromSupabase({ companyId: req.companyId, limit: "all" }).catch(() => null);
      if (Array.isArray(sbProducts)) extraValues = sbProducts.map((p) => p.subCategory);
    }

    extraValues.forEach((raw) => {
      const clean = String(raw || "").trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push({ _id: `prod_sub_${key}`, name: clean, isProductDerived: true });
      }
    });

    res.json({ success: true, subCategories: merged });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const updateSubCategory = async (req, res) => {
  try {
    const subCategory = await SubCategory.findOneAndUpdate({ _id: req.params.id, companyId: req.companyId }, req.body, { new: true });
    if (!subCategory) return res.status(404).json({ success: false, error: "SubCategory not found" });
    res.json({ success: true, subCategory });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const deleteSubCategory = async (req, res) => {
  try {
    const subCategory = await SubCategory.findOneAndUpdate({ _id: req.params.id, companyId: req.companyId }, { isActive: false }, { new: true });
    if (!subCategory) return res.status(404).json({ success: false, error: "SubCategory not found" });
    res.json({ success: true, message: "SubCategory deleted" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
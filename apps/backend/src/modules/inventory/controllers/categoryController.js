import Category from "../models/category.js";
import Product from "../models/product.js";
import { getProductsFromSupabase } from "../../../services/supabaseReadService.js";

export const createCategory = async (req, res) => {
  try {
    if (!req.companyId) return res.status(400).json({ success: false, message: "Company ID is missing" });

    const { name } = req.body;
    if (!name) {
      return res.status(400).json({ success: false, error: "Category name is required" });
    }

    const existingCategory = await Category.findOne({ name, companyId: req.companyId });
    if (existingCategory) {
      return res.status(400).json({ success: false, error: "Category with this name already exists" });
    }

    const category = new Category({ ...req.body, companyId: req.companyId });
    await category.save();
    res.status(201).json({ success: true, category, message: `Category ${name} created successfully!` });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const listCategories = async (req, res) => {
  try {
    if (!req.companyId) return res.status(400).json({ success: false, message: "Company ID is missing" });
    
    const [masterCats, distinctProdCats] = await Promise.all([
      Category.find({ companyId: req.companyId, isActive: { $ne: false } }).lean(),
      Product.distinct("category", { companyId: req.companyId, isActive: true }).catch(() => [])
    ]);

    const merged = [...masterCats];
    const seen = new Set(masterCats.map((c) => String(c.name || "").trim().toLowerCase()).filter(Boolean));

    let extraValues = Array.isArray(distinctProdCats) ? distinctProdCats : [];
    if (extraValues.length === 0) {
      const sbProducts = await getProductsFromSupabase({ companyId: req.companyId, limit: "all" }).catch(() => null);
      if (Array.isArray(sbProducts)) extraValues = sbProducts.map((p) => p.category);
    }

    extraValues.forEach((raw) => {
      const clean = String(raw || "").trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push({ _id: `prod_cat_${key}`, name: clean, isProductDerived: true });
      }
    });

    res.json({ success: true, categories: merged });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const updateCategory = async (req, res) => {
  try {
    if (!req.companyId) return res.status(400).json({ success: false, message: "Company ID is missing" });

    const category = await Category.findOneAndUpdate({ _id: req.params.id, companyId: req.companyId }, req.body, { new: true });
    if (!category) return res.status(404).json({ success: false, error: "Category not found" });
    res.json({ success: true, category, message: "Category updated successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const deleteCategory = async (req, res) => {
  try {
    if (!req.companyId) return res.status(400).json({ success: false, message: "Company ID is missing" });

    const category = await Category.findOneAndUpdate({ _id: req.params.id, companyId: req.companyId }, { isActive: false }, { new: true });
    if (!category) return res.status(404).json({ success: false, error: "Category not found" });
    res.json({ success: true, message: "Category deleted (deactivated) successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

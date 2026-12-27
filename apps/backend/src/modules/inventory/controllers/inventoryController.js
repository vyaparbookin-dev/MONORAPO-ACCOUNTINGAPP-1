import Product from "../models/product.js";
import StockAdjustment from "../models/stockAdjustment.js";
import mongoose from "mongoose";
import { z } from "zod";
import crypto from "crypto";
import { Parser } from "json2csv";
import Category from "../models/category.js";
import SubCategory from "../models/subCategory.js";
import Brand from "../models/brand.js";
import Unit from "../models/unit.js";
import RestaurantMenuItem from "../../restaurant/models/restaurantMenuItem.js";
import { supabase } from "../../../config/supabase.js";
import { getProductsFromSupabase, getProductByIdFromSupabase } from "../../../services/supabaseReadService.js";
import { syncProductToSupabase, syncProductsBatchToSupabase, syncProductDeleteToSupabase, mongoIdToUuid, awaitDualWrite } from "../../../services/supabaseSyncService.js";

// Zod schema for robust validation
const productSchema = z.object({
  name: z.string().min(1, "Product name is required"),
  category: z.string().optional(),
  unit: z.string().optional(),
  brand: z.string().optional(),
  hsnCode: z.string().optional(),
  sku: z.string().optional(),
  barcode: z.string().optional(),
  notes: z.string().optional(),
  costPrice: z.union([z.number(), z.string()]).optional(),
  sellingPrice: z.union([z.number(), z.string()]).optional(),
  currentStock: z.union([z.number(), z.string()]).optional(),
  stock: z.union([z.number(), z.string()]).optional(),
  minimumStock: z.union([z.number(), z.string()]).optional(),
  mrp: z.union([z.number(), z.string()]).optional(),
  subCategory: z.string().optional(),
}).passthrough(); // strict() ensures no extra properties are allowed

export const addPurchaseEntry = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const { items } = req.body;
    
    // Loop through purchased items and increase their current stock
    for (const item of items) {
      const prod = await Product.findByIdAndUpdate(item.productId, {
        $inc: { currentStock: Number(item.quantity) }
      }, { new: true });
      if (prod) {
        await syncProductToSupabase(prod);
      }
    }

    res.status(201).json({ success: true, message: "Purchase saved & stock updated successfully!" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const exportProductsCSV = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing." });
    }
    
    const products = await Product.find({ companyId: req.companyId, isActive: true }).sort({ createdAt: -1 });

    const fields = ['Name', 'SKU', 'Barcode', 'Category', 'Sub Category', 'Cost Price', 'Selling Price', 'Current Stock', 'Minimum Stock', 'Unit'];
    
    const csvData = products.map(p => ({
      'Name': p.name || 'Unknown',
      'SKU': p.sku || '',
      'Barcode': p.barcode || '',
      'Category': p.category || '',
      'Sub Category': p.subCategory || '',
      'Cost Price': p.costPrice || 0,
      'Selling Price': p.sellingPrice || 0,
      'Current Stock': p.currentStock || 0,
      'Minimum Stock': p.minimumStock || 0,
      'Unit': p.unit || ''
    }));

    const json2csvParser = new Parser({ fields });
    const csv = json2csvParser.parse(csvData);

    res.header('Content-Type', 'text/csv');
    res.attachment(`products-${Date.now()}.csv`);
    return res.send(csv);

  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const addProduct = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const validationResult = productSchema.safeParse(req.body);
    if (!validationResult.success) {
      return res.status(400).json({ success: false, errors: validationResult.error.errors });
    }

    const { name, category, subCategory, costPrice, sellingPrice, unit, stock, currentStock } = validationResult.data;

    // Check if product already exists (Smart detection based on Name + Category + SubCategory)
    const existingProduct = await Product.findOne({ 
      name: name,
      companyId: req.companyId 
    });
    if (existingProduct) {
      return res.status(400).json({
        success: false,
        message: "Product with this name already exists"
      });
    }

    // --- AUTO-CREATE MASTERS ---
    const compIdObj = new mongoose.Types.ObjectId(req.companyId);
    const upsertOpt = { upsert: true, setDefaultsOnInsert: true };
    if (category) await Category.updateOne({ companyId: compIdObj, name: category }, { $setOnInsert: { companyId: compIdObj, name: category, isActive: true } }, upsertOpt);
    if (subCategory) await SubCategory.updateOne({ companyId: compIdObj, name: subCategory }, { $setOnInsert: { companyId: compIdObj, name: subCategory, isActive: true } }, upsertOpt);
    if (req.body.brand) await Brand.updateOne({ companyId: compIdObj, name: req.body.brand }, { $setOnInsert: { companyId: compIdObj, name: req.body.brand, isActive: true } }, upsertOpt);
    if (unit) await Unit.updateOne({ companyId: compIdObj, name: unit }, { $setOnInsert: { companyId: compIdObj, name: unit, shortCode: String(unit).substring(0, 3).toUpperCase() } }, upsertOpt);

    const autoSku = req.body.sku || `SKU-${Date.now().toString().slice(-6)}`;
    const autoBarcode = req.body.barcode || `890${Math.floor(1000000000 + Math.random() * 9000000000)}`;

    const product = await Product.create({
      ...req.body,
      sku: autoSku,
      barcode: autoBarcode,
      category: category || req.body.category || "General",
      brand: req.body.brand || "General",
      costPrice: Number(costPrice) || Number(req.body.costPrice) || 0,
      sellingPrice: Number(sellingPrice) || Number(req.body.sellingPrice) || 0,
      mrp: Number(req.body.mrp) || Number(sellingPrice) || 0,
      unit: unit || req.body.unit || "Pcs",
      companyId: req.companyId,
      currentStock: Number(currentStock) || Number(stock) || Number(req.body.stock) || 0,
    });

    // --- DUAL-WRITE TO SUPABASE ---
    await syncProductToSupabase(product);

    res.status(201).json({ 
      success: true, 
      product,
      message: `Product created! SKU: ${product.sku}, Barcode: ${product.barcode}`
    });
  } catch (err) {
    if (err.code === 11000) {
        return res.status(400).json({ success: false, message: "A product with this SKU or Barcode already exists." });
    }
    res.status(500).json({ success: false, message: err.message });
  }
};

// Excel Bulk Import Controller
export const bulkImportProducts = async (req, res) => {
  try {
    const { companyId } = req;
    console.log("companyId:", companyId);
    console.log("companyId type:", typeof companyId);
    const { products, mapping, startRow } = req.body; // 'startRow' add kiya taaki Marg jese A,B,C map karte waqt Header skip ho sake

    if (!companyId) return res.status(400).json({ success: false, message: "Company ID missing" });
    if (!products || !Array.isArray(products) || products.length === 0) {
      return res.status(400).json({ success: false, message: "No products provided for import" });
    }

    const batchId = `IMP-${Date.now()}`; // Har Excel upload ko ek naya Batch ID milega

    const formattedProducts = [];
    
    // Marg ERP jesa system: User batayega data kis row se start hai (Default 0).
    // Agar Excel me pehli line (Row 1) headers hain ('Product Name', 'Price'), toh startRow 1 bhejenge taaki wo skip ho jaye.
    const startIndex = startRow !== undefined ? Number(startRow) : 0;

    // Safe number parser: Commas, spaces aur currency symbols ko hatayega
    // Lekin agar column me string/text hai toh zabardasti number nahi nikalega
    const parseNum = (val) => {
      if (val === null || val === undefined || val === '') return 0;
      if (typeof val === 'number') return val;
      const cleaned = String(val).replace(/[^\d.-]/g, ''); // Extract only exact numbers/decimals
      const num = Number(cleaned);
      return isNaN(num) ? 0 : num;
    };

    const normalize = (val) => {
      if (val === null || val === undefined) return '';
      return String(val).trim();
    };

    const generateSku = () => `SKU-${crypto.randomUUID()}`;
    const generateBarcode = (sku) => `BAR-${sku}`;

    // Helper: Marg/Tally me khali fields me '-', 'NA', 'N/A' aata hai, jisko handle karna zaroori hai
    const isPlaceholder = (val) => {
        if (!val) return true;
        const str = String(val).trim().toLowerCase();
        return str === "" || str === "-" || str === "na" || str === "n/a" || str === "null" || str === "none";
    };

    // Loop through each product from the Excel sheet
    for (let i = startIndex; i < products.length; i++) {
      const rawItem = products[i];
      const item = {};

      // Agar Tally/Marg jesa mapping configuration aaya hai, toh Excel headers ko DB fields se map karein
      if (mapping && Object.keys(mapping).length > 0) {
        for (const [dbField, excelColumnName] of Object.entries(mapping)) {
          item[dbField] = rawItem[excelColumnName];
        }
      } else {
        Object.assign(item, rawItem); // Fallback: agar frontend ne bina mapping already match karke bheja hai
      }

      // 🚨 STRICT MANUAL MAPPING: No automatic guessing at all.
      // Sirf item.name (jo explicitly map hua ho ya raw exact match ho)
      const itemName = item.name;
      if (!itemName || String(itemName).trim() === "") continue;

      let baseSku = item.sku;
      if (!isPlaceholder(baseSku)) {
          baseSku = String(baseSku).trim();
      } else {
          baseSku = undefined;
      }

      let baseBarcode = item.barcode;
      if (!isPlaceholder(baseBarcode)) {
          baseBarcode = String(baseBarcode).trim();
      } else {
          baseBarcode = undefined;
      }

      const parsedItem = {
        name: String(itemName).trim(),
        companyId: companyId,
        sku: baseSku,
        barcode: baseBarcode,
        isActive: true,
        source: 'excel',
        importBatchId: batchId // Product ke andar save ho jayega ki ye kis excel sheet se aaya tha
      };

      // SIRF WAHI FIELDS ASSIGN KAREIN JO EXPLICITLY MAP HUI HAIN
      if (item.category !== undefined) parsedItem.category = String(item.category).trim();
      if (item.subCategory !== undefined) parsedItem.subCategory = String(item.subCategory).trim();
      if (item.brand !== undefined) parsedItem.brand = String(item.brand).trim();
      if (item.hsnCode !== undefined) parsedItem.hsnCode = String(item.hsnCode).trim();
      if (item.costPrice !== undefined) parsedItem.costPrice = parseNum(item.costPrice);
      if (item.costPriceWithTax !== undefined) parsedItem.costPriceWithTax = parseNum(item.costPriceWithTax);
      if (item.sellingPrice !== undefined) parsedItem.sellingPrice = parseNum(item.sellingPrice);
      if (item.sellingPriceWithTax !== undefined) parsedItem.sellingPriceWithTax = parseNum(item.sellingPriceWithTax);
      if (item.wholesalePrice !== undefined) parsedItem.wholesalePrice = parseNum(item.wholesalePrice);
      if (item.dealerPrice !== undefined) parsedItem.dealerPrice = parseNum(item.dealerPrice);
      if (item.p3Rate !== undefined) parsedItem.p3Rate = parseNum(item.p3Rate);
      if (item.discount !== undefined) parsedItem.discount = parseNum(item.discount);
      if (item.mrp !== undefined) parsedItem.mrp = parseNum(item.mrp);
      if (item.gstRate !== undefined) parsedItem.gstRate = parseNum(item.gstRate);
      if (item.unit !== undefined) parsedItem.unit = String(item.unit).trim();
      if (item.secondaryUnit !== undefined) parsedItem.secondaryUnit = String(item.secondaryUnit).trim();
      if (item.conversionRate !== undefined) parsedItem.conversionRate = parseNum(item.conversionRate);
      if (item.currentStock !== undefined) parsedItem.currentStock = parseNum(item.currentStock);
      if (item.minimumStock !== undefined) parsedItem.minimumStock = parseNum(item.minimumStock);
      if (item.maximumStock !== undefined) parsedItem.maximumStock = parseNum(item.maximumStock);

      formattedProducts.push(parsedItem);
    }

    if (formattedProducts.length === 0) {
      return res.status(400).json({ success: false, message: "No valid product data found. Please check your Excel mapping." });
    }

    // --- SMART DEDUPLICATION & VALIDATION (Excel Sheet ke andar) ---
    const validProducts = [];
    const seenNames = new Set();
    const seenSkus = new Set();
    const seenBarcodes = new Set();

    for (const p of formattedProducts) {
        const gst = p.gstRate || 0;
        if (p.costPrice === undefined && p.costPriceWithTax !== undefined) {
            p.costPrice = +(p.costPriceWithTax / (1 + gst / 100)).toFixed(2);
        }
        if (p.sellingPrice === undefined && p.sellingPriceWithTax !== undefined) {
            p.sellingPrice = +(p.sellingPriceWithTax / (1 + gst / 100)).toFixed(2);
        }

        let isAutoSku = !p.sku;
        let isAutoBarcode = !p.barcode;

        if (isAutoSku) {
            p.sku = generateSku();
            isAutoSku = true;
        }
        if (isAutoBarcode) {
            p.barcode = generateBarcode(p.sku);
            isAutoBarcode = true;
        }

        let skuKey = p.sku.toLowerCase();
        let barcodeKey = p.barcode.toLowerCase();
        const nameKey = p.name.toLowerCase();

        // Agar galti se Excel me same Name do baar ho tab hi skip karega (Mongo rules)
        if (seenNames.has(nameKey)) continue;

        if (!isAutoSku && seenSkus.has(skuKey)) {
            p.sku = generateSku();
            skuKey = p.sku.toLowerCase();
            isAutoSku = true;
        }
        if (!isAutoBarcode && seenBarcodes.has(barcodeKey)) {
            p.barcode = generateBarcode(p.sku);
            barcodeKey = p.barcode.toLowerCase();
            isAutoBarcode = true;
        }

        seenNames.add(nameKey);
        if (!isAutoSku) seenSkus.add(skuKey);
        if (!isAutoBarcode) seenBarcodes.add(barcodeKey);

        validProducts.push({ ...p, isAutoGeneratedSku: isAutoSku, isAutoGeneratedBarcode: isAutoBarcode });
    }

    // --- AUTO-CREATE MASTERS FROM EXCEL (Categories, Brands, Units) ---
    const uniqueCategories = new Set();
    const uniqueSubCategories = new Set();
    const uniqueBrands = new Set();
    const uniqueUnits = new Set();

    validProducts.forEach(p => {
      if (p.category) uniqueCategories.add(p.category);
      if (p.subCategory) uniqueSubCategories.add(p.subCategory);
      if (p.brand) uniqueBrands.add(p.brand);
      if (p.unit) uniqueUnits.add(p.unit);
      if (p.secondaryUnit) uniqueUnits.add(p.secondaryUnit);
    });

    const companyObjectId = new mongoose.Types.ObjectId(companyId);

    const createBulkOps = (set, isUnit = false) => Array.from(set).map(name => ({
      updateOne: {
        filter: { companyId: companyObjectId, name },
        update: { $setOnInsert: { companyId: companyObjectId, name, ...(isUnit ? { shortCode: String(name).substring(0, 3).toUpperCase() } : { isActive: true }) } },
        upsert: true
      }
    }));

    try {
      if (uniqueCategories.size > 0) await Category.bulkWrite(createBulkOps(uniqueCategories), { ordered: false });
      if (uniqueSubCategories.size > 0) await SubCategory.bulkWrite(createBulkOps(uniqueSubCategories), { ordered: false });
      if (uniqueBrands.size > 0) await Brand.bulkWrite(createBulkOps(uniqueBrands), { ordered: false });
      if (uniqueUnits.size > 0) await Unit.bulkWrite(createBulkOps(uniqueUnits, true), { ordered: false });
      console.log("✅ Auto-created missing master categories/brands from Excel.");
    } catch (masterErr) {
      console.warn("⚠️ Non-fatal error creating masters:", masterErr.message);
    }

    // --- DATABASE EXACT MATCHING LOGIC (ID ke sath) ---
    const existingProducts = await Product.find({ companyId: companyObjectId }).select('_id name sku barcode').lean();
    
    const nameMap = new Map();
    const skuMap = new Map();
    const barcodeMap = new Map();
    const existingSkuSet = new Set();
    const existingBarcodeSet = new Set();

    for (const p of existingProducts) {
        nameMap.set(p.name.toLowerCase(), p._id);
        if (p.sku) {
          const lowerSku = p.sku.toLowerCase();
          skuMap.set(lowerSku, p._id);
          existingSkuSet.add(lowerSku);
        }
        if (p.barcode) {
          const lowerBarcode = p.barcode.toLowerCase();
          barcodeMap.set(lowerBarcode, p._id);
          existingBarcodeSet.add(lowerBarcode);
        }
    }

    const validationErrors = [];
    const validatedProducts = [];

    for (const item of validProducts) {
      const skuKey = item.sku.toLowerCase();
      const barcodeKey = item.barcode.toLowerCase();
      const nameKey = item.name.toLowerCase();
      const isAutoGeneratedSku = item.isAutoGeneratedSku === true;
      const isAutoGeneratedBarcode = item.isAutoGeneratedBarcode === true;

      // SMART MATCHING LOGIC: Assign matchId to update existing products
      let matchId = null;
      if (!isAutoGeneratedSku && skuMap.has(skuKey)) {
        matchId = skuMap.get(skuKey);
      } else if (!isAutoGeneratedBarcode && barcodeMap.has(barcodeKey)) {
        matchId = barcodeMap.get(barcodeKey);
      } else if (nameMap.has(nameKey)) {
        matchId = nameMap.get(nameKey);
      }
      if (matchId) item.matchId = matchId;

      if (!isAutoGeneratedSku && skuMap.has(skuKey) && nameMap.has(nameKey) && skuMap.get(skuKey).toString() !== nameMap.get(nameKey).toString()) {
        validationErrors.push(`SKU ${item.sku} is already assigned to a different product than the given name ${item.name}.`);
      }

      if (!isAutoGeneratedBarcode && barcodeMap.has(barcodeKey) && nameMap.has(nameKey) && barcodeMap.get(barcodeKey).toString() !== nameMap.get(nameKey).toString()) {
        validationErrors.push(`Barcode ${item.barcode} is already assigned to a different product than the given name ${item.name}.`);
      }

      // If auto-generated SKU/Barcode should not collide with existing values
      if (isAutoGeneratedSku) {
        let newSku = item.sku;
        while (seenSkus.has(newSku.toLowerCase()) || existingSkuSet.has(newSku.toLowerCase())) {
          newSku = generateSku();
        }
        item.sku = newSku;
        seenSkus.add(item.sku.toLowerCase());
      }

      if (isAutoGeneratedBarcode) {
        let newBarcode = item.barcode;
        let counter = 1;
        while (seenBarcodes.has(newBarcode.toLowerCase()) || existingBarcodeSet.has(newBarcode.toLowerCase())) {
          newBarcode = `BAR-${item.sku}-${counter++}`;
        }
        item.barcode = newBarcode;
        seenBarcodes.add(item.barcode.toLowerCase());
      }

      validatedProducts.push(item);
    }

    if (validationErrors.length > 0) {
      return res.status(400).json({ success: false, message: "Duplicate or inconsistent product identifiers detected.", errors: validationErrors });
    }

    const insertDocs = [];
    const updateOps = [];

    validatedProducts.forEach(item => {
      // Extract internal tracking fields and any rogue _id from Excel to prevent silent drops
      const { sku, barcode, matchId, isAutoGeneratedSku, isAutoGeneratedBarcode, _id, ...updateFields } = item;

      const compIdObj = new mongoose.Types.ObjectId(item.companyId);
      updateFields.companyId = compIdObj;

      if (matchId) {
        updateOps.push({
          updateOne: {
            filter: { _id: new mongoose.Types.ObjectId(matchId) },
            update: { 
                $set: { 
                    ...updateFields,
                    ...( !isAutoGeneratedSku && { sku: item.sku } ),
                    ...( !isAutoGeneratedBarcode && { barcode: item.barcode } ),
                    updatedAt: new Date()
                } 
            }
          }
        });
      } else {
        // Naye product ke liye zaroori required defaults aur strict clean properties
        insertDocs.push({
            ...updateFields,
            sku: item.sku,
            barcode: item.barcode,
            companyId: compIdObj,
            category: item.category || "General",
            costPrice: item.costPrice || 0,
            sellingPrice: item.sellingPrice || 0,
            unit: item.unit || "pcs",
            currentStock: item.currentStock || 0,
            createdAt: new Date(),
            updatedAt: new Date()
        });
      }
    });

    console.log("INSERT OPS:", insertDocs.length);
    console.log("UPDATE OPS:", updateOps.length);

    let finalInserted = 0, finalUpdated = 0, finalMatched = 0, finalUpserted = 0;

    // 1. Process Updates
    if (updateOps.length > 0) {
      console.log(`🚀 [DEBUG BULK IMPORT] Executing DB bulkWrite for ${updateOps.length} updates...`);
      const updateResult = await Product.bulkWrite(updateOps, { ordered: false });
      if (updateResult) {
        finalUpdated = updateResult.modifiedCount || updateResult.nModified || updateResult.result?.nModified || 0;
        finalMatched = updateResult.matchedCount || updateResult.nMatched || updateResult.result?.nMatched || 0;
      }
    }

    // 2. Process Inserts
    if (insertDocs.length > 0) {
      console.log(`🚀 [DEBUG BULK IMPORT] Bypassing Mongoose! Executing Native MongoDB insertMany for ${insertDocs.length} inserts...`);

      try {
        // Direct Native MongoDB insert to prevent any Mongoose silent failures
        const nativeResult = await Product.collection.insertMany(insertDocs, { ordered: false });
        
        console.log("🟢 NATIVE INSERT RESULT:", JSON.stringify(nativeResult, null, 2));
        finalInserted = nativeResult.insertedCount || nativeResult.nInserted || 0;
      } catch (insertErr) {
        console.error("🔴 NATIVE INSERT ERROR:", insertErr.message);
        
        // MongoDB Native Error object contains a 'result' property on partial failures
        if (insertErr.result && insertErr.result.nInserted) {
          finalInserted = insertErr.result.nInserted;
          console.log(`⚠️ Partial success: ${finalInserted} items were inserted despite the error.`);
        }
        
        if (insertErr.writeErrors) {
          console.error("❌ FIRST WRITE ERROR DETAIL:", JSON.stringify(insertErr.writeErrors[0], null, 2));
        }
        throw insertErr; // Bubble up to outer catch for detailed response
      }
    }

    console.log(`✅ [DEBUG BULK IMPORT] DB Operation Success! Inserted: ${finalInserted}, Updated: ${finalUpdated}, Matched: ${finalMatched}`);

    // Dual-write imported/updated products to Supabase in background so Supabase stays in sync with MongoDB
    Product.find({ companyId: req.companyId, isActive: true }).lean()
      .then((allDocs) => syncProductsBatchToSupabase(allDocs))
      .catch(() => {});

    res.status(200).json({ 
      success: true, 
      message: `Import complete! ${finalInserted || finalUpserted || 0} new products added, ${finalUpdated || 0} products updated (out of ${finalMatched || 0} exact matches found).`
    });
  } catch (error) {
    console.error("🔴 Bulk Import Error Details:", JSON.stringify(error, null, 2));
    console.error(error);
    
    let errorMessage = "Failed to import products. Check your Excel mapping.";
    let detailedErrors = [];

    // Parse Mongoose/MongoDB BulkWrite errors directly into array
    if (error.name === 'BulkWriteError' || error.name === 'MongoBulkWriteError' || error.writeErrors) {
        errorMessage = "Import rejected: Database duplicate entries found in your file.";
        const wErrors = error.writeErrors || [];
        detailedErrors = wErrors.map(err => {
            if (err.code === 11000) {
                const dupKey = err.err.keyValue ? JSON.stringify(err.err.keyValue) : '';
                return `Row/Item Rejected: Duplicate entry found for ${dupKey}. Ensure this SKU or Barcode doesn't belong to a DIFFERENT item name.`;
            }
            return `Row/Item Rejected: ${err.errmsg}`;
        });
    } else if (error.code === 11000) {
        errorMessage = `Duplicate Entry Error: System rejected the file because of overlapping unique keys (SKU/Barcode).`;
        detailedErrors.push(error.message);
    } else if (error.errors) {
        errorMessage = "Validation failed for some items.";
        detailedErrors = Object.values(error.errors).map(e => e.message);
    }
    return res.status(400).json({ success: false, message: errorMessage, error: error.message, errors: detailedErrors });
  }
};

// --- Stock Adjustment Logic ---
export const adjustStock = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) return res.status(400).json({ success: false, message: "Company ID missing" });

    const { productId, type, quantity, reason, notes } = req.body;
    const product = await Product.findOne({ _id: productId, companyId });
    
    if (!product) return res.status(404).json({ success: false, message: "Product not found" });

    const qty = Math.abs(Number(quantity));
    if (type === 'reduction' && (product.currentStock || 0) < qty) {
      return res.status(400).json({ success: false, message: "Not enough stock to reduce." });
    }

    const adjustment = new StockAdjustment({ companyId, productId, type, quantity: qty, reason, notes });
    await adjustment.save();

    // Update actual stock
    const incValue = type === 'addition' ? qty : -qty;
    product.currentStock = (product.currentStock || 0) + incValue;
    await product.save();

    res.status(201).json({ success: true, message: "Stock adjusted successfully", product, adjustment });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// --- FETCH EXCEL IMPORT BATCHES (For Settings Page) ---
export const getImportBatches = async (req, res) => {
  try {
    if (!req.companyId) return res.status(400).json({ success: false, message: "Company ID is missing" });
    const batches = await Product.aggregate([
      { $match: { companyId: new mongoose.Types.ObjectId(req.companyId), source: 'excel', importBatchId: { $exists: true } } },
      { $group: { 
          _id: "$importBatchId", 
          itemCount: { $sum: 1 }, 
          uploadDate: { $first: "$createdAt" } 
      }},
      { $sort: { uploadDate: -1 } }
    ]);
    res.json({ success: true, batches });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// --- REAL BULK DELETE (Batch / Imported Data) ---
export const bulkDeleteProducts = async (req, res) => {
  try {
    if (!req.companyId) return res.status(400).json({ success: false, message: "Company ID is missing" });

    const { productIds, deleteAll, deleteInactiveOnly, deleteImportedOnly, batchId } = req.body;

    let result;
    if (deleteAll === true) {
      result = await Product.deleteMany({ companyId: req.companyId });
    } else if (deleteInactiveOnly === true) {
      result = await Product.deleteMany({ companyId: req.companyId, isActive: false });
    } else if (deleteImportedOnly === true) {
      result = await Product.deleteMany({ companyId: req.companyId, source: 'excel' });
    } else if (batchId) {
      result = await Product.deleteMany({ companyId: req.companyId, importBatchId: batchId });
    } else if (Array.isArray(productIds) && productIds.length > 0) {
      result = await Product.deleteMany({ _id: { $in: productIds }, companyId: req.companyId });
      for (const pid of productIds) {
        syncProductDeleteToSupabase(pid).catch(() => {});
      }
    } else {
      return res.status(400).json({ success: false, message: "Provide valid delete parameters" });
    }

    res.json({ success: true, message: `Successfully deleted ${result?.deletedCount || 0} products.` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getStockAdjustments = async (req, res) => {
  try {
    const adjustments = await StockAdjustment.find({ companyId: req.companyId })
      .populate('productId', 'name sku currentStock unit')
      .sort({ date: -1 });
    res.status(200).json({ success: true, adjustments });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const listProducts = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const isUnfilteredAll =
      (!req.query.category || req.query.category === "all") &&
      !req.query.search &&
      (!req.query.limit || req.query.limit === "all" || Number(req.query.limit) > 1000);

    // --- PHASE 2: SUPABASE PRIMARY READ ---
    try {
      const sbProducts = await getProductsFromSupabase({
        companyId: req.companyId,
        category: req.query.category,
        search: req.query.search,
        limit: req.query.limit || "all"
      });
      if (sbProducts && sbProducts.length > 0) {
        if (isUnfilteredAll) {
          const mongoCount = await Product.countDocuments({ isActive: true, companyId: req.companyId }).catch(() => 0);
          if (mongoCount > sbProducts.length) {
            const mongoProducts = await Product.find({ isActive: true, companyId: req.companyId }).sort({ createdAt: -1 }).lean();
            syncProductsBatchToSupabase(mongoProducts).catch(() => {});
            return res.json({ success: true, products: mongoProducts, source: "mongo-complete" });
          }
        }
        // Hydrate dish/product images and restaurant metadata from MongoDB so Supabase reads preserve photos
        try {
          const [mongoImages, menuItems] = await Promise.all([
            Product.find({
              companyId: req.companyId,
              isActive: true,
              $or: [
                { image: { $exists: true, $nin: ["", null] } },
                { customFields: { $exists: true } }
              ]
            }).select("_id name image customFields").lean(),
            RestaurantMenuItem.find({ companyId: req.companyId }).select("productId name imageUrl isVeg kitchenStation servingType").lean()
          ]);
          const byId = new Map();
          const byName = new Map();
          mongoImages.forEach((m) => {
            byId.set(String(m._id), m);
            if (m.name) byName.set(String(m.name).trim().toLowerCase(), m);
          });
          const menuByProdId = new Map();
          const menuByName = new Map();
          menuItems.forEach((mi) => {
            if (mi.productId) menuByProdId.set(String(mi.productId), mi);
            if (mi.name) menuByName.set(String(mi.name).trim().toLowerCase(), mi);
          });

          const hydrated = sbProducts.map((p) => {
            const pNameKey = String(p.name || "").trim().toLowerCase();
            const mMatch = byId.get(String(p._id || p.id)) || byName.get(pNameKey);
            const rMatch = menuByProdId.get(String(p._id || p.id)) || menuByName.get(pNameKey);
            const resolvedImg = p.image || mMatch?.image || rMatch?.imageUrl || "";
            return {
              ...p,
              ...(resolvedImg ? { image: resolvedImg, imageUrl: resolvedImg } : {}),
              ...(rMatch ? { isVeg: rMatch.isVeg, kitchenStation: rMatch.kitchenStation, servingType: rMatch.servingType } : {}),
              ...(mMatch?.customFields ? { customFields: mMatch.customFields } : {})
            };
          });
          return res.json({ success: true, products: hydrated, source: "supabase" });
        } catch (_) {
          return res.json({ success: true, products: sbProducts, source: "supabase" });
        }
      }
    } catch (sbErr) {
      console.warn("[Inventory Controller] listProducts fallback to Mongo:", sbErr.message);
    }

    // Removed .select() so the frontend receives all fields (subCategory, costPrice, margins, etc.) for Editing
    const products = await Product.find({ isActive: true, companyId: req.companyId }).sort({ createdAt: -1 }).lean();
    if (products.length > 0 && isUnfilteredAll) {
      syncProductsBatchToSupabase(products).catch(() => {});
    }
    res.json({ success: true, products });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getProductById = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const { id } = req.params;
    const isMongoId = /^[0-9a-fA-F]{24}$/.test(id);

    // --- PHASE 2: SUPABASE PRIMARY READ ---
    try {
      const sbProduct = await getProductByIdFromSupabase(id, req.companyId);
      if (sbProduct) {
        return res.json({ success: true, product: sbProduct, source: "supabase" });
      }
    } catch (sbErr) {
      console.warn("[Inventory Controller] getProductById fallback to Mongo:", sbErr.message);
    }

    let product = null;
    if (isMongoId) {
      product = await Product.findOne({ _id: id, companyId: req.companyId });
    }
    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }
    res.json({ success: true, product });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const updateProduct = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const { id } = req.params;
    const isMongoId = /^[0-9a-fA-F]{24}$/.test(id);

    let product = null;
    if (isMongoId) {
      product = await Product.findOneAndUpdate(
        { _id: id, companyId: req.companyId },
        req.body,
        { new: true, runValidators: true }
      );
    } else {
      const searchCrit = [];
      if (req.body.barcode) searchCrit.push({ barcode: req.body.barcode });
      if (req.body.sku) searchCrit.push({ sku: req.body.sku });
      if (req.body.name) searchCrit.push({ name: req.body.name });
      if (searchCrit.length > 0) {
        product = await Product.findOneAndUpdate(
          { companyId: req.companyId, $or: searchCrit },
          req.body,
          { new: true }
        );
      }
    }

    const productToSync = product ? product.toObject() : { ...req.body, _id: id, id, companyId: req.companyId };

    // --- DUAL-WRITE TO SUPABASE ---
    await syncProductToSupabase(productToSync);

    res.json({ success: true, product: productToSync });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const updateStock = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const { id } = req.params;
    const isMongoId = /^[0-9a-fA-F]{24}$/.test(id);
    const { quantity } = req.body;
    if (quantity === undefined) {
      return res.status(400).json({ success: false, message: "Quantity required" });
    }
    
    let product = null;
    if (isMongoId) {
      product = await Product.findOneAndUpdate(
        { _id: id, companyId: req.companyId },
        { currentStock: Number(quantity) },
        { new: true }
      );
    }

    if (supabase) {
      await supabase.from("products").update({
        current_stock: Number(quantity),
        updated_at: new Date().toISOString()
      }).eq("id", mongoIdToUuid(id));
    }

    res.json({ 
      success: true, 
      product: product || { _id: id, id, currentStock: Number(quantity) },
      message: `Stock updated to ${quantity}`
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getProductByBarcode = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const { barcode } = req.query;
    if (!barcode) {
      return res.status(400).json({ success: false, message: "Barcode is required" });
    }

    const product = await Product.findOne({ 
      barcode, 
      companyId: req.companyId,
      isActive: true 
    });

    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    res.json({ success: true, product });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const deleteProduct = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    const productId = req.params.id;
    const isMongoId = /^[0-9a-fA-F]{24}$/.test(productId);

    if (isMongoId) {
      await Product.findOneAndDelete({ _id: productId, companyId: req.companyId });
    }

    // Always deactivate in Supabase
    await syncProductDeleteToSupabase(productId);

    return res.json({ success: true, message: "Product deleted successfully." });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getInventorySummary = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }

    let products = await Product.find({ isActive: true, companyId: req.companyId }).lean();
    const sbProducts = await getProductsFromSupabase({ companyId: req.companyId, limit: "all" }).catch(() => null);
    if (Array.isArray(sbProducts) && (!Array.isArray(products) || sbProducts.length > products.length || products.length === 0)) {
      products = sbProducts;
    }
    
    const totalProducts = products.length;
    const totalStock = products.reduce((acc, curr) => acc + (curr.currentStock || 0), 0);
    const lowStockItems = products.filter(p => (p.currentStock || 0) <= (p.minimumStock || 10)).length;
    const totalValue = products.reduce((acc, curr) => acc + ((curr.currentStock || 0) * (curr.costPrice || 0)), 0);

    res.json({ 
      success: true, 
      summary: {
        totalProducts,
        totalStock,
        lowStockItems,
        totalValue
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// --- SYNC MASTERS FROM PRODUCTS (Fix for missing Categories/Brands in Settings) ---
export const syncMastersFromProducts = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) return res.status(400).json({ success: false, message: "Company ID missing" });

    // 1. Get all unique values directly from existing Products
    const uniqueCategories = await Product.distinct("category", { companyId });
    const uniqueSubCategories = await Product.distinct("subCategory", { companyId });
    const uniqueBrands = await Product.distinct("brand", { companyId });
    const uniqueUnits = await Product.distinct("unit", { companyId });

    const companyObjectId = new mongoose.Types.ObjectId(companyId);

    // 2. Create bulk operations to insert missing masters safely
    const createBulkOps = (items, isUnit = false) => 
      items.filter(Boolean).map(name => ({
        updateOne: {
          filter: { companyId: companyObjectId, name },
          update: { 
            $setOnInsert: { 
              companyId: companyObjectId, 
              name, 
              ...(isUnit ? { shortCode: String(name).substring(0, 3).toUpperCase() } : { isActive: true }) 
            } 
          },
          upsert: true
        }
      }));

    // 3. Execute Database Updates
    let stats = { categories: 0, subCategories: 0, brands: 0, units: 0 };

    if (uniqueCategories.length > 0) { const resCat = await Category.bulkWrite(createBulkOps(uniqueCategories), { ordered: false }); stats.categories = resCat.upsertedCount || 0; }
    if (uniqueSubCategories.length > 0) { const resSub = await SubCategory.bulkWrite(createBulkOps(uniqueSubCategories), { ordered: false }); stats.subCategories = resSub.upsertedCount || 0; }
    if (uniqueBrands.length > 0) { const resBrand = await Brand.bulkWrite(createBulkOps(uniqueBrands), { ordered: false }); stats.brands = resBrand.upsertedCount || 0; }
    if (uniqueUnits.length > 0) { const resUnit = await Unit.bulkWrite(createBulkOps(uniqueUnits, true), { ordered: false }); stats.units = resUnit.upsertedCount || 0; }

    res.json({ success: true, message: "Masters synced successfully from products!", stats });
  } catch (error) {
    console.error("Sync Masters Error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// 🎙️ RAPID VOICE INVENTORY ENTRY (Batch add / stock increment by voice)
export const voiceBatchAdd = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing." });
    }
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: "items array is required" });
    }

    const compIdObj = new mongoose.Types.ObjectId(req.companyId);
    const addedProducts = [];
    const updatedProducts = [];

    for (const it of items) {
      const name = (it.name || "").trim();
      if (!name) continue;

      const category = (it.category || "General").trim();
      const unit = (it.unit || "Pcs").trim();
      const quantity = Number(it.quantity || it.stock || it.currentStock || 0);
      const sellingPrice = Number(it.sellingPrice || it.rate || it.price || 0);
      const costPrice = Number(it.costPrice || it.purchasePrice || 0);

      // Auto-upsert masters
      const upsertOpt = { upsert: true, setDefaultsOnInsert: true };
      if (category) await Category.updateOne({ companyId: compIdObj, name: category }, { $setOnInsert: { companyId: compIdObj, name: category, isActive: true } }, upsertOpt);
      if (unit) await Unit.updateOne({ companyId: compIdObj, name: unit }, { $setOnInsert: { companyId: compIdObj, name: unit, shortCode: String(unit).substring(0, 3).toUpperCase() } }, upsertOpt);

      // Check if product exists (case-insensitive)
      let product = await Product.findOne({
        companyId: req.companyId,
        name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, "i")
      });

      if (product) {
        // Increment stock and optionally update prices
        const updateFields = {
          $inc: { currentStock: quantity }
        };
        if (sellingPrice > 0) updateFields.$set = { ...updateFields.$set, sellingPrice };
        if (costPrice > 0) updateFields.$set = { ...updateFields.$set, costPrice };

        const updated = await Product.findByIdAndUpdate(product._id, updateFields, { new: true });
        updatedProducts.push(updated);
      } else {
        // Create fresh product
        const autoSku = `SKU-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`;
        const autoBarcode = `890${Math.floor(1000000000 + Math.random() * 9000000000)}`;
        const created = await Product.create({
          companyId: req.companyId,
          name,
          category,
          unit,
          currentStock: quantity,
          sellingPrice,
          costPrice: costPrice || Math.round(sellingPrice * 0.75),
          mrp: sellingPrice,
          sku: autoSku,
          barcode: autoBarcode,
          brand: it.brand || "General"
        });
        addedProducts.push(created);
      }
    }

    res.json({
      success: true,
      message: `इन्वेंटरी में ${addedProducts.length} नए सामान जुड़े, और ${updatedProducts.length} का स्टॉक अपडेट हुआ।`,
      addedCount: addedProducts.length,
      updatedCount: updatedProducts.length,
      addedProducts,
      updatedProducts
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// --- LIVE MASTERS SUMMARY (Category / SubCategory / Brand counts + product-derived discovery) ---
export const getInventoryMastersSummary = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) return res.status(400).json({ success: false, message: "Company ID missing" });

    const [mongoProducts, masterCats, masterSubs, masterBrands] = await Promise.all([
      Product.find({ companyId, isActive: true }).select("name category subCategory brand currentStock").lean().catch(() => []),
      Category.find({ companyId, isActive: { $ne: false } }).lean().catch(() => []),
      SubCategory.find({ companyId, isActive: { $ne: false } }).lean().catch(() => []),
      Brand.find({ companyId, isActive: { $ne: false } }).lean().catch(() => [])
    ]);

    let productsList = Array.isArray(mongoProducts) ? mongoProducts : [];
    if (productsList.length === 0) {
      const sbProducts = await getProductsFromSupabase({ companyId, limit: "all" }).catch(() => null);
      if (Array.isArray(sbProducts)) productsList = sbProducts;
    }

    const buildSummary = (masterDocs, fieldKey, ignoreValues = new Set()) => {
      const map = new Map();
      (masterDocs || []).forEach((doc) => {
        const clean = String(doc?.name || "").trim();
        if (!clean) return;
        const key = clean.toLowerCase();
        if (!map.has(key)) {
          map.set(key, {
            _id: doc._id,
            name: clean,
            description: doc.description || "",
            productCount: 0,
            totalStock: 0,
            isProductOnly: false
          });
        }
      });

      let unassignedCount = 0;
      productsList.forEach((p) => {
        const raw = String(p?.[fieldKey] || "").trim();
        const key = raw.toLowerCase();
        if (!raw || ignoreValues.has(key)) {
          unassignedCount++;
          return;
        }
        if (!map.has(key)) {
          map.set(key, {
            _id: null,
            name: raw,
            description: "",
            productCount: 0,
            totalStock: 0,
            isProductOnly: true
          });
        }
        const entry = map.get(key);
        entry.productCount += 1;
        entry.totalStock += Number(p?.currentStock || 0);
      });

      const list = Array.from(map.values()).sort((a, b) => {
        if (b.productCount !== a.productCount) return b.productCount - a.productCount;
        return a.name.localeCompare(b.name);
      });
      return { list, unassignedCount };
    };

    const catSummary = buildSummary(masterCats, "category");
    const subSummary = buildSummary(masterSubs, "subCategory");
    const brandSummary = buildSummary(masterBrands, "brand", new Set(["general"]));

    res.json({
      success: true,
      totalProducts: productsList.length,
      categories: catSummary.list,
      subCategories: subSummary.list,
      brands: brandSummary.list,
      unassignedCounts: {
        noCategory: catSummary.unassignedCount,
        noSubCategory: subSummary.unassignedCount,
        noBrand: brandSummary.unassignedCount
      }
    });
  } catch (error) {
    console.error("getInventoryMastersSummary error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// --- BULK UPDATE CATEGORY / SUB-CATEGORY / BRAND ON SELECTED PRODUCTS ---
export const bulkUpdateProductFields = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) return res.status(400).json({ success: false, message: "Company ID missing" });

    const { productIds, applyCategory, category, applySubCategory, subCategory, applyBrand, brand } = req.body || {};
    if (!Array.isArray(productIds) || productIds.length === 0) {
      return res.status(400).json({ success: false, message: "कृपया कम से कम 1 आइटम चुनें।" });
    }
    if (!applyCategory && !applySubCategory && !applyBrand) {
      return res.status(400).json({ success: false, message: "बदलाव करने के लिए कम से कम 1 फ़ील्ड चुनें।" });
    }

    const mongoPatch = { updatedAt: new Date() };
    const sbPatch = { updated_at: new Date().toISOString() };
    const cleanCat = applyCategory ? String(category ?? "").trim() : null;
    const cleanSub = applySubCategory ? String(subCategory ?? "").trim() : null;
    const cleanBrand = applyBrand ? String(brand ?? "").trim() : null;

    if (applyCategory) {
      mongoPatch.category = cleanCat || "General";
      sbPatch.category = cleanCat || "General";
    }
    if (applySubCategory) {
      mongoPatch.subCategory = cleanSub;
      sbPatch.sub_category = cleanSub || null;
    }
    if (applyBrand) {
      mongoPatch.brand = cleanBrand;
      sbPatch.brand = cleanBrand || null;
    }

    const mongoIds = [];
    const uuidIds = [];
    productIds.forEach((rawId) => {
      const s = String(rawId || "").trim();
      if (!s) return;
      if (/^[0-9a-fA-F]{24}$/.test(s)) {
        mongoIds.push(new mongoose.Types.ObjectId(s));
        uuidIds.push(mongoIdToUuid(s));
      } else {
        uuidIds.push(s);
      }
    });

    let modifiedCount = 0;
    if (mongoIds.length > 0) {
      const updRes = await Product.updateMany(
        { _id: { $in: mongoIds }, companyId },
        { $set: mongoPatch }
      );
      modifiedCount += updRes.modifiedCount || updRes.matchedCount || 0;

      const updatedDocs = await Product.find({ _id: { $in: mongoIds }, companyId }).lean();
      if (updatedDocs.length > 0) {
        await syncProductsBatchToSupabase(updatedDocs).catch(() => {});
      }
    }

    if (supabase && uuidIds.length > 0) {
      const cUuid = mongoIdToUuid(companyId);
      const chunkSize = 150;
      for (let i = 0; i < uuidIds.length; i += chunkSize) {
        const chunk = uuidIds.slice(i, i + chunkSize);
        const { error: sbErr } = await supabase
          .from("products")
          .update(sbPatch)
          .in("id", chunk)
          .eq("company_id", cUuid);
        if (!sbErr && mongoIds.length === 0) {
          modifiedCount += chunk.length;
        }
      }
    }

    // Auto-upsert newly used non-empty master values
    const compIdObj = new mongoose.Types.ObjectId(companyId);
    const upsertOpt = { upsert: true, setDefaultsOnInsert: true };
    if (applyCategory && cleanCat) {
      await Category.updateOne({ companyId: compIdObj, name: cleanCat }, { $setOnInsert: { companyId: compIdObj, name: cleanCat, isActive: true } }, upsertOpt).catch(() => {});
    }
    if (applySubCategory && cleanSub) {
      await SubCategory.updateOne({ companyId: compIdObj, name: cleanSub }, { $setOnInsert: { companyId: compIdObj, name: cleanSub, isActive: true } }, upsertOpt).catch(() => {});
    }
    if (applyBrand && cleanBrand) {
      await Brand.updateOne({ companyId: compIdObj, name: cleanBrand }, { $setOnInsert: { companyId: compIdObj, name: cleanBrand, isActive: true } }, upsertOpt).catch(() => {});
    }

    res.json({
      success: true,
      modifiedCount,
      message: `✅ ${modifiedCount || productIds.length} आइटम्स सफलतापूर्वक अपडेट हो गए!`
    });
  } catch (error) {
    console.error("bulkUpdateProductFields error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// --- MASTER CLEANUP (Rename across products / Clear from products / Delete unused masters) ---
export const manageMasterCleanup = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) return res.status(400).json({ success: false, message: "Company ID missing" });

    const { field, action, oldName, newName, masterId, masterIds } = req.body || {};
    const fieldMap = {
      category: { model: Category, mongoField: "category", sbCol: "category" },
      subCategory: { model: SubCategory, mongoField: "subCategory", sbCol: "sub_category" },
      brand: { model: Brand, mongoField: "brand", sbCol: "brand" }
    };
    const cfg = fieldMap[field];
    if (!cfg) return res.status(400).json({ success: false, message: "Invalid field" });

    if (action === "delete_unused") {
      const validIds = (Array.isArray(masterIds) ? masterIds : [])
        .filter((id) => /^[0-9a-fA-F]{24}$/.test(String(id)))
        .map((id) => new mongoose.Types.ObjectId(id));
      if (validIds.length === 0) {
        return res.json({ success: true, deletedCount: 0, message: "कोई खाली मास्टर नहीं मिला।" });
      }
      const delRes = await cfg.model.updateMany(
        { _id: { $in: validIds }, companyId },
        { $set: { isActive: false } }
      );
      return res.json({
        success: true,
        deletedCount: delRes.modifiedCount || validIds.length,
        message: `🗑️ ${delRes.modifiedCount || validIds.length} खाली एंट्री हटा दी गईं!`
      });
    }

    const cleanOld = String(oldName || "").trim();
    const cleanNew = action === "clear" ? "" : String(newName || "").trim();
    if (!cleanOld) return res.status(400).json({ success: false, message: "oldName is required" });
    if (action === "rename" && !cleanNew) {
      return res.status(400).json({ success: false, message: "नया नाम दर्ज करें।" });
    }

    const escaped = cleanOld.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const exactRegex = new RegExp(`^\\s*${escaped}\\s*$`, "i");
    const nextVal = action === "clear" ? (field === "category" ? "General" : "") : cleanNew;

    await Product.updateMany(
      { companyId, isActive: true, [cfg.mongoField]: exactRegex },
      { $set: { [cfg.mongoField]: nextVal, updatedAt: new Date() } }
    );

    if (supabase) {
      const cUuid = mongoIdToUuid(companyId);
      await supabase
        .from("products")
        .update({ [cfg.sbCol]: nextVal || null, updated_at: new Date().toISOString() })
        .eq("company_id", cUuid)
        .ilike(cfg.sbCol, cleanOld);
    }

    if (masterId && /^[0-9a-fA-F]{24}$/.test(String(masterId))) {
      if (action === "clear") {
        await cfg.model.findOneAndUpdate({ _id: masterId, companyId }, { isActive: false });
      } else if (action === "rename") {
        await cfg.model.findOneAndUpdate({ _id: masterId, companyId }, { name: cleanNew });
      }
    }

    res.json({
      success: true,
      message: action === "clear"
        ? `✅ '${cleanOld}' को सभी आइटम्स और सूची से हटा दिया गया!`
        : `✅ '${cleanOld}' का नाम बदलकर '${cleanNew}' कर दिया गया!`
    });
  } catch (error) {
    console.error("manageMasterCleanup error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

import mongoose from 'mongoose';
import crypto from 'crypto';
import RestaurantMenuItem from '../models/restaurantMenuItem.js';
import Product from '../../inventory/models/product.js';
import Category from '../../inventory/models/category.js';
import Unit from '../../inventory/models/unit.js';
import { uploadBillImage } from '../../../services/storageService.js';
import { syncProductsBatchToSupabase, syncProductToSupabase } from '../../../services/supabaseSyncService.js';
import { parseMenuImagesWithAI, detectKitchenStation, inferIsVeg } from '../services/menuDigitizerService.js';

const invalidRequest = (error) => error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError;

const sendRestaurantError = (res, error) => {
  const status = invalidRequest(error) ? 400 : 500;
  res.status(status).json({
    success: false,
    message: status === 400 ? 'Invalid restaurant menu item data' : 'Unable to process restaurant menu item request',
    error: error.message,
  });
};

export const getRestaurantMenuItems = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) {
      return res.status(400).json({ success: false, message: 'Company ID is missing' });
    }

    const items = await RestaurantMenuItem.find({ companyId }).sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: items });
  } catch (error) {
    sendRestaurantError(res, error);
  }
};

export const getRestaurantMenuItemById = async (req, res) => {
  try {
    const item = await RestaurantMenuItem.findOne({ _id: req.params.id, companyId: req.companyId });
    if (!item) {
      return res.status(404).json({ success: false, message: 'Restaurant menu item not found' });
    }

    res.status(200).json({ success: true, data: item });
  } catch (error) {
    sendRestaurantError(res, error);
  }
};

export const createRestaurantMenuItem = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) {
      return res.status(400).json({ success: false, message: 'Company ID is missing' });
    }

    const item = await RestaurantMenuItem.create({ ...req.body, companyId });
    res.status(201).json({ success: true, message: 'Restaurant menu item created successfully', data: item });
  } catch (error) {
    sendRestaurantError(res, error);
  }
};

export const updateRestaurantMenuItem = async (req, res) => {
  try {
    const item = await RestaurantMenuItem.findOneAndUpdate(
      { _id: req.params.id, companyId: req.companyId },
      req.body,
      { new: true, runValidators: true }
    );

    if (!item) {
      return res.status(404).json({ success: false, message: 'Restaurant menu item not found' });
    }

    res.status(200).json({ success: true, message: 'Restaurant menu item updated successfully', data: item });
  } catch (error) {
    sendRestaurantError(res, error);
  }
};

export const deleteRestaurantMenuItem = async (req, res) => {
  try {
    const item = await RestaurantMenuItem.findOneAndDelete({ _id: req.params.id, companyId: req.companyId });
    if (!item) {
      return res.status(404).json({ success: false, message: 'Restaurant menu item not found' });
    }

    res.status(200).json({ success: true, message: 'Restaurant menu item deleted successfully' });
  } catch (error) {
    sendRestaurantError(res, error);
  }
};

export const getRestaurantSummary = async (req, res) => {
  try {
    const [total, active, lowStock] = await Promise.all([
      RestaurantMenuItem.countDocuments({ companyId: req.companyId }),
      RestaurantMenuItem.countDocuments({ companyId: req.companyId, status: 'active' }),
      RestaurantMenuItem.countDocuments({ companyId: req.companyId, $expr: { $lte: ['$stockQuantity', '$reorderLevel'] } }),
    ]);

    res.status(200).json({ success: true, data: { total, active, lowStock } });
  } catch (error) {
    sendRestaurantError(res, error);
  }
};

// @desc    Parse restaurant menu card photos via Vision AI (Gemini/OpenAI + OCR fallback)
// @route   POST /api/restaurant/parse-menu-image
export const parseMenuImages = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) {
      return res.status(400).json({ success: false, message: 'Company ID is missing' });
    }
    const { images = [], geminiApiKey = '', openaiApiKey = '' } = req.body || {};
    const result = await parseMenuImagesWithAI({ images, geminiApiKey, openaiApiKey });
    res.status(200).json(result);
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message || 'मेनू फोटो स्कैन करने में त्रुटि आई।'
    });
  }
};

// @desc    Save/Merge digitized menu items into BOTH Product (Inventory/FastPOS/KOT) and RestaurantMenuItem
// @route   POST /api/restaurant/import-digital-menu
export const importDigitalMenu = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) {
      return res.status(400).json({ success: false, message: 'Company ID is missing' });
    }

    const { items = [], defaultStock = 100 } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'कम से कम 1 मेनू आइटम भेजें।' });
    }

    const compIdObj = new mongoose.Types.ObjectId(companyId);
    const savedProducts = [];
    const savedMenuItems = [];
    const batchId = `MENU-${Date.now()}`;

    const uniqueCats = new Set();
    const uniqueUnits = new Set();

    for (const raw of items) {
      const cleanName = String(raw?.name || '').trim();
      if (!cleanName) continue;

      const category = String(raw.category || 'Main Course').trim() || 'Main Course';
      const unit = String(raw.unit || 'plt').trim() || 'plt';
      const sellingPrice = Math.max(0, Number(raw.sellingPrice ?? raw.price ?? 0) || 0);
      const costPrice = Math.max(0, Number(raw.costPrice ?? 0) || 0);
      const gstRate = raw.gstRate !== undefined && !isNaN(Number(raw.gstRate)) ? Number(raw.gstRate) : 5;
      const isVeg = inferIsVeg(cleanName, category, typeof raw.isVeg === 'boolean' ? raw.isVeg : undefined);
      const kitchenStation = raw.kitchenStation || detectKitchenStation(cleanName, category);
      const servingType = ['dine_in', 'takeaway', 'delivery', 'all'].includes(raw.servingType) ? raw.servingType : 'all';
      const description = String(raw.description || '').trim();
      let imageUrl = String(raw.imageUrl || raw.image || '').trim();

      // Upload base64 dish photo to Cloudinary so Product & Menu share clean URL
      if (imageUrl.startsWith('data:image')) {
        try {
          const uploaded = await uploadBillImage({
            fileData: imageUrl,
            fileName: `dish_${Date.now()}.jpg`,
            companyId: String(companyId)
          });
          if (uploaded?.url) imageUrl = uploaded.url;
        } catch (upErr) {
          console.warn('[importDigitalMenu] Dish image upload fallback:', upErr.message);
        }
      }

      uniqueCats.add(category);
      uniqueUnits.add(unit);

      // Upsert into Product catalog so FastPOS Tiles, Billing, KOT & BOM Recipes see it immediately
      let productDoc = await Product.findOne({ companyId: compIdObj, name: cleanName });
      if (!productDoc) {
        const sku = `MENU-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
        const barcode = `890${Math.floor(100000000 + Math.random() * 900000000)}`;
        productDoc = await Product.create({
          companyId: compIdObj,
          name: cleanName,
          description,
          category,
          unit,
          sku,
          barcode,
          sellingPrice,
          costPrice,
          mrp: sellingPrice,
          gstRate,
          currentStock: Number(raw.currentStock ?? raw.stockQuantity ?? defaultStock) || 100,
          minimumStock: 5,
          isActive: true,
          source: 'ai-menu-digitizer',
          importBatchId: batchId,
          ...(imageUrl ? { image: imageUrl } : {}),
          customFields: {
            isVeg: String(isVeg),
            kitchenStation,
            servingType
          }
        });
      } else {
        productDoc.category = category;
        productDoc.unit = unit;
        productDoc.sellingPrice = sellingPrice;
        if (costPrice > 0) productDoc.costPrice = costPrice;
        productDoc.gstRate = gstRate;
        productDoc.description = description || productDoc.description;
        if (imageUrl) productDoc.image = imageUrl;
        productDoc.isActive = true;
        productDoc.set('customFields.isVeg', String(isVeg));
        productDoc.set('customFields.kitchenStation', kitchenStation);
        productDoc.set('customFields.servingType', servingType);
        productDoc.updatedAt = new Date();
        await productDoc.save();
      }
      savedProducts.push(productDoc);

      // Mirror in RestaurantMenuItem collection
      const menuItemDoc = await RestaurantMenuItem.findOneAndUpdate(
        { companyId: compIdObj, name: cleanName },
        {
          $set: {
            companyId: compIdObj,
            productId: productDoc._id,
            name: cleanName,
            category,
            description,
            costPrice,
            sellingPrice,
            gstRate,
            unit,
            isVeg,
            kitchenStation,
            servingType,
            status: 'active',
            source: 'ai-menu-digitizer',
            ...(imageUrl ? { imageUrl } : {})
          }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      savedMenuItems.push(menuItemDoc);
    }

    // Ensure Category & Unit masters exist
    await Promise.all([
      ...[...uniqueCats].map((c) =>
        Category.updateOne(
          { companyId: compIdObj, name: c },
          { $setOnInsert: { companyId: compIdObj, name: c, isActive: true } },
          { upsert: true }
        ).catch(() => {})
      ),
      ...[...uniqueUnits].map((u) =>
        Unit.updateOne(
          { companyId: compIdObj, name: u },
          { $setOnInsert: { companyId: compIdObj, name: u, shortCode: u.slice(0, 3).toUpperCase() } },
          { upsert: true }
        ).catch(() => {})
      )
    ]);

    await syncProductsBatchToSupabase(savedProducts).catch(() => {});

    res.status(201).json({
      success: true,
      importedCount: savedProducts.length,
      products: savedProducts,
      menuItems: savedMenuItems,
      message: `${savedProducts.length} व्यंजन सफलतापूर्वक डिजिटल मेनू और किचन POS में जुड़ गए!`
    });
  } catch (error) {
    console.error('[importDigitalMenu] Error:', error);
    sendRestaurantError(res, error);
  }
};

// @desc    Upload or replace real dish photo from gallery/camera and sync to Product & RestaurantMenuItem
// @route   POST /api/restaurant/upload-dish-photo
export const uploadDishPhoto = async (req, res) => {
  try {
    const { companyId } = req;
    if (!companyId) {
      return res.status(400).json({ success: false, message: 'Company ID is missing' });
    }

    const { productId, menuItemId, itemName, sku, fileData, fileName, imageUrl: directUrl } = req.body || {};
    if (!fileData && !directUrl) {
      return res.status(400).json({ success: false, message: 'कृपया डिश की फोटो चुनें।' });
    }

    let finalImageUrl = String(directUrl || '').trim();
    if (fileData) {
      const uploadRes = await uploadBillImage({
        fileData,
        fileName: fileName || `dish_${Date.now()}.jpg`,
        companyId: String(companyId)
      });
      finalImageUrl = uploadRes?.url || fileData;
    }

    const compIdObj = new mongoose.Types.ObjectId(companyId);
    let updatedProduct = null;
    if (productId && mongoose.Types.ObjectId.isValid(productId)) {
      updatedProduct = await Product.findOneAndUpdate(
        { _id: productId, companyId: compIdObj },
        { $set: { image: finalImageUrl, updatedAt: new Date() } },
        { new: true }
      );
    }
    if (!updatedProduct && sku) {
      updatedProduct = await Product.findOneAndUpdate(
        { companyId: compIdObj, sku: String(sku).trim() },
        { $set: { image: finalImageUrl, updatedAt: new Date() } },
        { new: true }
      );
    }
    if (!updatedProduct && itemName) {
      const escaped = String(itemName).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      updatedProduct = await Product.findOneAndUpdate(
        { companyId: compIdObj, name: { $regex: new RegExp(`^${escaped}$`, 'i') } },
        { $set: { image: finalImageUrl, updatedAt: new Date() } },
        { new: true }
      );
    }

    let updatedMenu = null;
    if (menuItemId && mongoose.Types.ObjectId.isValid(menuItemId)) {
      updatedMenu = await RestaurantMenuItem.findOneAndUpdate(
        { _id: menuItemId, companyId: compIdObj },
        { $set: { imageUrl: finalImageUrl } },
        { new: true }
      );
    } else if (updatedProduct || itemName) {
      const filter = updatedProduct
        ? { companyId: compIdObj, $or: [{ productId: updatedProduct._id }, { name: updatedProduct.name }] }
        : { companyId: compIdObj, name: String(itemName).trim() };
      updatedMenu = await RestaurantMenuItem.findOneAndUpdate(
        filter,
        {
          $set: {
            imageUrl: finalImageUrl,
            ...(updatedProduct ? {
              productId: updatedProduct._id,
              name: updatedProduct.name,
              category: updatedProduct.category,
              sellingPrice: updatedProduct.sellingPrice
            } : {})
          }
        },
        { upsert: Boolean(updatedProduct), new: true, setDefaultsOnInsert: true }
      );
    }

    if (updatedProduct) {
      syncProductToSupabase(updatedProduct).catch(() => {});
    }

    res.status(200).json({
      success: true,
      imageUrl: finalImageUrl,
      product: updatedProduct,
      menuItem: updatedMenu,
      message: 'डिश की फोटो सफलतापूर्वक अपडेट हो गई!'
    });
  } catch (error) {
    console.error('[uploadDishPhoto] Error:', error);
    res.status(500).json({ success: false, message: error.message || 'फोटो अपलोड विफल रहा।' });
  }
};

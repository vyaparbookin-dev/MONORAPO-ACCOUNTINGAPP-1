import express from "express";
import { addProduct, listProducts, getProductById, updateProduct, deleteProduct, adjustStock, getStockAdjustments, updateStock, getProductByBarcode, getInventorySummary, getInventoryMastersSummary, bulkUpdateProductFields, manageMasterCleanup, addPurchaseEntry, bulkImportProducts, exportProductsCSV, bulkDeleteProducts, getImportBatches, voiceBatchAdd } from "../controllers/inventoryController.js";
import { protect, requireCompany } from "../../../middleware/authmiddleware.js";
import { createReturn } from "../../../controllers/returnController.js";

const router = express.Router();

// 🚀 SAAS LOCK: Protect all routes and STRICTLY require a Company ID
router.use(protect);
router.use(requireCompany);

// Custom inventory actions
router.post("/voice-batch-add", voiceBatchAdd);
router.post("/import", bulkImportProducts);
router.post("/purchase", addPurchaseEntry);
router.post("/purchase-return", createReturn);
router.post("/bulk-delete", bulkDeleteProducts);
router.get("/import-batches", getImportBatches);
router.get("/export/csv", exportProductsCSV);
router.post("/adjust", adjustStock);
router.get("/adjustments", getStockAdjustments);
router.get("/summary", getInventorySummary);
router.get("/masters-summary", getInventoryMastersSummary);
router.post("/bulk-update-fields", bulkUpdateProductFields);
router.post("/masters-cleanup", manageMasterCleanup);
router.get("/barcode", getProductByBarcode);
router.patch("/:id/stock", updateStock);

// Standard CRUD operations
router.route("/")
  .post(addProduct)
  .get(listProducts);

router.route("/:id")
  .get(getProductById)
  .put(updateProduct)
  .delete(deleteProduct);

export default router;
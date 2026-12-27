import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  ArrowLeft,
  Plus,
  Trash2,
  Share2,
  RefreshCw,
  Search,
  Camera,
  Upload,
  Calendar,
  Phone,
  MapPin,
  CheckCircle,
  Clock,
  FileText,
  X,
  ChevronRight,
  Printer,
  Sparkles,
  Edit,
  ShoppingCart,
  Send,
  AlertCircle,
  Check,
  Layers,
  Tag,
  Building,
  UserPlus,
  ArrowRightLeft
} from "lucide-react";
import api from "../../services/api";
import {
  formatCompanyContactsWhatsApp,
  findSmartHardwareMatch,
  findHardwareCandidates,
  getCompanyBrandInfo,
  extractScopedFilterCounts,
  findBrandOrSpecSubstitute,
  filterCatalogProducts,
  getSearchHighlightParts,
  getProductGroup,
  getProductBrand,
} from "@repo/shared";
import { compressImageFile } from "../../utils/photoStorage";
import storageManager from "../../services/storageManager";
import { downloadKagajQuotationPdf, openKagajQuotationPrint } from "../../utils/quotationPdfGenerator";

export default function MobileQuotationModal({
  isOpen,
  onClose,
  inventoryItems = [],
  parties = [],
  onConvertToBill,
  currentCompany,
  onSwitchToCrm,
  initialLeadPrefill = null
}) {
  if (!isOpen) return null;

  // View modes: 'list', 'form'
  const [viewMode, setViewMode] = useState("list");
  const [loading, setLoading] = useState(false);
  const [quotations, setQuotations] = useState([]);
  const [liveProducts, setLiveProducts] = useState([]);
  const [masterCategories, setMasterCategories] = useState([]);
  const [masterSubCategories, setMasterSubCategories] = useState([]);
  const [masterBrands, setMasterBrands] = useState([]);
  const [showAllCatalog, setShowAllCatalog] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all"); // 'all', 'pending', 'converted'

  // Customer Mode in Form: 'existing' or 'new'
  const [customerMode, setCustomerMode] = useState("existing");
  const [selectedPartyId, setSelectedPartyId] = useState("");

  // Rate Tier State: 'A' (Retail), 'B' (Wholesale), 'C' (Special/Dealer)
  const [activeRateTier, setActiveRateTier] = useState("A");
  const [wholesaleB2bMode, setWholesaleB2bMode] = useState(false);
  const [wholesaleBasis, setWholesaleBasis] = useState("cost_plus");
  const [globalWholesalePct, setGlobalWholesalePct] = useState("");
  const [quoteBrandTarget, setQuoteBrandTarget] = useState("");

  // Category, Group & Brand Filter State for adding products
  const [selectedCategory, setSelectedCategory] = useState("");
  const [selectedGroup, setSelectedGroup] = useState("");
  const [selectedBrand, setSelectedBrand] = useState("");

  // Form State
  const [editingQuotationId, setEditingQuotationId] = useState(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [expectedPurchaseDate, setExpectedPurchaseDate] = useState("");
  const [followUpDate, setFollowUpDate] = useState("");
  const [quotationDate, setQuotationDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [notes, setNotes] = useState("1. यह कोटेशन 15 दिनों तक मान्य है।\n2. जीएसटी नियमानुसार लागू है।");
  const [quotationImages, setQuotationImages] = useState([]);
  const [uploadingQuoPhoto, setUploadingQuoPhoto] = useState(false);
  const [previewQuoPhoto, setPreviewQuoPhoto] = useState(null);
  const [items, setItems] = useState([]);
  const [saving, setSaving] = useState(false);

  // Item Search in Form
  const [itemSearchTerm, setItemSearchTerm] = useState("");
  const [skuSearchTerm, setSkuSearchTerm] = useState("");
  const [showItemSuggestions, setShowItemSuggestions] = useState(false);
  const [selectedCatalogQtyMap, setSelectedCatalogQtyMap] = useState({});

  // Camera / Slip OCR State
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrStatus, setOcrStatus] = useState("");
  const [ocrReplaceMode, setOcrReplaceMode] = useState(false);
  const [activeRowPickerIdx, setActiveRowPickerIdx] = useState(null);
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  const companyName = currentCompany?.name || "मेरी दुकान / व्यापार";
  const companyPhone = currentCompany?.phone || currentCompany?.mobileNumber || "";

  useEffect(() => {
    if (!initialLeadPrefill) return;
    setEditingQuotationId(null);
    setCustomerMode(initialLeadPrefill.partyId ? "existing" : "new");
    setSelectedPartyId(initialLeadPrefill.partyId || "");
    setCustomerName(initialLeadPrefill.name || initialLeadPrefill.customerName || "");
    setCustomerPhone(initialLeadPrefill.mobileNumber || initialLeadPrefill.customerPhone || "");
    setCustomerAddress(initialLeadPrefill.city || initialLeadPrefill.customerAddress || "");
    setExpectedPurchaseDate(initialLeadPrefill.expectedDate ? String(initialLeadPrefill.expectedDate).slice(0, 10) : "");
    setFollowUpDate(initialLeadPrefill.followUpDate ? String(initialLeadPrefill.followUpDate).slice(0, 10) : "");
    setQuotationDate(new Date().toISOString().split("T")[0]);
    if (initialLeadPrefill.demandDetails || initialLeadPrefill.notes) {
      setNotes(`ग्राहक डिमांड: ${initialLeadPrefill.demandDetails || initialLeadPrefill.notes}`);
    }
    setItems([]);
    setViewMode("form");
  }, [initialLeadPrefill]);

  // Load Quotations
  const fetchQuotations = async () => {
    setLoading(true);
    try {
      const res = await api.get("/api/quotations").catch(() => null);
      if (res?.data?.success && Array.isArray(res.data.data)) {
        setQuotations(res.data.data);
        try {
          localStorage.setItem("vb_local_quotations", JSON.stringify(res.data.data));
        } catch (e) {}
      } else {
        const local = JSON.parse(localStorage.getItem("vb_local_quotations") || "[]");
        setQuotations(local);
      }
    } catch (err) {
      const local = JSON.parse(localStorage.getItem("vb_local_quotations") || "[]");
      setQuotations(local);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchQuotations();
    const coId = currentCompany?._id || currentCompany?.id || localStorage.getItem("selectedCompany") || localStorage.getItem("companyId") || "default";
    const cachedInv = storageManager.getProducts(coId) || [];
    if (cachedInv.length > 0) setLiveProducts(cachedInv);

    const extractMasterNames = (resData, key) => {
      if (!resData) return [];
      const d = resData.data && !Array.isArray(resData.data) ? resData.data : resData;
      let list = [];
      if (Array.isArray(d?.[key])) list = d[key];
      else if (Array.isArray(resData?.[key])) list = resData[key];
      else if (Array.isArray(resData?.data)) list = resData.data;
      else if (Array.isArray(resData)) list = resData;
      return list.map((c) => (typeof c === "string" ? c : (c?.name || c?.label || ""))).filter(Boolean);
    };
    Promise.all([
      api.get("/api/inventory?limit=all").catch(() => null),
      api.get("/api/category").catch(() => null),
      api.get("/api/subcategory").catch(() => null),
      api.get("/api/brand").catch(() => null),
    ]).then(([invRes, catRes, subCatRes, brandRes]) => {
      const list = invRes?.inventory || invRes?.products || invRes?.data?.products || invRes?.items || (Array.isArray(invRes?.data) ? invRes.data : (Array.isArray(invRes) ? invRes : []));
      if (Array.isArray(list) && list.length > 0) {
        setLiveProducts(list);
        storageManager.saveProducts(coId, list);
      }
      setMasterCategories(extractMasterNames(catRes?.data || catRes, "categories"));
      setMasterSubCategories(extractMasterNames(subCatRes?.data || subCatRes, "subCategories"));
      setMasterBrands(extractMasterNames(brandRes?.data || brandRes, "brands"));
    }).catch(() => {});
  }, []);

  const catalogProducts = useMemo(
    () => (Array.isArray(liveProducts) && liveProducts.length >= (inventoryItems || []).length ? liveProducts : (inventoryItems || [])),
    [liveProducts, inventoryItems]
  );

  // Bidirectional Categories, Groups & Brands WITH live item counts
  const scopedFacets = useMemo(
    () => extractScopedFilterCounts(catalogProducts, { selectedCategory, selectedGroup, selectedBrand }),
    [catalogProducts, selectedCategory, selectedGroup, selectedBrand]
  );
  const categoriesList = useMemo(() => scopedFacets.categories.map((c) => c.name), [scopedFacets]);
  const groupsList = useMemo(() => scopedFacets.groups.map((g) => g.name), [scopedFacets]);
  const brandsList = useMemo(() => scopedFacets.brands.map((b) => b.name), [scopedFacets]);
  const allCatalogBrands = useMemo(
    () => extractScopedFilterCounts(catalogProducts).brands.map((b) => b.name),
    [catalogProducts]
  );

  const handleSelectMobileCategory = (cat) => {
    setSelectedCategory(cat);
    setSelectedGroup("");
    if (!cat) return;
    const nextScoped = extractScopedFilterCounts(catalogProducts, {
      selectedCategory: cat,
      selectedGroup: "",
      selectedBrand: "",
    });
    if (selectedBrand) {
      const ok =
        selectedBrand === "__EMPTY__"
          ? nextScoped.emptyBrandCount > 0
          : nextScoped.brands.some((b) => b.name.toLowerCase() === selectedBrand.toLowerCase());
      if (ok) return;
    }
    if (nextScoped.brands.length === 1 && nextScoped.emptyBrandCount === 0) {
      setSelectedBrand(nextScoped.brands[0].name);
    } else {
      setSelectedBrand("");
    }
  };

  const handleSelectMobileBrand = (br) => {
    setSelectedBrand(br);
    if (!br) return;
    if (selectedCategory) {
      const catCheck = extractScopedFilterCounts(catalogProducts, {
        selectedCategory: "",
        selectedGroup: "",
        selectedBrand: br,
      });
      const ok =
        selectedCategory === "__EMPTY__"
          ? catCheck.emptyCategoryCount > 0
          : catCheck.categories.some((c) => c.name.toLowerCase() === selectedCategory.toLowerCase());
      if (!ok) {
        setSelectedCategory("");
        setSelectedGroup("");
      }
    }
  };

  // Filtered Products for Mobile Quick-Add (Category -> Group -> Brand -> Smart Search + SKU)
  const allMatchingProducts = useMemo(
    () =>
      filterCatalogProducts(catalogProducts, {
        category: selectedCategory,
        group: selectedGroup,
        brand: selectedBrand,
        search: itemSearchTerm,
        skuSearch: skuSearchTerm,
        limit: 0,
      }),
    [catalogProducts, selectedCategory, selectedGroup, selectedBrand, itemSearchTerm, skuSearchTerm]
  );

  const hasActiveMobileFilter = Boolean(
    selectedCategory || selectedGroup || selectedBrand || itemSearchTerm.trim() || skuSearchTerm.trim()
  );
  const filteredProducts = useMemo(
    () => (showAllCatalog || hasActiveMobileFilter ? allMatchingProducts : allMatchingProducts.slice(0, 250)),
    [allMatchingProducts, showAllCatalog, hasActiveMobileFilter]
  );

  const toggleCatalogTick = (p) => {
    const pid = String(p._id || p.id || "");
    if (!pid) return;
    setSelectedCatalogQtyMap((prev) => {
      const next = { ...prev };
      if (next[pid] !== undefined) delete next[pid];
      else next[pid] = 1;
      return next;
    });
  };

  const handleAddSelectedBulkItems = () => {
    const selectedIds = Object.keys(selectedCatalogQtyMap);
    if (selectedIds.length === 0) return;
    const pMap = new Map(catalogProducts.map((p) => [String(p._id || p.id || ""), p]));
    const newItems = [];
    selectedIds.forEach((pid) => {
      const p = pMap.get(pid);
      if (!p) return;
      const rateA = Number(p.sellingPrice || p.salePrice || 0);
      const rateB = Number(p.wholesalePrice || Math.round(rateA * 0.95));
      const rateC = Number(p.dealerPrice || p.p3Rate || Math.round(rateA * 0.90));
      const rate = activeRateTier === "B" ? rateB : activeRateTier === "C" ? rateC : rateA;
      const qty = Math.max(0.01, Number(selectedCatalogQtyMap[pid]) || 1);
      const taxRate = Number(p.gstRate || 0);
      const sub = qty * rate;
      newItems.push({
        id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        productId: pid,
        sku: p.sku || "",
        name: p.name,
        category: p.category || "",
        brand: getProductBrand(p) || "",
        quantity: qty,
        unit: p.unit || "Pcs",
        rateTier: activeRateTier,
        rateA,
        rateB,
        rateC,
        mrp: Number(p.mrp || p.sellingPrice || rateA || 0),
        costPrice: Number(p.costPrice || p.purchasePrice || 0),
        b2bPercent: "",
        rate,
        taxRate,
        total: +(sub + (sub * taxRate) / 100).toFixed(2),
        isUnknown: false
      });
    });
    if (newItems.length > 0) {
      setItems((prev) => [...prev, ...newItems]);
      setSelectedCatalogQtyMap({});
    }
  };

  // Filtered Quotations
  const filteredQuotations = useMemo(() => {
    return quotations.filter((q) => {
      if (statusFilter === "pending" && (q.status === "converted" || q.status === "invoiced")) return false;
      if (statusFilter === "converted" && q.status !== "converted" && q.status !== "invoiced") return false;

      if (!searchQuery.trim()) return true;
      const qText = searchQuery.toLowerCase();
      const cName = String(q.customerName || q.partyId?.name || "").toLowerCase();
      const cPhone = String(q.customerPhone || q.partyId?.mobileNumber || "");
      const qNum = String(q.quotationNumber || "").toLowerCase();
      const cAddr = String(q.customerAddress || q.partyId?.address || q.partyId?.city || "").toLowerCase();
      const dStr = q.date ? new Date(q.date).toLocaleDateString("hi-IN") : "";
      const dIso = q.date ? new Date(q.date).toISOString().slice(0, 10) : "";
      const expStr = q.expectedPurchaseDate ? new Date(q.expectedPurchaseDate).toLocaleDateString("hi-IN") : "";
      const hasItem = (q.items || []).some((it) => String(it.name || "").toLowerCase().includes(qText));

      return (
        cName.includes(qText) ||
        cPhone.includes(qText) ||
        qNum.includes(qText) ||
        cAddr.includes(qText) ||
        dStr.includes(qText) ||
        dIso.includes(qText) ||
        expStr.includes(qText) ||
        hasItem
      );
    });
  }, [quotations, statusFilter, searchQuery]);

  // Reset Form
  const resetForm = () => {
    setEditingQuotationId(null);
    setCustomerMode("existing");
    setSelectedPartyId("");
    setCustomerName("");
    setCustomerPhone("");
    setCustomerAddress("");
    setValidUntil("");
    setExpectedPurchaseDate("");
    setFollowUpDate("");
    setQuotationDate(new Date().toISOString().split("T")[0]);
    setNotes("1. यह कोटेशन 15 दिनों तक मान्य है।\n2. जीएसटी नियमानुसार लागू है।");
    setQuotationImages([]);
    setItems([]);
    setActiveRateTier("A");
    setSelectedCategory("");
    setSelectedGroup("");
    setSelectedBrand("");
    setItemSearchTerm("");
    setSkuSearchTerm("");
    setSelectedCatalogQtyMap({});
    setShowItemSuggestions(false);
  };

  const getMobileDraftKey = () => {
    const coId = currentCompany?._id || currentCompany?.id || localStorage.getItem("selectedCompany") || localStorage.getItem("companyId") || "default";
    return `vb_mobile_quotation_work_draft_${coId}`;
  };

  useEffect(() => {
    if (viewMode !== "form" || editingQuotationId) return;
    const hasWork =
      items.length > 0 ||
      Object.keys(selectedCatalogQtyMap || {}).length > 0 ||
      Boolean(customerName.trim()) ||
      Boolean(selectedPartyId);
    if (!hasWork) return;
    try {
      localStorage.setItem(
        getMobileDraftKey(),
        JSON.stringify({
          customerMode,
          selectedPartyId,
          customerName,
          customerPhone,
          customerAddress,
          validUntil,
          expectedPurchaseDate,
          followUpDate,
          quotationDate,
          notes,
          activeRateTier,
          items,
          selectedCatalogQtyMap,
          selectedCategory,
          selectedGroup,
          selectedBrand,
          savedAt: Date.now()
        })
      );
    } catch (e) {}
  }, [
    viewMode,
    editingQuotationId,
    customerMode,
    selectedPartyId,
    customerName,
    customerPhone,
    customerAddress,
    validUntil,
    expectedPurchaseDate,
    followUpDate,
    quotationDate,
    notes,
    activeRateTier,
    items,
    selectedCatalogQtyMap,
    selectedCategory,
    selectedGroup,
    selectedBrand
  ]);

  const handleOpenCreate = () => {
    resetForm();
    try {
      const raw = localStorage.getItem(getMobileDraftKey());
      if (raw) {
        const d = JSON.parse(raw);
        if ((d.items && d.items.length > 0) || Object.keys(d.selectedCatalogQtyMap || {}).length > 0 || d.customerName?.trim() || d.selectedPartyId) {
          if (d.customerMode) setCustomerMode(d.customerMode);
          if (d.selectedPartyId) setSelectedPartyId(d.selectedPartyId);
          if (d.customerName) setCustomerName(d.customerName);
          if (d.customerPhone) setCustomerPhone(d.customerPhone);
          if (d.customerAddress) setCustomerAddress(d.customerAddress);
          if (d.validUntil) setValidUntil(d.validUntil);
          if (d.expectedPurchaseDate) setExpectedPurchaseDate(d.expectedPurchaseDate);
          if (d.followUpDate) setFollowUpDate(d.followUpDate);
          if (d.quotationDate) setQuotationDate(d.quotationDate);
          if (d.notes !== undefined) setNotes(d.notes);
          if (d.activeRateTier) setActiveRateTier(d.activeRateTier);
          if (Array.isArray(d.items)) setItems(d.items);
          if (d.selectedCatalogQtyMap) setSelectedCatalogQtyMap(d.selectedCatalogQtyMap);
          if (typeof d.selectedCategory === "string") setSelectedCategory(d.selectedCategory);
          if (typeof d.selectedGroup === "string") setSelectedGroup(d.selectedGroup);
          if (typeof d.selectedBrand === "string") setSelectedBrand(d.selectedBrand);
        }
      }
    } catch (e) {}
    setViewMode("form");
  };

  const handleStartBlankMobileQuotation = () => {
    try { localStorage.removeItem(getMobileDraftKey()); } catch (e) {}
    resetForm();
    setViewMode("form");
  };

  const handleOpenEdit = (quotation) => {
    setEditingQuotationId(quotation._id || quotation.id);
    const hasParty = Boolean(quotation.partyId?._id || quotation.partyId);
    setCustomerMode(hasParty ? "existing" : "new");
    setSelectedPartyId(quotation.partyId?._id || quotation.partyId || "");
    setCustomerName(quotation.customerName || quotation.partyId?.name || "");
    setCustomerPhone(quotation.customerPhone || quotation.partyId?.mobileNumber || "");
    setCustomerAddress(quotation.customerAddress || quotation.partyId?.address || "");
    setValidUntil(quotation.validUntil ? quotation.validUntil.split("T")[0] : "");
    setExpectedPurchaseDate(quotation.expectedPurchaseDate ? quotation.expectedPurchaseDate.split("T")[0] : "");
    setFollowUpDate(quotation.followUpDate ? quotation.followUpDate.split("T")[0] : "");
    setQuotationDate(quotation.date ? quotation.date.split("T")[0] : new Date().toISOString().split("T")[0]);
    setNotes(quotation.notes || "");
    setQuotationImages(Array.isArray(quotation.quotationImages) ? quotation.quotationImages.filter(Boolean) : []);
    setActiveRateTier(quotation.rateTier || "A");

    const enrichedItems = (quotation.items || []).map((it, idx) => {
      const matched = (inventoryItems || []).find((p) => String(p._id || p.id) === String(it.productId));
      const rA = Number(it.rateA || matched?.sellingPrice || it.rate || 0);
      const rB = Number(it.rateB || matched?.wholesalePrice || Math.round(rA * 0.95));
      const rC = Number(it.rateC || matched?.dealerPrice || matched?.p3Rate || Math.round(rA * 0.90));
      return {
        id: it._id || it.id || `item_${idx}_${Date.now()}`,
        productId: it.productId || null,
        name: it.name || it.itemName || "",
        category: it.category || matched?.category || "",
        brand: it.brand || matched?.brand || "",
        quantity: Number(it.quantity || it.qty || 1),
        unit: it.unit || matched?.unit || "Pcs",
        rateTier: it.rateTier || quotation.rateTier || "A",
        rateA: rA,
        rateB: rB,
        rateC: rC,
        rate: Number(it.rate || rA),
        taxRate: Number(it.taxRate || 0),
        total: Number(it.total || (it.quantity || 1) * (it.rate || 0)),
        isUnknown: Boolean(it.isUnknown)
      };
    });

    setItems(enrichedItems);
    setViewMode("form");
  };

  // Party Selection Handler
  const handlePartySelect = (partyId) => {
    setSelectedPartyId(partyId);
    if (!partyId) {
      setCustomerName("");
      setCustomerPhone("");
      setCustomerAddress("");
      return;
    }
    const p = parties.find((party) => String(party._id || party.id) === String(partyId));
    if (p) {
      setCustomerName(p.name || "");
      setCustomerPhone(p.mobileNumber || "");
      setCustomerAddress(p.address || "");
    }
  };

  // 1-Click Global Rate Tier Switcher (Rate A / Rate B / Rate C)
  const handleGlobalRateTierSwitch = (newTier) => {
    setActiveRateTier(newTier);
    setItems((prev) =>
      prev.map((it) => {
        let newRate = it.rate;
        if (newTier === "A") newRate = it.rateA || it.rate;
        else if (newTier === "B") newRate = it.rateB || Math.round((it.rateA || it.rate) * 0.95);
        else if (newTier === "C") newRate = it.rateC || Math.round((it.rateA || it.rate) * 0.90);

        const qty = Number(it.quantity || 1);
        const sub = qty * newRate;
        const tax = Number(it.taxRate || 0);
        const total = +(sub + (sub * tax) / 100).toFixed(2);

        return {
          ...it,
          rateTier: newTier,
          rate: newRate,
          total
        };
      })
    );
  };

  const calcMobileWholesaleRate = (it, pctRaw, basis = wholesaleBasis) => {
    if (pctRaw === "" || pctRaw === null || pctRaw === undefined) return Number(it.rate || 0);
    const pct = Number(pctRaw);
    if (!Number.isFinite(pct)) return Number(it.rate || 0);
    if (basis === "mrp_less") {
      const baseMrp = Number(it.mrp || it.rateA || it.rate || 0);
      return +Math.max(0, baseMrp * (1 - pct / 100)).toFixed(2);
    }
    const baseCost = Number(it.costPrice || 0);
    return +Math.max(0, baseCost * (1 + pct / 100)).toFixed(2);
  };

  const handleApplyGlobalMobilePct = (pctInput = globalWholesalePct, basisOverride = wholesaleBasis) => {
    if (pctInput === "" || !Number.isFinite(Number(pctInput))) return;
    setItems((prev) =>
      prev.map((it) => {
        const newRate = calcMobileWholesaleRate(it, pctInput, basisOverride);
        const qty = Number(it.quantity || 1);
        const tax = Number(it.taxRate || 0);
        const sub = qty * newRate;
        return {
          ...it,
          b2bPercent: pctInput,
          rateTier: "custom",
          rate: newRate,
          total: +(sub + (sub * tax) / 100).toFixed(2),
        };
      })
    );
  };

  // Switch Brand globally OR clone as new quotation draft (Name, SKU, Cost, MRP & Live Rates update)
  const handleGlobalBrandSwitch = (newBrand, { cloneAsNew = false } = {}) => {
    setQuoteBrandTarget(newBrand);
    if (!newBrand) return;
    let switchedCount = 0;
    const mapped = (items || []).map((it) => {
      const searchQ = (it.rawName || it.name || "").trim();
      if (!searchQ) return it;
      const brandMatch = findBrandOrSpecSubstitute(it, catalogProducts, { targetBrand: newBrand });
      if (!brandMatch) return it;

      switchedCount++;
      const rateA = Number(brandMatch.sellingPrice || brandMatch.salePrice || 0);
      const rateB = Number(brandMatch.wholesalePrice || Math.round(rateA * 0.95));
      const rateC = Number(brandMatch.dealerPrice || brandMatch.p3Rate || Math.round(rateA * 0.90));
      const mrpVal = Number(brandMatch.mrp || brandMatch.sellingPrice || rateA || 0);
      const costVal = Number(brandMatch.costPrice || brandMatch.purchasePrice || 0);
      let rate = activeRateTier === "B" ? rateB : activeRateTier === "C" ? rateC : rateA;
      if (wholesaleB2bMode && it.b2bPercent !== "" && it.b2bPercent !== undefined) {
        rate = calcMobileWholesaleRate({ ...it, mrp: mrpVal, costPrice: costVal, rateA }, it.b2bPercent, wholesaleBasis);
      }
      const qty = Number(it.quantity || 1);
      const taxRate = Number(brandMatch.gstRate || 0);
      const sub = qty * rate;
      const candidates = findHardwareCandidates(searchQ, catalogProducts, { preferredBrand: newBrand, limit: 8 });

      return {
        ...it,
        productId: brandMatch._id || brandMatch.id,
        sku: brandMatch.sku || "",
        name: brandMatch.name,
        category: brandMatch.category || it.category || "",
        brand: getProductBrand(brandMatch) || newBrand,
        unit: brandMatch.unit || it.unit || "Pcs",
        rateTier: (wholesaleB2bMode && it.b2bPercent !== "" && it.b2bPercent !== undefined) ? "custom" : activeRateTier,
        rateA,
        rateB,
        rateC,
        mrp: mrpVal,
        costPrice: costVal,
        rate,
        taxRate,
        total: +(sub + (sub * taxRate) / 100).toFixed(2),
        candidates,
        isUnknown: false
      };
    });
    if (cloneAsNew) {
      setEditingQuotationId(null);
    }
    setItems(mapped);
    if (switchedCount > 0) {
      setOcrStatus(cloneAsNew ? `📑 ${newBrand} ब्रांड की नई कॉपी (${switchedCount} आइटम्स अपडेट)!` : `🔄 ${newBrand} ब्रांड के ${switchedCount} आइटम्स (SKU व लाइव रेट) अपडेट हुए!`);
      setTimeout(() => setOcrStatus(""), 4000);
    }
  };

  // Assign a chosen product from stock to a quotation card (fixes name + fills Rate A/B/C)
  const handleAssignProductToRow = (index, prod) => {
    if (!prod) return;
    const rateA = Number(prod.sellingPrice || prod.salePrice || 0);
    const rateB = Number(prod.wholesalePrice || Math.round(rateA * 0.95));
    const rateC = Number(prod.dealerPrice || prod.p3Rate || Math.round(rateA * 0.90));
    const newRate = activeRateTier === "B" ? rateB : activeRateTier === "C" ? rateC : rateA;
    const taxRate = Number(prod.gstRate || 0);

    setItems((prev) =>
      prev.map((existing, i) => {
        if (i !== index) return existing;
        const qty = Number(existing.quantity || 1);
        const sub = qty * newRate;
        return {
          ...existing,
          productId: prod._id || prod.id,
          name: prod.name,
          category: prod.category || "",
          brand: prod.brand || "",
          unit: prod.unit || existing.unit || "Pcs",
          rateTier: activeRateTier,
          rateA,
          rateB,
          rateC,
          rate: newRate,
          taxRate,
          total: +(sub + (sub * taxRate) / 100).toFixed(2),
          isUnknown: false
        };
      })
    );
    setActiveRowPickerIdx(null);
  };

  // Add Item From Catalog
  const handleAddItemFromCatalog = (product) => {
    const rateA = Number(product.sellingPrice || product.salePrice || 0);
    const rateB = Number(product.wholesalePrice || Math.round(rateA * 0.95));
    const rateC = Number(product.dealerPrice || product.p3Rate || Math.round(rateA * 0.90));
    const initialRate = activeRateTier === "B" ? rateB : activeRateTier === "C" ? rateC : rateA;

    const newItem = {
      id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      productId: product._id || product.id,
      sku: product.sku || "",
      name: product.name,
      category: product.category || "",
      brand: getProductBrand(product) || "",
      quantity: 1,
      unit: product.unit || "Pcs",
      rateTier: activeRateTier,
      rateA,
      rateB,
      rateC,
      mrp: Number(product.mrp || product.sellingPrice || rateA || 0),
      costPrice: Number(product.costPrice || product.purchasePrice || 0),
      b2bPercent: "",
      rate: initialRate,
      taxRate: Number(product.gstRate || 0),
      total: initialRate,
      isUnknown: false
    };

    setItems((prev) => [...prev, newItem]);
    setItemSearchTerm("");
    setShowItemSuggestions(false);
  };

  // Add Manual Custom Item
  const handleAddManualCustomItem = () => {
    const rawName = itemSearchTerm.trim() || "नया सामान";
    const newItem = {
      id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      productId: null,
      name: rawName,
      category: selectedCategory || "",
      brand: selectedBrand || "",
      quantity: 1,
      unit: "Pcs",
      rateTier: activeRateTier,
      rateA: 0,
      rateB: 0,
      rateC: 0,
      rate: 0,
      taxRate: 0,
      total: 0,
      isUnknown: false
    };
    setItems((prev) => [...prev, newItem]);
    setItemSearchTerm("");
    setShowItemSuggestions(false);
  };

  // Update Item Fields in Table
  const handleUpdateItemField = (index, field, value) => {
    setItems((prev) => {
      const next = [...prev];
      const it = { ...next[index] };

      if (field === "rateTier") {
        it.rateTier = value;
        if (value === "A") it.rate = it.rateA || it.rate;
        else if (value === "B") it.rate = it.rateB || Math.round((it.rateA || it.rate) * 0.95);
        else if (value === "C") it.rate = it.rateC || Math.round((it.rateA || it.rate) * 0.90);
      } else if (field === "b2bPercent") {
        it.b2bPercent = value;
        if (value !== "" && Number.isFinite(Number(value))) {
          it.rate = calcMobileWholesaleRate(it, value, wholesaleBasis);
          it.rateTier = "custom";
          it.isUnknown = false;
        }
      } else if (field === "costPrice" || field === "mrp") {
        it[field] = value;
        if (wholesaleB2bMode && it.b2bPercent !== "" && it.b2bPercent !== undefined) {
          it.rate = calcMobileWholesaleRate(it, it.b2bPercent, wholesaleBasis);
          it.rateTier = "custom";
        }
      } else {
        it[field] = value;
        if (field === "rate") {
          it.rateTier = "custom";
          it.isUnknown = false;
        }
      }

      const qty = Number(it.quantity || 0);
      const rate = Number(it.rate || 0);
      const tax = Number(it.taxRate || 0);
      const sub = qty * rate;
      it.total = +(sub + (sub * tax) / 100).toFixed(2);

      next[index] = it;
      return next;
    });
  };

  const handleRemoveItem = (index) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const formSubTotal = useMemo(() => {
    return items.reduce((s, it) => s + Number(it.quantity || 0) * Number(it.rate || 0), 0);
  }, [items]);

  const formTotalAmount = useMemo(() => {
    return items.reduce((s, it) => s + (Number(it.total) || Number(it.quantity || 0) * Number(it.rate || 0)), 0);
  }, [items]);

  const handleAttachQuotationPhotos = async (filesInput) => {
    const files = Array.from(filesInput || []).slice(0, 4);
    if (!files.length) return;
    setUploadingQuoPhoto(true);
    try {
      for (const f of files) {
        const comp = await compressImageFile(f, 1200, 0.78, true);
        if (!comp) continue;
        let savedUrl = comp;
        try {
          const up = await api.post("/api/upload/bill-image", { fileData: comp, fileName: f.name || "quo_slip.jpg", targetType: "quotation" });
          if (up?.url || up?.data?.url) savedUrl = up?.url || up?.data?.url;
        } catch (err) {}
        setQuotationImages((prev) => Array.from(new Set([...(prev || []), savedUrl])).slice(0, 6));
      }
    } finally {
      setUploadingQuoPhoto(false);
    }
  };

  // 🤖 Camera / Multi-Page Slip OCR Scanner for Quotation (Compresses & scans 1, 2, 3+ pages reliably!)
  const handleOcrFileSelect = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setOcrLoading(true);
    setOcrStatus(`📸 ${files.length} पर्ची पेज कॉम्प्रेस व लोड हो रहे हैं...`);

    try {
      const base64Images = await Promise.all(
        files.map(async (file) => {
          try {
            const compressed = await compressImageFile(file, 1400, 0.80, true);
            if (compressed) return compressed;
          } catch (compErr) {}
          return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
        })
      );

      const openAiKey = (localStorage.getItem("OPENAI_API_KEY") || "").trim();
      const geminiKey = (localStorage.getItem("GEMINI_API_KEY") || "").trim();

      // Auto-attach scanned slip image(s) so owner can view original slip later
      if (base64Images.length > 0) {
        setQuotationImages((prev) => Array.from(new Set([...(prev || []), ...base64Images])).slice(0, 6));
      }

      let parsedItems = [];
      let detectedPartyName = "";
      let aiKeyMissing = false;

      // Scan sequentially so 2-3+ phone photos never timeout or fail body limits
      for (let pageIdx = 0; pageIdx < base64Images.length; pageIdx++) {
        setOcrStatus(
          base64Images.length > 1
            ? `🤖 AI पेज ${pageIdx + 1} / ${base64Images.length} पढ़ रहा है...`
            : "🤖 AI पर्ची से सामान व मात्रा पढ़ रहा है..."
        );

        const res = await api
          .post("/api/billing/parse-image", {
            images: [base64Images[pageIdx]],
            scannerType: "quotation",
            mode: "quotation",
            preferredBrand: selectedBrand || undefined,
            openaiApiKey: openAiKey || undefined,
            geminiApiKey: geminiKey || undefined
          })
          .catch(err => {
            console.warn(`AI quotation parse page ${pageIdx + 1} error:`, err);
            return null;
          });

        if (res?.data?.aiKeyRequired) {
          aiKeyMissing = true;
          break;
        }
        if (res?.data?.batch && Array.isArray(res.data.bills)) {
          res.data.bills.forEach((b) => {
            if (Array.isArray(b?.parsedItems) && b.parsedItems.length > 0) {
              parsedItems.push(...b.parsedItems);
            }
            if (!detectedPartyName && b?.partyName) {
              detectedPartyName = b.partyName;
            }
          });
        } else if (res?.data?.parsedItems) {
          parsedItems.push(...res.data.parsedItems);
          if (!detectedPartyName && res.data.partyName) {
            detectedPartyName = res.data.partyName;
          }
        }
      }

      if (parsedItems.length === 0) {
        if (aiKeyMissing) {
          alert("⚠️ सर्वर पर AI विज़न कुंजी सक्रिय नहीं मिली। कृपया Render में GEMINI_API_KEY या OPENAI_API_KEY सेट करें।");
        } else {
          alert("⚠️ पर्ची से सामान स्पष्ट नहीं हो सका। कृपया साफ़ फोटो लें या नीचे मैन्युअल जोड़ें।");
        }
        return;
      }

      setOcrStatus("🔍 दुकान के सामानों व ब्रांड रेट्स से सटीक मिलान किया जा रहा है...");

      let matchedCount = 0;
      let unknownCount = 0;

      const matched = parsedItems.map((p, idx) => {
        const searchName = (p.rawName || p.name || "").trim();
        let catItem = findSmartHardwareMatch(searchName, inventoryItems || [], { preferredBrand: selectedBrand });

        if (!catItem && p.productId) {
          const byId = (inventoryItems || []).find((ci) => String(ci._id || ci.id) === String(p.productId));
          if (byId && (!p.rawName || findSmartHardwareMatch(p.rawName, [byId], { preferredBrand: selectedBrand }))) {
            catItem = byId;
          }
        }

        const localCands = findHardwareCandidates(searchName, catalogProducts, { preferredBrand: selectedBrand, limit: 8 });
        const mergedCandidates = localCands.length > 0
          ? localCands
          : (Array.isArray(p.candidates) ? p.candidates : []);

        const qty = Number(p.quantity || p.qty || 1);
        let rateA = 0;
        let rateB = 0;
        let rateC = 0;
        let initialRate = 0;
        let isUnknown = false;

        if (catItem) {
          matchedCount++;
          rateA = Number(catItem.sellingPrice || catItem.salePrice || 0);
          rateB = Number(catItem.wholesalePrice || Math.round(rateA * 0.95));
          rateC = Number(catItem.dealerPrice || catItem.p3Rate || Math.round(rateA * 0.90));
          initialRate = activeRateTier === "B" ? rateB : activeRateTier === "C" ? rateC : rateA;
        } else {
          unknownCount++;
          isUnknown = true;
          const slipPrice = Number(p.price || p.rate || 0);
          rateA = slipPrice;
          rateB = slipPrice;
          rateC = slipPrice;
          initialRate = slipPrice;
        }

        const taxRate = Number(catItem?.gstRate || 0);
        const sub = qty * initialRate;
        const total = +(sub + (sub * taxRate) / 100).toFixed(2);

        return {
          id: `scanned_${Date.now()}_${idx}`,
          productId: catItem?._id || catItem?.id || null,
          name: catItem ? catItem.name : (p.rawName || p.name || `सामान ${idx + 1}`),
          rawName: p.rawName || p.name || "",
          category: catItem?.category || "",
          brand: catItem?.brand || "",
          quantity: qty,
          unit: p.unit || catItem?.unit || "Pcs",
          rateTier: activeRateTier,
          rateA,
          rateB,
          rateC,
          rate: initialRate,
          taxRate,
          total,
          candidates: mergedCandidates,
          isUnknown
        };
      });

      if (detectedPartyName && !customerName) {
        setCustomerName(detectedPartyName);
        setCustomerMode("new");
      }

      setItems((prev) => (ocrReplaceMode ? matched : [...prev, ...matched]));
      alert(
        `✨ AI ने ${files.length} पेज से ${matched.length} सामान कोटेशन में ${ocrReplaceMode ? "नए सिरे से जोड़े" : "जोड़े"}!\n` +
          `• ${matchedCount} सामान दुकान के रेट (${selectedBrand ? `${selectedBrand} • ` : ""}रेट ${activeRateTier}) से लिंक हो गए।\n` +
          (unknownCount > 0 ? `• ⚠️ ${unknownCount} सामान पीले रंग में हैं — हर कार्ड पर "🔍 चुनें" दबाकर अपने स्टॉक से चुन सकते हैं।` : "")
      );
    } catch (err) {
      console.error("Quotation OCR error:", err);
      alert("पर्ची पढ़ने में समस्या आई। कृपया साफ़ फोटो अपलोड करें।");
    } finally {
      setOcrLoading(false);
      setOcrStatus("");
      if (cameraInputRef.current) cameraInputRef.current.value = "";
      if (galleryInputRef.current) galleryInputRef.current.value = "";
    }
  };

  // Save Quotation
  const handleSaveQuotation = async (andShareWhatsApp = false) => {
    if (items.length === 0) {
      alert("कृपया कोटेशन में कम से कम 1 सामान जोड़ें!");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        partyId: customerMode === "existing" && selectedPartyId ? selectedPartyId : undefined,
        customerName: customerName.trim() || "अनाम ग्राहक",
        customerPhone: customerPhone.trim(),
        customerAddress: customerAddress.trim(),
        validUntil: validUntil || undefined,
        expectedPurchaseDate: expectedPurchaseDate || undefined,
        followUpDate: followUpDate || undefined,
        rateTier: activeRateTier,
        date: quotationDate,
        notes: notes.trim(),
        quotationImages: Array.isArray(quotationImages) ? quotationImages.filter(Boolean).slice(0, 6) : [],
        items: items.map((it) => ({
          productId: it.productId || undefined,
          sku: it.sku || "",
          name: it.name,
          category: it.category || undefined,
          brand: it.brand || undefined,
          quantity: Number(it.quantity || 1),
          unit: it.unit || "Pcs",
          mrp: Number(it.mrp || 0),
          rate: Number(it.rate || 0),
          rateTier: it.rateTier || activeRateTier,
          rateA: Number(it.rateA || 0),
          rateB: Number(it.rateB || 0),
          rateC: Number(it.rateC || 0),
          taxRate: Number(it.taxRate || 0),
          total: Number(it.total || 0),
          isUnknown: Boolean(it.isUnknown)
        })),
        subTotal: formSubTotal,
        totalTax: +(formTotalAmount - formSubTotal).toFixed(2),
        totalAmount: formTotalAmount,
        status: "pending"
      };

      let savedQuo = null;
      const isLocalOfflineId = Boolean(
        editingQuotationId &&
        (String(editingQuotationId).startsWith("offline_quot_") || String(editingQuotationId).startsWith("quo_local_"))
      );
      if (editingQuotationId && !isLocalOfflineId) {
        const res = await api.put(`/api/quotations/${editingQuotationId}`, payload).catch(() => null);
        if (res?.data?.success) {
          savedQuo = res.data.data;
        }
      } else {
        const res = await api.post("/api/quotations", payload).catch(() => null);
        if (res?.data?.success) {
          savedQuo = res.data.data;
        }
      }

      if (!savedQuo) {
        savedQuo = {
          _id: editingQuotationId || `quo_local_${Date.now()}`,
          quotationNumber: `QUO-${Math.floor(1000 + Math.random() * 9000)}`,
          ...payload,
          createdAt: new Date().toISOString()
        };
      }

      try {
        let local = JSON.parse(localStorage.getItem("vb_local_quotations") || "[]");
        if (editingQuotationId) {
          local = local.map((q) => (q._id === editingQuotationId || q.id === editingQuotationId ? savedQuo : q));
        } else {
          local = [savedQuo, ...local];
        }
        localStorage.setItem("vb_local_quotations", JSON.stringify(local));
      } catch (e) {}

      if (!editingQuotationId) {
        try { localStorage.removeItem(getMobileDraftKey()); } catch (e) {}
      }
      await fetchQuotations();
      setViewMode("list");

      if (andShareWhatsApp) {
        handleShareWhatsApp(savedQuo);
      } else {
        alert("✅ कोटेशन सुरक्षित रूप से सेव हो गया है!");
      }
    } catch (err) {
      console.error("Save quotation error:", err);
      alert("कोटेशन सेव करने में त्रुटि आई।");
    } finally {
      setSaving(false);
    }
  };

  // Convert Quotation to Sale Bill
  const handleConvertQuotationToBill = async (quo) => {
    const confirmConvert = window.confirm(
      `🧾 क्या आप कोटेशन #${quo.quotationNumber} (₹${quo.totalAmount}) को पक्के बिक्री बिल में बदलना चाहते हैं?`
    );
    if (!confirmConvert) return;

    try {
      if (typeof onConvertToBill === "function") {
        await onConvertToBill(quo);
      } else {
        await api.post(`/api/quotations/${quo._id || quo.id}/convert-to-bill`).catch(async () => {
          await api.patch(`/api/quotations/${quo._id || quo.id}/status`, { status: "converted" }).catch(() => null);
        });
      }

      const qId = quo._id || quo.id;
      setQuotations((prev) => prev.map((q) => ((q._id || q.id) === qId ? { ...q, status: "converted" } : q)));
      try {
        let local = JSON.parse(localStorage.getItem("vb_local_quotations") || "[]");
        local = local.map((q) => ((q._id || q.id) === qId ? { ...q, status: "converted" } : q));
        localStorage.setItem("vb_local_quotations", JSON.stringify(local));
      } catch (e) {}

      alert("🎉 कोटेशन सफलतापूर्वक पक्के बिल में बदल दिया गया है!");
    } catch (err) {
      console.error("Convert to bill error:", err);
      alert("बिल में बदलने में समस्या आई।");
    }
  };

  // Delete Quotation
  const handleDeleteQuotation = async (quo) => {
    const qId = quo?._id || quo?.id;
    if (!qId) return;
    const cName = quo.customerName || quo.partyId?.name || "ग्राहक";
    if (!window.confirm(`क्या आप वाकई कोटेशन #${quo.quotationNumber || qId} (${cName}) को हटाना चाहते हैं?`)) return;

    try {
      await api.delete(`/api/quotations/${qId}`).catch((err) => {
        if (!String(qId).startsWith("quo_local_") && !String(qId).startsWith("offline_quot_")) throw err;
      });
      setQuotations((prev) => (prev || []).filter((q) => (q._id || q.id) !== qId));
      try {
        const local = JSON.parse(localStorage.getItem("vb_local_quotations") || "[]");
        localStorage.setItem("vb_local_quotations", JSON.stringify(local.filter((q) => (q._id || q.id) !== qId)));
      } catch (e) {}
      if (editingQuotationId === qId) {
        resetForm();
        setViewMode("list");
      }
      alert("🗑️ कोटेशन सफलतापूर्वक हटा दिया गया!");
    } catch (err) {
      alert("कोटेशन हटाने में समस्या आई: " + (err?.response?.data?.message || err.message));
    }
  };

  // WhatsApp Share Formatting (PDF Direct via Baileys + Prompt before Browser Fallback)
  const handleShareWhatsApp = async (quo) => {
    const qNo = quo.quotationNumber || "QUO";
    const cName = (quo.customerName || customerName || quo.partyId?.name || "अनाम / नकद ग्राहक").trim();
    let rawPhone = String(quo.customerPhone || customerPhone || "").trim();
    if (rawPhone.replace(/[^0-9]/g, "").length < 10) {
      const entered = window.prompt("ग्राहक का 10-अंकीय WhatsApp नंबर डालें:", rawPhone);
      if (entered === null) return;
      rawPhone = entered.trim();
    }
    const dateStr = quo.date
      ? new Date(quo.date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
      : "आज";

    const brand = getCompanyBrandInfo(currentCompany);
    let msg = `📋 *कोटेशन / एस्टीमेट (Quotation)*\n`;
    msg += `${brand.whatsappHeader || `🏢 *${companyName}*`}\n`;
    const roleContactsBlock = formatCompanyContactsWhatsApp(currentCompany);
    if (roleContactsBlock) {
      msg += `${roleContactsBlock}\n`;
    } else if (companyPhone) {
      msg += `📞 फोन: ${companyPhone}\n`;
    }
    msg += `----------------------------------\n`;
    msg += `🧾 *कोटेशन सं.:* #${qNo}\n`;
    msg += `👤 *ग्राहक:* ${cName}\n`;
    if (rawPhone) msg += `📱 *मोबाइल:* ${rawPhone}\n`;
    if (quo.rateTier) msg += `🏷️ *लागू रेट:* रेट ${quo.rateTier}\n`;
    msg += `📅 *तारीख:* ${dateStr}\n`;
    msg += `----------------------------------\n`;
    msg += `*सामान विवरण (Items & Rates):*\n`;

    (quo.items || []).forEach((it, idx) => {
      const itemTot = Number(it.total || (it.quantity || 1) * (it.rate || 0));
      msg += `${idx + 1}. *${it.name || it.itemName}*\n`;
      msg += `   • ${it.quantity} ${it.unit || "Pcs"} × ₹${Number(it.rate || 0).toLocaleString("en-IN")} = ₹${itemTot.toLocaleString("en-IN")}\n`;
    });

    msg += `----------------------------------\n`;
    msg += `💰 *कुल राशि: ₹${Number(quo.totalAmount || 0).toLocaleString("en-IN")}*\n`;
    msg += `----------------------------------\n`;
    if (quo.notes) msg += `📝 *नोट:* ${quo.notes}\n`;

    const digits = rawPhone.replace(/[^0-9]/g, "");
    if (digits.length >= 10) {
      try {
        const res = await api.post("/api/whatsapp/send-quotation-pdf", {
          toMobile: digits.slice(-10),
          channel: "billing",
          caption: msg,
          quotation: {
            ...quo,
            items: (quo.items || []).map(({ costPrice, purchasePrice, ...rest }) => rest)
          },
          company: currentCompany,
          recipientName: cName
        });
        if (res?.success || res?.data?.success) {
          alert(`✅ कोटेशन '${cName}' को कागज़-स्टाइल PDF (+91 ${digits.slice(-10)}) पर सीधे भेज दिया गया!`);
          return;
        }
      } catch (directErr) {
        if (!directErr?.response?.data?.isQrRequired) {
          alert("⚠️ WhatsApp PDF भेजने में समस्या आई: " + (directErr?.response?.data?.message || directErr.message));
          return;
        }
      }
    }

    if (window.confirm("⚠️ दुकान का WhatsApp QR कनेक्ट नहीं है — सीधे PDF भेजने हेतु Company Profile से WhatsApp QR स्कैन करें।\n\nक्या आप Chrome WhatsApp Web से टेक्स्ट संदेश खोलना चाहते हैं?")) {
      const waUrl =
        digits.length >= 10
          ? `https://wa.me/91${digits.slice(-10)}?text=${encodeURIComponent(msg)}`
          : `https://wa.me/?text=${encodeURIComponent(msg)}`;
      window.open(waUrl, "_blank");
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex flex-col justify-end sm:justify-center items-center safe-top animate-in fade-in duration-200">
      <div className="bg-white w-full max-w-lg h-[94vh] sm:h-[90vh] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-slate-200">
        
        {/* TOP HEADER */}
        <div className="bg-gradient-to-r from-blue-700 via-indigo-700 to-indigo-900 text-white px-4 py-3.5 flex items-center justify-between shadow-md shrink-0">
          <div className="flex items-center gap-2.5">
            {viewMode === "form" ? (
              <button
                onClick={() => setViewMode("list")}
                className="p-1.5 -ml-1 rounded-xl bg-white/10 active:bg-white/20 text-white transition cursor-pointer"
              >
                <ArrowLeft size={18} />
              </button>
            ) : (
              <div className="w-8 h-8 rounded-xl bg-white/10 flex items-center justify-center font-bold text-amber-300">
                📝
              </div>
            )}
            <div>
              <h2 className="text-sm font-black tracking-wide flex items-center gap-1.5">
                {viewMode === "form" ? (editingQuotationId ? "कोटेशन एडिट करें" : "नया कोटेशन / एस्टीमेट") : "कोटेशन व एस्टीमेट हब"}
              </h2>
              <p className="text-[10px] text-blue-200">
                {viewMode === "form" ? "AI पर्ची स्कैन करें या रेट A/B/C चुनें" : `${quotations.length} कुल कोटेशन रिकॉर्ड`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {typeof onSwitchToCrm === "function" && (
              <button
                type="button"
                onClick={() => onSwitchToCrm()}
                className="px-2.5 py-1.5 bg-white/15 hover:bg-white/25 text-white font-black text-[11px] rounded-xl border border-white/25 transition active:scale-95 flex items-center gap-1 cursor-pointer"
                title="ग्राहक डिमांड / CRM में स्विच करें"
              >
                <ArrowRightLeft size={12} /> 📞 CRM
              </button>
            )}
            {viewMode === "list" ? (
              <button
                onClick={handleOpenCreate}
                className="px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs rounded-xl shadow-xs transition active:scale-95 flex items-center gap-1 cursor-pointer"
              >
                <Plus size={15} /> + नया कोटेशन
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartBlankMobileQuotation}
                className="px-2.5 py-1.5 bg-white/15 hover:bg-white/25 text-white font-bold text-[11px] rounded-xl transition cursor-pointer flex items-center gap-1"
                title="नया खाली कोटेशन शुरू करें"
              >
                <Plus size={13} /> नया खाली
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* HIDDEN OCR INPUTS */}
        <input
          type="file"
          ref={cameraInputRef}
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={handleOcrFileSelect}
        />
        <input
          type="file"
          ref={galleryInputRef}
          accept="image/*"
          multiple
          className="hidden"
          onChange={handleOcrFileSelect}
        />

        {/* VIEW MODE: QUOTATION LIST */}
        {viewMode === "list" && (
          <div className="flex-1 flex flex-col overflow-hidden bg-slate-50">
            {/* SEARCH & FILTERS */}
            <div className="p-3 bg-white border-b border-slate-200 shrink-0 space-y-2">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-3 text-slate-400" />
                <input
                  type="text"
                  placeholder="कोटेशन नंबर, ग्राहक का नाम या फोन..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 bg-slate-100 rounded-xl text-xs text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500 font-semibold"
                />
              </div>

              <div className="flex gap-1.5 overflow-x-auto text-xs font-bold no-scrollbar">
                {[
                  { id: "all", label: "सभी" },
                  { id: "pending", label: "⏳ पेंडिंग" },
                  { id: "converted", label: "✓ पक्का बिल बना" }
                ].map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setStatusFilter(f.id)}
                    className={`px-3 py-1 rounded-xl whitespace-nowrap transition cursor-pointer ${
                      statusFilter === f.id
                        ? "bg-indigo-600 text-white shadow-xs"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* QUICK AI SCANNER PROMO STRIP */}
            <div className="px-3 pt-2 shrink-0">
              <div className="bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200 p-2.5 rounded-2xl flex items-center justify-between shadow-xs">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center font-bold text-sm shrink-0">
                    📸
                  </div>
                  <div>
                    <h4 className="text-xs font-extrabold text-amber-950">AI पर्ची से सीधे कोटेशन बनाएं</h4>
                    <p className="text-[10px] text-amber-800">हाथ की पर्ची की फोटो लें, AI तुरंत एस्टीमेट बना देगा</p>
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => cameraInputRef.current?.click()}
                    className="px-2.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-[11px] rounded-xl shadow-xs active:scale-95 transition flex items-center gap-1 cursor-pointer"
                  >
                    <Camera size={13} /> फोटो लें
                  </button>
                  <button
                    onClick={() => galleryInputRef.current?.click()}
                    className="px-2 py-1.5 bg-white border border-amber-300 text-amber-900 font-extrabold text-[11px] rounded-xl shadow-xs active:scale-95 transition flex items-center gap-1 cursor-pointer"
                  >
                    <Upload size={13} /> गैलरी
                  </button>
                </div>
              </div>
            </div>

            {/* QUOTATION LIST CARDS */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              {loading ? (
                <div className="py-12 text-center text-slate-400">
                  <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-indigo-600" />
                  <p className="text-xs font-medium">कोटेशन लोड हो रहे हैं...</p>
                </div>
              ) : filteredQuotations.length === 0 ? (
                <div className="bg-white rounded-2xl p-8 text-center border border-slate-200">
                  <div className="w-12 h-12 rounded-full bg-blue-50 text-indigo-600 flex items-center justify-center mx-auto mb-3">
                    <FileText size={24} />
                  </div>
                  <h4 className="text-sm font-bold text-slate-800 mb-1">कोई कोटेशन नहीं मिला</h4>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto mb-4">
                    {searchQuery ? "सर्च के अनुसार कोई रिकॉर्ड नहीं मिला।" : "अभी तक कोई कोटेशन या एस्टीमेट नहीं बनाया गया है।"}
                  </p>
                  <button
                    onClick={handleOpenCreate}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold shadow-xs active:scale-95 transition cursor-pointer"
                  >
                    <Plus size={16} /> + पहला कोटेशन बनाएं
                  </button>
                </div>
              ) : (
                filteredQuotations.map((quo) => {
                  const qId = quo._id || quo.id;
                  const cName = quo.customerName || quo.partyId?.name || "अनाम ग्राहक";
                  const cPhone = quo.customerPhone || quo.partyId?.mobileNumber || "";
                  const isConverted = quo.status === "converted" || quo.status === "invoiced";
                  const itemsCount = (quo.items || []).length;
                  const dateStr = quo.date
                    ? new Date(quo.date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
                    : "आज";

                  return (
                    <div
                      key={qId}
                      className="bg-white rounded-2xl p-3 border border-slate-200 shadow-xs hover:border-indigo-300 transition space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-black text-xs text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-lg border border-indigo-200">
                            #{quo.quotationNumber || "QUO"}
                          </span>
                          <span className="text-[10px] text-slate-400 font-medium">📅 {dateStr}</span>
                          {quo.rateTier && (
                            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300">
                              रेट {quo.rateTier}
                            </span>
                          )}
                        </div>
                        {isConverted ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-extrabold border border-emerald-200 flex items-center gap-1">
                            <CheckCircle size={10} /> पक्का बिल बन गया
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 text-[10px] font-extrabold border border-amber-200 flex items-center gap-1">
                            <Clock size={10} /> ⏳ पेंडिंग
                          </span>
                        )}
                      </div>

                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="text-xs font-black text-slate-900 truncate">👤 {cName}</h4>
                          {cPhone && <p className="text-[11px] text-slate-500 font-medium mt-0.5">📱 {cPhone}</p>}
                          {Array.isArray(quo.quotationImages) && quo.quotationImages.length > 0 && (
                            <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                              {quo.quotationImages.slice(0, 4).map((imgUrl, idx) => (
                                <img
                                  key={idx}
                                  src={imgUrl}
                                  alt={`पर्ची ${idx + 1}`}
                                  onClick={() => setPreviewQuoPhoto(imgUrl)}
                                  className="w-10 h-10 rounded-lg object-cover border border-indigo-200 cursor-pointer hover:opacity-90"
                                />
                              ))}
                              <span className="text-[10px] font-bold text-indigo-700">📸 {quo.quotationImages.length} पर्ची</span>
                            </div>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <span className="text-base font-black text-slate-900">
                            ₹{Number(quo.totalAmount || 0).toLocaleString("en-IN")}
                          </span>
                          <span className="text-[10px] text-slate-400 block">{itemsCount} सामान</span>
                        </div>
                      </div>

                      {/* Action Buttons */}
                      <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-1.5 flex-wrap">
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => handleShareWhatsApp(quo)}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold transition"
                          >
                            <Share2 size={13} /> WhatsApp
                          </button>
                          <button
                            onClick={() => downloadKagajQuotationPdf(api, quo, currentCompany)}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 rounded-xl text-xs font-bold transition"
                            title="कागज़-स्टाइल PDF"
                          >
                            <FileText size={13} /> PDF
                          </button>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {!isConverted && (
                            <button
                              onClick={() => handleConvertQuotationToBill(quo)}
                              className="flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black shadow-xs transition"
                            >
                              <ShoppingCart size={13} /> 🧾 पक्का बिल बनाएं
                            </button>
                          )}
                          <button
                            onClick={() => handleOpenEdit(quo)}
                            className="p-1.5 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-xl transition"
                            title="एडिट करें"
                          >
                            <Edit size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteQuotation(quo)}
                            className="p-1.5 border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 rounded-xl transition"
                            title="हटाएं"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* VIEW MODE: CREATE / EDIT FORM */}
        {viewMode === "form" && (
          <div className="flex-1 flex flex-col overflow-hidden bg-slate-50">
            <div className="flex-1 overflow-y-auto p-3 space-y-3.5">

              {/* 🤖 AI SLIP SCANNER BANNER */}
              <div className="bg-gradient-to-r from-purple-600 via-indigo-600 to-blue-600 p-3.5 rounded-2xl text-white shadow-sm space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center font-bold text-amber-300">
                      <Sparkles size={18} />
                    </div>
                    <div>
                      <h4 className="text-xs font-black">🤖 AI पर्ची स्कैनर (Handwritten Slip)</h4>
                      <p className="text-[10px] text-purple-100">फोटो खींचे, AI 1600+ सामानों से रेट A स्वतः लिंक करेगा</p>
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={ocrLoading}
                      onClick={() => cameraInputRef.current?.click()}
                      className="px-2.5 py-1.5 bg-white text-indigo-900 font-extrabold text-[11px] rounded-xl shadow-xs active:scale-95 transition"
                    >
                      📸 कैमरा
                    </button>
                    <button
                      type="button"
                      disabled={ocrLoading}
                      onClick={() => galleryInputRef.current?.click()}
                      className="px-2 py-1.5 bg-white/20 text-white font-bold text-[11px] rounded-xl border border-white/30"
                      title="1 या कई पेज एक साथ चुनें"
                    >
                      🖼️ गैलरी (पेज+)
                    </button>
                  </div>
                </div>

                {/* Dynamic Category + Brand Side-by-Side & Append vs Replace Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/15 text-[10px]">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-purple-100">📂 श्रेणी:</span>
                    <select
                      value={selectedCategory}
                      onChange={(e) => {
                        setSelectedCategory(e.target.value);
                        setSelectedGroup("");
                        setSelectedBrand("");
                      }}
                      className="px-2 py-1 bg-white text-slate-900 font-extrabold rounded-lg text-[11px] outline-none max-w-[110px]"
                    >
                      <option value="">सभी ({categoriesList.length})</option>
                      {categoriesList.map((cat) => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                    <span className="font-bold text-purple-100">🏷️ ब्रांड:</span>
                    <select
                      value={selectedBrand}
                      onChange={(e) => handleGlobalBrandSwitch(e.target.value)}
                      className="px-2 py-1 bg-white text-slate-900 font-extrabold rounded-lg text-[11px] outline-none max-w-[110px]"
                    >
                      <option value="">सभी ({brandsList.length})</option>
                      {brandsList.map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>

                  <div className="inline-flex p-0.5 bg-black/25 rounded-lg border border-white/15 font-bold">
                    <button
                      type="button"
                      onClick={() => setOcrReplaceMode(false)}
                      className={`px-2 py-0.5 rounded-md ${!ocrReplaceMode ? "bg-white text-indigo-900 font-black" : "text-purple-100"}`}
                    >
                      ➕ जोड़ें
                    </button>
                    <button
                      type="button"
                      onClick={() => setOcrReplaceMode(true)}
                      className={`px-2 py-0.5 rounded-md ${ocrReplaceMode ? "bg-amber-400 text-slate-950 font-black" : "text-purple-100"}`}
                    >
                      🔄 बदलें
                    </button>
                  </div>
                </div>
                {ocrLoading && (
                  <div className="p-2 bg-black/30 rounded-xl text-[11px] font-bold text-amber-200 flex items-center gap-2">
                    <RefreshCw size={14} className="animate-spin text-amber-300" />
                    <span>{ocrStatus || "AI पर्ची पढ़ रहा है..."}</span>
                  </div>
                )}
              </div>

              {/* ⚡ 1-CLICK RATE TIER SWITCHER */}
              <div className="bg-white p-3 rounded-2xl border border-amber-200 shadow-xs space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black text-slate-800 flex items-center gap-1">
                    <span>⚡ 1-क्लिक रेट टियर (Rate Tier):</span>
                  </h4>
                  <span className="text-[10px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                    सभी सामान पर लागू
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleGlobalRateTierSwitch("A")}
                    className={`py-1.5 px-2 rounded-xl text-xs font-black transition flex items-center justify-center gap-1 ${
                      activeRateTier === "A"
                        ? "bg-emerald-600 text-white shadow-xs"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    <span>🏷️ रेट A (रिटेल)</span>
                    {activeRateTier === "A" && <Check size={12} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleGlobalRateTierSwitch("B")}
                    className={`py-1.5 px-2 rounded-xl text-xs font-black transition flex items-center justify-center gap-1 ${
                      activeRateTier === "B"
                        ? "bg-blue-600 text-white shadow-xs"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    <span>📦 रेट B (होलसेल)</span>
                    {activeRateTier === "B" && <Check size={12} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleGlobalRateTierSwitch("C")}
                    className={`py-1.5 px-2 rounded-xl text-xs font-black transition flex items-center justify-center gap-1 ${
                      activeRateTier === "C"
                        ? "bg-purple-600 text-white shadow-xs"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    <span>🌟 रेट C (स्पेशल)</span>
                    {activeRateTier === "C" && <Check size={12} />}
                  </button>
                </div>

                {/* B2B Cost+% Toggle & Global Apply */}
                <div className="pt-2 border-t border-amber-200/70 space-y-1.5">
                  <button
                    type="button"
                    onClick={() => setWholesaleB2bMode((p) => !p)}
                    className={`w-full py-1.5 px-2.5 rounded-xl text-[11px] font-black border flex items-center justify-center gap-1.5 ${
                      wholesaleB2bMode ? "bg-indigo-700 text-white border-indigo-700" : "bg-indigo-50 text-indigo-900 border-indigo-200"
                    }`}
                  >
                    <span>🏭 B2B होलसेल (MRP / कॉस्ट🔒 + % → पार्टी रेट)</span>
                    {wholesaleB2bMode && <Check size={12} />}
                  </button>
                  {wholesaleB2bMode && (
                    <div className="space-y-1.5 bg-white p-2 rounded-xl border border-indigo-200 text-[10px]">
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => setWholesaleBasis("cost_plus")}
                          className={`py-1 rounded-lg font-extrabold ${wholesaleBasis === "cost_plus" ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600"}`}
                        >
                          ➕ कॉस्ट + % मुनाफ़ा
                        </button>
                        <button
                          type="button"
                          onClick={() => setWholesaleBasis("mrp_less")}
                          className={`py-1 rounded-lg font-extrabold ${wholesaleBasis === "mrp_less" ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600"}`}
                        >
                          ➖ MRP से Less %
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          step="any"
                          value={globalWholesalePct}
                          onChange={(e) => {
                            const v = e.target.value;
                            setGlobalWholesalePct(v);
                            if (v !== "" && items.length > 0) handleApplyGlobalMobilePct(v, wholesaleBasis);
                          }}
                          placeholder={wholesaleBasis === "mrp_less" ? "Less % (35)" : "+% (8)"}
                          className="flex-1 px-2 py-1 border border-indigo-300 rounded-lg font-black text-center text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => handleApplyGlobalMobilePct(globalWholesalePct, wholesaleBasis)}
                          className="px-2.5 py-1 bg-indigo-600 text-white font-black rounded-lg"
                        >
                          सभी पर लागू
                        </button>
                      </div>
                      <div className="text-[9px] font-bold text-amber-800">🔒 कॉस्ट केवल आपके लिए — PDF/WhatsApp में नहीं जाएगा</div>
                    </div>
                  )}
                </div>
              </div>

              {/* CUSTOMER SELECTION: EXISTING OR INLINE NEW */}
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <h3 className="text-xs font-black text-slate-800">👤 ग्राहक विवरण</h3>
                  <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200 text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => setCustomerMode("existing")}
                      className={`px-2 py-1 rounded-md transition ${
                        customerMode === "existing" ? "bg-white text-blue-700 shadow-xs" : "text-slate-600"
                      }`}
                    >
                      मौजूदा पार्टी
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomerMode("new");
                        setSelectedPartyId("");
                      }}
                      className={`px-2 py-1 rounded-md transition ${
                        customerMode === "new" ? "bg-white text-blue-700 shadow-xs" : "text-slate-600"
                      }`}
                    >
                      ✍️ नया ग्राहक
                    </button>
                  </div>
                </div>

                {customerMode === "existing" && (
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-1">पार्टी सूची में से चुनें</label>
                    <select
                      value={selectedPartyId}
                      onChange={(e) => handlePartySelect(e.target.value)}
                      className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 font-bold outline-none"
                    >
                      <option value="">-- पार्टी चुनें --</option>
                      {parties.map((p) => (
                        <option key={p._id || p.id} value={p._id || p.id}>
                          {p.name} {p.mobileNumber ? `(${p.mobileNumber})` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-0.5">ग्राहक का नाम *</label>
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="उदा. रमेश कुमार"
                      className="w-full p-2 bg-blue-50/40 border border-blue-200 rounded-xl text-xs text-slate-900 font-bold outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-0.5">WhatsApp मोबाइल नंबर</label>
                    <input
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="98XXXXXXXX"
                      className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 font-medium outline-none"
                    />
                  </div>
                </div>

                {/* Optional City / Address & Added Date */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-0.5">शहर / पता (Optional)</label>
                    <input
                      type="text"
                      value={customerAddress}
                      onChange={(e) => setCustomerAddress(e.target.value)}
                      placeholder="जैसे: रायपुर / मोहल्ला"
                      className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 font-medium outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-0.5">कोटेशन दिनांक (Added)</label>
                    <input
                      type="date"
                      value={quotationDate}
                      onChange={(e) => setQuotationDate(e.target.value)}
                      className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 font-bold outline-none"
                    />
                  </div>
                </div>

                {/* 📅 Expected Purchase Date & Follow-up Date */}
                <div className="grid grid-cols-2 gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                  <div>
                    <label className="text-[10px] font-bold text-blue-900 block mb-0.5">📅 संभावित खरीद (कब चाहिए)</label>
                    <input
                      type="date"
                      value={expectedPurchaseDate}
                      onChange={(e) => setExpectedPurchaseDate(e.target.value)}
                      className="w-full p-1.5 bg-white border border-blue-200 rounded-lg text-xs font-bold text-slate-800 outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-amber-900 block mb-0.5">⏰ फॉलो-अप कॉल दिनांक</label>
                    <input
                      type="date"
                      value={followUpDate}
                      onChange={(e) => setFollowUpDate(e.target.value)}
                      className="w-full p-1.5 bg-white border border-amber-200 rounded-lg text-xs font-bold text-slate-800 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-bold text-slate-500 block mb-0.5">ग्राहक डिमांड / विशेष नोट्स (Optional)</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="ग्राहक की डिमांड या शर्तें लिखें..."
                    className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 font-medium outline-none"
                  />
                </div>

                {/* 📸 Quotation Source Slip / Reference Image Save & View */}
                <div className="p-2.5 bg-indigo-50/50 border border-indigo-200 rounded-xl space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black text-indigo-950">
                      📸 पर्ची / कागज़ फोटो सेव करें ({quotationImages.length}/6 — केवल आपके देखने हेतु)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <label className="px-2 py-1 bg-indigo-600 text-white rounded-lg text-[10px] font-black cursor-pointer flex items-center gap-1">
                        <Camera size={11} /> कैमरा
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="hidden"
                          onChange={(e) => {
                            handleAttachQuotationPhotos(e.target.files);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      <label className="px-2 py-1 bg-white border border-indigo-300 text-indigo-800 rounded-lg text-[10px] font-black cursor-pointer flex items-center gap-1">
                        <Upload size={11} /> गैलरी
                        <input
                          type="file"
                          multiple
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            handleAttachQuotationPhotos(e.target.files);
                            e.target.value = "";
                          }}
                        />
                      </label>
                    </div>
                  </div>
                  {uploadingQuoPhoto && <p className="text-[10px] font-bold text-indigo-700">फोटो कॉम्प्रेस/अपलोड हो रही है...</p>}
                  {quotationImages.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {quotationImages.map((imgUrl, idx) => (
                        <div key={idx} className="relative">
                          <img
                            src={imgUrl}
                            alt={`Quotation Slip ${idx + 1}`}
                            onClick={() => setPreviewQuoPhoto(imgUrl)}
                            className="w-14 h-14 rounded-lg object-cover border border-indigo-300 cursor-pointer"
                          />
                          <button
                            type="button"
                            onClick={() => setQuotationImages((prev) => prev.filter((_, i) => i !== idx))}
                            className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-rose-600 text-white text-[9px] font-black flex items-center justify-center"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* 🔍 CATEGORY & BRAND FILTERS + PRODUCT SEARCH */}
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                  <h3 className="text-xs font-black text-slate-800">📦 सामान जोड़ें (1600+ इन्वेंट्री)</h3>
                  <button
                    type="button"
                    onClick={handleAddManualCustomItem}
                    className="text-[11px] font-bold text-blue-600 hover:underline"
                  >
                    + नया सामान लिखें
                  </button>
                </div>

                {/* Filter Dropdowns: Category -> Group -> Brand WITH counts */}
                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-0.5">1. श्रेणी</label>
                    <select
                      value={selectedCategory}
                      onChange={(e) => handleSelectMobileCategory(e.target.value)}
                      className="w-full p-1.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-bold outline-none text-slate-800"
                    >
                      <option value="">सभी ({scopedFacets.totalForCategories})</option>
                      {scopedFacets.categories.map((c) => (
                        <option key={c.name} value={c.name}>{c.name} ({c.count})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-0.5">2. ग्रुप</label>
                    <select
                      value={selectedGroup}
                      onChange={(e) => setSelectedGroup(e.target.value)}
                      className="w-full p-1.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-bold outline-none text-slate-800"
                    >
                      <option value="">सभी ({scopedFacets.totalForGroups})</option>
                      {scopedFacets.groups.map((g) => (
                        <option key={g.name} value={g.name}>{g.name} ({g.count})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-0.5">3. ब्रांड</label>
                    <select
                      value={selectedBrand}
                      onChange={(e) => handleSelectMobileBrand(e.target.value)}
                      className="w-full p-1.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-bold outline-none text-slate-800"
                    >
                      <option value="">सभी ({scopedFacets.totalForBrands})</option>
                      {scopedFacets.brands.map((b) => (
                        <option key={b.name} value={b.name}>{b.name} ({b.count})</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Quick 1-Click Category Buttons WITH counts */}
                {scopedFacets.categories.length > 0 && (
                  <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                    <button
                      type="button"
                      onClick={() => { setSelectedCategory(""); setSelectedGroup(""); }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold whitespace-nowrap ${!selectedCategory ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700"}`}
                    >
                      सभी ({scopedFacets.totalForCategories})
                    </button>
                    {scopedFacets.categories.map((c) => (
                      <button
                        key={c.name}
                        type="button"
                        onClick={() => handleSelectMobileCategory(c.name)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold whitespace-nowrap ${selectedCategory === c.name ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700"}`}
                      >
                        {c.name} ({c.count})
                      </button>
                    ))}
                  </div>
                )}

                {/* Quick 1-Click Brand Buttons WITH counts */}
                {scopedFacets.brands.length > 0 && (
                  <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                    <button
                      type="button"
                      onClick={() => handleSelectMobileBrand("")}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold whitespace-nowrap ${!selectedBrand ? "bg-amber-600 text-white" : "bg-amber-50 text-amber-900"}`}
                    >
                      सभी ब्रांड ({scopedFacets.totalForBrands})
                    </button>
                    {scopedFacets.brands.map((b) => (
                      <button
                        key={b.name}
                        type="button"
                        onClick={() => handleSelectMobileBrand(b.name)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold whitespace-nowrap border ${
                          selectedBrand === b.name ? "bg-amber-600 text-white border-amber-600" : "bg-amber-50/70 text-amber-900 border-amber-200"
                        }`}
                      >
                        🏷️ {b.name} ({b.count})
                      </button>
                    ))}
                  </div>
                )}

                {/* Search + SKU Box */}
                <div className="grid grid-cols-3 gap-1.5">
                  <div className="col-span-2 relative">
                    <Search size={13} className="absolute left-2.5 top-2.5 text-slate-400" />
                    <input
                      type="text"
                      value={itemSearchTerm}
                      onChange={(e) => setItemSearchTerm(e.target.value)}
                      placeholder="स्मार्ट नाम (जैसे 'upvc pipe')..."
                      className="w-full pl-8 pr-6 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 font-bold outline-none"
                    />
                    {itemSearchTerm && (
                      <button type="button" onClick={() => setItemSearchTerm("")} className="absolute right-2 top-2.5 text-slate-400">
                        <X size={13} />
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      value={skuSearchTerm}
                      onChange={(e) => setSkuSearchTerm(e.target.value)}
                      placeholder="🔖 SKU..."
                      className="w-full px-2.5 py-2 bg-indigo-50/40 border border-indigo-200 rounded-xl text-xs font-mono text-slate-900 font-bold outline-none"
                    />
                  </div>
                </div>

                {/* Filtered Product Multi-Select Tick Grid */}
                <div>
                  <div className="flex items-center justify-between mb-1.5 gap-2 flex-wrap">
                    <span className="text-[10px] font-bold text-slate-500">
                      टिक करके एक साथ चुनें या + जोड़ें ({filteredProducts.length}{allMatchingProducts.length > filteredProducts.length ? ` / ${allMatchingProducts.length}` : ""}):
                    </span>
                    <div className="flex items-center gap-2">
                      {Object.keys(selectedCatalogQtyMap).length > 0 && (
                        <button
                          type="button"
                          onClick={handleAddSelectedBulkItems}
                          className="px-2.5 py-1 bg-emerald-600 text-white font-black text-[10px] rounded-lg shadow-xs"
                        >
                          📥 चुने गए ({Object.keys(selectedCatalogQtyMap).length}) जोड़ें
                        </button>
                      )}
                      {allMatchingProducts.length > filteredProducts.length && (
                        <button
                          type="button"
                          onClick={() => setShowAllCatalog(true)}
                          className="text-[10px] font-bold text-indigo-700 underline"
                        >
                          सभी ({allMatchingProducts.length})
                        </button>
                      )}
                      {(selectedCategory || selectedGroup || selectedBrand || itemSearchTerm || skuSearchTerm) && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCategory("");
                            setSelectedGroup("");
                            setSelectedBrand("");
                            setItemSearchTerm("");
                            setSkuSearchTerm("");
                          }}
                          className="text-[10px] font-bold text-rose-600 underline"
                        >
                          साफ़ करें
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-72 overflow-y-auto pr-0.5">
                    {filteredProducts.map((p) => {
                      const pid = String(p._id || p.id || "");
                      const rA = Number(p.sellingPrice || p.salePrice || 0);
                      const rB = Number(p.wholesalePrice || Math.round(rA * 0.95));
                      const rC = Number(p.dealerPrice || p.p3Rate || Math.round(rA * 0.90));
                      const curRate = activeRateTier === "B" ? rB : activeRateTier === "C" ? rC : rA;
                      const isTicked = selectedCatalogQtyMap[pid] !== undefined;

                      return (
                        <div
                          key={pid}
                          onClick={() => toggleCatalogTick(p)}
                          className={`p-2 rounded-xl border cursor-pointer transition flex items-center justify-between gap-2 ${
                            isTicked ? "bg-emerald-50 border-emerald-400" : "bg-indigo-50/40 hover:bg-indigo-100/60 border-indigo-200"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={isTicked}
                              onChange={() => {}}
                              onClick={(e) => { e.stopPropagation(); toggleCatalogTick(p); }}
                              className="w-3.5 h-3.5 text-emerald-600 rounded shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="text-[11px] font-black text-slate-900 truncate">
                                {getSearchHighlightParts(p.name, itemSearchTerm).map((pt, hi) =>
                                  pt.match ? (
                                    <mark key={hi} className="bg-yellow-300 text-slate-950 px-0.5 rounded-xs">{pt.text}</mark>
                                  ) : (
                                    <span key={hi}>{pt.text}</span>
                                  )
                                )}
                              </p>
                              {(p.subCategory || p.brand || p.sku) && (
                                <p className="text-[9px] text-slate-500 truncate">
                                  {getSearchHighlightParts(
                                    [p.subCategory, p.brand, p.sku ? `SKU:${p.sku}` : ""].filter(Boolean).join(" • "),
                                    [itemSearchTerm, skuSearchTerm].filter(Boolean).join(" ")
                                  ).map((pt, hi) =>
                                    pt.match ? (
                                      <mark key={hi} className="bg-yellow-300 text-slate-950 px-0.5 rounded-xs">{pt.text}</mark>
                                    ) : (
                                      <span key={hi}>{pt.text}</span>
                                    )
                                  )}
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="shrink-0 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                            <span className="text-[10px] font-bold text-emerald-700">₹{curRate}</span>
                            {isTicked ? (
                              <input
                                type="number"
                                min="1"
                                step="any"
                                value={selectedCatalogQtyMap[pid]}
                                onChange={(e) => setSelectedCatalogQtyMap((prev) => ({ ...prev, [pid]: e.target.value }))}
                                className="w-11 px-1 py-0.5 bg-white border border-emerald-400 rounded text-center text-[10px] font-black"
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleAddItemFromCatalog(p)}
                                className="px-1.5 py-0.5 bg-indigo-600 text-white rounded text-[10px] font-black"
                              >
                                +
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* ITEMS LIST (EDITABLE CARDS) */}
              {items.length > 0 ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-1 gap-2 flex-wrap">
                    <span className="text-[11px] font-black text-slate-700">📋 जुड़े हुए सामान ({items.length}):</span>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-black text-indigo-700">कुल योग: ₹{formTotalAmount.toLocaleString("en-IN")}</span>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`क्या आप सभी ${items.length} आइटम्स हटाना चाहते हैं?`)) {
                            setItems([]);
                            setActiveRowPickerIdx(null);
                          }
                        }}
                        className="px-2 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-[10px] font-extrabold flex items-center gap-1"
                      >
                        <Trash2 size={11} /> साफ़ करें
                      </button>
                    </div>
                  </div>
                  {allCatalogBrands.length > 0 && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="font-black text-amber-900">🔄 ब्रांड बदलें / कॉपी:</span>
                      <select
                        value={quoteBrandTarget}
                        onChange={(e) => setQuoteBrandTarget(e.target.value)}
                        className="px-1.5 py-1 bg-white border border-amber-300 rounded-lg font-bold text-slate-900 flex-1 min-w-[100px]"
                      >
                        <option value="">-- ब्रांड चुनें --</option>
                        {allCatalogBrands.map((br) => (
                          <option key={br} value={br}>{br}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!quoteBrandTarget}
                        onClick={() => handleGlobalBrandSwitch(quoteBrandTarget, { cloneAsNew: false })}
                        className="px-2 py-1 bg-amber-600 disabled:opacity-40 text-white rounded-lg font-black"
                      >
                        ⚡ बदलें
                      </button>
                      <button
                        type="button"
                        disabled={!quoteBrandTarget}
                        onClick={() => handleGlobalBrandSwitch(quoteBrandTarget, { cloneAsNew: true })}
                        className="px-2 py-1 bg-indigo-600 disabled:opacity-40 text-white rounded-lg font-black"
                      >
                        📑 नई कॉपी
                      </button>
                    </div>
                  )}

                  {items.map((it, idx) => (
                    <div
                      key={it.id || idx}
                      className={`p-3 rounded-2xl border shadow-xs space-y-2 ${
                        it.isUnknown ? "bg-amber-50/70 border-amber-300 ring-1 ring-amber-400/40" : "bg-white border-slate-200"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={it.name}
                              onFocus={() => setActiveRowPickerIdx(idx)}
                              onChange={(e) => {
                                handleUpdateItemField(idx, "name", e.target.value);
                                setActiveRowPickerIdx(idx);
                              }}
                              className="w-full p-1 bg-transparent border-b border-dashed border-slate-300 text-xs font-bold text-slate-900 outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setActiveRowPickerIdx(activeRowPickerIdx === idx ? null : idx)}
                              className={`px-2 py-1 rounded-lg text-[10px] font-black border shrink-0 flex items-center gap-0.5 ${
                                activeRowPickerIdx === idx
                                  ? "bg-indigo-600 text-white border-indigo-600"
                                  : "bg-indigo-50 text-indigo-700 border-indigo-200"
                              }`}
                            >
                              <Search size={10} /> चुनें
                            </button>
                          </div>
                          {it.rawName && it.rawName !== it.name && (
                            <span className="inline-block mt-0.5 mr-1 text-[9px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">
                              📝 पर्ची: {it.rawName}
                            </span>
                          )}
                          {it.isUnknown && (
                            <span className="inline-block mt-0.5 text-[9px] font-black text-amber-900 bg-amber-200 px-1.5 py-0.2 rounded-full">
                              ⚠️ स्टॉक से चुनें / रेट भरें
                            </span>
                          )}

                          {/* Quick Brand / Similar Product Rate Pills */}
                          {(() => {
                            const rowCands = Array.isArray(it.candidates) && it.candidates.length > 0
                              ? it.candidates
                              : findHardwareCandidates(it.rawName || it.name, catalogProducts, { preferredBrand: selectedBrand, limit: 5 });
                            if (!rowCands || rowCands.length === 0) return null;
                            return (
                              <div className="flex items-center gap-1 flex-wrap mt-1">
                                {rowCands.slice(0, 3).map((cand) => {
                                  const cRate = activeRateTier === "B"
                                    ? Number(cand.wholesalePrice || Math.round((cand.sellingPrice || 0) * 0.95))
                                    : activeRateTier === "C"
                                    ? Number(cand.dealerPrice || cand.p3Rate || Math.round((cand.sellingPrice || 0) * 0.9))
                                    : Number(cand.sellingPrice || 0);
                                  const isCur = String(it.productId || "") === String(cand._id || cand.id);
                                  return (
                                    <button
                                      key={cand._id || cand.id || cand.name}
                                      type="button"
                                      onClick={() => handleAssignProductToRow(idx, cand)}
                                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                                        isCur
                                          ? "bg-emerald-600 text-white border-emerald-600"
                                          : "bg-slate-50 text-slate-700 border-slate-200"
                                      }`}
                                    >
                                      {cand.brand ? `[${cand.brand}] ` : ""}{cand.name.slice(0, 18)} • ₹{cRate}
                                    </button>
                                  );
                                })}
                              </div>
                            );
                          })()}

                          {/* Inline Searchable Inventory & Similar Product Picker */}
                          {activeRowPickerIdx === idx && (() => {
                            const qText = String(it.name || "").toLowerCase().trim();
                            const baseCands = findHardwareCandidates(it.rawName || it.name, catalogProducts, {
                              preferredBrand: selectedBrand,
                              limit: 8
                            });
                            const typedMatches = qText
                              ? catalogProducts.filter((p) => {
                                  const nm = String(p.name || "").toLowerCase();
                                  const br = String(p.brand || "").toLowerCase();
                                  const words = qText.split(/\s+/).filter((w) => w.length >= 2);
                                  return nm.includes(qText) || br.includes(qText) || (words.length > 0 && words.every((w) => nm.includes(w) || br.includes(w)));
                                }).slice(0, 12)
                              : [];
                            const seen = new Set();
                            const combined = [];
                            [...baseCands, ...typedMatches].forEach((p) => {
                              const pid = String(p._id || p.id || p.name);
                              if (!seen.has(pid)) {
                                seen.add(pid);
                                combined.push(p);
                              }
                            });
                            return (
                              <div className="mt-1.5 p-2 bg-white border-2 border-indigo-400 rounded-xl shadow-lg space-y-1 max-h-48 overflow-y-auto">
                                <div className="flex items-center justify-between text-[9px] font-black text-indigo-800 border-b border-slate-100 pb-1">
                                  <span>📦 स्टॉक व ब्रांड चुनें ({combined.length}):</span>
                                  <button type="button" onClick={() => setActiveRowPickerIdx(null)} className="text-slate-400 hover:text-rose-600">
                                    ✕ बंद
                                  </button>
                                </div>
                                {combined.length === 0 ? (
                                  <p className="text-[10px] text-slate-400 py-1 text-center">कोई मिलान नहीं मिला — ऊपर शब्द बदलकर खोजें</p>
                                ) : (
                                  combined.map((p) => {
                                    const rA = Number(p.sellingPrice || p.salePrice || 0);
                                    const rB = Number(p.wholesalePrice || Math.round(rA * 0.95));
                                    const rC = Number(p.dealerPrice || p.p3Rate || Math.round(rA * 0.9));
                                    return (
                                      <button
                                        key={p._id || p.id || p.name}
                                        type="button"
                                        onClick={() => handleAssignProductToRow(idx, p)}
                                        className="w-full text-left p-1.5 rounded-lg hover:bg-indigo-50 border border-slate-100 flex items-center justify-between gap-2"
                                      >
                                        <div className="min-w-0">
                                          <div className="font-bold text-[10px] text-slate-900 truncate">
                                            {p.name} {p.brand ? `(${p.brand})` : ""}
                                          </div>
                                          <div className="text-[9px] text-slate-500">स्टॉक: {p.currentStock || 0} {p.unit || "Pcs"}</div>
                                        </div>
                                        <div className="text-right shrink-0 text-[9px] font-mono">
                                          <span className="font-black text-emerald-700 block">A: ₹{rA}</span>
                                          <span className="text-slate-500">B: ₹{rB} | C: ₹{rC}</span>
                                        </div>
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            );
                          })()}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(idx)}
                          className="p-1 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>

                      <div className="grid grid-cols-3 gap-2 items-center text-xs">
                        <div>
                          <label className="text-[9px] font-bold text-slate-400 block">मात्रा</label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={it.quantity}
                            onChange={(e) => handleUpdateItemField(idx, "quantity", e.target.value)}
                            className="w-full p-1.5 bg-slate-50 border border-slate-200 rounded-lg text-center font-bold text-slate-900"
                          />
                        </div>

                        <div>
                          <label className="text-[9px] font-bold text-slate-400 block">रेट (₹)</label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={it.rate}
                            onChange={(e) => handleUpdateItemField(idx, "rate", e.target.value)}
                            className={`w-full p-1.5 border rounded-lg text-right font-black ${
                              it.isUnknown && Number(it.rate) <= 0
                                ? "border-amber-400 bg-amber-50 text-rose-700"
                                : "border-slate-200 bg-slate-50 text-slate-900"
                            }`}
                          />
                        </div>

                        <div className="text-right">
                          <label className="text-[9px] font-bold text-slate-400 block">योग (Total)</label>
                          <span className="font-black text-sm text-slate-900 block pt-1">
                            ₹{Number(it.total || 0).toLocaleString("en-IN")}
                          </span>
                        </div>
                      </div>

                      {wholesaleB2bMode && (
                        <div className="grid grid-cols-3 gap-1.5 bg-indigo-50/70 p-2 rounded-xl border border-indigo-200 text-[10px]">
                          <div>
                            <label className="text-[9px] font-bold text-indigo-900 block">MRP ₹</label>
                            <input
                              type="number"
                              step="any"
                              value={it.mrp ?? 0}
                              onChange={(e) => handleUpdateItemField(idx, "mrp", e.target.value)}
                              className="w-full p-1 bg-white border border-indigo-200 rounded font-bold text-right"
                            />
                          </div>
                          <div>
                            <label className="text-[9px] font-bold text-amber-900 block">कॉस्ट 🔒</label>
                            <input
                              type="number"
                              step="any"
                              value={it.costPrice ?? 0}
                              onChange={(e) => handleUpdateItemField(idx, "costPrice", e.target.value)}
                              className="w-full p-1 bg-white border border-amber-300 rounded font-black text-right text-amber-950"
                            />
                          </div>
                          <div>
                            <label className="text-[9px] font-bold text-indigo-900 block">{wholesaleBasis === "mrp_less" ? "Less %" : "+ %"}</label>
                            <input
                              type="number"
                              step="any"
                              value={it.b2bPercent ?? ""}
                              onChange={(e) => handleUpdateItemField(idx, "b2bPercent", e.target.value)}
                              placeholder={wholesaleBasis === "mrp_less" ? "-35" : "+8"}
                              className="w-full p-1 bg-white border border-indigo-300 rounded font-black text-center"
                            />
                          </div>
                        </div>
                      )}

                      {/* Per-item Rate Tier Toggle */}
                      <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[10px]">
                        <span className="text-slate-400 font-bold">रेट टियर:</span>
                        <div className="flex gap-1">
                          {["A", "B", "C"].map((tier) => (
                            <button
                              key={tier}
                              type="button"
                              onClick={() => handleUpdateItemField(idx, "rateTier", tier)}
                              className={`px-2 py-0.5 rounded font-black ${
                                it.rateTier === tier ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600"
                              }`}
                            >
                              रेट {tier}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-6 text-center text-slate-400 bg-white rounded-2xl border border-dashed border-slate-200">
                  <ShoppingCart size={28} className="mx-auto mb-1 text-slate-300" />
                  <p className="text-xs font-bold text-slate-600">कोटेशन में कोई सामान नहीं जुड़ा है</p>
                  <p className="text-[10px] text-slate-400">ऊपर AI कैमरा दबाएं या इन्वेंट्री से सामान चुनें</p>
                </div>
              )}
            </div>

            {/* FORM BOTTOM ACTION BAR */}
            <div className="p-3 bg-white border-t border-slate-200 shrink-0 space-y-2">
              <div className="flex justify-between items-center text-xs">
                <span className="font-bold text-slate-500">कुल अनुमानित राशि:</span>
                <span className="text-lg font-black text-indigo-700">₹{formTotalAmount.toLocaleString("en-IN")}</span>
              </div>

              <div className="flex gap-1.5">
                {editingQuotationId && (
                  <button
                    type="button"
                    onClick={() => {
                      const cur = quotations.find((q) => (q._id || q.id) === editingQuotationId) || { _id: editingQuotationId, customerName };
                      handleDeleteQuotation(cur);
                    }}
                    disabled={saving}
                    className="py-2.5 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-extrabold text-xs rounded-xl transition active:scale-95 flex items-center justify-center gap-1"
                    title="कोटेशन हटाएं"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    openKagajQuotationPrint(
                      {
                        customerName,
                        customerPhone,
                        customerAddress,
                        date: quotationDate,
                        validUntil,
                        rateTier: activeRateTier,
                        notes,
                        items: items.map(({ costPrice, purchasePrice, ...rest }) => rest),
                        subTotal: formSubTotal,
                        totalAmount: formTotalAmount
                      },
                      currentCompany
                    )
                  }
                  className="py-2.5 px-2.5 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 font-extrabold text-xs rounded-xl transition active:scale-95 flex items-center justify-center"
                  title="कागज़ स्टाइल PDF / प्रिंट"
                >
                  <Printer size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveQuotation(false)}
                  disabled={saving}
                  className="flex-1 py-2.5 px-3 bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs rounded-xl shadow-xs transition active:scale-95 flex items-center justify-center gap-1.5"
                >
                  <CheckCircle size={15} /> <span>{saving ? "सेव हो रहा है..." : (editingQuotationId ? "अपडेट / सेव" : "सेव करें")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveQuotation(true)}
                  disabled={saving}
                  className="flex-1 py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl shadow-md transition active:scale-95 flex items-center justify-center gap-1.5"
                >
                  <Share2 size={15} /> <span>सेव व PDF</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {previewQuoPhoto && (
        <div
          className="fixed inset-0 z-[70] bg-black/85 flex items-center justify-center p-4"
          onClick={() => setPreviewQuoPhoto(null)}
        >
          <div className="relative max-w-lg w-full bg-white rounded-2xl p-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center pb-2 mb-2 border-b">
              <span className="text-xs font-black text-slate-800">📸 कोटेशन पर्ची / संदर्भ फोटो</span>
              <button type="button" onClick={() => setPreviewQuoPhoto(null)} className="p-1 text-slate-500 hover:text-slate-900">
                <X size={18} />
              </button>
            </div>
            <img src={previewQuoPhoto} alt="Quotation Reference" className="w-full max-h-[75vh] object-contain rounded-xl bg-slate-900" />
          </div>
        </div>
      )}
    </div>
  );
}

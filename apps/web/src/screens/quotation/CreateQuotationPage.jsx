import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useParams, useLocation, Link } from 'react-router-dom';
import {
  findSmartHardwareMatch,
  findHardwareCandidates,
  extractScopedFilterCounts,
  findBrandOrSpecSubstitute,
  filterCatalogProducts,
  getSearchHighlightParts,
  getProductFamilyGroupLabel,
  getProductCategory,
  getProductGroup,
  getProductBrand,
} from '@repo/shared';
import { compressImageFile } from '../../utils/photoStorage';
import {
  Plus,
  Trash2,
  Save,
  FileText,
  Camera,
  Upload,
  Search,
  Share2,
  Send,
  Check,
  AlertCircle,
  Sparkles,
  RefreshCw,
  ArrowLeft,
  Filter,
  Tag,
  Package,
  Layers,
  UserPlus,
  Building,
  Phone,
  MapPin,
  Calendar,
  X,
  MessageCircle,
  Printer,
  Download,
  Mic
} from 'lucide-react';
import api from '../../services/api';
import Loader from '../../components/Loader';
import storageManager from '../../services/storageManager';
import { formatCompanyContactsWhatsApp, getCompanyBrandInfo } from '@repo/shared';
import { openKagajQuotationPrint, downloadKagajQuotationPdf } from '../../utils/quotationPdfGenerator';

export default function CreateQuotationPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { id } = useParams(); // For editing existing quotation
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // Data Masters
  const [parties, setParties] = useState([]);
  const [products, setProducts] = useState([]);
  const [masterCategories, setMasterCategories] = useState([]);
  const [masterSubCategories, setMasterSubCategories] = useState([]);
  const [masterBrands, setMasterBrands] = useState([]);
  const [currentCompany, setCurrentCompany] = useState(null);
  const [quotationStatus, setQuotationStatus] = useState('pending');
  const [showAllCatalog, setShowAllCatalog] = useState(false);
  const [catalogViewMode, setCatalogViewMode] = useState('list');
  const [expandCatalogList, setExpandCatalogList] = useState(false);
  const [resumedDraftInfo, setResumedDraftInfo] = useState(null);
  const draftHydratedRef = useRef(false);

  const getActiveCoId = () =>
    localStorage.getItem('selectedCompany') || localStorage.getItem('companyId') || 'default';
  const getQuotationWorkDraftKey = () => `vb_quotation_work_draft_${getActiveCoId()}`;
  const clearQuotationWorkDraft = () => {
    try {
      localStorage.removeItem(getQuotationWorkDraftKey());
    } catch (e) {}
    setResumedDraftInfo(null);
  };

  // Customer Mode: 'existing' or 'new'
  const [customerMode, setCustomerMode] = useState('existing');
  const [saveNewPartyToList, setSaveNewPartyToList] = useState(true);

  // Active Rate Tier: 'A' (Retail), 'B' (Wholesale), 'C' (Special/Dealer)
  const [activeRateTier, setActiveRateTier] = useState('A');

  // Wholesale / B2B Cost+Margin or MRP-Less% Mode (Cost stays 100% private & NEVER exported to PDF/WhatsApp)
  const [wholesaleB2bMode, setWholesaleB2bMode] = useState(false);
  const [wholesaleBasis, setWholesaleBasis] = useState('cost_plus'); // 'cost_plus' | 'mrp_less'
  const [globalWholesalePct, setGlobalWholesalePct] = useState('');
  const [quoteBrandTarget, setQuoteBrandTarget] = useState('');
  const [comparisonOptions, setComparisonOptions] = useState([]);
  const [comparisonSpecQuery, setComparisonSpecQuery] = useState('80 Sch');

  // Product Filter State
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedGroup, setSelectedGroup] = useState('');
  const [selectedBrand, setSelectedBrand] = useState('');
  const [productSearchTerm, setProductSearchTerm] = useState('');
  const [skuSearchTerm, setSkuSearchTerm] = useState('');
  const [showProductSuggestions, setShowProductSuggestions] = useState(false);
  const [selectedCatalogQtyMap, setSelectedCatalogQtyMap] = useState({});

  // Camera / Slip OCR State
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrStatus, setOcrStatus] = useState('');
  const [ocrReplaceMode, setOcrReplaceMode] = useState(false); // false = append (multi-page), true = replace previous items
  const [activeRowPickerIdx, setActiveRowPickerIdx] = useState(null);
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  // WhatsApp Review Modal State
  const [showWhatsAppModal, setShowWhatsAppModal] = useState(false);
  const [whatsappPhone, setWhatsappPhone] = useState('');
  const [whatsappMessage, setWhatsappMessage] = useState('');
  const [whatsappAttachPdf, setWhatsappAttachPdf] = useState(true);
  const [whatsappFallbackNotice, setWhatsappFallbackNotice] = useState('');
  const [sendingWhatsApp, setSendingWhatsApp] = useState(false);

  const DEFAULT_NOTES = '1. यह कोटेशन 15 दिनों तक मान्य है।\n2. ऑर्डर कन्फर्म होने के 3 दिनों के भीतर माल दिया जाएगा।\n3. जीएसटी नियमानुसार लागू है।';

  const createEmptyFormData = () => ({
    partyId: '',
    customerName: '',
    customerPhone: '',
    customerAddress: '',
    quotationNumber: '',
    rateTier: 'A',
    date: new Date().toISOString().split('T')[0],
    validUntil: '',
    expectedPurchaseDate: '',
    followUpDate: '',
    items: [],
    notes: DEFAULT_NOTES,
    quotationImages: [],
    subTotal: 0,
    totalTax: 0,
    totalAmount: 0,
  });

  // Main Form Data
  const [formData, setFormData] = useState(createEmptyFormData);

  const resetQuotationForm = () => {
    setFormData(createEmptyFormData());
    setCustomerMode('existing');
    setSaveNewPartyToList(true);
    setActiveRateTier('A');
    setQuotationStatus('pending');
    setSelectedCategory('');
    setSelectedGroup('');
    setSelectedBrand('');
    setProductSearchTerm('');
    setSkuSearchTerm('');
    setSelectedCatalogQtyMap({});
    setShowProductSuggestions(false);
    setShowAllCatalog(false);
    setActiveRowPickerIdx(null);
    setOcrStatus('');
  };

  // Fetch initial data & restore saved unfinished work draft cleanly whenever creating new (/quotations/create)
  useEffect(() => {
    draftHydratedRef.current = false;
    if (!id) {
      const hasPrefillFromInventory = Array.isArray(location.state?.prefillProducts) && location.state.prefillProducts.length > 0;
      let restored = false;
      if (!hasPrefillFromInventory) {
        try {
          const rawDraft = localStorage.getItem(getQuotationWorkDraftKey());
          if (rawDraft) {
            const parsed = JSON.parse(rawDraft);
            const draftItems = parsed?.formData?.items || [];
            const draftTicked = parsed?.selectedCatalogQtyMap || {};
            const hasCustomer = Boolean(parsed?.formData?.customerName?.trim() || parsed?.formData?.partyId);
            if (draftItems.length > 0 || Object.keys(draftTicked).length > 0 || hasCustomer) {
              if (parsed.formData) setFormData(parsed.formData);
              if (parsed.selectedCatalogQtyMap) setSelectedCatalogQtyMap(parsed.selectedCatalogQtyMap);
              if (parsed.activeRateTier) setActiveRateTier(parsed.activeRateTier);
              if (parsed.customerMode) setCustomerMode(parsed.customerMode);
              if (parsed.quotationStatus) setQuotationStatus(parsed.quotationStatus);
              if (typeof parsed.selectedCategory === 'string') setSelectedCategory(parsed.selectedCategory);
              if (typeof parsed.selectedGroup === 'string') setSelectedGroup(parsed.selectedGroup);
              if (typeof parsed.selectedBrand === 'string') setSelectedBrand(parsed.selectedBrand);
              setResumedDraftInfo({
                itemsCount: draftItems.length,
                tickedCount: Object.keys(draftTicked).length,
                savedAt: parsed.savedAt || Date.now()
              });
              restored = true;
            }
          }
        } catch (e) {}
      }
      if (!restored) {
        resetQuotationForm();
        setResumedDraftInfo(null);
      }
    }
    draftHydratedRef.current = true;

    const fetchData = async () => {
      const coId = getActiveCoId();
      let cachedParties = storageManager.getParties(coId);
      let bestProducts = storageManager.getProducts(coId) || [];
      let cachedCompany = storageManager.getCompany(coId);
      if (bestProducts.length === 0 || !cachedParties || cachedParties.length === 0) {
        await storageManager.hydrateCompanyFromIdb(coId).catch(() => {});
        cachedParties = storageManager.getParties(coId);
        bestProducts = storageManager.getProducts(coId) || [];
        cachedCompany = storageManager.getCompany(coId) || cachedCompany;
      }

      if (window.electron && window.electron.db && typeof window.electron.db.getInventory === 'function') {
        try {
          const electronInv = await window.electron.db.getInventory();
          if (Array.isArray(electronInv) && electronInv.length > bestProducts.length) {
            bestProducts = electronInv;
          }
        } catch (e) {}
      }

      if (cachedParties && cachedParties.length > 0) setParties(cachedParties);
      if (bestProducts && bestProducts.length > 0) setProducts(bestProducts);
      if (cachedCompany) setCurrentCompany(cachedCompany);

      if (!id && (cachedParties.length > 0 || bestProducts.length > 0)) {
        setLoading(false);
      } else {
        setLoading(true);
      }

      const extractMasterNames = (resData, key) => {
        if (!resData) return [];
        const d = resData.data && !Array.isArray(resData.data) ? resData.data : resData;
        let list = [];
        if (Array.isArray(d?.[key])) list = d[key];
        else if (Array.isArray(resData?.[key])) list = resData[key];
        else if (Array.isArray(resData?.data)) list = resData.data;
        else if (Array.isArray(resData)) list = resData;
        return list.map(c => (typeof c === 'string' ? c : (c?.name || c?.label || ''))).filter(Boolean);
      };

      try {
        const [partiesRes, productsRes, companyRes, catRes, subCatRes, brandRes] = await Promise.all([
          api.get('/api/parties').catch(() => ({ parties: [] })),
          api.get('/api/inventory?limit=all').catch(() => ({ products: [] })),
          api.get('/api/company').catch(() => null),
          api.get('/api/category').catch(() => ({ data: [] })),
          api.get('/api/subcategory').catch(() => ({ data: [] })),
          api.get('/api/brand').catch(() => ({ data: [] }))
        ]);

        const loadedParties = partiesRes.parties || partiesRes.data?.parties || (Array.isArray(partiesRes?.data) ? partiesRes.data : []);
        const loadedProducts = productsRes.inventory || productsRes.products || productsRes.data?.products || productsRes.items || (Array.isArray(productsRes?.data) ? productsRes.data : (Array.isArray(productsRes) ? productsRes : []));
        if (loadedParties.length > 0) {
          setParties(loadedParties);
          storageManager.saveParties(coId, loadedParties);
        }
        if (Array.isArray(loadedProducts) && loadedProducts.length > 0) {
          setProducts(loadedProducts);
          storageManager.saveProducts(coId, loadedProducts);
        }

        setMasterCategories(extractMasterNames(catRes?.data || catRes, 'categories'));
        setMasterSubCategories(extractMasterNames(subCatRes?.data || subCatRes, 'subCategories'));
        setMasterBrands(extractMasterNames(brandRes?.data || brandRes, 'brands'));

        if (companyRes?.companies && companyRes.companies.length > 0) {
          setCurrentCompany(companyRes.companies[0]);
          storageManager.saveCompany(coId, companyRes.companies[0]);
        } else if (companyRes?.company) {
          setCurrentCompany(companyRes.company);
          storageManager.saveCompany(coId, companyRes.company);
        }

        if (id) {
          let q = null;
          if (!String(id).startsWith('offline_quot_') && !String(id).startsWith('quo_local_')) {
            const quotationRes = await api.get(`/api/quotations/${id}`).catch(() => null);
            q = quotationRes?.data?.data || quotationRes?.data || null;
          }
          if (!q) {
            const localQs = storageManager.getQuotations(coId) || [];
            q = localQs.find((item) => String(item._id || item.id) === String(id)) || null;
          }
          if (q) {
            const hasExistingParty = Boolean(q.partyId?._id || q.partyId);
            setCustomerMode(hasExistingParty ? 'existing' : 'new');
            setActiveRateTier(q.rateTier || 'A');
            setQuotationStatus(q.status || 'pending');

            const enrichedItems = (q.items || []).map((it, idx) => {
              const matchedProd = loadedProducts.find(p => String(p._id || p.id) === String(it.productId));
              const rA = Number(it.rateA || matchedProd?.sellingPrice || it.rate || 0);
              const rB = Number(it.rateB || matchedProd?.wholesalePrice || Math.round(rA * 0.95));
              const rC = Number(it.rateC || matchedProd?.dealerPrice || matchedProd?.p3Rate || Math.round(rA * 0.90));
              const mrpVal = Number(it.mrp ?? matchedProd?.mrp ?? matchedProd?.sellingPrice ?? rA ?? 0);
              const costVal = Number(it.costPrice ?? it.purchasePrice ?? matchedProd?.costPrice ?? matchedProd?.purchasePrice ?? 0);
              return {
                id: it._id || `item_${Date.now()}_${idx}`,
                productId: it.productId || null,
                sku: it.sku || matchedProd?.sku || '',
                name: it.name || it.itemName || '',
                category: it.category || matchedProd?.category || '',
                subCategory: it.subCategory || getProductGroup(matchedProd) || '',
                brand: it.brand || matchedProd?.brand || '',
                quantity: Number(it.quantity || 1),
                unit: it.unit || matchedProd?.unit || 'Pcs',
                rateTier: it.rateTier || q.rateTier || 'A',
                rateA: rA,
                rateB: rB,
                rateC: rC,
                mrp: mrpVal,
                costPrice: costVal,
                b2bPercent: it.b2bPercent ?? '',
                rate: Number(it.rate || rA),
                taxRate: Number(it.taxRate || matchedProd?.gstRate || 0),
                total: Number(it.total || (it.quantity * it.rate)),
                isUnknown: Boolean(it.isUnknown)
              };
            });
            if (Array.isArray(q.comparisonOptions) && q.comparisonOptions.length > 0) {
              setComparisonOptions(q.comparisonOptions);
            }

            setFormData({
              partyId: q.partyId?._id || q.partyId || '',
              customerName: q.customerName || q.partyId?.name || '',
              customerPhone: q.customerPhone || q.partyId?.mobileNumber || '',
              customerAddress: q.customerAddress || q.partyId?.address || '',
              quotationNumber: q.quotationNumber || '',
              rateTier: q.rateTier || 'A',
              date: q.date ? new Date(q.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
              validUntil: q.validUntil ? new Date(q.validUntil).toISOString().split('T')[0] : '',
              expectedPurchaseDate: q.expectedPurchaseDate ? new Date(q.expectedPurchaseDate).toISOString().split('T')[0] : '',
              followUpDate: q.followUpDate ? new Date(q.followUpDate).toISOString().split('T')[0] : '',
              items: enrichedItems,
              notes: q.notes || '',
              quotationImages: Array.isArray(q.quotationImages) ? q.quotationImages.filter(Boolean) : [],
              subTotal: Number(q.subTotal || 0),
              totalTax: Number(q.totalTax || 0),
              totalAmount: Number(q.totalAmount || 0),
            });
          }
        }
      } catch (err) {
        console.error("Failed to fetch quotation data:", err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [id]);

  // Bidirectional Dynamic Categories, Groups & Brands WITH live item counts
  const scopedFacets = useMemo(
    () => extractScopedFilterCounts(products, { selectedCategory, selectedGroup, selectedBrand }),
    [products, selectedCategory, selectedGroup, selectedBrand]
  );
  const categoriesList = useMemo(() => scopedFacets.categories.map((c) => c.name), [scopedFacets]);
  const groupsList = useMemo(() => scopedFacets.groups.map((g) => g.name), [scopedFacets]);
  const brandsList = useMemo(() => scopedFacets.brands.map((b) => b.name), [scopedFacets]);
  const allCatalogBrands = useMemo(
    () => extractScopedFilterCounts(products).brands.map((b) => b.name),
    [products]
  );

  // Smart Category select: preserves current Brand if valid in new category, otherwise auto-selects if Category has 1 unique Brand!
  const handleSelectCatalogCategory = (cat) => {
    setSelectedCategory(cat);
    setSelectedGroup('');
    if (!cat) {
      return;
    }
    const nextScoped = extractScopedFilterCounts(products, {
      selectedCategory: cat,
      selectedGroup: '',
      selectedBrand: '',
    });
    if (selectedBrand) {
      const existsInCat =
        selectedBrand === '__EMPTY__'
          ? nextScoped.emptyBrandCount > 0
          : nextScoped.brands.some((b) => b.name.toLowerCase() === selectedBrand.toLowerCase());
      if (existsInCat) return;
    }
    if (nextScoped.brands.length === 1 && nextScoped.emptyBrandCount === 0) {
      setSelectedBrand(nextScoped.brands[0].name);
    } else {
      setSelectedBrand('');
    }
  };

  // Smart Brand select: keeps Category if Brand exists there, else shows all Categories belonging strictly to this Brand
  const handleSelectCatalogBrand = (br) => {
    setSelectedBrand(br);
    if (!br) return;
    if (selectedCategory) {
      const catCheck = extractScopedFilterCounts(products, {
        selectedCategory: '',
        selectedGroup: '',
        selectedBrand: br,
      });
      const ok =
        selectedCategory === '__EMPTY__'
          ? catCheck.emptyCategoryCount > 0
          : catCheck.categories.some((c) => c.name.toLowerCase() === selectedCategory.toLowerCase());
      if (!ok) {
        setSelectedCategory('');
        setSelectedGroup('');
      }
    }
  };

  // Filtered products list for product selector (Category -> Group -> Brand -> Smart Search + SKU)
  const allMatchingProducts = useMemo(
    () =>
      filterCatalogProducts(products, {
        category: selectedCategory,
        group: selectedGroup,
        brand: selectedBrand,
        search: productSearchTerm,
        skuSearch: skuSearchTerm,
        limit: 0,
      }),
    [products, selectedCategory, selectedGroup, selectedBrand, productSearchTerm, skuSearchTerm]
  );

  const [catalogCursorIdx, setCatalogCursorIdx] = useState(0);
  const catalogCardRefs = useRef([]);

  const renderHighlightedQuo = (text, query) => {
    const parts = getSearchHighlightParts(text, query);
    return parts.map((part, idx) =>
      part.match ? (
        <mark key={idx} className="bg-yellow-300 text-slate-950 font-black px-0.5 rounded-xs">
          {part.text}
        </mark>
      ) : (
        <span key={idx}>{part.text}</span>
      )
    );
  };

  const hasActiveCatalogFilter = Boolean(
    selectedCategory || selectedGroup || selectedBrand || productSearchTerm.trim() || skuSearchTerm.trim()
  );
  const filteredProducts = useMemo(
    () => (showAllCatalog || hasActiveCatalogFilter ? allMatchingProducts : allMatchingProducts.slice(0, 500)),
    [allMatchingProducts, showAllCatalog, hasActiveCatalogFilter]
  );

  // Auto-save work-in-progress quotation draft (items, ticked catalog items & customer) for seamless resume
  useEffect(() => {
    if (id || !draftHydratedRef.current) return;
    const hasWork =
      (formData.items && formData.items.length > 0) ||
      Object.keys(selectedCatalogQtyMap || {}).length > 0 ||
      Boolean(formData.customerName && formData.customerName.trim()) ||
      Boolean(formData.partyId);
    if (!hasWork) return;
    try {
      localStorage.setItem(
        getQuotationWorkDraftKey(),
        JSON.stringify({
          formData,
          selectedCatalogQtyMap,
          activeRateTier,
          customerMode,
          selectedCategory,
          selectedGroup,
          selectedBrand,
          quotationStatus,
          savedAt: Date.now()
        })
      );
    } catch (e) {}
  }, [
    id,
    formData,
    selectedCatalogQtyMap,
    activeRateTier,
    customerMode,
    selectedCategory,
    selectedGroup,
    selectedBrand,
    quotationStatus
  ]);

  useEffect(() => {
    const prefill = location.state?.prefillProducts;
    const prefillClone = location.state?.prefillQuotationClone;
    if (!id && Array.isArray(prefill) && prefill.length > 0) {
      const mapped = prefill.map((p) => buildQuotationItemFromProduct(p, 1));
      setFormData((prev) => {
        const nextItems = [...(prev.items || []), ...mapped];
        const totals = nextItems.reduce(
          (acc, it) => {
            const sub = (Number(it.quantity) || 0) * (Number(it.rate) || 0);
            const tax = (sub * (Number(it.taxRate) || 0)) / 100;
            return {
              subTotal: acc.subTotal + sub,
              totalTax: acc.totalTax + tax,
              totalAmount: acc.totalAmount + sub + tax,
            };
          },
          { subTotal: 0, totalTax: 0, totalAmount: 0 }
        );
        return {
          ...prev,
          items: nextItems,
          subTotal: +totals.subTotal.toFixed(2),
          totalTax: +totals.totalTax.toFixed(2),
          totalAmount: +totals.totalAmount.toFixed(2),
        };
      });
      navigate(location.pathname, { replace: true, state: {} });
    } else if (!id && prefillClone) {
      setFormData({
        ...createEmptyFormData(),
        ...prefillClone,
        quotationNumber: '',
      });
      if (prefillClone.rateTier) setActiveRateTier(prefillClone.rateTier);
      if (Array.isArray(prefillClone.comparisonOptions)) setComparisonOptions(prefillClone.comparisonOptions);
      if (prefillClone.clonedBanner) {
        setOcrStatus(prefillClone.clonedBanner);
        setTimeout(() => setOcrStatus(''), 5000);
      }
      navigate(location.pathname, { replace: true, state: {} });
    }
  }, [location.state, id]);

  const buildQuotationItemFromProduct = (product, qtyVal = 1) => {
    const rateA = Number(product.sellingPrice || product.salePrice || 0);
    const rateB = Number(product.wholesalePrice || Math.round(rateA * 0.95));
    const rateC = Number(product.dealerPrice || product.p3Rate || Math.round(rateA * 0.90));
    const mrpVal = Number(product.mrp || product.sellingPrice || product.salePrice || rateA || 0);
    const costVal = Number(product.costPrice || product.purchasePrice || 0);
    let initialRate = rateA;
    if (activeRateTier === 'B') initialRate = rateB;
    if (activeRateTier === 'C') initialRate = rateC;
    const taxRate = Number(product.gstRate || 0);
    const quantity = Math.max(0.01, Number(qtyVal) || 1);
    const sub = quantity * initialRate;
    const total = +(sub + (sub * taxRate) / 100).toFixed(2);
    return {
      id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      productId: product._id || product.id,
      sku: product.sku || '',
      name: product.name,
      category: product.category || '',
      subCategory: getProductGroup(product) || '',
      brand: getProductBrand(product) || '',
      quantity,
      unit: product.unit || 'Pcs',
      rateTier: activeRateTier,
      rateA,
      rateB,
      rateC,
      mrp: mrpVal,
      costPrice: costVal,
      b2bPercent: '',
      rate: initialRate,
      taxRate,
      total,
      isUnknown: false
    };
  };

  const toggleCatalogTick = (product) => {
    const pid = String(product._id || product.id || '');
    if (!pid) return;
    setSelectedCatalogQtyMap((prev) => {
      const next = { ...prev };
      if (next[pid] !== undefined) {
        delete next[pid];
      } else {
        next[pid] = 1;
      }
      return next;
    });
  };

  const toggleSelectAllVisibleCatalog = () => {
    const visibleIds = filteredProducts.map((p) => String(p._id || p.id || '')).filter(Boolean);
    if (visibleIds.length === 0) return;
    const allTicked = visibleIds.every((idKey) => selectedCatalogQtyMap[idKey] !== undefined);
    setSelectedCatalogQtyMap((prev) => {
      const next = { ...prev };
      if (allTicked) {
        visibleIds.forEach((idKey) => delete next[idKey]);
      } else {
        visibleIds.forEach((idKey) => {
          if (next[idKey] === undefined) next[idKey] = 1;
        });
      }
      return next;
    });
  };

  const handleAddSelectedBulkToQuotation = () => {
    const selectedIds = Object.keys(selectedCatalogQtyMap);
    if (selectedIds.length === 0) return;
    const prodMap = new Map(products.map((p) => [String(p._id || p.id || ''), p]));
    const newItems = [];
    selectedIds.forEach((pid) => {
      const prod = prodMap.get(pid);
      if (prod) {
        newItems.push(buildQuotationItemFromProduct(prod, selectedCatalogQtyMap[pid] || 1));
      }
    });
    if (newItems.length > 0) {
      setFormData((prev) => ({
        ...prev,
        items: [...prev.items, ...newItems]
      }));
      setSelectedCatalogQtyMap({});
    }
  };

  // Recalculate totals whenever items change
  const calculateTotals = (itemsList = formData.items) => {
    let subTotal = 0;
    let totalTax = 0;
    itemsList.forEach(item => {
      const lineSub = Number(item.quantity || 0) * Number(item.rate || 0);
      const lineTax = (lineSub * Number(item.taxRate || 0)) / 100;
      subTotal += lineSub;
      totalTax += lineTax;
    });
    const totalAmount = subTotal + totalTax;
    setFormData(prev => ({
      ...prev,
      subTotal: +subTotal.toFixed(2),
      totalTax: +totalTax.toFixed(2),
      totalAmount: +totalAmount.toFixed(2),
    }));
  };

  useEffect(() => {
    calculateTotals(formData.items);
  }, [formData.items]);

  // Party Selection Handler
  const handlePartySelect = (partyId) => {
    if (!partyId) {
      setFormData(prev => ({
        ...prev,
        partyId: '',
        customerName: '',
        customerPhone: '',
        customerAddress: ''
      }));
      return;
    }
    const selected = parties.find(p => String(p._id) === String(partyId));
    if (selected) {
      setFormData(prev => ({
        ...prev,
        partyId: selected._id,
        customerName: selected.name || '',
        customerPhone: selected.mobileNumber || '',
        customerAddress: selected.address || ''
      }));
    }
  };

  // 1-Click Global Rate Tier Switcher (Rate A / Rate B / Rate C)
  const handleGlobalRateTierSwitch = (newTier) => {
    setActiveRateTier(newTier);
    setFormData(prev => {
      const updatedItems = prev.items.map(it => {
        let newRate = it.rate;
        if (newTier === 'A') {
          newRate = it.rateA || it.rate;
        } else if (newTier === 'B') {
          newRate = it.rateB || Math.round((it.rateA || it.rate) * 0.95);
        } else if (newTier === 'C') {
          newRate = it.rateC || Math.round((it.rateA || it.rate) * 0.90);
        }

        const qty = Number(it.quantity || 1);
        const tax = Number(it.taxRate || 0);
        const sub = qty * newRate;
        const total = +(sub + (sub * tax) / 100).toFixed(2);

        return {
          ...it,
          rateTier: newTier,
          rate: newRate,
          total
        };
      });

      return {
        ...prev,
        rateTier: newTier,
        items: updatedItems
      };
    });
  };

  // Compute customer rate from Cost + % Markup or MRP - % Less (Cost stays strictly internal!)
  const calcWholesaleRateFromPct = (item, pctRaw, basis = wholesaleBasis) => {
    if (pctRaw === '' || pctRaw === null || pctRaw === undefined) return Number(item.rate || 0);
    const pct = Number(pctRaw);
    if (!Number.isFinite(pct)) return Number(item.rate || 0);
    if (basis === 'mrp_less') {
      const baseMrp = Number(item.mrp || item.rateA || item.rate || 0);
      return +Math.max(0, baseMrp * (1 - pct / 100)).toFixed(2);
    }
    const baseCost = Number(item.costPrice || 0);
    return +Math.max(0, baseCost * (1 + pct / 100)).toFixed(2);
  };

  const handleApplyGlobalWholesalePct = (pctInput = globalWholesalePct, basisOverride = wholesaleBasis) => {
    if (pctInput === '' || !Number.isFinite(Number(pctInput))) return;
    setFormData(prev => {
      const updatedItems = prev.items.map(it => {
        const newRate = calcWholesaleRateFromPct(it, pctInput, basisOverride);
        const qty = Number(it.quantity || 1);
        const tax = Number(it.taxRate || 0);
        const sub = qty * newRate;
        return {
          ...it,
          b2bPercent: pctInput,
          rateTier: 'custom',
          rate: newRate,
          total: +(sub + (sub * tax) / 100).toFixed(2)
        };
      });
      return { ...prev, items: updatedItems };
    });
  };

  // Switch Brand globally OR clone full quotation cleanly into target brand (Name, SKU, Cost, MRP & Live Rates update)
  const applyBrandToQuotationItems = (itemsList, newBrand) => {
    let switchedCount = 0;
    let unmatchedCount = 0;
    const mapped = (itemsList || []).map(it => {
      const searchQ = (it.rawName || it.name || '').trim();
      if (!searchQ) return it;
      const brandMatch = findBrandOrSpecSubstitute(it, products, { targetBrand: newBrand });
      if (!brandMatch) {
        unmatchedCount++;
        return { ...it, brandSwitchMissed: newBrand };
      }

      switchedCount++;
      const rateA = Number(brandMatch.sellingPrice || brandMatch.salePrice || 0);
      const rateB = Number(brandMatch.wholesalePrice || Math.round(rateA * 0.95));
      const rateC = Number(brandMatch.dealerPrice || brandMatch.p3Rate || Math.round(rateA * 0.90));
      const mrpVal = Number(brandMatch.mrp || brandMatch.sellingPrice || rateA || 0);
      const costVal = Number(brandMatch.costPrice || brandMatch.purchasePrice || 0);
      let rate = activeRateTier === 'B' ? rateB : activeRateTier === 'C' ? rateC : rateA;
      if (wholesaleB2bMode && it.b2bPercent !== '' && it.b2bPercent !== undefined) {
        rate = calcWholesaleRateFromPct({ ...it, mrp: mrpVal, costPrice: costVal, rateA }, it.b2bPercent, wholesaleBasis);
      }
      const qty = Number(it.quantity || 1);
      const taxRate = Number(brandMatch.gstRate || 0);
      const sub = qty * rate;
      const total = +(sub + (sub * taxRate) / 100).toFixed(2);
      const candidates = findHardwareCandidates(searchQ, products, { preferredBrand: newBrand, limit: 8 });

      return {
        ...it,
        productId: brandMatch._id || brandMatch.id,
        sku: brandMatch.sku || '',
        name: brandMatch.name,
        category: brandMatch.category || it.category || '',
        subCategory: getProductGroup(brandMatch) || it.subCategory || '',
        brand: getProductBrand(brandMatch) || newBrand,
        unit: brandMatch.unit || it.unit || 'Pcs',
        rateTier: (wholesaleB2bMode && it.b2bPercent !== '' && it.b2bPercent !== undefined) ? 'custom' : activeRateTier,
        rateA,
        rateB,
        rateC,
        mrp: mrpVal,
        costPrice: costVal,
        rate,
        taxRate,
        total,
        candidates,
        isUnknown: false,
        brandSwitchMissed: ''
      };
    });
    return { mapped, switchedCount, unmatchedCount };
  };

  const handleGlobalBrandSwitch = (newBrand, { cloneAsNew = false } = {}) => {
    setQuoteBrandTarget(newBrand);
    if (!newBrand) return;
    if (!formData.items || formData.items.length === 0) return;

    const { mapped, switchedCount, unmatchedCount } = applyBrandToQuotationItems(formData.items, newBrand);
    if (cloneAsNew) {
      const totals = mapped.reduce(
        (acc, it) => {
          const sub = Number(it.quantity || 0) * Number(it.rate || 0);
          const tax = (sub * Number(it.taxRate || 0)) / 100;
          return { subTotal: acc.subTotal + sub, totalTax: acc.totalTax + tax, totalAmount: acc.totalAmount + sub + tax };
        },
        { subTotal: 0, totalTax: 0, totalAmount: 0 }
      );
      const cloneBanner = `📑 ${newBrand} ब्रांड की नई कॉपी तैयार: ${switchedCount}/${mapped.length} आइटम्स (नाम, SKU व लाइव रेट अपडेटेड${unmatchedCount > 0 ? `, ${unmatchedCount} आइटम जांचें` : ''})!`;
      if (id) {
        navigate('/quotations/create', {
          state: {
            prefillQuotationClone: {
              ...formData,
              quotationNumber: '',
              rateTier: activeRateTier,
              items: mapped,
              subTotal: +totals.subTotal.toFixed(2),
              totalTax: +totals.totalTax.toFixed(2),
              totalAmount: +totals.totalAmount.toFixed(2),
              comparisonOptions: [],
              clonedBanner: cloneBanner,
            }
          }
        });
      } else {
        setFormData(prev => ({ ...prev, quotationNumber: '', items: mapped }));
        setOcrStatus(cloneBanner);
        setTimeout(() => setOcrStatus(''), 5000);
      }
      return;
    }

    setFormData(prev => ({ ...prev, items: mapped }));
    setOcrStatus(`🔄 ${newBrand} ब्रांड: ${switchedCount} आइटम्स (नाम, SKU व लाइव रेट अपडेट हुए${unmatchedCount > 0 ? `, ${unmatchedCount} मैच नहीं मिले` : ''})`);
    setTimeout(() => setOcrStatus(''), 4500);
  };

  // Post-Total Comparison Add-On (e.g. Main Quotation 40 Sch -> Compare 80 Sch Package Total)
  const recomputeComparisonTotals = (block, mainItems = formData.items) => {
    const mainTotal = (mainItems || []).reduce((s, it) => s + Number(it.total || 0), 0);
    const tickedIds = new Set((block.items || []).map(x => String(x.sourceItemId || '')));
    const baseSelectedTotal = (mainItems || [])
      .filter(it => tickedIds.has(String(it.id || it.productId || '')))
      .reduce((s, it) => s + Number(it.total || 0), 0);
    const commonItemsTotal = Math.max(0, +(mainTotal - baseSelectedTotal).toFixed(2));
    const altSelectedTotal = +(block.items || []).reduce((s, x) => s + Number(x.altTotal || 0), 0).toFixed(2);
    const combinedPackageTotal = +(commonItemsTotal + altSelectedTotal).toFixed(2);
    const difference = +(combinedPackageTotal - mainTotal).toFixed(2);
    return {
      ...block,
      commonItemsTotal,
      baseSelectedTotal: +baseSelectedTotal.toFixed(2),
      altSelectedTotal,
      combinedPackageTotal,
      difference
    };
  };

  const handleCreateComparisonBlock = (pipesOnly = true) => {
    if (!formData.items || formData.items.length === 0) {
      alert('तुलना जोड़ने के लिए पहले ऊपर कोटेशन में कुछ सामान जोड़ें।');
      return;
    }
    const spec = (comparisonSpecQuery || '80 Sch').trim();
    const chosen = formData.items.filter((it) => {
      if (!pipesOnly) return true;
      const hay = `${it.name || ''} ${it.category || ''} ${it.subCategory || ''}`.toLowerCase();
      return /pipe|पाइप|sch|40|80|sdr/.test(hay);
    });
    const seedList = chosen.length > 0 ? chosen : formData.items;
    const altItems = seedList.map((it) => {
      const match = findBrandOrSpecSubstitute(it, products, { toSpec: spec });
      const rA = match ? Number(match.sellingPrice || match.salePrice || 0) : Number(it.rate || 0);
      const rB = match ? Number(match.wholesalePrice || Math.round(rA * 0.95)) : Number(it.rate || 0);
      const rC = match ? Number(match.dealerPrice || match.p3Rate || Math.round(rA * 0.90)) : Number(it.rate || 0);
      const mrpVal = match ? Number(match.mrp || match.sellingPrice || rA || 0) : Number(it.mrp || it.rate || 0);
      const costVal = match ? Number(match.costPrice || match.purchasePrice || 0) : Number(it.costPrice || 0);
      let altRate = match ? (activeRateTier === 'B' ? rB : activeRateTier === 'C' ? rC : rA) : Number(it.rate || 0);
      if (match && wholesaleB2bMode && it.b2bPercent !== '' && it.b2bPercent !== undefined) {
        altRate = calcWholesaleRateFromPct({ ...it, mrp: mrpVal, costPrice: costVal, rateA: rA }, it.b2bPercent, wholesaleBasis);
      }
      const qty = Number(it.quantity || 1);
      const taxRate = match ? Number(match.gstRate ?? it.taxRate ?? 0) : Number(it.taxRate || 0);
      const sub = qty * altRate;
      const altTotal = +(sub + (sub * taxRate) / 100).toFixed(2);
      return {
        sourceItemId: String(it.id || it.productId || ''),
        sourceName: it.name,
        sourceRate: Number(it.rate || 0),
        sourceTotal: Number(it.total || 0),
        altProductId: match ? (match._id || match.id) : null,
        altSku: match?.sku || '',
        altName: match ? match.name : `${it.name} (${spec})`,
        altBrand: match ? (getProductBrand(match) || it.brand || '') : (it.brand || ''),
        quantity: qty,
        unit: it.unit || 'Pcs',
        taxRate,
        altRate,
        altTotal,
        matched: Boolean(match)
      };
    });
    const newBlock = recomputeComparisonTotals({
      id: `cmp_${Date.now()}`,
      title: `विकल्प तुलना: ${spec} के साथ पूरा अनुमान`,
      specKeyword: spec,
      items: altItems
    });
    setComparisonOptions(prev => [...prev, newBlock]);
  };

  const handleToggleMainItemInComparison = (blockId, mainItem) => {
    const srcId = String(mainItem.id || mainItem.productId || '');
    setComparisonOptions(prev => prev.map(blk => {
      if (blk.id !== blockId) return blk;
      const exists = blk.items.some(x => String(x.sourceItemId) === srcId);
      let nextItems;
      if (exists) {
        nextItems = blk.items.filter(x => String(x.sourceItemId) !== srcId);
      } else {
        const spec = blk.specKeyword || '80 Sch';
        const match = findBrandOrSpecSubstitute(mainItem, products, { toSpec: spec });
        const rA = match ? Number(match.sellingPrice || match.salePrice || 0) : Number(mainItem.rate || 0);
        const rB = match ? Number(match.wholesalePrice || Math.round(rA * 0.95)) : Number(mainItem.rate || 0);
        const rC = match ? Number(match.dealerPrice || match.p3Rate || Math.round(rA * 0.90)) : Number(mainItem.rate || 0);
        const altRate = match ? (activeRateTier === 'B' ? rB : activeRateTier === 'C' ? rC : rA) : Number(mainItem.rate || 0);
        const qty = Number(mainItem.quantity || 1);
        const taxRate = match ? Number(match.gstRate ?? mainItem.taxRate ?? 0) : Number(mainItem.taxRate || 0);
        const sub = qty * altRate;
        nextItems = [...blk.items, {
          sourceItemId: srcId,
          sourceName: mainItem.name,
          sourceRate: Number(mainItem.rate || 0),
          sourceTotal: Number(mainItem.total || 0),
          altProductId: match ? (match._id || match.id) : null,
          altSku: match?.sku || '',
          altName: match ? match.name : `${mainItem.name} (${spec})`,
          altBrand: match ? (getProductBrand(match) || mainItem.brand || '') : (mainItem.brand || ''),
          quantity: qty,
          unit: mainItem.unit || 'Pcs',
          taxRate,
          altRate,
          altTotal: +(sub + (sub * taxRate) / 100).toFixed(2),
          matched: Boolean(match)
        }];
      }
      return recomputeComparisonTotals({ ...blk, items: nextItems });
    }));
  };

  const handleAutoMatchComparisonBlock = (blockId, specVal) => {
    setComparisonOptions(prev => prev.map(blk => {
      if (blk.id !== blockId) return blk;
      const spec = (specVal ?? blk.specKeyword ?? '80 Sch').trim();
      const nextItems = blk.items.map(row => {
        const srcItem = formData.items.find(m => String(m.id || m.productId || '') === String(row.sourceItemId)) || { name: row.sourceName, brand: row.altBrand };
        const match = findBrandOrSpecSubstitute(srcItem, products, { toSpec: spec });
        if (!match) return row;
        const rA = Number(match.sellingPrice || match.salePrice || 0);
        const rB = Number(match.wholesalePrice || Math.round(rA * 0.95));
        const rC = Number(match.dealerPrice || match.p3Rate || Math.round(rA * 0.90));
        const altRate = activeRateTier === 'B' ? rB : activeRateTier === 'C' ? rC : rA;
        const qty = Number(row.quantity || 1);
        const taxRate = Number(match.gstRate ?? row.taxRate ?? 0);
        const sub = qty * altRate;
        return {
          ...row,
          altProductId: match._id || match.id,
          altSku: match.sku || '',
          altName: match.name,
          altBrand: getProductBrand(match) || row.altBrand || '',
          taxRate,
          altRate,
          altTotal: +(sub + (sub * taxRate) / 100).toFixed(2),
          matched: true
        };
      });
      return recomputeComparisonTotals({ ...blk, specKeyword: spec, title: `विकल्प तुलना: ${spec} के साथ पूरा अनुमान`, items: nextItems });
    }));
  };

  const handleUpdateComparisonRow = (blockId, sourceItemId, patch) => {
    setComparisonOptions(prev => prev.map(blk => {
      if (blk.id !== blockId) return blk;
      const nextItems = blk.items.map(row => {
        if (String(row.sourceItemId) !== String(sourceItemId)) return row;
        const merged = { ...row, ...patch };
        const qty = Number(merged.quantity || 1);
        const rate = Number(merged.altRate || 0);
        const tax = Number(merged.taxRate || 0);
        const sub = qty * rate;
        merged.altTotal = +(sub + (sub * tax) / 100).toFixed(2);
        return merged;
      });
      return recomputeComparisonTotals({ ...blk, items: nextItems });
    }));
  };

  // Build customer-safe quotation object (Cost/Purchase Price is NEVER leaked into PDF or WhatsApp!)
  const buildPublicQuotationPayload = () => ({
    ...formData,
    customerName: formData.customerName.trim() || 'अनाम / नकद ग्राहक',
    rateTier: activeRateTier,
    items: (formData.items || []).map(({ costPrice, purchasePrice, ...rest }) => rest),
    comparisonOptions: (comparisonOptions || [])
      .filter(b => Array.isArray(b.items) && b.items.length > 0)
      .map(b => recomputeComparisonTotals(b, formData.items)),
  });

  // Assign a selected inventory product to a specific quotation row (fixes name + fills Rate A/B/C + GST)
  const handleAssignProductToRow = (index, prod) => {
    if (!prod) return;
    const rateA = Number(prod.sellingPrice || prod.salePrice || 0);
    const rateB = Number(prod.wholesalePrice || Math.round(rateA * 0.95));
    const rateC = Number(prod.dealerPrice || prod.p3Rate || Math.round(rateA * 0.90));
    const newRate = activeRateTier === 'B' ? rateB : activeRateTier === 'C' ? rateC : rateA;
    const taxRate = Number(prod.gstRate || 0);

    setFormData(prev => {
      const updated = [...prev.items];
      const existing = updated[index];
      if (!existing) return prev;
      const qty = Number(existing.quantity || 1);
      const sub = qty * newRate;
      updated[index] = {
        ...existing,
        productId: prod._id || prod.id,
        sku: prod.sku || '',
        name: prod.name,
        category: prod.category || '',
        subCategory: getProductGroup(prod) || '',
        brand: prod.brand || '',
        unit: prod.unit || existing.unit || 'Pcs',
        rateTier: activeRateTier,
        rateA,
        rateB,
        rateC,
        mrp: Number(prod.mrp || prod.sellingPrice || rateA || 0),
        costPrice: Number(prod.costPrice || prod.purchasePrice || 0),
        rate: newRate,
        taxRate,
        total: +(sub + (sub * taxRate) / 100).toFixed(2),
        isUnknown: false
      };
      return { ...prev, items: updated };
    });
    setActiveRowPickerIdx(null);
  };

  // Add Item to Quotation from catalog
  const handleAddProduct = (product) => {
    const rateA = Number(product.sellingPrice || 0);
    const rateB = Number(product.wholesalePrice || Math.round(rateA * 0.95));
    const rateC = Number(product.dealerPrice || product.p3Rate || Math.round(rateA * 0.90));

    let initialRate = rateA;
    if (activeRateTier === 'B') initialRate = rateB;
    if (activeRateTier === 'C') initialRate = rateC;

    const taxRate = Number(product.gstRate || 0);
    const quantity = 1;
    const sub = quantity * initialRate;
    const total = +(sub + (sub * taxRate) / 100).toFixed(2);

    const newItem = {
      id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      productId: product._id || product.id,
      sku: product.sku || '',
      name: product.name,
      category: product.category || '',
      subCategory: getProductGroup(product) || '',
      brand: getProductBrand(product) || '',
      quantity,
      unit: product.unit || 'Pcs',
      rateTier: activeRateTier,
      rateA,
      rateB,
      rateC,
      mrp: Number(product.mrp || product.sellingPrice || rateA || 0),
      costPrice: Number(product.costPrice || product.purchasePrice || 0),
      b2bPercent: '',
      rate: initialRate,
      taxRate,
      total,
      isUnknown: false
    };

    setFormData(prev => ({
      ...prev,
      items: [...prev.items, newItem]
    }));
    setProductSearchTerm('');
    setShowProductSuggestions(false);
  };

  // Add Custom / Blank Item
  const handleAddCustomItem = () => {
    const newItem = {
      id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      productId: null,
      sku: '',
      name: productSearchTerm.trim() || 'नया सामान',
      category: selectedCategory || '',
      brand: selectedBrand || '',
      quantity: 1,
      unit: 'Pcs',
      rateTier: activeRateTier,
      rateA: 0,
      rateB: 0,
      rateC: 0,
      mrp: 0,
      costPrice: 0,
      b2bPercent: '',
      rate: 0,
      taxRate: 0,
      total: 0,
      isUnknown: false
    };

    setFormData(prev => ({
      ...prev,
      items: [...prev.items, newItem]
    }));
    setProductSearchTerm('');
    setShowProductSuggestions(false);
  };

  // Update Item in Table
  const handleUpdateItemField = (index, field, value) => {
    setFormData(prev => {
      const updated = [...prev.items];
      const item = { ...updated[index] };

      if (field === 'rateTier') {
        item.rateTier = value;
        if (value === 'A') item.rate = item.rateA || item.rate;
        else if (value === 'B') item.rate = item.rateB || Math.round((item.rateA || item.rate) * 0.95);
        else if (value === 'C') item.rate = item.rateC || Math.round((item.rateA || item.rate) * 0.90);
      } else if (field === 'b2bPercent') {
        item.b2bPercent = value;
        if (value !== '' && Number.isFinite(Number(value))) {
          item.rate = calcWholesaleRateFromPct(item, value, wholesaleBasis);
          item.rateTier = 'custom';
          item.isUnknown = false;
        }
      } else if (field === 'costPrice' || field === 'mrp') {
        item[field] = value;
        if (wholesaleB2bMode && item.b2bPercent !== '' && item.b2bPercent !== undefined) {
          item.rate = calcWholesaleRateFromPct(item, item.b2bPercent, wholesaleBasis);
          item.rateTier = 'custom';
        }
      } else {
        item[field] = value;
        if (field === 'rate') {
          item.rateTier = 'custom';
          item.isUnknown = false; // Owner typed the rate!
        }
      }

      const qty = Number(item.quantity || 0);
      const rate = Number(item.rate || 0);
      const tax = Number(item.taxRate || 0);
      const sub = qty * rate;
      item.total = +(sub + (sub * tax) / 100).toFixed(2);

      updated[index] = item;
      return { ...prev, items: updated };
    });
  };

  // Remove Item
  const handleRemoveItem = (index) => {
    setFormData(prev => ({
      ...prev,
      items: prev.items.filter((_, i) => i !== index)
    }));
  };

  // Preset Validity Dates
  const handleSetValidityPreset = (days) => {
    const d = new Date(formData.date || new Date());
    d.setDate(d.getDate() + days);
    setFormData(prev => ({ ...prev, validUntil: d.toISOString().split('T')[0] }));
  };

  // 🤖 Inbuilt AI Image-to-Quotation Scanner (Compresses & scans 1, 2, 3+ pages reliably!)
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

      const openAiKey = (localStorage.getItem('OPENAI_API_KEY') || '').trim();
      const geminiKey = (localStorage.getItem('GEMINI_API_KEY') || '').trim();

      // Auto-attach scanned slip photo(s) so original paper slip stays saved for viewing
      if (base64Images.length > 0) {
        setFormData((prev) => ({
          ...prev,
          quotationImages: Array.from(new Set([...(prev.quotationImages || []), ...base64Images])).slice(0, 6),
        }));
      }

      let parsedItems = [];
      let detectedPartyName = '';
      let aiKeyMissing = false;

      // Process page-by-page sequentially so 2-3+ photos never hit body-size or timeout limits
      for (let pageIdx = 0; pageIdx < base64Images.length; pageIdx++) {
        setOcrStatus(
          base64Images.length > 1
            ? `🤖 AI पेज ${pageIdx + 1} / ${base64Images.length} पढ़ रहा है...`
            : '🤖 AI पर्ची से सामान व मात्रा निकाल रहा है...'
        );

        const res = await api.post('/api/billing/parse-image', {
          images: [base64Images[pageIdx]],
          scannerType: 'quotation',
          mode: 'quotation',
          preferredBrand: selectedBrand || undefined,
          openaiApiKey: openAiKey || undefined,
          geminiApiKey: geminiKey || undefined
        }).catch(err => {
          console.warn(`AI quotation parse page ${pageIdx + 1} error:`, err);
          return null;
        });

        if (res?.data?.aiKeyRequired) {
          aiKeyMissing = true;
          break;
        }
        if (res?.data?.batch && Array.isArray(res.data.bills)) {
          res.data.bills.forEach(b => {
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
          alert('⚠️ सर्वर पर AI विज़न कुंजी सक्रिय नहीं मिली। कृपया Render में GEMINI_API_KEY या OPENAI_API_KEY सेट करें।');
        } else {
          alert('⚠️ पर्ची से सामान स्पष्ट नहीं हो सका। कृपया साफ़ फोटो लें या नीचे मैन्युअल जोड़ें।');
        }
        return;
      }

      setOcrStatus('📦 दुकान के सामानों व ब्रांड रेट्स से मिलान किया जा रहा है...');

      let matchedCount = 0;
      let unknownCount = 0;

      const newScannedItems = parsedItems.map((p, idx) => {
        const searchName = (p.rawName || p.name || '').trim();
        // Match locally against full store catalog using size/material/brand awareness
        let matchedProd = findSmartHardwareMatch(searchName, products, { preferredBrand: selectedBrand });

        if (!matchedProd && p.productId) {
          const byId = products.find(prod => String(prod._id || prod.id) === String(p.productId));
          if (byId && (!p.rawName || findSmartHardwareMatch(p.rawName, [byId], { preferredBrand: selectedBrand }))) {
            matchedProd = byId;
          }
        }

        // Collect all similar / multi-brand candidates so owner can see full rates & switch in 1 tap
        const localCandidates = findHardwareCandidates(searchName, products, { preferredBrand: selectedBrand, limit: 8 });
        const mergedCandidates = localCandidates.length > 0
          ? localCandidates
          : (Array.isArray(p.candidates) ? p.candidates : []);

        const qty = Number(p.quantity || p.qty || 1);
        let rateA = 0;
        let rateB = 0;
        let rateC = 0;
        let initialRate = 0;
        let isUnknown = false;

        if (matchedProd) {
          matchedCount++;
          rateA = Number(matchedProd.sellingPrice || matchedProd.salePrice || 0);
          rateB = Number(matchedProd.wholesalePrice || Math.round(rateA * 0.95));
          rateC = Number(matchedProd.dealerPrice || matchedProd.p3Rate || Math.round(rateA * 0.90));
          initialRate = activeRateTier === 'B' ? rateB : activeRateTier === 'C' ? rateC : rateA;
        } else {
          unknownCount++;
          isUnknown = true;
          const slipPrice = Number(p.price || p.rate || 0);
          rateA = slipPrice;
          rateB = slipPrice;
          rateC = slipPrice;
          initialRate = slipPrice;
        }

        const taxRate = Number(matchedProd?.gstRate || 0);
        const sub = qty * initialRate;
        const total = +(sub + (sub * taxRate) / 100).toFixed(2);

        return {
          id: `scanned_${Date.now()}_${idx}`,
          productId: matchedProd?._id || matchedProd?.id || null,
          name: matchedProd ? matchedProd.name : (p.rawName || p.name || `सामान ${idx + 1}`),
          rawName: p.rawName || p.name || '',
          category: matchedProd?.category || '',
          brand: matchedProd?.brand || '',
          quantity: qty,
          unit: p.unit || matchedProd?.unit || 'Pcs',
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

      if (detectedPartyName && !formData.customerName) {
        setFormData(prev => ({ ...prev, customerName: detectedPartyName }));
        setCustomerMode('new');
      }

      setFormData(prev => ({
        ...prev,
        items: ocrReplaceMode ? newScannedItems : [...prev.items, ...newScannedItems]
      }));

      alert(
        `✨ AI ने ${files.length} पेज से ${newScannedItems.length} सामान कोटेशन में ${ocrReplaceMode ? 'नए सिरे से जोड़े' : 'जोड़े'}!\n` +
        `• ${matchedCount} सामान दुकान के रेट (${selectedBrand ? `${selectedBrand} • ` : ''}रेट ${activeRateTier}) से लिंक हो गए।\n` +
        (unknownCount > 0 ? `• ⚠️ ${unknownCount} सामान पीले रंग में हैं — हर लाइन पर "🔍 बदलें / रेट चुनें" दबाकर अपने स्टॉक से चुन सकते हैं!` : '')
      );
    } catch (err) {
      console.error('Quotation AI Scan error:', err);
      alert('पर्ची पढ़ने में समस्या आई। कृपया साफ़ फोटो खींचकर पुनः प्रयास करें।');
    } finally {
      setOcrLoading(false);
      setOcrStatus('');
      if (cameraInputRef.current) cameraInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  // Submit Quotation (Customer name is optional -> defaults cleanly to Walk-in/Cash Customer)
  const handleSubmit = async (e, andNew = false) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();

    if (formData.items.length === 0) {
      alert('कृपया कोटेशन में कम से कम 1 सामान जोड़ें!');
      return;
    }

    const resolvedCustomerName = formData.customerName.trim() || 'अनाम / नकद ग्राहक';

    // Check if any item has 0 rate and confirm
    const zeroRateItems = formData.items.filter(it => Number(it.rate || 0) <= 0);
    if (zeroRateItems.length > 0) {
      const ok = window.confirm(`⚠️ ${zeroRateItems.length} सामान का रेट ₹0 है। क्या आप वाकई इसे ऐसे ही सेव करना चाहते हैं?`);
      if (!ok) return;
    }

    setSaving(true);
    try {
      // 1. If explicit new party name entered and checkbox checked, save to parties list
      let finalPartyId = formData.partyId;
      if (customerMode === 'new' && saveNewPartyToList && !finalPartyId && formData.customerName.trim()) {
        try {
          const partyRes = await api.post('/api/parties', {
            name: formData.customerName.trim(),
            mobileNumber: formData.customerPhone.trim() || undefined,
            address: formData.customerAddress.trim() || undefined,
            type: 'Customer'
          });
          const created = partyRes.party || partyRes.data?.party || partyRes.data;
          if (created?._id) {
            finalPartyId = created._id;
          }
        } catch (partyErr) {
          console.warn('Auto party create warning:', partyErr.message);
        }
      }

      let payload = {
        ...formData,
        customerName: resolvedCustomerName,
        partyId: finalPartyId || undefined,
        rateTier: activeRateTier,
        comparisonOptions: (comparisonOptions || [])
          .filter(b => Array.isArray(b.items) && b.items.length > 0)
          .map(b => recomputeComparisonTotals(b, formData.items)),
        items: formData.items.map(it => ({
          productId: it.productId || undefined,
          sku: it.sku || '',
          name: it.name,
          category: it.category,
          brand: it.brand,
          quantity: Number(it.quantity || 1),
          unit: it.unit || 'Pcs',
          mrp: Number(it.mrp || 0),
          rate: Number(it.rate || 0),
          rateTier: it.rateTier || activeRateTier,
          rateA: Number(it.rateA || 0),
          rateB: Number(it.rateB || 0),
          rateC: Number(it.rateC || 0),
          taxRate: Number(it.taxRate || 0),
          total: Number(it.total || 0),
          isUnknown: Boolean(it.isUnknown)
        }))
      };

      let savedQuotation = null;
      const isLocalOfflineId = Boolean(id && (String(id).startsWith('offline_quot_') || String(id).startsWith('quo_local_')));
      if (id && !isLocalOfflineId) {
        const updateRes = await api.put(`/api/quotations/${id}`, payload);
        savedQuotation = updateRes.data?.data || updateRes.data;
        alert('✅ कोटेशन सफलतापूर्वक अपडेट हो गया!');
      } else {
        const createRes = await api.post('/api/quotations', payload);
        savedQuotation = createRes.data?.data || createRes.data;
        alert('✅ नया कोटेशन सफलतापूर्वक सेव हो गया!');
      }

      const coId = getActiveCoId();
      if (savedQuotation) {
        const localQuotations = storageManager.getQuotations(coId);
        const qId = savedQuotation._id || savedQuotation.id || id;
        const updated = [
          savedQuotation,
          ...localQuotations.filter(q => (q._id || q.id) !== qId && (q._id || q.id) !== id)
        ];
        storageManager.saveQuotations(coId, updated);
      }
      if (!id) clearQuotationWorkDraft();

      if (andNew) {
        resetQuotationForm();
        if (id) navigate('/quotations/create');
      } else {
        navigate('/quotations');
      }
    } catch (err) {
      console.error('Failed to save quotation online, saving offline:', err);
      // Offline fallback: save locally so user work is NEVER lost!
      const coId = localStorage.getItem('companyId') || 'default';
      const localQuotations = storageManager.getQuotations(coId);
      const offlineId = id || `offline_quot_${Date.now()}`;
      const offlineQuotation = {
        ...formData,
        rateTier: activeRateTier,
        _id: offlineId,
        id: offlineId,
        isOfflineCreated: true,
        synced: false,
        createdAt: new Date().toISOString()
      };
      const updated = [offlineQuotation, ...localQuotations.filter(q => (q._id || q.id) !== offlineId)];
      storageManager.saveQuotations(coId, updated);
      try {
        const { syncQueue } = await import('@repo/shared');
        await syncQueue.enqueue({
          method: id ? 'PUT' : 'POST',
          url: id ? `/api/quotations/${id}` : '/api/quotations',
          data: {
            ...formData,
            rateTier: activeRateTier,
            items: formData.items.map(it => ({
              productId: it.productId || '',
              name: it.name,
              quantity: Number(it.quantity) || 1,
              rate: Number(it.rate) || 0,
              price: Number(it.rate) || 0,
              gstRate: Number(it.gstRate) || 0,
              hsnCode: it.hsnCode || '',
              unit: it.unit || 'pcs',
              total: Number(it.total) || 0
            }))
          },
          entityId: offlineId,
          forceQueue: true
        });
      } catch (qErr) {}
      alert('📶 इंटरनेट धीमा या बंद होने के कारण कोटेशन आपके डिवाइस पर सुरक्षित (Offline) सेव कर लिया गया है। इंटरनेट कनेक्ट होते ही यह अपने आप सिंक हो जाएगा!');
      if (!id) clearQuotationWorkDraft();
      if (andNew) {
        resetQuotationForm();
        if (id) navigate('/quotations/create');
      } else {
        navigate('/quotations');
      }
    } finally {
      setSaving(false);
    }
  };

  // Start fresh blank quotation cleanly
  const handleStartNewBlankQuotation = () => {
    if (formData.items.length > 0 || formData.customerName.trim() || Object.keys(selectedCatalogQtyMap).length > 0) {
      const ok = window.confirm('नया खाली कोटेशन शुरू करें? (मौजूदा अधूरा ड्राफ्ट व चुने गए आइटम साफ़ हो जाएंगे)');
      if (!ok) return;
    }
    clearQuotationWorkDraft();
    resetQuotationForm();
    if (id) navigate('/quotations/create');
  };

  // Delete current saved quotation
  const handleDeleteCurrentQuotation = async () => {
    if (!id) {
      handleStartNewBlankQuotation();
      return;
    }
    if (!window.confirm(`क्या आप वाकई कोटेशन #${formData.quotationNumber || id} को हमेशा के लिए हटाना चाहते हैं?`)) return;
    setSaving(true);
    try {
      await api.delete(`/api/quotations/${id}`).catch((err) => {
        if (!String(id).startsWith('offline_quot_') && !String(id).startsWith('quo_local_')) throw err;
      });
      const coId = localStorage.getItem('companyId') || 'default';
      const updated = (storageManager.getQuotations(coId) || []).filter(q => (q._id || q.id) !== id);
      storageManager.saveQuotations(coId, updated);
      alert('🗑️ कोटेशन सफलतापूर्वक हटा दिया गया!');
      navigate('/quotations');
    } catch (err) {
      alert('कोटेशन हटाने में समस्या आई: ' + (err.response?.data?.message || err.message));
    } finally {
      setSaving(false);
    }
  };

  // Convert current saved quotation directly to Sale Bill
  const handleConvertCurrentToBill = async () => {
    if (!id) return;
    if (!window.confirm(`क्या आप कोटेशन #${formData.quotationNumber || ''} (₹${Number(formData.totalAmount || 0).toLocaleString('en-IN')}) को पक्के बिक्री बिल में बदलना चाहते हैं?`)) return;
    setSaving(true);
    try {
      const res = await api.post(`/api/quotations/${id}/convert-to-bill`, { paymentMode: 'CREDIT' });
      if (res.data?.success) {
        alert(`🎉 कोटेशन सफलतापूर्वक बिल में बदल गया!\nबिल नंबर: ${res.data.data?.bill?.billNumber || 'नया बिल'}`);
        navigate('/billing');
      }
    } catch (err) {
      alert('बिल में बदलने में विफल: ' + (err.response?.data?.message || err.message));
    } finally {
      setSaving(false);
    }
  };

  // Prepare & Open WhatsApp Review Modal
  const handleOpenWhatsAppModal = () => {
    const phone = formData.customerPhone || '';
    const shopName = currentCompany?.name || 'हमारी दुकान';
    const cName = formData.customerName || 'सम्मानित ग्राहक';

    let itemLines = '';
    formData.items.forEach((it, i) => {
      itemLines += `${i + 1}️⃣ *${it.name}* (${it.quantity} ${it.unit || 'Pcs'}) @ ₹${it.rate} = ₹${it.total}\n`;
    });

    const brand = getCompanyBrandInfo(currentCompany);
    const contactsBlock = formatCompanyContactsWhatsApp(currentCompany);
    const msg =
      `नमस्ते *${cName}* जी! 🙏\n\n` +
      `${brand.whatsappHeader || `🏢 *${shopName}*`} की ओर से आपके लिए तैयार कोटेशन विवरण:\n` +
      `📅 दिनांक: ${formData.date}\n` +
      (formData.validUntil ? `⏳ वैधता: ${formData.validUntil} तक\n` : '') +
      `🏷️ लागू रेट: रेट ${activeRateTier}\n\n` +
      `📦 *सामान सूची:*\n` +
      itemLines +
      `\n` +
      `💰 *कुल योग: ₹${Number(formData.totalAmount).toLocaleString('en-IN')}*\n\n` +
      (formData.notes ? `📝 *नियम व शर्तें:*\n${formData.notes}\n\n` : '') +
      (contactsBlock ? `${contactsBlock}\n\n` : '') +
      `ऑर्डर कन्फर्म करने हेतु कृपया इस संदेश का उत्तर दें या कॉल करें। धन्यवाद!`;

    setWhatsappPhone(phone);
    setWhatsappMessage(msg);
    setWhatsappFallbackNotice('');
    setShowWhatsAppModal(true);
  };

  // Send WhatsApp PDF/Message directly in Background via QR Session (Never silently open Chrome)
  const handleSendWhatsAppReview = async () => {
    const cleanDigits = whatsappPhone.replace(/\D/g, '');
    if (cleanDigits.length < 10) {
      alert('कृपया कम से कम 10 अंकों का WhatsApp मोबाइल नंबर दर्ज करें!');
      return;
    }
    setSendingWhatsApp(true);
    setWhatsappFallbackNotice('');
    try {
      const quotationPayload = {
        ...buildPublicQuotationPayload(),
        _id: id || undefined,
      };

      const res = whatsappAttachPdf
        ? await api.post('/api/whatsapp/send-quotation-pdf', {
            toMobile: cleanDigits,
            channel: 'billing',
            caption: whatsappMessage,
            quotation: quotationPayload,
            company: currentCompany,
            recipientName: quotationPayload.customerName
          })
        : await api.post('/api/whatsapp/send-direct', {
            toMobile: cleanDigits,
            messageText: whatsappMessage,
            channel: 'billing',
            recipientName: quotationPayload.customerName,
            messageType: 'quotation',
            documentNumber: formData.quotationNumber || ''
          });

      if (res?.success || res?.data?.success) {
        alert(
          whatsappAttachPdf
            ? `✅ कोटेशन कागज़-स्टाइल PDF (+91 ${cleanDigits.slice(-10)}) पर सफलतापूर्वक भेज दिया गया!`
            : `✅ WhatsApp कोटेशन संदेश (+91 ${cleanDigits.slice(-10)}) पर भेज दिया गया!`
        );
        setShowWhatsAppModal(false);
      } else {
        setWhatsappFallbackNotice(res?.message || res?.data?.message || 'WhatsApp भेजने में समस्या आई।');
      }
    } catch (err) {
      const errMsg = err?.response?.data?.message || err?.message || 'WhatsApp कनेक्शन उपलब्ध नहीं है।';
      setWhatsappFallbackNotice(errMsg);
    } finally {
      setSendingWhatsApp(false);
    }
  };

  if (loading) return <Loader />;

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6 pb-20">
      {/* Hidden File Inputs for AI Slip Scanner */}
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

      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl shadow-sm border border-slate-200">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/quotations')}
            className="p-2.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 transition"
          >
            <ArrowLeft size={18} />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-slate-900">
                {id ? '✏️ कोटेशन एडिट करें (Edit Quotation)' : '📝 नया कोटेशन बनाएं (Create Quotation)'}
              </h1>
              {formData.quotationNumber && (
                <span className="text-xs font-mono font-bold bg-blue-50 text-blue-700 px-2.5 py-1 rounded-full border border-blue-200">
                  #{formData.quotationNumber}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              ग्राहकों को पेशेवर कोटेशन/एस्टीमेट जारी करें, AI से पर्ची स्कैन करें या 1-क्लिक में रेट टियर बदलें।
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleStartNewBlankQuotation}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold border border-slate-200 transition cursor-pointer"
            title="नया खाली कोटेशन खोलें"
          >
            <Plus size={15} /> <span>नया / खाली करें</span>
          </button>
          {id && (
            <button
              type="button"
              onClick={handleDeleteCurrentQuotation}
              disabled={saving}
              className="flex items-center gap-1.5 px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition cursor-pointer"
              title="इस कोटेशन को हमेशा के लिए हटाएं"
            >
              <Trash2 size={15} /> <span>हटाएं</span>
            </button>
          )}
          {id && quotationStatus !== 'converted' && (
            <button
              type="button"
              onClick={handleConvertCurrentToBill}
              disabled={saving}
              className="flex items-center gap-1.5 px-3 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold shadow-sm transition active:scale-95 cursor-pointer"
            >
              <FileText size={15} /> <span>🧾 बिल बनाएं</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('/voice-assistant?mode=quotation')}
            className="flex items-center gap-1.5 px-3 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm transition active:scale-95 cursor-pointer"
            title="एक ही AI वॉइस पेज पर बोलकर कोटेशन / बिल / खाता बनाएं"
          >
            <Mic size={15} className="text-amber-300" /> <span>🎙️ बोलकर बनाएं</span>
          </button>
          <button
            type="button"
            onClick={() => openKagajQuotationPrint(buildPublicQuotationPayload(), currentCompany)}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold shadow-sm transition active:scale-95 cursor-pointer"
            title="कागज़ स्टाइल बिल जैसा प्रिंट देखें"
          >
            <Printer size={15} /> <span>प्रिंट (कागज़)</span>
          </button>
          <button
            type="button"
            onClick={() => downloadKagajQuotationPdf(api, buildPublicQuotationPayload(), currentCompany)}
            className="flex items-center gap-1.5 px-3 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold shadow-sm transition active:scale-95 cursor-pointer"
            title="PDF डाउनलोड करें"
          >
            <Download size={15} /> <span>PDF</span>
          </button>
          <button
            type="button"
            onClick={handleOpenWhatsAppModal}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-sm transition active:scale-95 cursor-pointer"
          >
            <MessageCircle size={15} /> <span>WhatsApp PDF</span>
          </button>
          <button
            type="button"
            onClick={(e) => handleSubmit(e, false)}
            disabled={saving}
            className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-sm transition active:scale-95 cursor-pointer"
          >
            <Save size={15} /> <span>{saving ? 'सेव हो रहा है...' : (id ? 'अपडेट / सेव करें' : 'कोटेशन सेव करें')}</span>
          </button>
        </div>
      </div>

      {/* Resume Draft / Auto-Save Active Strip */}
      {!id && (resumedDraftInfo || formData.items.length > 0 || Object.keys(selectedCatalogQtyMap).length > 0) && (
        <div className="bg-emerald-50 border border-emerald-300 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-emerald-950 font-bold">
            <span>📌</span>
            <span>
              {resumedDraftInfo
                ? `अधूरा कोटेशन ऑटो-सेव से वापस लोड हो गया (${formData.items.length} आइटम्स बिल में, ${Object.keys(selectedCatalogQtyMap).length} टिक किए गए) — काम जारी रखें!`
                : `ऑटो-सेव चालू है (${formData.items.length} आइटम्स, ${Object.keys(selectedCatalogQtyMap).length} टिक किए गए) — पेज बदलने पर भी डेटा सुरक्षित रहेगा।`}
            </span>
          </div>
          <button
            type="button"
            onClick={handleStartNewBlankQuotation}
            className="px-3 py-1 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 rounded-lg font-extrabold cursor-pointer"
          >
            🆕 नया खाली शुरू करें
          </button>
        </div>
      )}

      {/* 🤖 Inbuilt AI Slip Scanner Banner */}
      <div className="bg-gradient-to-r from-violet-600 via-indigo-600 to-purple-700 text-white p-5 rounded-3xl shadow-md space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center shrink-0">
              <Sparkles size={22} className="text-amber-300" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-extrabold flex items-center gap-2">
                <span>🤖 इनबिल्ट AI पर्ची स्कैनर (Handwritten Bill / Slip Scanner)</span>
                <span className="text-[10px] bg-amber-400 text-slate-900 font-black px-2 py-0.5 rounded-full uppercase tracking-wider">
                  Auto-Quotation
                </span>
              </h3>
              <p className="text-xs text-purple-100 mt-0.5 max-w-2xl leading-relaxed">
                कागज़ की पर्ची, हाथ से लिखा कच्चा बिल या पुरानी कोटेशन की फोटो खींचें — AI पर्ची के सभी सामान पढ़कर दुकान की इन्वेंट्री से रेट (रेट A) स्वतः कोटेशन में जोड़ देगा!
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={ocrLoading}
              onClick={() => cameraInputRef.current?.click()}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white text-indigo-900 hover:bg-purple-50 rounded-xl text-xs font-extrabold shadow transition active:scale-95 cursor-pointer"
            >
              <Camera size={15} className="text-indigo-600" /> <span>📸 कैमरा फोटो</span>
            </button>
            <button
              type="button"
              disabled={ocrLoading}
              onClick={() => galleryInputRef.current?.click()}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white/20 hover:bg-white/30 text-white border border-white/40 rounded-xl text-xs font-extrabold shadow-sm transition active:scale-95 cursor-pointer"
              title="एक साथ 1, 2 या कई पेज की फोटो चुनें"
            >
              <Upload size={15} /> <span>🖼️ गैलरी (1 या कई पेज)</span>
            </button>
          </div>
        </div>

        {/* Dynamic Category & Brand Side-by-Side + Multi-Page Append vs Replace Row inside Scanner */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-white/15 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-purple-100">📂 श्रेणी:</span>
            <select
              value={selectedCategory}
              onChange={(e) => handleSelectCatalogCategory(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-white text-slate-900 font-extrabold text-xs outline-none cursor-pointer shadow-xs"
            >
              <option value="">-- सभी श्रेणियां ({scopedFacets.totalForCategories}) --</option>
              {scopedFacets.categories.map(c => (
                <option key={c.name} value={c.name}>{c.name} ({c.count})</option>
              ))}
              {scopedFacets.emptyCategoryCount > 0 && (
                <option value="__EMPTY__">बिना Category ({scopedFacets.emptyCategoryCount})</option>
              )}
            </select>

            <span className="font-bold text-purple-100">🏷️ ब्रांड:</span>
            <select
              value={selectedBrand}
              onChange={(e) => handleSelectCatalogBrand(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-white text-slate-900 font-extrabold text-xs outline-none cursor-pointer shadow-xs"
            >
              <option value="">-- सभी ब्रांड्स ({scopedFacets.totalForBrands}) --</option>
              {scopedFacets.brands.map(b => (
                <option key={b.name} value={b.name}>{b.name} ({b.count})</option>
              ))}
              {scopedFacets.emptyBrandCount > 0 && (
                <option value="__EMPTY__">बिना Brand ({scopedFacets.emptyBrandCount})</option>
              )}
            </select>
          </div>

          <div className="inline-flex p-0.5 bg-black/25 rounded-xl border border-white/15 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setOcrReplaceMode(false)}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                !ocrReplaceMode ? 'bg-white text-indigo-900 shadow-xs font-black' : 'text-purple-100 hover:text-white'
              }`}
            >
              ➕ लिस्ट में जोड़ें (पेज 2+)
            </button>
            <button
              type="button"
              onClick={() => setOcrReplaceMode(true)}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                ocrReplaceMode ? 'bg-amber-400 text-slate-950 shadow-xs font-black' : 'text-purple-100 hover:text-white'
              }`}
            >
              🔄 पुरानी हटाकर नया स्कैन
            </button>
          </div>
        </div>

        {(ocrLoading || ocrStatus) && (
          <div className="bg-black/30 backdrop-blur-md p-3 rounded-2xl border border-white/20 flex items-center gap-3">
            {ocrLoading && <RefreshCw size={18} className="animate-spin text-amber-300 shrink-0" />}
            <p className="text-xs font-bold text-amber-100">{ocrStatus || 'AI पर्ची पढ़ रहा है...'}</p>
          </div>
        )}
      </div>

      {/* Customer & Quotation Metadata Section */}
      <div className="bg-white p-5 rounded-3xl shadow-sm border border-slate-200 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
              👤
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">ग्राहक व कोटेशन विवरण</h3>
              <p className="text-[11px] text-slate-500">मौजूदा पार्टी चुनें या नए ग्राहक का नाम सीधे टाइप करें।</p>
            </div>
          </div>

          {/* Toggle Existing vs New Customer */}
          <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setCustomerMode('existing')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
                customerMode === 'existing'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building size={13} /> <span>मौजूदा पार्टी चुनें</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCustomerMode('new');
                setFormData(prev => ({ ...prev, partyId: '' }));
              }}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
                customerMode === 'new'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserPlus size={13} /> <span>✍️ नया ग्राहक (Inline New)</span>
            </button>
          </div>
        </div>

        {/* Customer Input Row: Always Editable Name + Quick Party Dropdown */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              मौजूदा पार्टी से भरें (वैकल्पिक)
            </label>
            <select
              value={formData.partyId || ''}
              onChange={(e) => {
                if (e.target.value) {
                  setCustomerMode('existing');
                  handlePartySelect(e.target.value);
                } else {
                  setCustomerMode('new');
                  setFormData(prev => ({ ...prev, partyId: '' }));
                }
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-blue-500 outline-none bg-white text-slate-800"
            >
              <option value="">-- नई पार्टी / बिना नाम --</option>
              {parties.map(p => (
                <option key={p._id} value={p._id}>
                  {p.name} {p.mobileNumber ? `(${p.mobileNumber})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              ग्राहक का नाम <span className="text-[10px] font-semibold text-slate-400">(वैकल्पिक - खाली छोड़ सकते हैं)</span>
            </label>
            <input
              type="text"
              placeholder="नाम लिखें या खाली छोड़ें (अनाम ग्राहक)"
              value={formData.customerName}
              onChange={(e) => setFormData(prev => ({ ...prev, customerName: e.target.value }))}
              className="w-full px-3 py-2 border border-blue-300 rounded-xl text-xs font-bold focus:ring-2 focus:ring-blue-500 outline-none bg-blue-50/30 text-slate-800"
            />
            {!formData.partyId && formData.customerName.trim() && (
              <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-600">
                <input
                  type="checkbox"
                  id="savePartyCheck"
                  checked={saveNewPartyToList}
                  onChange={(e) => setSaveNewPartyToList(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <label htmlFor="savePartyCheck" className="cursor-pointer">
                  💾 पार्टी लेजर में भी स्वतः जोड़ें
                </label>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              मोबाइल नंबर (WhatsApp हेतु)
            </label>
            <input
              type="text"
              placeholder="उदा. 9876543210"
              value={formData.customerPhone}
              onChange={(e) => setFormData(prev => ({ ...prev, customerPhone: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-medium focus:ring-2 focus:ring-blue-500 outline-none bg-white text-slate-800"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              ग्राहक का पता / शहर
            </label>
            <input
              type="text"
              placeholder="उदा. मेन रोड, रायपुर"
              value={formData.customerAddress}
              onChange={(e) => setFormData(prev => ({ ...prev, customerAddress: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-medium focus:ring-2 focus:ring-blue-500 outline-none bg-white text-slate-800"
            />
          </div>
        </div>

        {/* Dates Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-3 border-t border-slate-100">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              कोटेशन दिनांक
            </label>
            <input
              type="date"
              value={formData.date}
              onChange={(e) => setFormData(prev => ({ ...prev, date: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-medium focus:ring-2 focus:ring-blue-500 outline-none bg-white text-slate-800"
            />
          </div>

          <div className="sm:col-span-2">
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-bold text-slate-700">
                कोटेशन वैधता (Valid Until)
              </label>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-slate-400 font-bold">त्वरित चुनें:</span>
                {[
                  { days: 7, label: '7 दिन' },
                  { days: 15, label: '15 दिन' },
                  { days: 30, label: '30 दिन' }
                ].map(p => (
                  <button
                    key={p.days}
                    type="button"
                    onClick={() => handleSetValidityPreset(p.days)}
                    className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 hover:bg-blue-100 text-slate-700 hover:text-blue-700 border border-slate-200 transition cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <input
              type="date"
              value={formData.validUntil}
              onChange={(e) => setFormData(prev => ({ ...prev, validUntil: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-medium focus:ring-2 focus:ring-blue-500 outline-none bg-white text-slate-800"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              📅 संभावित खरीद दिनांक (Expected Purchase)
            </label>
            <input
              type="date"
              value={formData.expectedPurchaseDate || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, expectedPurchaseDate: e.target.value }))}
              className="w-full px-3 py-2 border border-blue-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-blue-500 outline-none bg-white text-slate-800"
              placeholder="कब सामान लेने की संभावना है"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              ⏰ अगला फॉलो-अप कॉल (Follow-up Call)
            </label>
            <input
              type="date"
              value={formData.followUpDate || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, followUpDate: e.target.value }))}
              className="w-full px-3 py-2 border border-amber-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-amber-500 outline-none bg-white text-slate-800"
              placeholder="कब फोन करना है"
            />
          </div>
        </div>
      </div>

      {/* ⚡ 1-Click Global Rate Tier Switcher Toolbar */}
      <div className="bg-gradient-to-r from-amber-50 via-slate-50 to-orange-50 p-4 rounded-3xl border border-amber-200/80 shadow-xs space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center font-bold text-sm shadow-xs">
              ⚡
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <span>1-क्लिक रेट टियर चयन (1-Click Rate Tier Switcher)</span>
                <span className="text-[10px] bg-amber-200 text-amber-900 font-bold px-2 py-0.2 rounded-full border border-amber-300">
                  सभी सामान पर लागू
                </span>
              </h4>
              <p className="text-[11px] text-slate-500">
                एक क्लिक में पूरे कोटेशन को रिटेल (रेट A), होलसेल (रेट B), या स्पेशल/डीलर (रेट C) में बदलें।
              </p>
            </div>
          </div>

          {/* Rate Tier Buttons */}
          <div className="inline-flex p-1 bg-white rounded-2xl border border-amber-300 shadow-inner self-start sm:self-auto">
            <button
              type="button"
              onClick={() => handleGlobalRateTierSwitch('A')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer flex items-center gap-1.5 ${
                activeRateTier === 'A'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>🏷️ रेट A (रिटेल)</span>
              {activeRateTier === 'A' && <Check size={14} />}
            </button>
            <button
              type="button"
              onClick={() => handleGlobalRateTierSwitch('B')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer flex items-center gap-1.5 ${
                activeRateTier === 'B'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>📦 रेट B (होलसेल)</span>
              {activeRateTier === 'B' && <Check size={14} />}
            </button>
            <button
              type="button"
              onClick={() => handleGlobalRateTierSwitch('C')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer flex items-center gap-1.5 ${
                activeRateTier === 'C'
                  ? 'bg-purple-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>🌟 रेट C (स्पेशल/डीलर)</span>
              {activeRateTier === 'C' && <Check size={14} />}
            </button>
            <button
              type="button"
              onClick={() => setWholesaleB2bMode(prev => !prev)}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer flex items-center gap-1.5 border ${
                wholesaleB2bMode
                  ? 'bg-indigo-700 text-white border-indigo-700 shadow-xs'
                  : 'bg-indigo-50 text-indigo-900 border-indigo-200 hover:bg-indigo-100'
              }`}
              title="MRP व हमारा Cost (गोपनीय) देखकर सिर्फ % डालकर B2B होलसेल रेट बनाएं — Cost कभी PDF में नहीं जाएगा"
            >
              <span>🏭 B2B होलसेल (Cost + %)</span>
              {wholesaleB2bMode && <Check size={14} />}
            </button>
          </div>
        </div>

        {/* 🏭 Wholesale B2B Quick Margin / MRP-Less Bar */}
        {wholesaleB2bMode && (
          <div className="pt-2.5 border-t border-amber-200/80 flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-black text-indigo-950 bg-indigo-100 px-2.5 py-1 rounded-lg border border-indigo-200">
                🔒 हमारा कॉस्ट केवल आपके लिए (PDF/WhatsApp में नहीं जाएगा)
              </span>
              <div className="inline-flex bg-white p-0.5 rounded-xl border border-indigo-200">
                <button
                  type="button"
                  onClick={() => setWholesaleBasis('cost_plus')}
                  className={`px-2.5 py-1 rounded-lg font-extrabold cursor-pointer ${
                    wholesaleBasis === 'cost_plus' ? 'bg-indigo-600 text-white' : 'text-slate-600'
                  }`}
                >
                  ➕ कॉस्ट + % मुनाफ़ा
                </button>
                <button
                  type="button"
                  onClick={() => setWholesaleBasis('mrp_less')}
                  className={`px-2.5 py-1 rounded-lg font-extrabold cursor-pointer ${
                    wholesaleBasis === 'mrp_less' ? 'bg-indigo-600 text-white' : 'text-slate-600'
                  }`}
                >
                  ➖ MRP से % कम (Less %)
                </button>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-slate-700">
                {wholesaleBasis === 'mrp_less' ? 'MRP पर Less %:' : 'कॉस्ट पर + %:'}
              </span>
              <input
                type="number"
                step="any"
                value={globalWholesalePct}
                onChange={(e) => {
                  const val = e.target.value;
                  setGlobalWholesalePct(val);
                  if (val !== '' && formData.items.length > 0) {
                    handleApplyGlobalWholesalePct(val, wholesaleBasis);
                  }
                }}
                placeholder={wholesaleBasis === 'mrp_less' ? 'उदा. 35' : 'उदा. 8'}
                className="w-20 px-2.5 py-1.5 border border-indigo-300 bg-white rounded-xl text-xs font-black text-center text-slate-900"
              />
              <button
                type="button"
                onClick={() => handleApplyGlobalWholesalePct(globalWholesalePct, wholesaleBasis)}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-black text-xs cursor-pointer shadow-xs"
              >
                सभी पर % लागू करें
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 🔍 Category, Brand & Product Picker Section */}
      <div className="bg-white p-5 rounded-3xl shadow-sm border border-slate-200 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold">
              📦
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">इन्वेंट्री से सामान जोड़ें (Add Items)</h3>
              <p className="text-[11px] text-slate-500">
                कैटेगरी या ब्रांड चुनकर आसानी से 10-10 सामान सेलेक्ट करें, या नाम से सर्च करें।
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleAddCustomItem}
            className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold transition cursor-pointer self-start sm:self-auto"
          >
            <Plus size={14} /> <span>+ कस्टम / अनाम सामान लिखें</span>
          </button>
        </div>

        {/* Quick 1-Click Category Buttons WITH exact item counts */}
        {(scopedFacets.categories.length > 0 || scopedFacets.emptyCategoryCount > 0) && (
          <div className="space-y-1.5">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
              ⚡ 1. त्वरित श्रेणी बटन {selectedBrand ? `(${selectedBrand} ब्रांड की श्रेणियां)` : ''} — ({scopedFacets.categories.length}):
            </span>
            <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              <button
                type="button"
                onClick={() => { setSelectedCategory(''); setSelectedGroup(''); }}
                className={`px-3 py-1 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer flex items-center gap-1 ${
                  !selectedCategory ? 'bg-indigo-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>{selectedBrand ? `${selectedBrand} के सभी` : 'सभी श्रेणियां'}</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${!selectedCategory ? 'bg-indigo-800 text-white' : 'bg-slate-200 text-slate-700'}`}>
                  {scopedFacets.totalForCategories}
                </span>
              </button>
              {scopedFacets.categories.map((cat) => (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => handleSelectCatalogCategory(cat.name)}
                  className={`px-3 py-1 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer flex items-center gap-1 ${
                    selectedCategory === cat.name ? 'bg-indigo-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-indigo-50 hover:text-indigo-700'
                  }`}
                >
                  <span>📁 {cat.name}</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${selectedCategory === cat.name ? 'bg-indigo-800 text-white' : 'bg-slate-200 text-slate-700'}`}>
                    {cat.count}
                  </span>
                </button>
              ))}
              {scopedFacets.emptyCategoryCount > 0 && (
                <button
                  type="button"
                  onClick={() => handleSelectCatalogCategory('__EMPTY__')}
                  className={`px-3 py-1 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                    selectedCategory === '__EMPTY__' ? 'bg-amber-600 text-white' : 'bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  ⚠️ बिना Category ({scopedFacets.emptyCategoryCount})
                </button>
              )}
            </div>
          </div>
        )}

        {/* Quick 2. Group / Sub-Category Buttons WITH counts */}
        {(scopedFacets.groups.length > 0 || scopedFacets.emptyGroupCount > 0) && (
          <div className="space-y-1">
            <span className="text-[11px] font-bold text-indigo-700 uppercase tracking-wider block">
              📂 2. त्वरित ग्रुप / सब-कैटेगरी ({scopedFacets.groups.length}):
            </span>
            <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              <button
                type="button"
                onClick={() => setSelectedGroup('')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition cursor-pointer ${
                  !selectedGroup ? 'bg-indigo-600 text-white shadow-xs' : 'bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                }`}
              >
                सभी ग्रुप ({scopedFacets.totalForGroups})
              </button>
              {scopedFacets.groups.map((g) => (
                <button
                  key={g.name}
                  type="button"
                  onClick={() => setSelectedGroup(g.name)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition cursor-pointer flex items-center gap-1 border ${
                    selectedGroup === g.name ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs' : 'bg-indigo-50/70 text-indigo-900 border-indigo-200 hover:bg-indigo-100'
                  }`}
                >
                  <span>{g.name}</span>
                  <span className={`px-1.5 rounded-full text-[10px] ${selectedGroup === g.name ? 'bg-indigo-800 text-white' : 'bg-indigo-200/80 text-indigo-950'}`}>
                    {g.count}
                  </span>
                </button>
              ))}
              {scopedFacets.emptyGroupCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedGroup('__EMPTY__')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition cursor-pointer ${
                    selectedGroup === '__EMPTY__' ? 'bg-amber-600 text-white' : 'bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  ⚠️ बिना Group ({scopedFacets.emptyGroupCount})
                </button>
              )}
            </div>
          </div>
        )}

        {/* Quick 3. Brand Buttons WITH exact item counts */}
        {(scopedFacets.brands.length > 0 || scopedFacets.emptyBrandCount > 0) && (
          <div className="space-y-1">
            <span className="text-[11px] font-bold text-amber-700 uppercase tracking-wider block">
              🏷️ 3. त्वरित ब्रांड बटन {selectedCategory ? `(${selectedCategory} में उपलब्ध)` : ''} ({scopedFacets.brands.length}):
            </span>
            <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              <button
                type="button"
                onClick={() => handleSelectCatalogBrand('')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition cursor-pointer ${
                  !selectedBrand ? 'bg-amber-600 text-white shadow-xs' : 'bg-amber-50 text-amber-900 hover:bg-amber-100'
                }`}
              >
                सभी ब्रांड्स ({scopedFacets.totalForBrands})
              </button>
              {scopedFacets.brands.map((b) => (
                <button
                  key={b.name}
                  type="button"
                  onClick={() => handleSelectCatalogBrand(b.name)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition cursor-pointer border flex items-center gap-1 ${
                    selectedBrand === b.name ? 'bg-amber-600 text-white border-amber-600 shadow-xs' : 'bg-amber-50/70 text-amber-900 border-amber-200/70 hover:bg-amber-100'
                  }`}
                >
                  <span>🏷️ {b.name}</span>
                  <span className={`px-1.5 rounded-full text-[10px] ${selectedBrand === b.name ? 'bg-amber-800 text-white' : 'bg-amber-200/80 text-amber-950'}`}>
                    {b.count}
                  </span>
                </button>
              ))}
              {scopedFacets.emptyBrandCount > 0 && (
                <button
                  type="button"
                  onClick={() => handleSelectCatalogBrand('__EMPTY__')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition cursor-pointer ${
                    selectedBrand === '__EMPTY__' ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  ⚠️ बिना Brand ({scopedFacets.emptyBrandCount})
                </button>
              )}
            </div>
          </div>
        )}

        {/* Filter Dropdowns + Smart Search + Dedicated SKU Search Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {/* 1. Category Filter */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
              <Layers size={13} className="text-indigo-600" />
              <span>1. श्रेणी (Category)</span>
            </label>
            <select
              value={selectedCategory}
              onChange={(e) => handleSelectCatalogCategory(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold focus:ring-2 focus:ring-indigo-500 outline-none bg-slate-50/50 text-slate-800"
            >
              <option value="">-- सभी श्रेणियां ({scopedFacets.totalForCategories}) --</option>
              {scopedFacets.categories.map(cat => (
                <option key={cat.name} value={cat.name}>{cat.name} ({cat.count})</option>
              ))}
              {scopedFacets.emptyCategoryCount > 0 && (
                <option value="__EMPTY__">बिना Category ({scopedFacets.emptyCategoryCount})</option>
              )}
            </select>
          </div>

          {/* 2. Group / Sub-Category Filter */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
              <Filter size={13} className="text-indigo-600" />
              <span>2. ग्रुप (Group / Sub-Cat)</span>
            </label>
            <select
              value={selectedGroup}
              onChange={(e) => setSelectedGroup(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold focus:ring-2 focus:ring-indigo-500 outline-none bg-slate-50/50 text-slate-800"
            >
              <option value="">-- सभी ग्रुप ({scopedFacets.totalForGroups}) --</option>
              {scopedFacets.groups.map(grp => (
                <option key={grp.name} value={grp.name}>{grp.name} ({grp.count})</option>
              ))}
              {scopedFacets.emptyGroupCount > 0 && (
                <option value="__EMPTY__">बिना Group ({scopedFacets.emptyGroupCount})</option>
              )}
            </select>
          </div>

          {/* 3. Brand Filter */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
              <Tag size={13} className="text-indigo-600" />
              <span>3. ब्रांड (Brand)</span>
            </label>
            <select
              value={selectedBrand}
              onChange={(e) => handleSelectCatalogBrand(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold focus:ring-2 focus:ring-indigo-500 outline-none bg-slate-50/50 text-slate-800"
            >
              <option value="">-- सभी ब्रांड्स ({scopedFacets.totalForBrands}) --</option>
              {scopedFacets.brands.map(b => (
                <option key={b.name} value={b.name}>{b.name} ({b.count})</option>
              ))}
              {scopedFacets.emptyBrandCount > 0 && (
                <option value="__EMPTY__">बिना Brand ({scopedFacets.emptyBrandCount})</option>
              )}
            </select>
          </div>

          {/* 4. Smart Search Box */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
              <Search size={13} className="text-indigo-600" />
              <span>4. स्मार्ट नाम सर्च</span>
            </label>
            <div className="relative">
              <input
                type="text"
                placeholder="नाम/साइज (उदा. 'upvc pipe' या 'pipe upvc')..."
                value={productSearchTerm}
                onChange={(e) => {
                  setProductSearchTerm(e.target.value);
                  setCatalogCursorIdx(0);
                  setShowProductSuggestions(true);
                }}
                onKeyDown={(e) => {
                  if (!filteredProducts.length) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    const next = (catalogCursorIdx + 1) % filteredProducts.length;
                    setCatalogCursorIdx(next);
                    catalogCardRefs.current[next]?.scrollIntoView({ block: 'nearest' });
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    const prev = (catalogCursorIdx - 1 + filteredProducts.length) % filteredProducts.length;
                    setCatalogCursorIdx(prev);
                    catalogCardRefs.current[prev]?.scrollIntoView({ block: 'nearest' });
                  } else if (e.key === 'Enter') {
                    const picked = filteredProducts[catalogCursorIdx] || filteredProducts[0];
                    if (picked) {
                      e.preventDefault();
                      handleAddProduct(picked);
                    }
                  }
                }}
                onFocus={() => setShowProductSuggestions(true)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-indigo-500 outline-none bg-white text-slate-800 pr-8"
              />
              {productSearchTerm && (
                <button
                  type="button"
                  onClick={() => setProductSearchTerm('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* 5. SKU / Barcode Box */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
              <Tag size={13} className="text-indigo-600" />
              <span>5. SKU / बारकोड</span>
            </label>
            <div className="relative">
              <input
                type="text"
                placeholder="SKU नंबर डालें..."
                value={skuSearchTerm}
                onChange={(e) => setSkuSearchTerm(e.target.value)}
                className="w-full px-3 py-2 border border-indigo-200 bg-indigo-50/30 rounded-xl text-xs font-mono font-semibold focus:ring-2 focus:ring-indigo-500 outline-none text-slate-800 pr-8"
              />
              {skuSearchTerm && (
                <button
                  type="button"
                  onClick={() => setSkuSearchTerm('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Filtered Product Selection Cards with Multi-Select Checkboxes + Bulk Add Bar */}
        <div>
          <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-600">
              उपलब्ध सामान {selectedCategory && `[${selectedCategory}]`} {selectedGroup && `[${selectedGroup}]`} {selectedBrand && `[${selectedBrand}]`} ({filteredProducts.length}{allMatchingProducts.length > filteredProducts.length ? ` / ${allMatchingProducts.length}` : ''}):
            </span>
            <div className="flex items-center gap-2 flex-wrap">
              {filteredProducts.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAllVisibleCatalog}
                  className="text-[11px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 rounded-lg border border-emerald-200 cursor-pointer"
                >
                  ☑️ दिख रहे सभी चुनें ({filteredProducts.length})
                </button>
              )}
              {Object.keys(selectedCatalogQtyMap).length > 0 && (
                <button
                  type="button"
                  onClick={handleAddSelectedBulkToQuotation}
                  className="text-xs font-black text-white bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 px-3.5 py-1 rounded-lg shadow-sm cursor-pointer"
                >
                  📥 चुने गए ({Object.keys(selectedCatalogQtyMap).length}) सामान कोटेशन में जोड़ें
                </button>
              )}
              {Object.keys(selectedCatalogQtyMap).length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedCatalogQtyMap({})}
                  className="text-[11px] font-bold text-slate-500 hover:text-rose-600 cursor-pointer"
                >
                  टिक हटाएं
                </button>
              )}
              {allMatchingProducts.length > filteredProducts.length && (
                <button
                  type="button"
                  onClick={() => setShowAllCatalog(true)}
                  className="text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-0.5 rounded-lg border border-indigo-200 cursor-pointer"
                >
                  सभी {allMatchingProducts.length} दिखाएं
                </button>
              )}
              {showAllCatalog && allMatchingProducts.length > 500 && (
                <button
                  type="button"
                  onClick={() => setShowAllCatalog(false)}
                  className="text-[11px] font-bold text-slate-600 hover:underline cursor-pointer"
                >
                  कम दिखाएं (500)
                </button>
              )}
              <button
                type="button"
                onClick={() => setCatalogViewMode((prev) => (prev === 'list' ? 'grid' : 'list'))}
                className="text-[11px] font-bold text-slate-700 bg-white hover:bg-slate-100 px-2.5 py-0.5 rounded-lg border border-slate-300 cursor-pointer"
              >
                {catalogViewMode === 'list' ? '⊞ कार्ड व्यू' : '📋 लंबी लिस्ट व्यू'}
              </button>
              <button
                type="button"
                onClick={() => setExpandCatalogList((prev) => !prev)}
                className="text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-0.5 rounded-lg border border-indigo-200 cursor-pointer"
              >
                {expandCatalogList ? '🔼 छोटा बॉक्स करें' : '🔽 पूरा पेज खोलें (बड़ा)'}
              </button>
              {(selectedCategory || selectedGroup || selectedBrand || productSearchTerm || skuSearchTerm) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('');
                    setSelectedGroup('');
                    setSelectedBrand('');
                    setProductSearchTerm('');
                    setSkuSearchTerm('');
                  }}
                  className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                >
                  फ़िल्टर साफ़ करें (Clear)
                </button>
              )}
            </div>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="p-4 bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-center text-xs text-slate-500">
              कोई सामान नहीं मिला। आप ऊपर <button type="button" onClick={handleAddCustomItem} className="text-blue-600 font-bold underline">कस्टम सामान जोड़ें</button> दबाकर नया सामान लिख सकते हैं।
            </div>
          ) : catalogViewMode === 'list' ? (
            <div className={`${expandCatalogList ? 'max-h-none' : 'max-h-[540px]'} overflow-y-auto border border-slate-200 rounded-2xl bg-white divide-y divide-slate-100`}>
              {filteredProducts.map((p, idx) => {
                const pid = String(p._id || p.id || '');
                const rA = Number(p.sellingPrice || 0);
                const rB = Number(p.wholesalePrice || Math.round(rA * 0.95));
                const rC = Number(p.dealerPrice || p.p3Rate || Math.round(rA * 0.90));
                const currentTierRate = activeRateTier === 'B' ? rB : activeRateTier === 'C' ? rC : rA;
                const isTicked = selectedCatalogQtyMap[pid] !== undefined;
                const isCursorActive = Boolean(productSearchTerm || skuSearchTerm) && idx === catalogCursorIdx;
                const existingQtyInBill = formData.items
                  .filter((it) => String(it.productId || '') === pid)
                  .reduce((s, it) => s + Number(it.quantity || 0), 0);
                const familyLabel = getProductFamilyGroupLabel(p);
                const prevFamily = idx > 0 ? getProductFamilyGroupLabel(filteredProducts[idx - 1]) : null;
                const showFamilyDivider = familyLabel && familyLabel !== prevFamily;

                return (
                  <React.Fragment key={pid}>
                    {showFamilyDivider && (
                      <div className="px-3 py-1 bg-slate-100/90 text-[10px] font-black text-indigo-900 uppercase tracking-wide flex items-center gap-1.5 sticky top-0 z-10 border-y border-slate-200">
                        <span>📂 {familyLabel}</span>
                      </div>
                    )}
                    <div
                      ref={(el) => { catalogCardRefs.current[idx] = el; }}
                      onMouseEnter={() => setCatalogCursorIdx(idx)}
                      onClick={() => toggleCatalogTick(p)}
                      className={`px-3 py-2 flex items-center justify-between gap-2.5 cursor-pointer transition ${
                        isCursorActive
                          ? 'bg-indigo-100/80 border-l-4 border-l-indigo-600'
                          : isTicked
                          ? 'bg-emerald-50/90 border-l-4 border-l-emerald-500'
                          : (productSearchTerm || skuSearchTerm)
                          ? 'bg-amber-50/35 hover:bg-indigo-50/60'
                          : 'bg-white hover:bg-indigo-50/50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={isTicked}
                          onChange={() => {}}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleCatalogTick(p);
                          }}
                          className="w-4 h-4 rounded text-emerald-600 border-slate-300 shrink-0 cursor-pointer"
                        />
                        <div className="min-w-0 flex-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                          <p className="text-xs font-extrabold text-slate-900 truncate">
                            {renderHighlightedQuo(p.name, productSearchTerm)}
                          </p>
                          <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-500 shrink-0">
                            {p.category && <span className="bg-slate-100 px-1.5 py-0.2 rounded">{renderHighlightedQuo(p.category, productSearchTerm)}</span>}
                            {(p.subCategory || p.group) && <span className="bg-indigo-50 text-indigo-700 px-1.5 py-0.2 rounded">{renderHighlightedQuo(p.subCategory || p.group, productSearchTerm)}</span>}
                            {p.brand && <span className="bg-amber-50 text-amber-800 px-1.5 py-0.2 rounded">{renderHighlightedQuo(p.brand, productSearchTerm)}</span>}
                            {p.sku && <span className="font-mono bg-slate-100 px-1 rounded">SKU:{renderHighlightedQuo(p.sku, skuSearchTerm || productSearchTerm)}</span>}
                            <span>स्टॉक: <b>{p.currentStock ?? '-'}</b> {p.unit || 'Pcs'}</span>
                            {existingQtyInBill > 0 && (
                              <span className="bg-emerald-100 text-emerald-800 font-bold px-1.5 rounded">✓ बिल में: {existingQtyInBill}</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <span className="text-xs font-black text-emerald-700 min-w-[52px] text-right">₹{currentTierRate}</span>
                        {isTicked ? (
                          <input
                            type="number"
                            min="1"
                            step="any"
                            value={selectedCatalogQtyMap[pid]}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSelectedCatalogQtyMap((prev) => ({ ...prev, [pid]: val }));
                            }}
                            className="w-16 px-2 py-1 border border-emerald-400 bg-white rounded-lg text-center text-xs font-black text-slate-900"
                            title="मात्रा (Qty)"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleAddProduct(p)}
                            className="text-[11px] font-black bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white px-2.5 py-1 rounded-lg transition cursor-pointer"
                          >
                            + जोड़ें
                          </button>
                        )}
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          ) : (
            <div className={`grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 ${expandCatalogList ? 'max-h-none' : 'max-h-[540px]'} overflow-y-auto p-1 border border-slate-100 rounded-2xl bg-slate-50/50`}>
              {filteredProducts.map((p, idx) => {
                const pid = String(p._id || p.id || '');
                const rA = Number(p.sellingPrice || 0);
                const rB = Number(p.wholesalePrice || Math.round(rA * 0.95));
                const rC = Number(p.dealerPrice || p.p3Rate || Math.round(rA * 0.90));
                const currentTierRate = activeRateTier === 'B' ? rB : activeRateTier === 'C' ? rC : rA;
                const isTicked = selectedCatalogQtyMap[pid] !== undefined;
                const isCursorActive = Boolean(productSearchTerm || skuSearchTerm) && idx === catalogCursorIdx;
                const existingQtyInBill = formData.items
                  .filter((it) => String(it.productId || '') === pid)
                  .reduce((s, it) => s + Number(it.quantity || 0), 0);

                return (
                  <div
                    key={pid}
                    ref={(el) => { catalogCardRefs.current[idx] = el; }}
                    onMouseEnter={() => setCatalogCursorIdx(idx)}
                    onClick={() => toggleCatalogTick(p)}
                    className={`p-2.5 rounded-xl border transition flex items-center justify-between gap-2 cursor-pointer shadow-2xs group ${
                      isCursorActive
                        ? 'bg-indigo-100/80 border-indigo-600 ring-2 ring-indigo-500'
                        : isTicked
                        ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-300'
                        : (productSearchTerm || skuSearchTerm)
                        ? 'bg-amber-50/50 hover:bg-indigo-50/70 border-amber-300'
                        : 'bg-white hover:bg-indigo-50/60 border-slate-200/80 hover:border-indigo-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isTicked}
                      onChange={() => {}}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCatalogTick(p);
                      }}
                      className="w-4 h-4 rounded text-emerald-600 border-slate-300 shrink-0 cursor-pointer"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-extrabold text-slate-900 truncate group-hover:text-indigo-700">
                        {renderHighlightedQuo(p.name, productSearchTerm)}
                      </p>
                      <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-500 mt-0.5">
                        {p.category && <span className="bg-slate-100 px-1.5 py-0.2 rounded">{renderHighlightedQuo(p.category, productSearchTerm)}</span>}
                        {(p.subCategory || p.group) && <span className="bg-indigo-50 text-indigo-700 px-1.5 py-0.2 rounded">{renderHighlightedQuo(p.subCategory || p.group, productSearchTerm)}</span>}
                        {p.brand && <span className="bg-amber-50 text-amber-800 px-1.5 py-0.2 rounded">{renderHighlightedQuo(p.brand, productSearchTerm)}</span>}
                        {p.sku && <span className="font-mono bg-slate-100 px-1 rounded">SKU:{renderHighlightedQuo(p.sku, skuSearchTerm || productSearchTerm)}</span>}
                        <span>स्टॉक: <b>{p.currentStock ?? '-'}</b> {p.unit || 'Pcs'}</span>
                        {existingQtyInBill > 0 && (
                          <span className="bg-emerald-100 text-emerald-800 font-bold px-1.5 rounded">✓ बिल में: {existingQtyInBill}</span>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0 flex flex-col items-end gap-1" onClick={(e) => e.stopPropagation()}>
                      <p className="text-xs font-black text-emerald-700">₹{currentTierRate}</p>
                      {isTicked ? (
                        <input
                          type="number"
                          min="1"
                          step="any"
                          value={selectedCatalogQtyMap[pid]}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSelectedCatalogQtyMap((prev) => ({ ...prev, [pid]: val }));
                          }}
                          className="w-14 px-1.5 py-0.5 border border-emerald-400 bg-white rounded-lg text-center text-[11px] font-black text-slate-900"
                          title="मात्रा (Qty)"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleAddProduct(p)}
                          className="text-[10px] font-black bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white px-2 py-0.5 rounded-lg transition cursor-pointer"
                        >
                          + जोड़ें
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 📋 Quotation Items Table (Inline Editable) */}
      <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden space-y-4 p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <span>📋 कोटेशन सामान सूची (Quotation Items)</span>
              <span className="text-xs font-mono font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full">
                {formData.items.length} सामान
              </span>
            </h3>
            <p className="text-[11px] text-slate-500">
              सामान का नाम, मात्रा, रेट या टैक्स सीधे टेबल में एडिट करें। किसी भी समय सुरक्षित रूप से बदला जा सकता है।
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {formData.items.length > 0 && allCatalogBrands.length > 0 && (
              <div className="flex items-center gap-1.5 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-xl">
                <span className="text-[11px] font-black text-amber-900">🔄 ब्रांड बदलें / कॉपी:</span>
                <select
                  value={quoteBrandTarget}
                  onChange={(e) => setQuoteBrandTarget(e.target.value)}
                  className="px-2 py-1 rounded-lg border border-amber-300 bg-white text-[11px] font-bold text-slate-900"
                >
                  <option value="">-- ब्रांड चुनें --</option>
                  {allCatalogBrands.map(br => (
                    <option key={br} value={br}>{br}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!quoteBrandTarget}
                  onClick={() => handleGlobalBrandSwitch(quoteBrandTarget, { cloneAsNew: false })}
                  className="px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white text-[11px] font-black cursor-pointer"
                  title="मौजूदा कोटेशन के सामान, SKU व रेट चुने गए ब्रांड में बदलें"
                >
                  ⚡ रेट/SKU बदलें
                </button>
                <button
                  type="button"
                  disabled={!quoteBrandTarget}
                  onClick={() => handleGlobalBrandSwitch(quoteBrandTarget, { cloneAsNew: true })}
                  className="px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-[11px] font-black cursor-pointer"
                  title="पुराना कोटेशन सुरक्षित रखते हुए नए ब्रांड की अलग कॉपी बनाएं"
                >
                  📑 नई कॉपी बनाएं
                </button>
              </div>
            )}
            {formData.items.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`क्या आप कोटेशन के सभी ${formData.items.length} आइटम्स साफ़ करना चाहते हैं?`)) {
                    setFormData(prev => ({ ...prev, items: [] }));
                    setActiveRowPickerIdx(null);
                  }
                }}
                className="text-xs font-bold text-rose-600 hover:text-rose-800 flex items-center gap-1 bg-rose-50 hover:bg-rose-100 border border-rose-200 px-3 py-1.5 rounded-xl transition cursor-pointer"
              >
                <Trash2 size={14} /> <span>सभी हटाएं (Clear List)</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleAddCustomItem}
              className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-xl transition cursor-pointer"
            >
              <Plus size={14} /> <span>पंक्ति जोड़ें (Add Row)</span>
            </button>
          </div>
        </div>

        {formData.items.length === 0 ? (
          <div className="py-12 text-center text-slate-400 space-y-2">
            <Package size={40} className="mx-auto text-slate-300" />
            <p className="text-xs font-bold text-slate-600">कोटेशन में अभी कोई सामान नहीं है।</p>
            <p className="text-[11px] text-slate-400">
              ऊपर AI पर्ची स्कैनर का प्रयोग करें या इन्वेंट्री से सामान चुनें।
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[700px]">
              <thead>
                <tr className="bg-slate-50 border-y border-slate-200 text-[11px] font-extrabold text-slate-600 uppercase tracking-wider">
                  <th className="p-3 text-center w-10">#</th>
                  <th className="p-3">सामान का नाम (Item Description)</th>
                  <th className="p-3 w-28 text-center">मात्रा (Qty)</th>
                  <th className="p-3 w-24 text-center">इकाई (Unit)</th>
                  {wholesaleB2bMode && (
                    <>
                      <th className="p-3 w-24 text-center bg-indigo-50 text-indigo-900">MRP (₹)</th>
                      <th className="p-3 w-28 text-center bg-amber-50 text-amber-900" title="केवल आपके देखने हेतु — PDF में नहीं जाएगा">हमारा कॉस्ट 🔒</th>
                      <th className="p-3 w-24 text-center bg-indigo-50 text-indigo-900">{wholesaleBasis === 'mrp_less' ? 'Less %' : '+ % जोड़ें'}</th>
                    </>
                  )}
                  <th className="p-3 w-36 text-center">{wholesaleB2bMode ? 'पार्टी रेट (₹)' : 'रेट (Rate ₹)'}</th>
                  <th className="p-3 w-24 text-center">टैक्स (GST %)</th>
                  <th className="p-3 w-32 text-right">कुल राशि (₹)</th>
                  <th className="p-3 w-12 text-center">हटाएं</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {formData.items.map((item, index) => (
                  <tr key={item.id || index} className={`hover:bg-slate-50/80 transition ${item.isUnknown ? 'bg-amber-50/50' : ''}`}>
                    <td className="p-3 text-center font-bold text-slate-400">{index + 1}</td>
                    
                    {/* Item Name + Inline Inventory Picker & Multi-Brand Candidates */}
                    <td className="p-3 relative">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={item.name}
                          onFocus={() => setActiveRowPickerIdx(index)}
                          onChange={(e) => {
                            handleUpdateItemField(index, 'name', e.target.value);
                            setActiveRowPickerIdx(index);
                          }}
                          placeholder="सामान का नाम लिखें या स्टॉक से चुनें..."
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold focus:ring-2 focus:ring-blue-500 outline-none text-slate-900 bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => setActiveRowPickerIdx(activeRowPickerIdx === index ? null : index)}
                          className={`px-2 py-1.5 rounded-lg text-[10px] font-black border shrink-0 cursor-pointer transition flex items-center gap-1 ${
                            activeRowPickerIdx === index
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200'
                          }`}
                          title="अपने स्टॉक व ब्रांड्स में से मिलते-जुलते प्रोडक्ट व रेट चुनें"
                        >
                          <Search size={11} /> <span>चुनें</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap mt-1 text-[10px]">
                        {item.rawName && item.rawName !== item.name && (
                          <span className="bg-indigo-50 text-indigo-700 border border-indigo-200 px-1.5 py-0.5 rounded font-semibold">
                            📝 पर्ची: {item.rawName}
                          </span>
                        )}
                        {item.sku && <span className="font-mono bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded">SKU:{item.sku}</span>}
                        {item.category && <span className="bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded">{item.category}</span>}
                        {item.brand && <span className="bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded font-semibold">{item.brand}</span>}
                        {item.brandSwitchMissed && (
                          <span className="bg-rose-100 text-rose-700 px-1.5 py-0.2 rounded font-bold">⚠️ {item.brandSwitchMissed} मैच नहीं मिला</span>
                        )}
                        {item.isUnknown && (
                          <span className="bg-amber-200 text-amber-900 px-1.5 py-0.2 rounded-full font-bold flex items-center gap-0.5">
                            <AlertCircle size={10} /> ⚠️ स्टॉक से चुनें या रेट भरें
                          </span>
                        )}
                      </div>

                      {/* 1-Click Quick Brand / Similar Product Rate Pills */}
                      {(() => {
                        const rowCands = Array.isArray(item.candidates) && item.candidates.length > 0
                          ? item.candidates
                          : findHardwareCandidates(item.rawName || item.name, products, { preferredBrand: selectedBrand, limit: 5 });
                        if (!rowCands || rowCands.length === 0) return null;

                        return (
                          <div className="flex items-center gap-1 flex-wrap mt-1.5">
                            {rowCands.slice(0, 3).map(cand => {
                              const cRate = activeRateTier === 'B'
                                ? Number(cand.wholesalePrice || Math.round((cand.sellingPrice || 0) * 0.95))
                                : activeRateTier === 'C'
                                ? Number(cand.dealerPrice || cand.p3Rate || Math.round((cand.sellingPrice || 0) * 0.9))
                                : Number(cand.sellingPrice || 0);
                              const isCurrent = String(item.productId || '') === String(cand._id || cand.id);
                              return (
                                <button
                                  key={cand._id || cand.id || cand.name}
                                  type="button"
                                  onClick={() => handleAssignProductToRow(index, cand)}
                                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold border transition cursor-pointer ${
                                    isCurrent
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : 'bg-slate-50 hover:bg-indigo-50 text-slate-700 hover:text-indigo-800 border-slate-200'
                                  }`}
                                  title={`${cand.name} चुनें`}
                                >
                                  {cand.brand ? `[${cand.brand}] ` : ''}{cand.name.slice(0, 22)} • ₹{cRate}
                                </button>
                              );
                            })}
                          </div>
                        );
                      })()}

                      {/* Inline Searchable Inventory & Similar Products Picker Dropdown */}
                      {activeRowPickerIdx === index && (() => {
                        const qText = String(item.name || '').toLowerCase().trim();
                        const baseCands = findHardwareCandidates(item.rawName || item.name, products, {
                          preferredBrand: selectedBrand,
                          limit: 8
                        });
                        const typedMatches = qText
                          ? products.filter(p => {
                              const nm = String(p.name || '').toLowerCase();
                              const br = String(p.brand || '').toLowerCase();
                              const words = qText.split(/\s+/).filter(w => w.length >= 2);
                              return nm.includes(qText) || br.includes(qText) || (words.length > 0 && words.every(w => nm.includes(w) || br.includes(w)));
                            }).slice(0, 12)
                          : [];

                        // Deduplicate typedMatches + AI candidates
                        const seen = new Set();
                        const combined = [];
                        [...baseCands, ...typedMatches].forEach(p => {
                          const pid = String(p._id || p.id || p.name);
                          if (!seen.has(pid)) {
                            seen.add(pid);
                            combined.push(p);
                          }
                        });

                        return (
                          <div className="mt-2 p-2.5 bg-white border-2 border-indigo-400 rounded-2xl shadow-xl space-y-1.5 max-h-60 overflow-y-auto z-30 relative">
                            <div className="flex items-center justify-between text-[10px] font-black text-indigo-800 border-b border-slate-100 pb-1">
                              <span>📦 स्टॉक में से सही सामान व ब्रांड चुनें ({combined.length} मिले):</span>
                              <button
                                type="button"
                                onClick={() => setActiveRowPickerIdx(null)}
                                className="text-slate-400 hover:text-rose-600 cursor-pointer px-1"
                              >
                                ✕ बंद करें
                              </button>
                            </div>
                            {combined.length === 0 ? (
                              <p className="text-[11px] text-slate-400 py-2 text-center">
                                कोई मिलता-जुलता उत्पाद नहीं मिला। ऊपर बॉक्स में दूसरा शब्द लिखकर खोजें।
                              </p>
                            ) : (
                              combined.map(p => {
                                const rA = Number(p.sellingPrice || p.salePrice || 0);
                                const rB = Number(p.wholesalePrice || Math.round(rA * 0.95));
                                const rC = Number(p.dealerPrice || p.p3Rate || Math.round(rA * 0.90));
                                return (
                                  <button
                                    key={p._id || p.id || p.name}
                                    type="button"
                                    onClick={() => handleAssignProductToRow(index, p)}
                                    className="w-full text-left p-2 rounded-xl hover:bg-indigo-50 border border-slate-100 hover:border-indigo-300 transition flex items-center justify-between gap-2 cursor-pointer"
                                  >
                                    <div className="min-w-0">
                                      <div className="font-bold text-xs text-slate-900 truncate flex items-center gap-1.5">
                                        <span>{p.name}</span>
                                        {p.brand && (
                                          <span className="px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 text-[9px] font-black shrink-0">
                                            {p.brand}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[10px] text-slate-500">
                                        {p.category || 'General'} • स्टॉक: {p.currentStock || 0} {p.unit || 'Pcs'}
                                      </div>
                                    </div>
                                    <div className="text-right shrink-0 text-[10px] font-mono">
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
                    </td>

                    {/* Quantity */}
                    <td className="p-3 text-center">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={item.quantity}
                        onChange={(e) => handleUpdateItemField(index, 'quantity', e.target.value)}
                        className="w-20 px-2 py-1.5 border border-slate-300 rounded-lg text-xs font-bold text-center focus:ring-2 focus:ring-blue-500 outline-none bg-white text-slate-900"
                      />
                    </td>

                    {/* Unit */}
                    <td className="p-3 text-center">
                      <select
                        value={item.unit || 'Pcs'}
                        onChange={(e) => handleUpdateItemField(index, 'unit', e.target.value)}
                        className="w-20 px-1.5 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold focus:ring-2 focus:ring-blue-500 outline-none bg-white text-slate-800"
                      >
                        <option value="Pcs">Pcs</option>
                        <option value="Box">Box</option>
                        <option value="Kg">Kg</option>
                        <option value="Ltr">Ltr</option>
                        <option value="Mtr">Mtr</option>
                        <option value="Nos">Nos</option>
                        <option value="Dozen">Dozen</option>
                        <option value="Set">Set</option>
                      </select>
                    </td>

                    {/* B2B Wholesale Cost (Private), MRP & % Markup/Less Columns */}
                    {wholesaleB2bMode && (
                      <>
                        <td className="p-2 text-center bg-indigo-50/40">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={item.mrp ?? 0}
                            onChange={(e) => handleUpdateItemField(index, 'mrp', e.target.value)}
                            className="w-20 px-1.5 py-1 border border-indigo-200 rounded-lg text-xs font-bold text-right bg-white text-slate-800"
                            title="MRP (₹)"
                          />
                        </td>
                        <td className="p-2 text-center bg-amber-50/50">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={item.costPrice ?? 0}
                            onChange={(e) => handleUpdateItemField(index, 'costPrice', e.target.value)}
                            className="w-22 px-1.5 py-1 border border-amber-300 rounded-lg text-xs font-black text-right bg-white text-amber-950"
                            title="हमारा खरीद/कॉस्ट रेट — PDF/WhatsApp में नहीं जाएगा"
                          />
                          {Number(item.costPrice || 0) > 0 && (
                            <span className={`block text-[9px] font-black mt-0.5 ${Number(item.rate || 0) >= Number(item.costPrice || 0) ? 'text-emerald-700' : 'text-rose-600'}`}>
                              लाभ: ₹{(Number(item.rate || 0) - Number(item.costPrice || 0)).toFixed(1)}
                            </span>
                          )}
                        </td>
                        <td className="p-2 text-center bg-indigo-50/40">
                          <input
                            type="number"
                            step="any"
                            value={item.b2bPercent ?? ''}
                            onChange={(e) => handleUpdateItemField(index, 'b2bPercent', e.target.value)}
                            placeholder={wholesaleBasis === 'mrp_less' ? '-35%' : '+8%'}
                            className="w-18 px-1.5 py-1 border border-indigo-300 rounded-lg text-xs font-black text-center bg-white text-indigo-950"
                            title={wholesaleBasis === 'mrp_less' ? 'MRP से Less %' : 'Cost पर +% मुनाफ़ा'}
                          />
                        </td>
                      </>
                    )}

                    {/* Rate & Tier */}
                    <td className="p-3 text-center">
                      <div className="space-y-1">
                        <div className="relative">
                          <span className="absolute left-2 top-1.5 text-slate-400 font-bold">₹</span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={item.rate}
                            onChange={(e) => handleUpdateItemField(index, 'rate', e.target.value)}
                            className={`w-28 pl-6 pr-2 py-1.5 border rounded-lg text-xs font-black text-right focus:ring-2 outline-none ${
                              item.isUnknown && Number(item.rate) <= 0
                                ? 'border-amber-400 bg-amber-50 focus:ring-amber-500 text-rose-700'
                                : 'border-slate-300 bg-white focus:ring-blue-500 text-slate-900'
                            }`}
                          />
                        </div>
                        {/* Per-item Rate Tier Selector */}
                        <div className="flex items-center justify-center gap-1 text-[10px]">
                          <button
                            type="button"
                            title={`रेट A: ₹${item.rateA || 0}`}
                            onClick={() => handleUpdateItemField(index, 'rateTier', 'A')}
                            className={`px-1.5 py-0.2 rounded font-extrabold ${item.rateTier === 'A' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'}`}
                          >
                            A
                          </button>
                          <button
                            type="button"
                            title={`रेट B: ₹${item.rateB || 0}`}
                            onClick={() => handleUpdateItemField(index, 'rateTier', 'B')}
                            className={`px-1.5 py-0.2 rounded font-extrabold ${item.rateTier === 'B' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}
                          >
                            B
                          </button>
                          <button
                            type="button"
                            title={`रेट C: ₹${item.rateC || 0}`}
                            onClick={() => handleUpdateItemField(index, 'rateTier', 'C')}
                            className={`px-1.5 py-0.2 rounded font-extrabold ${item.rateTier === 'C' ? 'bg-purple-600 text-white' : 'bg-slate-100 text-slate-600'}`}
                          >
                            C
                          </button>
                        </div>
                      </div>
                    </td>

                    {/* GST % */}
                    <td className="p-3 text-center">
                      <select
                        value={item.taxRate || 0}
                        onChange={(e) => handleUpdateItemField(index, 'taxRate', e.target.value)}
                        className="w-18 px-1.5 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold focus:ring-2 focus:ring-blue-500 outline-none bg-white text-slate-800"
                      >
                        <option value="0">0%</option>
                        <option value="5">5%</option>
                        <option value="12">12%</option>
                        <option value="18">18%</option>
                        <option value="28">28%</option>
                      </select>
                    </td>

                    {/* Total */}
                    <td className="p-3 text-right font-black text-slate-900 text-sm">
                      ₹{Number(item.total).toFixed(2)}
                    </td>

                    {/* Delete */}
                    <td className="p-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(index)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition"
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Totals Section */}
        <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row justify-between items-start gap-4">
          {/* Notes & Terms */}
          <div className="w-full sm:w-1/2 space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-bold text-slate-700">
                📝 कोटेशन शर्तें व नोट्स (Terms & Conditions)
              </label>
              <span className="text-[10px] text-slate-400">ग्राहकों के बिल/WhatsApp पर दिखेगा</span>
            </div>
            <textarea
              rows={3}
              value={formData.notes}
              onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
              placeholder="उदा. 15 दिन वैधता, 50% अग्रिम भुगतान..."
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-medium focus:ring-2 focus:ring-blue-500 outline-none bg-slate-50 text-slate-800"
            />
            <div className="p-3 bg-indigo-50/50 border border-indigo-200 rounded-xl space-y-2 mt-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-indigo-950">
                  📸 पर्ची / कागज़ फोटो सेव करें ({(formData.quotationImages || []).length}/6 — केवल आंतरिक देखने हेतु)
                </span>
                <label className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold cursor-pointer">
                  + फोटो जोड़ें
                  <input
                    type="file"
                    multiple
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const files = Array.from(e.target.files || []);
                      for (const f of files.slice(0, 4)) {
                        const comp = await compressImageFile(f, 1200, 0.78, true);
                        if (!comp) continue;
                        let url = comp;
                        try {
                          const up = await api.post('/api/upload/bill-image', { fileData: comp, fileName: f.name || 'quo_slip.jpg', targetType: 'quotation' });
                          if (up?.url || up?.data?.url) url = up?.url || up?.data?.url;
                        } catch (err) {}
                        setFormData((prev) => ({
                          ...prev,
                          quotationImages: Array.from(new Set([...(prev.quotationImages || []), url])).slice(0, 6),
                        }));
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              {Array.isArray(formData.quotationImages) && formData.quotationImages.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {formData.quotationImages.map((imgUrl, idx) => (
                    <div key={idx} className="relative">
                      <a href={imgUrl} target="_blank" rel="noopener noreferrer">
                        <img src={imgUrl} alt={`Slip ${idx + 1}`} className="w-16 h-16 rounded-lg object-cover border border-indigo-300" />
                      </a>
                      <button
                        type="button"
                        onClick={() => setFormData((prev) => ({ ...prev, quotationImages: (prev.quotationImages || []).filter((_, i) => i !== idx) }))}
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

          {/* Amount Calculation Box */}
          <div className="w-full sm:w-80 bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-2 self-end">
            <div className="flex justify-between text-xs text-slate-600">
              <span>उप-योग (Sub Total):</span>
              <span className="font-bold">₹{formData.subTotal}</span>
            </div>
            <div className="flex justify-between text-xs text-slate-600">
              <span>कुल टैक्स (Total GST):</span>
              <span className="font-bold">₹{formData.totalTax}</span>
            </div>
            <div className="pt-2 border-t border-slate-200 flex justify-between items-center text-slate-900">
              <span className="text-sm font-extrabold">कुल देय राशि (Total Amount):</span>
              <span className="text-lg font-black text-blue-700">₹{formData.totalAmount}</span>
            </div>
          </div>
        </div>

        {/* 📊 Post-Total Comparison Add-On (e.g. Main Quotation 40 Sch -> Compare 80 Sch Package Total after Grand Total) */}
        {formData.items.length > 0 && (
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="bg-gradient-to-r from-indigo-50 via-slate-50 to-purple-50 p-4 rounded-2xl border border-indigo-200 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs sm:text-sm font-black text-indigo-950">
                    📊 तुलनात्मक विकल्प (Post-Total Option Comparison — जैसे 40 Sch बनाम 80 Sch)
                  </h4>
                  <p className="text-[11px] text-slate-600">
                    मुख्य कोटेशन टोटल (₹{Number(formData.totalAmount || 0).toLocaleString('en-IN')}) में बदलाव किए बिना, टोटल के बाद 80 Sch या अन्य विकल्प के पूरे पैकेज का रेट तुलना में दिखाएं।
                  </p>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <input
                    type="text"
                    value={comparisonSpecQuery}
                    onChange={(e) => setComparisonSpecQuery(e.target.value)}
                    placeholder="उदा. 80 Sch या Florex"
                    className="w-32 px-2.5 py-1.5 bg-white border border-indigo-300 rounded-xl text-xs font-bold text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => handleCreateComparisonBlock(true)}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black cursor-pointer shadow-xs"
                  >
                    + पाइप तुलना जोड़ें ({comparisonSpecQuery || '80 Sch'})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCreateComparisonBlock(false)}
                    className="px-2.5 py-1.5 bg-white border border-indigo-300 text-indigo-800 hover:bg-indigo-100 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    + सभी सामान से चुनें
                  </button>
                </div>
              </div>

              {comparisonOptions.map((blk, bIdx) => {
                const liveBlk = recomputeComparisonTotals(blk, formData.items);
                const tickedSet = new Set((blk.items || []).map(x => String(x.sourceItemId)));
                return (
                  <div key={blk.id} className="bg-white rounded-2xl border border-indigo-200 p-3.5 space-y-3 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <input
                        type="text"
                        value={blk.title}
                        onChange={(e) => setComparisonOptions(prev => prev.map(b => b.id === blk.id ? { ...b, title: e.target.value } : b))}
                        className="flex-1 min-w-[220px] px-2.5 py-1 border border-slate-300 rounded-lg text-xs font-black text-slate-900"
                      />
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={blk.specKeyword || ''}
                          onChange={(e) => setComparisonOptions(prev => prev.map(b => b.id === blk.id ? { ...b, specKeyword: e.target.value } : b))}
                          placeholder="80 Sch / Florex..."
                          className="w-28 px-2 py-1 border border-indigo-200 rounded-lg text-xs font-bold text-slate-800"
                        />
                        <button
                          type="button"
                          onClick={() => handleAutoMatchComparisonBlock(blk.id, blk.specKeyword)}
                          className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-black cursor-pointer"
                        >
                          🔍 ऑटो-मैच रेट लाएं
                        </button>
                        <button
                          type="button"
                          onClick={() => setComparisonOptions(prev => prev.filter((_, idx2) => idx2 !== bIdx))}
                          className="px-2 py-1 bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold cursor-pointer"
                        >
                          हटाएं
                        </button>
                      </div>
                    </div>

                    {/* Tick which main quotation items are swapped in this comparison */}
                    <div>
                      <span className="text-[10px] font-bold text-slate-500 block mb-1">
                        तुलना के लिए आइटम टिक करें (बाकी अनटिक सामान जैसे फिटिंग/सॉल्वेंट दोनों में कॉमन जुड़े रहेंगे):
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {formData.items.map((mIt) => {
                          const mId = String(mIt.id || mIt.productId || '');
                          const isT = tickedSet.has(mId);
                          return (
                            <button
                              key={mId}
                              type="button"
                              onClick={() => handleToggleMainItemInComparison(blk.id, mIt)}
                              className={`px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                                isT ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-indigo-50'
                              }`}
                            >
                              {isT ? '☑ ' : '☐ '}{mIt.name} (₹{mIt.rate})
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {liveBlk.items.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-100 text-[10px] font-extrabold text-slate-600">
                              <th className="p-2">मूल सामान (Main)</th>
                              <th className="p-2 text-right">मात्रा</th>
                              <th className="p-2 text-right">मूल कुल</th>
                              <th className="p-2">वैकल्पिक नाम (Alternate Spec / Brand)</th>
                              <th className="p-2 text-right">वैकल्पिक दर (₹)</th>
                              <th className="p-2 text-right">वैकल्पिक कुल</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {liveBlk.items.map((cRow) => (
                              <tr key={cRow.sourceItemId}>
                                <td className="p-2 font-semibold text-slate-700">{cRow.sourceName}</td>
                                <td className="p-2 text-right font-bold">{cRow.quantity} {cRow.unit}</td>
                                <td className="p-2 text-right text-slate-600">₹{Number(cRow.sourceTotal || 0).toLocaleString('en-IN')}</td>
                                <td className="p-2">
                                  <input
                                    type="text"
                                    value={cRow.altName}
                                    onChange={(e) => handleUpdateComparisonRow(blk.id, cRow.sourceItemId, { altName: e.target.value })}
                                    className="w-full px-2 py-1 border border-slate-200 rounded-lg text-xs font-bold text-slate-900"
                                  />
                                </td>
                                <td className="p-2 text-right">
                                  <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    value={cRow.altRate}
                                    onChange={(e) => handleUpdateComparisonRow(blk.id, cRow.sourceItemId, { altRate: e.target.value })}
                                    className="w-24 px-2 py-1 border border-indigo-300 rounded-lg text-xs font-black text-right text-indigo-950"
                                  />
                                </td>
                                <td className="p-2 text-right font-black text-indigo-700">₹{Number(cRow.altTotal || 0).toLocaleString('en-IN')}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <div className="bg-indigo-50/80 border border-indigo-200 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="space-x-3 text-slate-700">
                        <span>कॉमन बाकी सामान: <b>₹{liveBlk.commonItemsTotal.toLocaleString('en-IN')}</b></span>
                        <span>+ वैकल्पिक विकल्प: <b>₹{liveBlk.altSelectedTotal.toLocaleString('en-IN')}</b></span>
                      </div>
                      <div className="font-black text-indigo-900">
                        पूरे पैकेज का वैकल्पिक कुल: ₹{liveBlk.combinedPackageTotal.toLocaleString('en-IN')}
                        <span className={`ml-2 text-[11px] ${liveBlk.difference >= 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                          ({liveBlk.difference >= 0 ? `+₹${liveBlk.difference.toLocaleString('en-IN')}` : `-₹${Math.abs(liveBlk.difference).toLocaleString('en-IN')}`})
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Save & Actions Footer */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white p-4 rounded-2xl shadow-sm border border-slate-200">
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => navigate('/quotations')}
            className="flex-1 sm:flex-initial px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-50 transition cursor-pointer"
          >
            रद्द करें (Cancel)
          </button>
          <button
            type="button"
            onClick={handleStartNewBlankQuotation}
            className="flex-1 sm:flex-initial px-3.5 py-2 border border-slate-300 bg-slate-50 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
            🆕 नया खाली करें
          </button>
          {id && (
            <button
              type="button"
              onClick={handleDeleteCurrentQuotation}
              disabled={saving}
              className="px-3.5 py-2 border border-rose-200 bg-rose-50 rounded-xl text-xs font-bold text-rose-700 hover:bg-rose-100 transition cursor-pointer"
            >
              🗑️ हटाएं
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={handleOpenWhatsAppModal}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow transition active:scale-95 cursor-pointer"
          >
            <MessageCircle size={16} /> <span>WhatsApp समीक्षा व भेजें</span>
          </button>
          {!id && (
            <button
              type="button"
              onClick={(e) => handleSubmit(e, true)}
              disabled={saving}
              className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow transition active:scale-95 cursor-pointer"
            >
              <Plus size={16} /> <span>सेव व नया (+ Next)</span>
            </button>
          )}
          <button
            type="button"
            onClick={(e) => handleSubmit(e, false)}
            disabled={saving}
            className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black shadow-md transition active:scale-95 cursor-pointer"
          >
            <Save size={16} /> <span>{saving ? 'सेव हो रहा है...' : (id ? 'कोटेशन अपडेट / सेव करें' : 'कोटेशन सेव करें')}</span>
          </button>
        </div>
      </div>

      {/* 💬 WhatsApp Review & Send Modal */}
      {showWhatsAppModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold">
                  <MessageCircle size={18} />
                </div>
                <div>
                  <h4 className="text-sm font-extrabold text-slate-900">WhatsApp संदेश समीक्षा (Review & Send)</h4>
                  <p className="text-[11px] text-slate-500">भेजने से पहले संदेश व नंबर जांचें और मनचाहा बदलाव करें।</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowWhatsAppModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                ग्राहक / रिसीवर का WhatsApp नंबर (10 अंक):
              </label>
              <input
                type="text"
                value={whatsappPhone}
                onChange={(e) => setWhatsappPhone(e.target.value)}
                placeholder="उदा. 9876543210"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold focus:ring-2 focus:ring-emerald-500 outline-none text-slate-900"
              />
            </div>

            <label className="flex items-center gap-2 p-2.5 bg-indigo-50 border border-indigo-200 rounded-xl text-xs font-bold text-indigo-950 cursor-pointer">
              <input
                type="checkbox"
                checked={whatsappAttachPdf}
                onChange={(e) => setWhatsappAttachPdf(e.target.checked)}
                className="w-4 h-4 text-indigo-600 rounded"
              />
              <span>📄 कागज़-स्टाइल A4 PDF बिल (फर्म के नाम सहित) WhatsApp पर भेजें</span>
            </label>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                संदेश सामग्री (Editable WhatsApp Message):
              </label>
              <textarea
                rows={7}
                value={whatsappMessage}
                onChange={(e) => setWhatsappMessage(e.target.value)}
                className="w-full p-3 border border-slate-300 rounded-xl text-xs font-mono font-medium focus:ring-2 focus:ring-emerald-500 outline-none text-slate-800 bg-slate-50 leading-relaxed"
              />
            </div>

            {whatsappFallbackNotice && (
              <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl space-y-2 text-xs text-amber-950">
                <p className="font-bold">⚠️ {whatsappFallbackNotice}</p>
                <p className="text-[11px] text-amber-800">
                  सीधे बिना ब्राउज़र खोले PDF भेजने के लिए कंपनी प्रोफ़ाइल से WhatsApp QR स्कैन करें, या नीचे से PDF डाउनलोड करके शेयर करें:
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => downloadKagajQuotationPdf(api, buildPublicQuotationPayload(), currentCompany)}
                    className="px-3 py-1.5 bg-purple-600 text-white rounded-lg font-bold text-[11px] cursor-pointer"
                  >
                    ⬇️ PDF डाउनलोड करें
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const digits = whatsappPhone.replace(/\D/g, '');
                      const cleanPhone = digits.length >= 10 ? digits.slice(-10) : digits;
                      const url = cleanPhone
                        ? `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(whatsappMessage)}`
                        : `https://wa.me/?text=${encodeURIComponent(whatsappMessage)}`;
                      window.open(url, '_blank');
                    }}
                    className="px-3 py-1.5 bg-white border border-amber-400 text-amber-900 rounded-lg font-bold text-[11px] cursor-pointer"
                  >
                    🌐 ब्राउज़र WhatsApp Web से टेक्स्ट भेजें
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowWhatsAppModal(false)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-50 transition"
              >
                बंद करें
              </button>
              <button
                type="button"
                disabled={sendingWhatsApp}
                onClick={handleSendWhatsAppReview}
                className="flex items-center gap-2 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black shadow transition active:scale-95 cursor-pointer"
              >
                <Send size={15} /> <span>{sendingWhatsApp ? 'भेजा जा रहा है...' : 'अभी WhatsApp पर भेजें'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  Plus,
  Filter,
  Search,
  Download,
  ChevronDown,
  Eye,
  Edit,
  Trash2,
  FileText,
  Calendar,
  DollarSign,
  User,
  Camera,
  Scan,
  RotateCcw,
  Gift,
  Clock,
  X,
  PauseCircle,
  Gamepad2,
  ChefHat,
  Sparkles,
  Mic,
  MapPin,
  Lock,
  ShieldCheck,
  CheckCircle2,
  UploadCloud,
  CreditCard,
  Percent
} from "lucide-react";
import api from "../../services/api";
import storageManager from "../../services/storageManager";
import { useNavigate, useLocation } from "react-router-dom";
import BarcodeScanner from "../../components/BarcodeScanner";
import SchemeApplyModel from "./SchemeApplyModel";
import WhatsappSender from "../../components/WhatsappSender";
import UdharOtpVerificationModal from "../../components/modals/UdharOtpVerificationModal";
import HardwareDimensionModal from "../../components/modals/HardwareDimensionModal";
import GarmentsMatrixModal from "../../components/modals/GarmentsMatrixModal";
import PharmaBatchModal from "../../components/modals/PharmaBatchModal";
import RestaurantKotModal from "../../components/modals/RestaurantKotModal";
import DigitalMenuManagerModal from "../../components/modals/DigitalMenuManagerModal";
import BanquetCateringModal from "../../components/modals/BanquetCateringModal";
import ElectronicsImeiModal from "../../components/modals/ElectronicsImeiModal";
import ElectricalWireModal from "../../components/modals/ElectricalWireModal";
import RestaurantRecipeModal from "../../components/modals/RestaurantRecipeModal";
import SalonSpaModal from "../../components/modals/SalonSpaModal";
import AutomobileJobCardModal from "../../components/modals/AutomobileJobCardModal";
import GamezoneStationModal from "../../components/modals/GamezoneStationModal";
import KitchenProductionPlannerModal from "../../components/modals/KitchenProductionPlannerModal";
import KitchenPrepPredictionModal from "../../components/modals/KitchenPrepPredictionModal";
import OnlineFoodAggregatorModal from "../../components/modals/OnlineFoodAggregatorModal";
import { getBusinessMode } from "../../utils/businessMode";
import { useCompany } from "../../contexts/CompanyContext";
import {
  extractCategoryOptions,
  extractGroupOptions,
  extractBrandOptions,
  filterCatalogProducts,
  scoreAndFilterCatalogProducts,
  getSearchHighlightParts,
  getProductBrand,
  getProductGroup,
} from "@repo/shared";

export default function BillingPage() {

  // Smart Dual-IMEI & Serial Number Auto-Split Parser
  const parseSmartImeiString = (inputStr) => {
    if (!inputStr) return { imei1: "", imei2: "", serial: "" };
    const text = String(inputStr).trim();
    
    // Check if contains IMEI1/IMEI2 or delimited by / or , or ; or newline
    const numbers = text.match(/\b\d{14,16}\b/g) || [];
    const imei1 = numbers[0] || "";
    const imei2 = numbers[1] || "";
    
    // Look for SN or Serial
    const snMatch = text.match(/(?:SN|S\/N|Serial)[:\s]+([A-Za-z0-9]+)/i);
    const serial = snMatch ? snMatch[1] : (numbers.length > 2 ? numbers[2] : "");
    
    return { imei1, imei2, serial, raw: text };
  };

  const navigate = useNavigate();
  const location = useLocation();
  const [bills, setBills] = useState([]);
  const [filteredBills, setFilteredBills] = useState([]);
  const [parties, setParties] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState({
    billNumber: "",
    bookNo: "",
    pageNo: "",
    date: new Date().toISOString().slice(0, 10),
    partyId: "",
    salesmanId: "",
    customerName: "",
    customerMobile: "",
    customerAddress: "",
    customerGst: "",
    items: [],
    total: 0,
    tax: 0,
    freightCharges: 0,
    laborCharges: 0,
    packingForwardingCharges: 0, // NEW: P&F
    status: "draft",
    priceLevel: "retail", // Support for 3 Rates: retail, wholesale, special
    discount: 0, // Added discount field
    dueDate: "",
    lateInterestPercent: 2,
    siteName: "", // New field for sitewise reporting
    termsAndConditions: "", // NEW: Terms and conditions
    agentName: "", // NEW: Broker/Plumber/Painter Name
    agentCommission: 0, // NEW: Broker Commission Amount
  });
  const [newItem, setNewItem] = useState({
    productId: "",
    name: "",
    category: "",
    quantity: 1,
    rate: 0,
    unit: "pcs",
    hsnCode: "",
    serialNumber: "",
    warranty: "",
    batchNumber: "",
    mfgDate: "",
    expiryDate: "",
  });
  const [unitsList, setUnitsList] = useState(["pcs", "kg", "ltr", "ft", "mtr", "dozen", "box", "bag", "nag", "cartoon", "set", "pair"]);
  const [dayFilter, setDayFilter] = useState("all");
  const [showScanner, setShowScanner] = useState(false);
  const [showSchemeModal, setShowSchemeModal] = useState(false);
  const [selectedPartyBalance, setSelectedPartyBalance] = useState(null);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [selectedHistoryBill, setSelectedHistoryBill] = useState(null);
  
  // 🧾 Quick Invoice Preview Modal (Instant view without leaving page)
  const [quickViewBill, setQuickViewBill] = useState(null);
  const [showQuickViewModal, setShowQuickViewModal] = useState(false);
  
  // NEW: Missing States for Advanced Features
  const [inventory, setInventory] = useState([]);
  const [billCatFilter, setBillCatFilter] = useState("");
  const [billGroupFilter, setBillGroupFilter] = useState("");
  const [billBrandFilter, setBillBrandFilter] = useState("");
  const [billProdSearch, setBillProdSearch] = useState("");
  const [billSkuSearch, setBillSkuSearch] = useState("");
  const [billCatalogActiveIdx, setBillCatalogActiveIdx] = useState(0);
  const billCatalogOptionRefs = useRef([]);
  const [showItemNameDropdown, setShowItemNameDropdown] = useState(false);
  const [itemNameActiveIdx, setItemNameActiveIdx] = useState(0);
  const itemNameOptionRefs = useRef([]);

  const renderHighlightedMatch = (text, query) => {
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

  const billCategoriesList = useMemo(() => extractCategoryOptions(inventory), [inventory]);
  const billGroupsList = useMemo(() => extractGroupOptions(inventory, billCatFilter), [inventory, billCatFilter]);
  const billBrandsList = useMemo(
    () => extractBrandOptions(inventory, billCatFilter, billGroupFilter),
    [inventory, billCatFilter, billGroupFilter]
  );
  const scoredBillingCatalog = useMemo(
    () =>
      scoreAndFilterCatalogProducts(inventory, {
        category: billCatFilter,
        group: billGroupFilter,
        brand: billBrandFilter,
        search: billProdSearch,
        skuSearch: billSkuSearch,
        limit: billProdSearch || billSkuSearch ? 100 : 40,
      }),
    [inventory, billCatFilter, billGroupFilter, billBrandFilter, billProdSearch, billSkuSearch]
  );
  const filteredBillingCatalog = useMemo(
    () => scoredBillingCatalog.map((entry) => entry.product),
    [scoredBillingCatalog]
  );
  const smartItemNameMatches = useMemo(() => {
    if (!String(newItem?.name || "").trim()) return [];
    return scoreAndFilterCatalogProducts(inventory, {
      search: newItem.name,
      limit: 80,
    });
  }, [inventory, newItem?.name]);
  const [staff, setStaff] = useState([]);
  const [heldBills, setHeldBills] = useState([]);
  const [showHeldBillsModal, setShowHeldBillsModal] = useState(false);
  const [lastRateMsg, setLastRateMsg] = useState("");
  const [saveToInventory, setSaveToInventory] = useState(false);
  const [showQuickProductModal, setShowQuickProductModal] = useState(false);
  const [showHardwareModal, setShowHardwareModal] = useState(false);
  const [showGarmentsModal, setShowGarmentsModal] = useState(false);
  const [showPharmaModal, setShowPharmaModal] = useState(false);
  const [showRestaurantModal, setShowRestaurantModal] = useState(false);
  const [showDigitalMenuModal, setShowDigitalMenuModal] = useState(false);
  const [showRecipeModal, setShowRecipeModal] = useState(false);
  const [showBanquetModal, setShowBanquetModal] = useState(false);
  const [showAggregatorModal, setShowAggregatorModal] = useState(false);
  const [showGamezoneModal, setShowGamezoneModal] = useState(false);
  const [showPlannerModal, setShowPlannerModal] = useState(false);
  const [showPrepPredictionModal, setShowPrepPredictionModal] = useState(false);
  const [showImeiModal, setShowImeiModal] = useState(false);
  const [showWireModal, setShowWireModal] = useState(false);
  const [showSalonModal, setShowSalonModal] = useState(false);
  const [showAutoModal, setShowAutoModal] = useState(false);
  const [previewImage, setPreviewImage] = useState(null);
  const [quickProduct, setQuickProduct] = useState({ name: '', itemId: '', barcode: '', hsnCode: '', gstRate: '', mrp: '', mrpDiscount: '', purchaseRate: '', purchaseDiscount: '', retailPrice: '', wholesalePrice: '', specialPrice: '', currentStock: '', unit: 'pcs', category: '', itemType: 'general', expiryDate: '', warrantyMonths: '', size: '', color: '' });
  const [unfoundBarcode, setUnfoundBarcode] = useState(null);
  const [showUnfoundModal, setShowUnfoundModal] = useState(false);
  const [unfoundAction, setUnfoundAction] = useState('link');
  const [unfoundSearchQuery, setUnfoundSearchQuery] = useState('');
  const [unfoundFilteredInventory, setUnfoundFilteredInventory] = useState([]);
  const [unfoundSelectedProduct, setUnfoundSelectedProduct] = useState(null);
  const [newProdData, setNewProdData] = useState({ name: '', rate: '', unit: 'pcs' });
  const [quickInsight, setQuickInsight] = useState(null); // Phase 5: Live Customer Insights
  const [isSavingProduct, setIsSavingProduct] = useState(false);
  const [appliedSchemeIds, setAppliedSchemeIds] = useState(new Set()); // BUG-13: Track applied schemes

  // 🛡️ Handover Photo & GPS Evidence
  const [handoverPhoto, setHandoverPhoto] = useState("");
  const [handoverGeoLocation, setHandoverGeoLocation] = useState(null);
  const [capturingLocation, setCapturingLocation] = useState(false);
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  // 🛡️ Udhar Approval & OTP Modal
  const [showUdharOtpModal, setShowUdharOtpModal] = useState(false);
  const [udharBillData, setUdharBillData] = useState(null);

  // 💳 Quick Credit Limit Edit Modal
  const [showCreditLimitModal, setShowCreditLimitModal] = useState(false);
  const [newCreditLimitInput, setNewCreditLimitInput] = useState("");

  const handlePhotoCapture = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onloadend = () => {
      setHandoverPhoto(reader.result);
    };
    reader.readAsDataURL(file);

    // Auto-capture GPS location for court-proof delivery evidence
    if (navigator.geolocation) {
      setCapturingLocation(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setHandoverGeoLocation({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            capturedAt: new Date().toISOString()
          });
          setCapturingLocation(false);
        },
        (err) => {
          console.warn("GPS capture warning:", err.message);
          setCapturingLocation(false);
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    }
  };

  const handleOpenCreditLimitModal = (party) => {
    setNewCreditLimitInput(party?.creditLimit || "");
    setShowCreditLimitModal(true);
  };

  const handleSaveCreditLimit = async () => {
    if (!formData.partyId) return;
    try {
      const val = parseFloat(newCreditLimitInput) || 0;
      await api.put(`/api/parties/${formData.partyId}`, { creditLimit: val });
      setParties(prev => prev.map(p => p._id === formData.partyId ? { ...p, creditLimit: val } : p));
      setShowCreditLimitModal(false);
      alert(`✅ पार्टी की क्रेडिट लिमिट सफलतापुर्वक ₹${val.toLocaleString('en-IN')} सेट की गई!`);
    } catch (err) {
      alert("क्रेडिट लिमिट सेव करने में विफल: " + (err.response?.data?.message || err.message));
    }
  };

  // Pagination states
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  // Voice Search Invoices State
  const [isVoiceSearching, setIsVoiceSearching] = useState(false);
  const voiceSearchRecognitionRef = useRef(null);

  const handleToggleVoiceSearch = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert("आपके ब्राउज़र में आवाज़ पहचानने (Speech Recognition) की सुविधा उपलब्ध नहीं है। कृपया Google Chrome का उपयोग करें।");
      return;
    }

    if (isVoiceSearching) {
      if (voiceSearchRecognitionRef.current) {
        try { voiceSearchRecognitionRef.current.stop(); } catch (e) {}
      }
      setIsVoiceSearching(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = "hi-IN";
      recognition.continuous = false;
      recognition.interimResults = false;

      recognition.onstart = () => setIsVoiceSearching(true);
      recognition.onend = () => setIsVoiceSearching(false);
      recognition.onerror = () => setIsVoiceSearching(false);
      recognition.onresult = (e) => {
        const spoken = e.results[0][0].transcript.trim();
        if (spoken) {
          let cleanSearch = spoken.replace(/(बिल|खोजो|दिखाओ|सर्च|नंबर|number)/gi, "").trim();
          setSearchTerm(cleanSearch || spoken);
        }
      };

      voiceSearchRecognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      console.warn("Voice search start error:", err);
      setIsVoiceSearching(false);
    }
  };

  const { selectedCompany } = useCompany();
  const business = getBusinessMode(selectedCompany);
  const gstType = selectedCompany?.gstType || "regular";
  const isComposition = String(gstType).toLowerCase() === "composition";

  useEffect(() => {
    // Check if company is selected, otherwise redirect
    const companyId = localStorage.getItem("companyId");
    if (!companyId) {
      navigate("/company/list");
      return;
    }
    loadBills(1);
    loadParties();
    loadUnits();
    loadInventory();
    loadStaff();

    const handleSyncDone = () => {
      loadBills(1);
      loadParties();
    };
    const handleBackOnline = async () => {
      try {
        const { syncQueue } = await import("@repo/shared");
        await syncQueue.processQueue();
      } catch (e) {}
      handleSyncDone();
    };
    window.addEventListener("vb-sync-complete", handleSyncDone);
    window.addEventListener("online", handleBackOnline);
    return () => {
      window.removeEventListener("vb-sync-complete", handleSyncDone);
      window.removeEventListener("online", handleBackOnline);
    };
  }, []);

  useEffect(() => {
    const prefill = location.state?.prefillProducts;
    if (Array.isArray(prefill) && prefill.length > 0) {
      const mapped = prefill.map((qIt, idx) => {
        const sp = Number(qIt.sellingPrice || qIt.price || 0);
        return {
          id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          productId: qIt._id || qIt.id || "",
          name: qIt.name || "",
          category: qIt.category || "General",
          quantity: 1,
          rate: sp,
          unit: qIt.unit || "pcs",
          gstRate: Number(qIt.gstRate || 0),
          hsnCode: qIt.hsnCode || "",
          total: sp,
          discountPercent: 0,
          discountAmount: 0,
        };
      });
      setFormData((prev) => {
        const merged = [...(prev.items || []), ...mapped];
        const newTotal = merged.reduce((sum, it) => sum + (Number(it.total) || 0), 0);
        const lineTax = merged.reduce((s, it) => {
          const r = Number(it.gstRate || 0);
          return r > 0 ? s + (Number(it.total || 0) * r) / 100 : s;
        }, 0);
        return {
          ...prev,
          items: merged,
          total: Number(newTotal.toFixed(2)),
          tax: lineTax > 0 ? Number(lineTax.toFixed(2)) : prev.tax,
        };
      });
      setShowForm(true);
      navigate(location.pathname, { replace: true, state: {} });
    }
  }, [location.state]);

  useEffect(() => {
    filterBills();
  }, [bills, searchTerm, statusFilter, dayFilter]);

  // NEW: Customer Last Rate Checker
  useEffect(() => {
    if (formData.partyId && newItem.name) {
      let found = false;
      for (const b of bills) {
        if (b.partyId === formData.partyId) {
          const item = b.items?.find(i => i.name.toLowerCase() === newItem.name.toLowerCase());
          if (item) {
            setLastRateMsg(`Last sold at ₹${item.rate ?? item.price} on ${new Date(b.date || b.createdAt).toLocaleDateString()}`);
            found = true;
            break;
          }
        }
      }
      if (!found) setLastRateMsg("");
    } else {
      setLastRateMsg("");
    }
  }, [newItem.name, formData.partyId, bills]);

  const loadParties = async () => {
    const coId = localStorage.getItem('companyId') || 'default';
    const cachedParties = storageManager.getParties(coId);
    if (cachedParties && cachedParties.length > 0) {
      setParties(cachedParties);
    }
    try {
      const response = await api.get('/api/party');
      const data = response.parties || response.data?.parties || response;
      if (Array.isArray(data)) {
        setParties(data);
        storageManager.saveParties(coId, data);
      }
    } catch (err) {
      console.error("Error loading parties:", err);
    }
  };

  const loadStaff = async () => {
    try {
      const response = await api.get('/api/staff');
      const data = response.staff || response.data?.staff || response.data || [];
      setStaff(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Error loading staff:", err);
    }
  };

  const loadUnits = async () => {
    try {
      const response = await api.get("/api/unit");
      const dbUnits = response.units || response.data?.units || [];
      if (dbUnits.length > 0) {
        const unitNames = dbUnits.map(u => u.name.toLowerCase());
        setUnitsList(prev => Array.from(new Set([...prev, ...unitNames])));
      }
    } catch (err) {
      console.error("Error loading units:", err);
    }
  };

  const loadInventory = async () => {
    const coId = localStorage.getItem('companyId') || 'default';
    const cachedProducts = storageManager.getProducts(coId);
    if (cachedProducts && cachedProducts.length > 0) {
      setInventory(cachedProducts);
    }
    try {
      const response = await api.get("/api/inventory");
      const data = response.data?.products || response.products || response.data || [];
      if (Array.isArray(data)) {
        setInventory(data);
        storageManager.saveProducts(coId, data);
      }
    } catch (err) {
      console.error("Error loading inventory:", err);
    }
  };

  const loadBills = async (pageNumber = 1) => {
    const coId = localStorage.getItem('companyId') || 'default';
    if (pageNumber === 1) {
      const cachedBills = storageManager.getBills(coId);
      if (cachedBills && cachedBills.length > 0) {
        setBills(cachedBills);
      }
    }
    try {
      if (pageNumber === 1 && (!bills || bills.length === 0)) setLoading(true);
      else if (pageNumber > 1) setLoadingMore(true);

      const response = await api.get(`/api/billing?page=${pageNumber}&limit=500`);
      const fetchedBills = response?.bills || response?.data?.bills || (Array.isArray(response?.data) ? response.data : (Array.isArray(response) ? response : []));
      const totalPages = response?.pages || response?.pagination?.totalPages || 1;

      if (pageNumber === 1) {
        if (Array.isArray(fetchedBills) && !response?._isOfflineCached) {
          const merged = storageManager.mergeBills(coId, fetchedBills);
          setBills(merged);
        } else if (Array.isArray(fetchedBills) && fetchedBills.length > 0) {
          const existingLocal = storageManager.getBills(coId);
          setBills(deduplicateBills([...fetchedBills, ...(Array.isArray(existingLocal) ? existingLocal : [])]));
        }
      } else {
        setBills(prev => [...prev, ...(Array.isArray(fetchedBills) ? fetchedBills : [])]);
      }

      setHasMore(pageNumber < totalPages);
      setPage(pageNumber);
    } catch (err) {
      console.error("Error loading bills:", err);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  const filterBills = () => {
    let filtered = [...bills];

    if (searchTerm) {
      const q = String(searchTerm || '').toLowerCase().trim();
      filtered = filtered.filter((bill) => {
        const dStr = bill.date ? new Date(bill.date).toLocaleDateString('hi-IN') : '';
        const dIso = bill.date ? new Date(bill.date).toISOString().slice(0, 10) : '';
        const cAddr = String(bill?.customerAddress || bill?.partyId?.address || '').toLowerCase();
        const cVil = String(bill?.village || bill?.partyId?.village || bill?.partyId?.city || '').toLowerCase();
        const bookInfo = `बुक ${bill?.bookNo || ''} पेज ${bill?.pageNo || ''}`.toLowerCase();
        const hasItem = (bill?.items || []).some(it => String(it.name || '').toLowerCase().includes(q));

        return (
          String(bill?.billNumber || '').toLowerCase().includes(q) ||
          String(bill?.customerName || '').toLowerCase().includes(q) ||
          cAddr.includes(q) ||
          cVil.includes(q) ||
          String(bill?.siteName || '').toLowerCase().includes(q) ||
          bookInfo.includes(q) ||
          String(bill?.bookNo || '').toLowerCase() === q ||
          String(bill?.pageNo || '').toLowerCase() === q ||
          String(bill?.finalAmount ?? bill?.total ?? '').includes(q) ||
          String(bill?.customerMobile || bill?.customerPhone || bill?.phone || '').includes(q) ||
          dStr.includes(q) ||
          dIso.includes(q) ||
          hasItem
        );
      });
    }

    if (statusFilter !== "all") {
      filtered = filtered.filter((bill) => bill.status === statusFilter);
    }
    if (dayFilter === "today") {
      const today = new Date();
      filtered = filtered.filter((bill) => {
        const d = new Date(bill.date || bill.createdAt || bill.createdAt);
        return (
          d.getFullYear() === today.getFullYear() &&
          d.getMonth() === today.getMonth() &&
          d.getDate() === today.getDate()
        );
      });
    }

    setFilteredBills(filtered);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    
    const computedFinal = Number((formData.total + (parseFloat(formData.tax) || 0) - (parseFloat(formData.discount) || 0) + (parseFloat(formData.freightCharges) || 0) + (parseFloat(formData.laborCharges) || 0) + (parseFloat(formData.packingForwardingCharges) || 0)).toFixed(2));

    // --- CREDIT LIMIT & BLOCKING CHECK ---
    if (formData.status === "issued" && formData.partyId) {
      const party = parties.find(p => p._id === formData.partyId);
      if (party && party.creditLimit && party.creditLimit > 0) {
        const currentBal = selectedPartyBalance || 0;
        if (currentBal + computedFinal > party.creditLimit) {
          alert(`⚠️ CREDIT LIMIT EXCEEDED!\n\nCustomer's credit limit is ₹${party.creditLimit}.\nCurrent Udhar + This Bill = ₹${currentBal + computedFinal}.\n\nPlease collect cash or ask owner for approval.`);
          return; // Block bill creation
        }
      }
    }
    
    let payload = {
      ...formData,
      discountAmount: Number(formData.discountAmount ?? formData.discount ?? 0),
      finalAmount: computedFinal,
      items: (formData.items || []).map((it) => ({
        productId: it.productId || "",
        name: it.name,
        category: it.category || "",
        quantity: Number(it.quantity || 1),
        rate: Number(it.rate ?? it.price ?? 0),
        price: Number(it.rate ?? it.price ?? 0),
        unit: it.unit || "pcs",
        gstRate: Number(it.gstRate || 0),
        hsnCode: it.hsnCode || "",
        serialNumber: it.serialNumber || "",
        warranty: it.warranty || "",
        batchNumber: it.batchNumber || "",
        mfgDate: it.mfgDate || "",
        expiryDate: it.expiryDate || "",
        total: it.total ?? (Number(it.quantity || 1) * Number(it.rate ?? it.price ?? 0)),
      })),
    };
    if (handoverPhoto) {
      payload.handoverPhotoUrl = handoverPhoto;
      payload.billImageUrl = handoverPhoto;
    }
    if (handoverGeoLocation) {
      payload.handoverGeoLocation = handoverGeoLocation;
    }

    try {
      if (editingId) {
        await api.put(`/api/billing/${editingId}`, payload);
      } else {
        const res = await api.post("/api/billing", payload);
        const savedBill = res.data?.bill || res.bill || res.data;
        if (savedBill) {
          const coId = localStorage.getItem('companyId') || 'default';
          storageManager.saveBill(coId, savedBill);
        }
        if (res.data?.bill && (res.data?.udharProtection?.isUdharProtected || formData.status === "issued")) {
          setUdharBillData({
            ...res.data.bill,
            ...res.data.udharProtection,
            handoverPhotoUrl: handoverPhoto || res.data.bill?.handoverPhotoUrl
          });
          setShowUdharOtpModal(true);
        }
      }
      loadBills(1);
      resetForm();
    } catch (err) {
      console.error("Error saving bill:", err);
      const coId = localStorage.getItem('companyId') || 'default';
      const offlineId = editingId || `offline_bill_${Date.now()}`;
      const offlineBill = {
        ...payload,
        _id: offlineId,
        id: offlineId,
        billNumber: payload.billNumber || `OFFLINE-${Date.now().toString().slice(-4)}`,
        isOfflineCreated: true,
        synced: false,
        createdAt: new Date().toISOString()
      };
      storageManager.saveBill(coId, offlineBill);
      // Keep cached party Udhar balance up to date offline immediately
      if (!editingId && formData.partyId && formData.status !== "paid") {
        try {
          const dueDelta = Math.max(0, Number(payload.finalAmount || 0) - Number(payload.paidAmount || 0));
          if (dueDelta > 0) {
            const cachedParties = storageManager.getParties(coId) || [];
            const updatedParties = cachedParties.map(p => {
              if (String(p._id || p.id) === String(formData.partyId)) {
                const nb = Number(p.currentBalance ?? p.balance ?? 0) + dueDelta;
                return { ...p, balance: nb, currentBalance: nb };
              }
              return p;
            });
            storageManager.saveParties(coId, updatedParties);
            setParties(updatedParties);
          }
        } catch (balErr) {}
      }
      try {
        const { syncQueue } = await import("@repo/shared");
        await syncQueue.enqueue({
          method: editingId ? "PUT" : "POST",
          url: editingId ? `/api/billing/${editingId}` : "/api/billing",
          data: payload,
          entityId: offlineId,
          forceQueue: true
        });
      } catch (qErr) {}
      alert('📶 इंटरनेट धीमा या बंद होने के कारण बिल सुरक्षित (Offline) सेव कर लिया गया है!');
      loadBills(1);
      resetForm();
    }
  };

  const handleDelete = async (id) => {
    if (window.confirm("Are you sure you want to delete this bill?")) {
      const coId = localStorage.getItem('companyId') || 'default';
      try {
        await api.delete(`/api/billing/${id}`);
      } catch (err) {
        console.error("Error deleting bill from server:", err);
      }
      storageManager.deleteBill(coId, id);
      loadBills(1);
    }
  };

  const handleDownloadPDF = async (bill) => {
    try {
      // API request for PDF Blob
      const res = await api.get(`/api/billing/pdf/${bill._id}`, {
        responseType: "blob",
      });
      const url = window.URL.createObjectURL(new Blob([res], { type: 'application/pdf' }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `Invoice-${bill.billNumber || 'document'}.pdf`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (e) {
      console.error(e);
      alert("Failed to download PDF. Ensure the backend is running.");
    }
  };

  const handleViewHistory = (bill) => {
    setSelectedHistoryBill(bill);
    setShowHistoryModal(true);
  };

  const handleCreateInvoice = () => {
    setFormData({
      billNumber: `INV-${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`,
      date: new Date().toISOString().slice(0, 10),
      partyId: "",
      salesmanId: "",
      customerName: "",
      customerMobile: "",
      customerAddress: "",
      customerGst: "",
      items: [],
      total: 0,
      tax: 0,
      discount: 0,
      freightCharges: 0,
      laborCharges: 0,
      status: "draft",
      priceLevel: "retail",
      dueDate: new Date().toISOString().split("T")[0],
      termsAndConditions: "1. Goods once sold will not be taken back.\n2. Warranty/Guarantee applicable as per company policy.",
      packingForwardingCharges: 0,
      agentName: "",
      agentCommission: 0,
    });
    setNewItem({ productId: "", name: "", category: "", quantity: 1, rate: 0, unit: "pcs", hsnCode: "", serialNumber: "", warranty: "", batchNumber: "", mfgDate: "", expiryDate: "" });
    setEditingId(null);
    setShowForm(true);
    setSelectedPartyBalance(null);
  };

  const resetForm = () => {
    setFormData({
      billNumber: `INV-${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`,
      date: new Date().toISOString().slice(0, 10),
      customerName: "",
      customerMobile: "",
      items: [],
      total: 0,
      tax: 0,
      discount: 0,
      freightCharges: 0,
      laborCharges: 0,
      status: "draft",
      salesmanId: "",
      priceLevel: "retail",
      dueDate: "",
      lateInterestPercent: 2,
      termsAndConditions: "",
      packingForwardingCharges: 0,
      agentName: "",
      agentCommission: 0,
    });
    setNewItem({ productId: "", name: "", category: "", quantity: 1, rate: 0, unit: "pcs", hsnCode: "", serialNumber: "", warranty: "", batchNumber: "", mfgDate: "", expiryDate: "" });
    setEditingId(null);
    setShowForm(false);
    setSelectedPartyBalance(null);
    setHandoverPhoto("");
    setHandoverGeoLocation(null);
  };

  // NEW: Hold Bill Logic
  const handleHoldBill = () => {
    if (formData.items.length === 0) {
      alert("Cannot hold an empty bill.");
      return;
    }
    const holdName = prompt("Enter a reference name for this suspended bill (e.g. Customer Name):", formData.customerName || "Walk-in");
    if (holdName === null) return;
    
    setHeldBills(prev => [...prev, { ...formData, holdId: Date.now(), holdName, holdTime: new Date() }]);
    resetForm();
  };

  const handleRestoreHeldBill = (billToRestore) => {
    setFormData(billToRestore);
    setShowForm(true);
    setHeldBills(prev => prev.filter(b => b.holdId !== billToRestore.holdId));
    setShowHeldBillsModal(false);
  };

  const addItem = () => {
    if (!newItem.name.trim() || newItem.quantity <= 0 || (newItem.rate ?? 0) <= 0) {
      alert("Please fill all item fields with valid values");
      return;
    }

    // Auto-save unit if it's completely new (Tally-style feature)
    const currentUnit = String(newItem?.unit || "pcs").toLowerCase();
    if (!unitsList.includes(currentUnit)) {
      // Background me save kar denge, UI block nahi karenge
      api.post("/api/unit", { name: currentUnit, shortCode: currentUnit.substring(0, 3).toUpperCase() })
         .catch(err => console.error("Could not auto-save unit", err));
      setUnitsList(prev => [...prev, currentUnit]);
    }

    // NEW: Auto Save to Inventory Checkbox Logic via API
    if (saveToInventory) {
      const exists = inventory.find(p => String(p?.name || '').toLowerCase() === String(newItem?.name || '').toLowerCase());
      if (!exists) {
        api.post('/api/inventory', {
          name: newItem.name,
          category: newItem.category || "General",
          sellingPrice: newItem.rate,
          unit: currentUnit,
          hsnCode: newItem.hsnCode || "",
          currentStock: 0
        }).then(res => {
          const newProd = res.data?.product || res.data;
          setInventory(prev => [...prev, newProd]);
        }).catch(err => console.error("Failed to auto-save to inventory", err));
      }
    }

    const matched = inventory.find(p => String(p?.name || '').toLowerCase() === String(newItem?.name || '').toLowerCase() || p._id === newItem.productId);
    const itemImage = newItem.image || matched?.image || "";
    const resolvedGstRate = Number(newItem.gstRate ?? matched?.gstRate ?? 0);

    const itemTotal = newItem.quantity * (newItem.rate ?? 0);
    const updatedItems = [
      ...formData.items,
      { ...newItem, gstRate: resolvedGstRate, image: itemImage, total: itemTotal, id: Date.now() },
    ];

    const newTotal = updatedItems.reduce((sum, item) => sum + (item.total || 0), 0);
    const nextTax = computeInvoiceTax(updatedItems, formData.tax);

    setFormData({
      ...formData,
      items: updatedItems,
      total: Number(newTotal.toFixed(2)),
      tax: nextTax,
    });

    setNewItem({ productId: "", name: "", category: "", quantity: 1, rate: 0, unit: "pcs", hsnCode: "", serialNumber: "", warranty: "", batchNumber: "", mfgDate: "", expiryDate: "" });
  };

  const computeInvoiceTax = (itemsList, fallbackTax = 0) => {
    const lineTax = (itemsList || []).reduce((s, it) => {
      const r = Number(it.gstRate || 0);
      if (r <= 0) return s;
      const amt = Number(it.total ?? (Number(it.quantity || 1) * Number(it.rate ?? it.price ?? 0)));
      return s + (amt * r) / 100;
    }, 0);
    return lineTax > 0 ? Number(lineTax.toFixed(2)) : fallbackTax;
  };

  const handleItemChange = (itemId, field, value) => {
    setFormData((prev) => {
      const updatedItems = (prev.items || []).map((it) => {
        if (it.id !== itemId) return it;
        const next = { ...it, [field]: value };
        const q = Number(field === "quantity" ? value : next.quantity) || 0;
        const r = Number(field === "rate" ? value : next.rate ?? next.price) || 0;
        if (field === "quantity" || field === "rate") {
          next.total = Number((q * r).toFixed(2));
        }
        return next;
      });
      const newTotal = updatedItems.reduce((sum, it) => sum + (Number(it.total) || 0), 0);
      const nextTax = computeInvoiceTax(updatedItems, prev.tax);
      return { ...prev, items: updatedItems, total: Number(newTotal.toFixed(2)), tax: nextTax };
    });
  };

  const removeItem = (itemId) => {
    const updatedItems = formData.items.filter((item) => item.id !== itemId);
    const newTotal = updatedItems.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
    const nextTax = updatedItems.length === 0 ? 0 : computeInvoiceTax(updatedItems, formData.tax);

    setFormData({
      ...formData,
      items: updatedItems,
      total: Number(newTotal.toFixed(2)),
      tax: nextTax,
    });
  };

  const handleEdit = (bill) => {
    setEditingId(bill._id);
    setFormData({
      billNumber: bill.billNumber,
      bookNo: bill.bookNo || "",
      pageNo: bill.pageNo || "",
      date: bill.date ? new Date(bill.date).toISOString().split("T")[0] : (bill.createdAt ? new Date(bill.createdAt).toISOString().split("T")[0] : new Date().toISOString().split("T")[0]),
      partyId: bill.partyId,
      salesmanId: bill.salesmanId || "",
      customerName: bill.customerName,
      customerMobile: bill.customerMobile,
      customerAddress: bill.customerAddress,
      customerGst: bill.customerGst,
      items: (bill.items || []).map((it, idx) => ({
        id: it.id || it._id || `item-${Date.now()}-${idx}`,
        productId: it.productId || "",
        name: it.name || it.item_name || "",
        category: it.category || "",
        quantity: parseFloat(it.quantity) || 1,
        rate: parseFloat(it.rate ?? it.price ?? 0),
        unit: it.unit || "pcs",
        hsnCode: it.hsnCode || it.hsn_code || "",
        serialNumber: it.serialNumber || "",
        warranty: it.warranty || "",
        batchNumber: it.batchNumber || "",
        mfgDate: it.mfgDate || "",
        expiryDate: it.expiryDate || "",
        total: parseFloat(it.total) || (parseFloat(it.quantity) * parseFloat(it.rate ?? it.price ?? 0)),
      })),
      total: bill.total,
      tax: bill.tax,
      discount: bill.discount || 0,
      freightCharges: bill.freightCharges || 0,
      laborCharges: bill.laborCharges || 0,
      packingForwardingCharges: bill.packingForwardingCharges || 0,
      agentName: bill.agentName || "",
      agentCommission: bill.agentCommission || 0,
      status: bill.status,
      priceLevel: bill.priceLevel || "retail",
      dueDate: bill.dueDate ? new Date(bill.dueDate).toISOString().split("T")[0] : "",
      termsAndConditions: bill.termsAndConditions || "",
    });
    setShowForm(true);
  };

  const handlePartyChange = (e) => {
    const partyId = e.target.value;
    if (!partyId) {
      setFormData({ ...formData, partyId: "", customerName: "", customerMobile: "", customerAddress: "", customerGst: "" });
      setSelectedPartyBalance(null);
      setQuickInsight(null); // Clear insights
      return;
    }
    const party = parties.find((p) => p._id === partyId);
    if (party) {
      setFormData({
        ...formData,
        partyId: party._id,
        customerName: party.name,
        customerMobile: party.phone || "",
        customerAddress: party.address || "",
        customerGst: party.gstNumber || "",
        priceLevel: party.priceLevel || "retail", // AUTO-SELECT Customer's Fixed Rate (A/B/C)
      });
      // Assuming party object has 'currentBalance' or 'balance'
      // Positive value usually means Udhar (Debit), Negative means Advance (Credit) depending on your backend logic
      // Here assuming > 0 is Udhar (Receivable)
      setSelectedPartyBalance(party.currentBalance ?? party.balance ?? 0);

      // --- PHASE 5: LIVE CUSTOMER INSIGHTS ---
      // Fetch quick summary for the selected party
      api.get(`/api/party/${partyId}/quick-summary`)
        .then(res => {
          if (res.data?.success && res.data.summary) {
            setQuickInsight(res.data.summary);
          }
        })
        .catch(err => {
          console.log("Could not fetch party quick summary.");
        });
    }
  };

  const handleScanSuccess = async (decodedText) => {
    setShowScanner(false);
    try {
      const product = inventory.find((p) => 
        (p.sku && String(p.sku).toLowerCase() === String(decodedText).toLowerCase()) || 
        (p.barcode && p.barcode === decodedText) ||
        (p.name && p.name.toLowerCase() === decodedText.toLowerCase())
      );

      if (product) {
        let appliedRate = product.sellingPrice || 0;
        if (formData.priceLevel === 'wholesale' && product.wholesalePrice) appliedRate = product.wholesalePrice;
        if (formData.priceLevel === 'special' && (product.dealerPrice || product.p3Rate || product.specialPrice)) {
          appliedRate = product.dealerPrice || product.p3Rate || product.specialPrice;
        }
        setNewItem({
          productId: product._id,
          name: product.name,
          category: product.category || "",
          quantity: 1,
          rate: appliedRate,
          unit: product.unit || "pcs",
          gstRate: Number(product.gstRate || 0),
          hsnCode: product.hsnCode || "",
          warranty: product.warrantyMonths ? `${product.warrantyMonths} Months` : "",
          serialNumber: "",
          batchNumber: "",
          mfgDate: "",
          expiryDate: product.expiryDate || "",
        });
        // Auto-focus on Quantity field so user can immediately type weight (e.g., 5 kg)
        setTimeout(() => document.getElementById('item-qty')?.focus(), 100);
      } else {
        // Barcode not found - Show Smart Modal
        setUnfoundBarcode(decodedText);
        setUnfoundAction('link');
        setUnfoundSearchQuery('');
        setUnfoundSelectedProduct(null);
        setNewProdData({ name: '', rate: '', unit: 'pcs' });
        setShowUnfoundModal(true);
      }
    } catch (err) {
      console.error("Error scanning product:", err);
    }
  };

  const handleLinkProduct = async () => {
    if (!unfoundSelectedProduct) return alert('Please select an existing product from the list.');
    setIsSavingProduct(true);
    try {
      await api.put(`/api/inventory/${unfoundSelectedProduct._id}`, { barcode: unfoundBarcode });
      
      // Update local inventory list
      setInventory(prev => prev.map(p => p._id === unfoundSelectedProduct._id ? { ...p, barcode: unfoundBarcode } : p));
      
      // Add to bill form
      let appliedRate = unfoundSelectedProduct.sellingPrice || unfoundSelectedProduct.price || 0;
      if (formData.priceLevel === 'wholesale' && unfoundSelectedProduct.wholesalePrice) appliedRate = unfoundSelectedProduct.wholesalePrice;
      if (formData.priceLevel === 'special' && (unfoundSelectedProduct.dealerPrice || unfoundSelectedProduct.p3Rate || unfoundSelectedProduct.specialPrice)) {
        appliedRate = unfoundSelectedProduct.dealerPrice || unfoundSelectedProduct.p3Rate || unfoundSelectedProduct.specialPrice;
      }
      setNewItem({
        productId: unfoundSelectedProduct._id,
        name: unfoundSelectedProduct.name,
        category: unfoundSelectedProduct.category || "",
        quantity: 1,
        rate: appliedRate,
        unit: unfoundSelectedProduct.unit || "pcs",
        gstRate: Number(unfoundSelectedProduct.gstRate || 0),
        hsnCode: unfoundSelectedProduct.hsnCode || "",
        warranty: unfoundSelectedProduct.warrantyMonths ? `${unfoundSelectedProduct.warrantyMonths} Months` : "",
        serialNumber: "",
        batchNumber: "",
        mfgDate: "",
        expiryDate: unfoundSelectedProduct.expiryDate || "",
      });
      setShowUnfoundModal(false);
      setTimeout(() => document.getElementById('item-qty')?.focus(), 100);
    } catch (err) {
      alert('Failed to link barcode to product: ' + (err.response?.data?.message || err.message));
    } finally {
      setIsSavingProduct(false);
    }
  };

  const handleCreateProduct = async () => {
    if (!newProdData.name || !newProdData.rate) return alert('Product Name and Price are required.');
    setIsSavingProduct(true);
    try {
      const payload = {
        name: newProdData.name,
        sellingPrice: parseFloat(newProdData.rate),
        costPrice: 0,
        category: 'General',
        unit: newProdData.unit || 'pcs',
        barcode: unfoundBarcode,
        currentStock: 0
      };
      const res = await api.post('/api/inventory', payload);
      const createdProd = res.data?.product || res.data;
      
      setInventory(prev => [...prev, createdProd]);
      setNewItem({ productId: createdProd._id, name: createdProd.name, category: createdProd.category || "", quantity: 1, rate: createdProd.sellingPrice || 0, unit: createdProd.unit || "pcs", hsnCode: createdProd.hsnCode || "", serialNumber: "", warranty: "", batchNumber: "", mfgDate: "", expiryDate: "" });
      setShowUnfoundModal(false);
      setTimeout(() => document.getElementById('item-qty')?.focus(), 100);
    } catch (err) {
      alert('Failed to create new product: ' + (err.response?.data?.message || err.message));
    } finally {
      setIsSavingProduct(false);
    }
  };

  const appendItemsAndRecalc = (newItemsArr, extraFields = {}) => {
    setFormData((prev) => {
      const normalized = (newItemsArr || []).map((it) => {
        const qty = Number(it.quantity ?? it.qty ?? 1);
        const rate = Number(it.rate ?? it.price ?? 0);
        const tot = Number(it.total ?? Number((qty * rate).toFixed(2)));
        return {
          ...it,
          id: it.id || (Date.now() + Math.random()),
          quantity: qty,
          rate,
          gstRate: Number(it.gstRate || 0),
          total: tot,
        };
      });
      const updatedItems = [...(prev.items || []), ...normalized];
      const newTotal = updatedItems.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
      const nextTax = computeInvoiceTax(updatedItems, prev.tax);
      return {
        ...prev,
        ...extraFields,
        items: updatedItems,
        total: Number(newTotal.toFixed(2)),
        tax: nextTax,
      };
    });
  };

  // NEW: Handle Hardware, Paints & TMT Steel Calculator Item Apply
  const handleApplyHardwareItem = (hwItem) => {
    const calculatedTotal = Math.round((parseFloat(hwItem.quantity) || 1) * (parseFloat(hwItem.rate) || 0));
    appendItemsAndRecalc([{
      productId: hwItem.productId || "",
      name: hwItem.name,
      category: hwItem.category || "Hardware",
      quantity: parseFloat(hwItem.quantity) || 1,
      rate: parseFloat(hwItem.rate) || 0,
      unit: hwItem.unit || "pcs",
      gstRate: Number(hwItem.gstRate || 0),
      total: calculatedTotal,
      notes: hwItem.notes || "",
      dimensions: hwItem.dimensions || "",
      shadeCode: hwItem.shadeCode || "",
      paintBase: hwItem.paintBase || ""
    }]);
  };

  // NEW: Handle Pharma Batch Item Apply
  const handleApplyPharmaItem = (pharmaItem) => {
    appendItemsAndRecalc([pharmaItem]);
  };

  // NEW: Handle Restaurant KOT Apply
  const handleApplyRestaurantKot = (kotData) => {
    appendItemsAndRecalc(kotData?.items || []);
  };

  // NEW: Handle Banquet Catering Apply
  const handleApplyBanquetItem = (banquetItem) => {
    appendItemsAndRecalc([banquetItem], {
      customerName: banquetItem.customerName || formData.customerName,
      customerMobile: banquetItem.customerMobile || formData.customerMobile,
    });
  };

  // NEW: Handle Gamezone Stations & Tokens Apply
  const handleApplyGamezoneItems = (gzItems) => {
    appendItemsAndRecalc(gzItems || []);
  };

  // NEW: Handle Electronics IMEI Item Apply
  const handleApplyImeiItem = (imeiItem) => {
    appendItemsAndRecalc([imeiItem]);
  };

  // NEW: Handle Electrical Wire Item Apply
  const handleApplyWireItem = (wireItem) => {
    appendItemsAndRecalc([wireItem]);
  };

  // NEW: Handle Salon Spa Service Apply
  const handleApplySalonService = (salonItem) => {
    appendItemsAndRecalc([salonItem]);
  };

  // NEW: Handle Automobile Job Card Apply
  const handleApplyJobCard = (autoItem) => {
    appendItemsAndRecalc([autoItem]);
  };

  // NEW: Handle Advanced Tatkal Quick Product Creation
  const handleQuickProductSave = async () => {
    if (!quickProduct.name || !quickProduct.retailPrice) return alert("Product Name and Retail Price are required!");
    try {
      // Final purchase rate after less
      const finalPurchaseRate = parseFloat(quickProduct.purchaseRate || 0) - parseFloat(quickProduct.purchaseDiscount || 0);
      const specPrice = parseFloat(quickProduct.specialPrice || quickProduct.retailPrice);

      const payload = {
        name: quickProduct.name,
        category: quickProduct.category || "General",
        sellingPrice: parseFloat(quickProduct.retailPrice), 
        wholesalePrice: parseFloat(quickProduct.wholesalePrice || quickProduct.retailPrice),
        dealerPrice: specPrice,
        p3Rate: specPrice,
        mrp: parseFloat(quickProduct.mrp || 0),
        costPrice: finalPurchaseRate,
        currentStock: parseFloat(quickProduct.currentStock || 0),
        unit: quickProduct.unit || "pcs",
        barcode: quickProduct.barcode || "",
        itemId: quickProduct.itemId || "",
        hsnCode: quickProduct.hsnCode || "",
        gstRate: parseFloat(quickProduct.gstRate || 0),
        expiryDate: quickProduct.expiryDate || null,
        warrantyMonths: quickProduct.warrantyMonths || "",
        size: quickProduct.size || "",
        color: quickProduct.color || ""
      };
      
      const res = await api.post('/api/inventory', payload);
      const newProd = res.data?.product || res.data;
      
      setInventory(prev => [...prev, newProd]);
      
      let appliedRate = payload.sellingPrice;
      if (formData.priceLevel === 'wholesale') appliedRate = payload.wholesalePrice;
      if (formData.priceLevel === 'special') appliedRate = payload.dealerPrice || specPrice;

      setNewItem({ productId: newProd._id, name: newProd.name, category: newProd.category || "", quantity: 1, rate: appliedRate, unit: newProd.unit || "pcs", gstRate: Number(newProd.gstRate || payload.gstRate || 0), hsnCode: newProd.hsnCode || "", serialNumber: "", warranty: newProd.warrantyMonths ? `${newProd.warrantyMonths} Months` : "", batchNumber: "", mfgDate: "", expiryDate: newProd.expiryDate || "" });
      
      setShowQuickProductModal(false);
      setQuickProduct({ name: '', itemId: '', barcode: '', hsnCode: '', gstRate: '', mrp: '', mrpDiscount: '', purchaseRate: '', purchaseDiscount: '', retailPrice: '', wholesalePrice: '', specialPrice: '', currentStock: '', unit: 'pcs', category: '', itemType: 'general', expiryDate: '', warrantyMonths: '', size: '', color: '' });
      setTimeout(() => document.getElementById('item-qty')?.focus(), 100);
    } catch (error) { 
      alert('Failed to create new product: ' + (error.response?.data?.message || error.message));
    }
  };

  const handleHandheldScan = async (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const code = e.target.value.trim();
      if (!code) return;
      await handleScanSuccess(code);
      e.target.value = ""; // Clear input for next scan
    }
  };

  const handleSchemeApplied = (result) => {
    // BUG-13: Prevent duplicate scheme application
    if (result.schemeId && appliedSchemeIds.has(result.schemeId)) {
      alert("यह स्कीम पहले से लागू है!");
      return;
    }

    // If scheme gives a flat discount
    if (result.discount > 0) {
      setFormData(prev => ({
        ...prev,
        discount: (prev.discount || 0) + result.discount
      }));
      alert(`Scheme Applied: ₹${result.discount} discount added!`);
    }

    // If scheme gives free items
    if (result.freeItems && result.freeItems.length > 0) {
      appendItemsAndRecalc(result.freeItems);
      alert(`Scheme Applied: ${result.freeItems.length} free item(s) added!`);
    }

    // Track applied scheme
    if (result.schemeId) {
      setAppliedSchemeIds(prev => new Set([...prev, result.schemeId]));
    }
  };

  // Tally-like navigation handler
  const handleEnterNavigation = (e, nextId) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (nextId === 'submit-item') {
        addItem();
        setTimeout(() => document.getElementById('item-name')?.focus(), 100);
      } else {
        document.getElementById(nextId)?.focus();
      }
    }
  };

  const handleLoadMore = () => {
    if (hasMore && !loadingMore && !loading) {
      loadBills(page + 1);
    }
  };

  const totalRevenue = filteredBills.reduce((sum, b) => {
    const amt = b.finalAmount !== undefined && b.finalAmount !== null ? Number(b.finalAmount) : ((Number(b.total) || 0) - (Number(b.discount) || 0));
    return sum + (isNaN(amt) ? 0 : amt);
  }, 0);
  const totalPending = filteredBills.filter((b) => b.status !== "paid").length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex justify-between items-start">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">Invoices</h1>
          <p className="text-gray-600 mt-1">Manage and track all your invoices</p>
        </div>
        <div className="flex gap-2">
        {heldBills.length > 0 && (
          <button
            onClick={() => setShowHeldBillsModal(true)}
            className="flex items-center gap-2 bg-amber-500 text-white px-4 py-2 rounded-lg hover:bg-amber-600 transition shadow-sm font-bold animate-pulse"
          >
            <PauseCircle size={20} />
            Restore Held ({heldBills.length})
          </button>
        )}
        <button
          onClick={() => navigate("/voice-assistant")}
          className="flex items-center gap-2 bg-gradient-to-r from-purple-600 to-indigo-600 text-white px-4 py-2 rounded-lg hover:from-purple-700 hover:to-indigo-700 transition shadow-sm font-bold cursor-pointer active:scale-95"
          title="बोलकर बिल बनाएं या इन्वेंटरी जोड़ें"
        >
          <Mic size={18} className="animate-pulse text-amber-300" />
          Voice Billing
        </button>
        <button
          onClick={() => navigate("/billing/parse")}
          className="flex items-center gap-2 bg-white border border-gray-300 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 transition"
        >
          <Camera size={20} />
          Scan Bill
        </button>
        <button
          onClick={() => navigate("/billing/return")}
          className="flex items-center gap-2 bg-white border border-gray-300 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 transition"
        >
          <RotateCcw size={20} />
          Sales Return
        </button>
        <button
          onClick={handleCreateInvoice}
          className="flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition"
        >
          <Plus size={20} />
          Create Invoice
        </button>
        </div>
      </div>

      {/* Quick Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <StatCard
          label="Total Revenue"
          value={`₹${totalRevenue.toLocaleString()}`}
          change="+2.3%"
          icon="📊"
        />
        <StatCard label="Total Invoices" value={filteredBills.length} icon="📄" />
        <StatCard label="Pending Payment" value={totalPending} icon="⏳" />
      </div>

      {/* Search & Filter */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4">
        <div className="flex gap-4 flex-wrap">
          <div className="flex-1 min-w-[200px] relative flex items-center">
            <Search className="absolute left-3 top-3 text-gray-400" size={20} />
            <input
              type="text"
              placeholder="बोलकर या लिखकर बिल खोजें (e.g. 101500, 6500, नकद, ग्राहक)..."
              className="w-full pl-10 pr-12 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <button
              type="button"
              onClick={handleToggleVoiceSearch}
              className={`absolute right-2 p-1.5 rounded-lg transition cursor-pointer ${
                isVoiceSearching 
                  ? "bg-rose-500 text-white animate-pulse ring-2 ring-rose-300" 
                  : "text-gray-400 hover:text-blue-600 hover:bg-gray-100"
              }`}
              title={isVoiceSearching ? "सुन रहे हैं... बोलना बंद करने के लिए क्लिक करें" : "बोलकर बिल खोजें (Voice Search Invoices)"}
            >
              <Mic size={18} className={isVoiceSearching ? "animate-bounce text-white" : ""} />
            </button>
          </div>

          <select
            className="px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All Status</option>
            <option value="draft">Draft</option>
            <option value="issued">Credit (Udhar)</option>
            <option value="paid">Cash</option>
            <option value="cancelled">Cancelled</option>
          </select>

          <div className="flex items-center">
            <button
              onClick={() => setDayFilter(dayFilter === 'today' ? 'all' : 'today')}
              className={`px-3 py-2 rounded-lg border ${dayFilter === 'today' ? 'bg-blue-600 text-white' : 'bg-white text-gray-700'}`}
            >
              {dayFilter === 'today' ? 'Showing: Today' : 'Show Today'}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              const csvRows = [
                ["Bill No", "Date", "Customer", "Mobile", "Status", "Total", "Tax", "Discount", "Final Amount"].join(","),
                ...filteredBills.map((b) => [
                  `"${b.billNumber || ""}"`,
                  `"${b.date ? new Date(b.date).toLocaleDateString("en-IN") : ""}"`,
                  `"${(b.customerName || "").replace(/"/g, '""')}"`,
                  `"${b.customerMobile || ""}"`,
                  `"${b.status || ""}"`,
                  Number(b.total || 0),
                  Number(b.tax || 0),
                  Number(b.discountAmount ?? b.discount ?? 0),
                  Number(b.finalAmount ?? b.total ?? 0)
                ].join(","))
              ].join("\n");
              const blob = new Blob([csvRows], { type: "text/csv;charset=utf-8;" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `Bills_Export_${new Date().toISOString().slice(0, 10)}.csv`;
              a.click();
              URL.revokeObjectURL(url);
            }}
            className="flex items-center gap-2 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 cursor-pointer"
          >
            <Download size={18} />
            Export
          </button>
        </div>
      </div>

      {/* Create Form */}
      {showForm && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
          <h2 className="text-xl font-bold text-gray-900 mb-4">
            {editingId ? "Edit Invoice" : "Create New Invoice"}
          </h2>

          {isComposition && (
            <div className="mb-6 p-3 bg-orange-50 border border-orange-200 rounded-lg text-orange-800 text-sm font-bold text-center uppercase tracking-wide">
              Composition Scheme
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Basic Info */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-gray-700 mb-1">Select Party (Optional)</label>
                <select
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  onChange={handlePartyChange}
                  value={formData.partyId || ""}
                >
                  <option value="">-- Select Customer --</option>
                  {parties.map((p) => (
                    <option key={p._id} value={p._id}>{p.name} {p.phone ? `(${p.phone})` : ''}</option>
                  ))}
                </select>
                {selectedPartyBalance !== null && (
                  <div className="flex items-center justify-between mt-1">
                    <p className={`text-sm font-semibold ${selectedPartyBalance > 0 ? 'text-red-600' : 'text-green-600'}`}>
                      {selectedPartyBalance > 0 ? `Pending Balance (Udhar): ₹${selectedPartyBalance}` : `Advance Balance: ₹${Math.abs(selectedPartyBalance)}`}
                    </p>
                    {selectedPartyBalance > 0 && (
                      <UdharReminder partyName={formData.customerName} mobileNumber={formData.customerMobile} pendingAmount={selectedPartyBalance} />
                    )}
                  </div>
                )}
                {quickInsight && (
                  <div className="mt-2 p-2 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800 font-medium">
                    ⚡ Last Purchase: <span className="font-bold">{new Date(quickInsight.lastPurchaseDate).toLocaleDateString()}</span> for <span className="font-bold">₹{quickInsight.lastPurchaseAmount}</span>
                  </div>
                )}

                {/* 💳 PARTY CREDIT LIMIT & UDHAR BREAKDOWN CARD */}
                {(() => {
                  if (!formData.partyId) return null;
                  const selectedPartyObj = parties.find(p => p._id === formData.partyId);
                  if (!selectedPartyObj) return null;

                  const partyLimit = Number(selectedPartyObj.creditLimit || 0);
                  const currentPendingUdhar = Number(selectedPartyBalance || 0);
                  const currentBillAmt = Number((formData.total + (parseFloat(formData.tax) || 0) - (parseFloat(formData.discount) || 0) + (parseFloat(formData.freightCharges) || 0) + (parseFloat(formData.laborCharges) || 0) + (parseFloat(formData.packingForwardingCharges) || 0)) || 0);
                  const projectedTotal = currentPendingUdhar + currentBillAmt;
                  const remainingLimit = Math.max(0, partyLimit - projectedTotal);
                  const limitUsagePercent = partyLimit > 0 ? Math.min(100, Math.round((projectedTotal / partyLimit) * 100)) : 0;

                  return (
                    <div className="mt-2.5 p-3.5 bg-gradient-to-br from-indigo-50/90 via-slate-50 to-blue-50/70 border border-indigo-200/90 rounded-2xl space-y-2 shadow-2xs">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <CreditCard size={16} className="text-indigo-600" />
                          <span className="text-xs font-black text-indigo-950 uppercase tracking-wide">
                            पार्टी क्रेडिट लिमिट एवं उधारी स्थिति
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleOpenCreditLimitModal(selectedPartyObj)}
                          className="px-2.5 py-1 bg-white hover:bg-indigo-50 text-indigo-700 font-bold text-[11px] rounded-lg border border-indigo-300 shadow-2xs flex items-center gap-1 cursor-pointer transition active:scale-95"
                        >
                          <span>✏️ {partyLimit > 0 ? "लिमिट बदलें" : "+ लिमिट सेट करें"}</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-xs">
                        <div className="bg-white/90 p-2 rounded-xl border border-indigo-100/80">
                          <span className="text-[10px] text-slate-500 font-bold block">स्वीकृत लिमिट</span>
                          <span className="font-black text-slate-800">
                            {partyLimit > 0 ? `₹${partyLimit.toLocaleString('en-IN')}` : "कोई लिमिट नहीं"}
                          </span>
                        </div>
                        <div className="bg-white/90 p-2 rounded-xl border border-indigo-100/80">
                          <span className="text-[10px] text-slate-500 font-bold block">मौजूदा बकाया</span>
                          <span className={`font-black ${currentPendingUdhar > 0 ? 'text-rose-600' : 'text-slate-800'}`}>
                            ₹{currentPendingUdhar.toLocaleString('en-IN')}
                          </span>
                        </div>
                        <div className="bg-white/90 p-2 rounded-xl border border-indigo-100/80">
                          <span className="text-[10px] text-slate-500 font-bold block">इस बिल के बाद कुल</span>
                          <span className="font-black text-indigo-900">
                            ₹{projectedTotal.toLocaleString('en-IN')}
                          </span>
                        </div>
                        <div className="bg-white/90 p-2 rounded-xl border border-indigo-100/80">
                          <span className="text-[10px] text-slate-500 font-bold block">बची हुई लिमिट</span>
                          <span className={`font-black ${partyLimit > 0 && projectedTotal > partyLimit ? 'text-rose-600' : 'text-emerald-700'}`}>
                            {partyLimit > 0 ? `₹${remainingLimit.toLocaleString('en-IN')}` : "असीमित"}
                          </span>
                        </div>
                      </div>

                      {partyLimit > 0 && (
                        <div className="pt-1">
                          <div className="flex justify-between items-center text-[10px] text-slate-600 font-bold mb-1">
                            <span>लिमिट उपयोग: {limitUsagePercent}%</span>
                            {projectedTotal > partyLimit && (
                              <span className="text-rose-600 font-black">⚠️ स्वीकृत लिमिट से अधिक (Limit Exceeded)!</span>
                            )}
                          </div>
                          <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 rounded-full ${
                                limitUsagePercent > 90 ? 'bg-rose-500' : limitUsagePercent > 70 ? 'bg-amber-500' : 'bg-emerald-500'
                              }`}
                              style={{ width: `${limitUsagePercent}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Invoice Number (बिल नं.)</label>
                <input
                  type="text"
                  placeholder="Auto-generated"
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={formData.billNumber}
                  onChange={(e) =>
                    setFormData({ ...formData, billNumber: e.target.value })
                  }
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-sm font-medium text-amber-900 mb-1">📖 बुक नं. (उदा. 87 या 87/37)</label>
                  <input
                    type="text"
                    placeholder="उदा. 87 या 87/37"
                    className="w-full px-3 py-2 border border-amber-300 rounded-lg bg-amber-50/50 font-semibold focus:outline-none focus:ring-2 focus:ring-amber-500"
                    value={formData.bookNo || ""}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val.includes('/')) {
                        const parts = val.split('/');
                        setFormData({ ...formData, bookNo: parts[0]?.trim() || '', pageNo: parts[1]?.trim() || '' });
                      } else {
                        setFormData({ ...formData, bookNo: val });
                      }
                    }}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-amber-900 mb-1">📄 पेज नं. (Page #)</label>
                  <input
                    type="text"
                    placeholder="उदा. 25"
                    className="w-full px-3 py-2 border border-amber-300 rounded-lg bg-amber-50/50 font-semibold focus:outline-none focus:ring-2 focus:ring-amber-500"
                    value={formData.pageNo || ""}
                    onChange={(e) =>
                      setFormData({ ...formData, pageNo: e.target.value })
                    }
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">📅 Invoice Date (बिल दिनांक) *</label>
                <input
                  type="date"
                  required
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold text-gray-800"
                  value={formData.date || new Date().toISOString().slice(0, 10)}
                  onChange={(e) =>
                    setFormData({ ...formData, date: e.target.value })
                  }
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Customer Name</label>
              <input
                type="text"
                placeholder="Customer Name"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={formData.customerName}
                onChange={(e) =>
                  setFormData({ ...formData, customerName: e.target.value })
                }
                required
              />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Mobile Number</label>
                <input
                  type="text"
                  placeholder="Customer Mobile"
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={formData.customerMobile}
                  onChange={(e) =>
                    setFormData({ ...formData, customerMobile: e.target.value })
                  }
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Due Date</label>
                <input
                  type="date"
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={formData.dueDate}
                  onChange={(e) =>
                    setFormData({ ...formData, dueDate: e.target.value })
                  }
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Site Name (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g., Construction Site A"
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={formData.siteName}
                  onChange={(e) =>
                    setFormData({ ...formData, siteName: e.target.value })
                  }
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Price Level / Category</label>
                <select
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium text-purple-700 bg-purple-50"
                  value={formData.priceLevel}
                  onChange={(e) =>
                    setFormData({ ...formData, priceLevel: e.target.value })
                  }
                >
                  <option value="retail">Rate A (Retail)</option>
                  <option value="wholesale">Rate B (Wholesale)</option>
                  <option value="special">Rate C (Special)</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Salesman / Staff</label>
                <select
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={formData.salesmanId || ""}
                  onChange={(e) => setFormData({ ...formData, salesmanId: e.target.value })}
                >
                  <option value="">-- Select Salesman --</option>
                  {staff.map((s) => (
                    <option key={s._id} value={s._id}>{s.name} {s.role ? `(${s.role})` : ''}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
                <select
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={formData.status}
                  onChange={(e) =>
                    setFormData({ ...formData, status: e.target.value })
                  }
                >
                  <option value="draft">Draft</option>
                  <option value="issued">Credit (Udhar)</option>
                  <option value="paid">Cash</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>

              {/* Udhar Terms & Conditions Config (Due Date & Interest Rate) */}
              {formData.status === "issued" && (
                <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-amber-50/70 border border-amber-200 rounded-2xl shadow-2xs">
                  <div>
                    <label className="block text-xs font-bold text-amber-900 mb-1 flex items-center gap-1">
                      <Calendar size={13} className="text-amber-700" /> भुगतान देय तारीख (Due Date)
                    </label>
                    <input
                      type="date"
                      className="w-full px-3 py-1.5 border border-amber-300 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-amber-500 font-bold text-slate-800"
                      value={formData.dueDate || ""}
                      onChange={(e) => setFormData({ ...formData, dueDate: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-amber-900 mb-1 flex items-center gap-1">
                      <Percent size={13} className="text-amber-700" /> विलंब ब्याज दर (% प्रति माह) - 0% यदि कोई ब्याज नहीं
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="10"
                      placeholder="2"
                      className="w-full px-3 py-1.5 border border-amber-300 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-amber-500 font-bold text-slate-800"
                      value={formData.lateInterestPercent ?? 2}
                      onChange={(e) => setFormData({ ...formData, lateInterestPercent: parseFloat(e.target.value) || 0 })}
                    />
                  </div>
                </div>
              )}
              
              {/* Agent / Broker Details */}
              <div className="md:col-span-2 flex gap-4 bg-orange-50 p-3 rounded-lg border border-orange-100 mt-2">
                <div className="flex-1">
                  <label className="block text-xs font-bold text-orange-800 uppercase tracking-wide mb-1">Broker / Agent / Plumber Name</label>
                  <input type="text" placeholder="e.g. Ramesh Painter" className="w-full px-3 py-2 border border-orange-200 rounded focus:outline-none focus:ring-2 focus:ring-orange-500" value={formData.agentName} onChange={(e) => setFormData({ ...formData, agentName: e.target.value })} />
                </div>
                <div className="w-1/3">
                  <label className="block text-xs font-bold text-orange-800 uppercase tracking-wide mb-1">Agent Commission (₹)</label>
                  <input type="number" placeholder="0.00" className="w-full px-3 py-2 border border-orange-200 rounded focus:outline-none focus:ring-2 focus:ring-orange-500 text-right" value={formData.agentCommission || ""} onChange={(e) => setFormData({ ...formData, agentCommission: parseFloat(e.target.value) || 0 })} />
                </div>
              </div>

              {/* 📸 Handover Photo Evidence (Court-Proof Evidence) */}
              <div className="md:col-span-2 bg-slate-50 border border-slate-200 p-4 rounded-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-slate-800">
                    <Camera size={18} className="text-indigo-600" />
                    <span className="text-xs font-black uppercase tracking-wide">
                      काउण्टर / सामान डिलीवरी फोटो (Handover Evidence)
                    </span>
                    <span className="text-[10px] bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-full font-bold">
                      अकाट्य कानूनी साक्ष्य
                    </span>
                  </div>

                  {capturingLocation && (
                    <span className="text-[11px] text-amber-600 font-bold flex items-center gap-1 animate-pulse">
                      <MapPin size={13} /> GPS लोकेशन प्राप्त हो रही है...
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-500">
                  सामान सुपुर्द करते समय ग्राहक या माल की काउण्टर फोटो खींचें। ऐप इसमें तारीख, समय व GPS लोकेशन जोड़कर कोर्ट के लिए सुरक्षित रखेगा।
                </p>

                {/* Hidden file inputs */}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  ref={cameraInputRef}
                  className="hidden"
                  onChange={handlePhotoCapture}
                />
                <input
                  type="file"
                  accept="image/*"
                  ref={galleryInputRef}
                  className="hidden"
                  onChange={handlePhotoCapture}
                />

                {handoverPhoto ? (
                  <div className="flex items-center gap-4 bg-white p-3 rounded-xl border border-emerald-300 shadow-2xs">
                    <img
                      src={handoverPhoto}
                      alt="Handover Preview"
                      className="w-16 h-16 rounded-lg object-cover border border-slate-200 shadow-xs"
                    />
                    <div className="flex-1 text-xs space-y-0.5">
                      <div className="font-black text-emerald-700 flex items-center gap-1">
                        <CheckCircle2 size={14} /> काउण्टर फोटो सफलतापूर्वक संलग्न
                      </div>
                      {handoverGeoLocation && (
                        <div className="text-[11px] text-slate-600 font-mono flex items-center gap-1">
                          <MapPin size={12} className="text-indigo-600" />
                          <span>GPS: {handoverGeoLocation.latitude.toFixed(4)}°N, {handoverGeoLocation.longitude.toFixed(4)}°E</span>
                        </div>
                      )}
                      <p className="text-[10px] text-slate-400">यह फोटो बिल व कानूनी रिकॉर्ड में सुरक्षित रहेगी</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setHandoverPhoto("");
                        setHandoverGeoLocation(null);
                      }}
                      className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold text-xs rounded-lg border border-rose-200 transition cursor-pointer"
                    >
                      हटाएं
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2.5">
                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      className="flex-1 py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs rounded-xl flex items-center justify-center gap-2 shadow-xs cursor-pointer active:scale-98 transition"
                    >
                      <Camera size={16} />
                      <span>📸 कैमरा से काउण्टर फोटो खींचें</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => galleryInputRef.current?.click()}
                      className="py-2.5 px-4 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 border border-slate-300 shadow-2xs cursor-pointer transition"
                    >
                      <UploadCloud size={15} />
                      <span>गैलरी / फाइल</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Add Items Section */}
            <div className="border-t pt-6">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-lg font-semibold text-gray-800">Product Details</h3>
                <button
                  type="button"
                  onClick={() => setShowScanner(!showScanner)}
                  className="flex items-center gap-2 text-blue-600 hover:bg-blue-50 px-3 py-1 rounded-lg transition"
                >
                  <Scan size={18} />
                  {showScanner ? "Close Scanner" : "Scan Product"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowSchemeModal(true)}
                  className="flex items-center gap-2 text-purple-600 hover:bg-purple-50 px-3 py-1 rounded-lg transition ml-2"
                >
                  <Gift size={18} /> Apply Scheme
                </button>
              </div>

              {showScanner && (
                <div className="mb-4">
                  <BarcodeScanner onScanSuccess={handleScanSuccess} onScanFailure={(err) => console.log(err)} />
                </div>
              )}

              <SchemeApplyModel 
                isOpen={showSchemeModal} 
                onClose={() => setShowSchemeModal(false)}
                cartItems={formData.items}
                onApply={handleSchemeApplied}
              />

              {/* Smart Unfound Barcode Modal */}
              {showUnfoundModal && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60] p-4">
                  <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-6 relative">
                    <button onClick={() => setShowUnfoundModal(false)} className="absolute top-4 right-4 text-gray-400 hover:text-gray-700">
                      <X size={24} />
                    </button>
                    <h2 className="text-xl font-bold text-gray-900 mb-1">Barcode Not Found!</h2>
                    <p className="text-gray-600 mb-4 text-sm">Scanned Code: <span className="font-mono bg-gray-100 border border-gray-200 px-2 py-1 rounded text-blue-600">{unfoundBarcode}</span></p>

                    <div className="flex border-b border-gray-200 mb-5">
                      <button
                        type="button"
                        className={`flex-1 py-2 font-medium text-sm transition ${unfoundAction === 'link' ? 'text-blue-600 border-b-2 border-blue-600' : 'text-gray-500 hover:text-gray-700'}`}
                        onClick={() => setUnfoundAction('link')}
                      >
                        Link to Existing
                      </button>
                      <button
                        type="button"
                        className={`flex-1 py-2 font-medium text-sm transition ${unfoundAction === 'create' ? 'text-blue-600 border-b-2 border-blue-600' : 'text-gray-500 hover:text-gray-700'}`}
                        onClick={() => setUnfoundAction('create')}
                      >
                        Create New
                      </button>
                    </div>

                    {unfoundAction === 'link' ? (
                      <div className="space-y-4">
                        <input
                          type="text"
                          placeholder="Search your inventory (e.g. Parle G)..."
                          className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                          value={unfoundSearchQuery}
                          onChange={(e) => {
                            const val = e.target.value;
                            setUnfoundSearchQuery(val);
                            if (val.length > 0) setUnfoundFilteredInventory(inventory.filter(p => p.name.toLowerCase().includes(val.toLowerCase())));
                            else setUnfoundFilteredInventory([]);
                          }}
                        />
                        {unfoundFilteredInventory.length > 0 && (
                          <div className="border border-gray-200 rounded-lg max-h-40 overflow-y-auto bg-gray-50">
                            {unfoundFilteredInventory.map(item => (
                              <div key={item._id} onClick={() => { setUnfoundSelectedProduct(item); setUnfoundSearchQuery(item.name); setUnfoundFilteredInventory([]); }} className={`p-3 border-b border-gray-200 last:border-0 cursor-pointer hover:bg-blue-50 transition ${unfoundSelectedProduct?._id === item._id ? 'bg-blue-100 text-blue-800 font-medium' : 'text-gray-700'}`}>
                                {item.name} <span className="text-xs text-gray-500 float-right">₹{item.sellingPrice || item.price}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        <button type="button" onClick={handleLinkProduct} disabled={isSavingProduct || !unfoundSelectedProduct} className="w-full bg-blue-600 text-white font-bold py-2.5 rounded-lg hover:bg-blue-700 disabled:bg-gray-400 transition">
                          {isSavingProduct ? "Linking..." : "Link Barcode & Add to Bill"}
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <input type="text" placeholder="Product Name" className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none" value={newProdData.name} onChange={e => setNewProdData({...newProdData, name: e.target.value})} />
                        <input type="number" placeholder="Selling Price (₹)" className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none" value={newProdData.rate} onChange={e => setNewProdData({...newProdData, rate: e.target.value})} />
                        <input type="text" placeholder="Unit (pcs, kg, ltr...)" className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none" value={newProdData.unit} onChange={e => setNewProdData({...newProdData, unit: e.target.value})} />
                        <button type="button" onClick={handleCreateProduct} disabled={isSavingProduct || !newProdData.name || !newProdData.rate} className="w-full bg-green-600 text-white font-bold py-2.5 rounded-lg hover:bg-green-700 disabled:bg-gray-400 transition">
                          {isSavingProduct ? "Saving..." : "Save Product & Add to Bill"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Handheld Scanner Input */}
              <div className="mb-4 bg-blue-50 p-3 rounded-lg border border-blue-100">
                <label className="text-xs font-bold text-blue-800 mb-1 block uppercase tracking-wide">⚡ Supermarket Quick Scan</label>
                <input
                  type="text"
                  placeholder="Click here & scan barcode with handheld scanner..."
                  className="w-full px-3 py-2 border border-blue-300 bg-white rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                  onKeyDown={handleHandheldScan}
                />
              </div>

              <div className="space-y-3 bg-gray-50 p-4 rounded-lg mb-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  {/* ⚡ TOP 20-30 DAILY FREQUENT ITEMS QUICK-PICK BAR */}
                  <div className="col-span-12 bg-gradient-to-r from-amber-500/10 via-orange-500/10 to-amber-500/10 border border-amber-300 p-2.5 rounded-xl mb-2 space-y-1">
                    <div className="flex justify-between items-center text-xs font-black text-amber-950">
                      <span>⚡ अक्सर बिकने वाले टॉप 20-30 सामान (1-Click Fast Pick):</span>
                      <span className="text-[10px] text-amber-800 font-bold">1-क्लिक में बिल में जोड़ें</span>
                    </div>
                    <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                      {(inventory || []).slice(0, 30).map(qIt => (
                        <button
                          key={qIt._id || qIt.id}
                          type="button"
                          onClick={() => {
                            let sp = Number(qIt.sellingPrice || qIt.price || 0);
                            if (formData.priceLevel === 'wholesale' && qIt.wholesalePrice) sp = Number(qIt.wholesalePrice);
                            if (formData.priceLevel === 'special' && (qIt.dealerPrice || qIt.p3Rate || qIt.specialPrice)) sp = Number(qIt.dealerPrice || qIt.p3Rate || qIt.specialPrice);
                            const prodId = qIt._id || qIt.id;
                            const existing = (formData.items || []).find(i => i.productId === prodId);
                            if (existing) {
                              handleItemChange(existing.id, 'quantity', (Number(existing.quantity) || 0) + 1);
                            } else {
                              appendItemsAndRecalc([{
                                productId: prodId,
                                name: qIt.name,
                                category: qIt.category || "General",
                                quantity: 1,
                                rate: sp,
                                unit: qIt.unit || "pcs",
                                gstRate: Number(qIt.gstRate || 0),
                                hsnCode: qIt.hsnCode || "",
                                total: sp,
                                discountPercent: 0,
                                discountAmount: 0
                              }]);
                            }
                          }}
                          className="px-2.5 py-1 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg text-left transition cursor-pointer shadow-xs whitespace-nowrap flex items-center gap-1.5"
                        >
                          <span className="font-extrabold text-xs text-slate-800">{qIt.name}</span>
                          <span className="font-black text-xs text-emerald-700 bg-emerald-50 px-1 py-0.2 rounded">₹{qIt.sellingPrice || qIt.price || 0}</span>
                          <span className="text-amber-700 font-black text-xs">+</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 🔍 Category -> Group -> Brand -> Search Catalog Picker */}
                  <div className="md:col-span-6 mb-2 p-2.5 bg-indigo-50/60 border border-indigo-200 rounded-xl space-y-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-xs font-black text-indigo-950">
                        🔍 श्रेणी → ग्रुप → ब्रांड → नाम / SKU से खोजें (⬆️⬇️ Arrow + Enter या Mouse से जोड़ें)
                      </span>
                      {(billCatFilter || billGroupFilter || billBrandFilter || billProdSearch || billSkuSearch) && (
                        <button
                          type="button"
                          onClick={() => {
                            setBillCatFilter("");
                            setBillGroupFilter("");
                            setBillBrandFilter("");
                            setBillProdSearch("");
                            setBillSkuSearch("");
                            setBillCatalogActiveIdx(0);
                          }}
                          className="text-[11px] font-bold text-rose-600 hover:underline"
                        >
                          फ़िल्टर साफ़ करें (Clear)
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                      <select
                        value={billCatFilter}
                        onChange={(e) => {
                          setBillCatFilter(e.target.value);
                          setBillGroupFilter("");
                          setBillBrandFilter("");
                          setBillCatalogActiveIdx(0);
                        }}
                        className="px-2.5 py-1.5 bg-white border border-indigo-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-400"
                      >
                        <option value="">1. सभी श्रेणियां ({billCategoriesList.length})</option>
                        {billCategoriesList.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>

                      <select
                        value={billGroupFilter}
                        onChange={(e) => {
                          setBillGroupFilter(e.target.value);
                          setBillBrandFilter("");
                          setBillCatalogActiveIdx(0);
                        }}
                        className="px-2.5 py-1.5 bg-white border border-indigo-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-400"
                      >
                        <option value="">2. सभी ग्रुप ({billGroupsList.length})</option>
                        {billGroupsList.map((g) => (
                          <option key={g} value={g}>{g}</option>
                        ))}
                      </select>

                      <select
                        value={billBrandFilter}
                        onChange={(e) => {
                          setBillBrandFilter(e.target.value);
                          setBillCatalogActiveIdx(0);
                        }}
                        className="px-2.5 py-1.5 bg-white border border-indigo-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-400"
                      >
                        <option value="">3. सभी ब्रांड्स ({billBrandsList.length})</option>
                        {billBrandsList.map((b) => (
                          <option key={b} value={b}>{b}</option>
                        ))}
                      </select>

                      <input
                        type="text"
                        value={billProdSearch}
                        onChange={(e) => {
                          setBillProdSearch(e.target.value);
                          setBillCatalogActiveIdx(0);
                        }}
                        onKeyDown={(e) => {
                          if (!scoredBillingCatalog.length) return;
                          if (e.key === "ArrowDown") {
                            e.preventDefault();
                            const nextIdx = (billCatalogActiveIdx + 1) % scoredBillingCatalog.length;
                            setBillCatalogActiveIdx(nextIdx);
                            billCatalogOptionRefs.current[nextIdx]?.scrollIntoView({ block: "nearest" });
                          } else if (e.key === "ArrowUp") {
                            e.preventDefault();
                            const prevIdx = (billCatalogActiveIdx - 1 + scoredBillingCatalog.length) % scoredBillingCatalog.length;
                            setBillCatalogActiveIdx(prevIdx);
                            billCatalogOptionRefs.current[prevIdx]?.scrollIntoView({ block: "nearest" });
                          } else if (e.key === "Enter") {
                            const selectedEntry = scoredBillingCatalog[billCatalogActiveIdx] || scoredBillingCatalog[0];
                            if (!selectedEntry) return;
                            e.preventDefault();
                            const qIt = selectedEntry.product;
                            let sp = Number(qIt.sellingPrice || qIt.price || 0);
                            if (formData.priceLevel === 'wholesale' && qIt.wholesalePrice) sp = Number(qIt.wholesalePrice);
                            if (formData.priceLevel === 'special' && (qIt.dealerPrice || qIt.p3Rate || qIt.specialPrice)) sp = Number(qIt.dealerPrice || qIt.p3Rate || qIt.specialPrice);
                            const prodId = qIt._id || qIt.id;
                            const existing = (formData.items || []).find(i => i.productId === prodId);
                            if (existing) {
                              handleItemChange(existing.id, 'quantity', (Number(existing.quantity) || 0) + 1);
                            } else {
                              appendItemsAndRecalc([{
                                productId: prodId,
                                name: qIt.name,
                                category: qIt.category || "General",
                                quantity: 1,
                                rate: sp,
                                unit: qIt.unit || "pcs",
                                gstRate: Number(qIt.gstRate || 0),
                                hsnCode: qIt.hsnCode || "",
                                total: sp,
                                discountPercent: 0,
                                discountAmount: 0
                              }]);
                            }
                          }
                        }}
                        placeholder="4. नाम (जैसे upvc pipe)..."
                        className="px-2.5 py-1.5 bg-white border border-indigo-200 rounded-lg text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-400"
                      />

                      <input
                        type="text"
                        value={billSkuSearch}
                        onChange={(e) => {
                          setBillSkuSearch(e.target.value);
                          setBillCatalogActiveIdx(0);
                        }}
                        onKeyDown={(e) => {
                          if (!scoredBillingCatalog.length) return;
                          if (e.key === "ArrowDown") {
                            e.preventDefault();
                            const nextIdx = (billCatalogActiveIdx + 1) % scoredBillingCatalog.length;
                            setBillCatalogActiveIdx(nextIdx);
                            billCatalogOptionRefs.current[nextIdx]?.scrollIntoView({ block: "nearest" });
                          } else if (e.key === "ArrowUp") {
                            e.preventDefault();
                            const prevIdx = (billCatalogActiveIdx - 1 + scoredBillingCatalog.length) % scoredBillingCatalog.length;
                            setBillCatalogActiveIdx(prevIdx);
                            billCatalogOptionRefs.current[prevIdx]?.scrollIntoView({ block: "nearest" });
                          } else if (e.key === "Enter") {
                            const selectedEntry = scoredBillingCatalog[billCatalogActiveIdx] || scoredBillingCatalog[0];
                            if (!selectedEntry) return;
                            e.preventDefault();
                            const qIt = selectedEntry.product;
                            let sp = Number(qIt.sellingPrice || qIt.price || 0);
                            if (formData.priceLevel === 'wholesale' && qIt.wholesalePrice) sp = Number(qIt.wholesalePrice);
                            if (formData.priceLevel === 'special' && (qIt.dealerPrice || qIt.p3Rate || qIt.specialPrice)) sp = Number(qIt.dealerPrice || qIt.p3Rate || qIt.specialPrice);
                            const prodId = qIt._id || qIt.id;
                            const existing = (formData.items || []).find(i => i.productId === prodId);
                            if (existing) {
                              handleItemChange(existing.id, 'quantity', (Number(existing.quantity) || 0) + 1);
                            } else {
                              appendItemsAndRecalc([{
                                productId: prodId,
                                name: qIt.name,
                                category: qIt.category || "General",
                                quantity: 1,
                                rate: sp,
                                unit: qIt.unit || "pcs",
                                gstRate: Number(qIt.gstRate || 0),
                                hsnCode: qIt.hsnCode || "",
                                total: sp,
                                discountPercent: 0,
                                discountAmount: 0
                              }]);
                            }
                          }
                        }}
                        placeholder="5. 🔖 SKU / Barcode..."
                        className="px-2.5 py-1.5 bg-white border border-indigo-200 rounded-lg text-xs font-mono font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-400"
                      />
                    </div>

                    {(billCatFilter || billGroupFilter || billBrandFilter || billProdSearch || billSkuSearch) && (
                      <div className="max-h-96 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 pt-1">
                        {scoredBillingCatalog.length === 0 ? (
                          <div className="col-span-full text-center text-xs text-slate-500 py-2">
                            इस फ़िल्टर में कोई सामान नहीं मिला।
                          </div>
                        ) : (
                          scoredBillingCatalog.map(({ product: qIt, fullMatch }, idx) => {
                            let sp = Number(qIt.sellingPrice || qIt.price || 0);
                            if (formData.priceLevel === 'wholesale' && qIt.wholesalePrice) sp = Number(qIt.wholesalePrice);
                            if (formData.priceLevel === 'special' && (qIt.dealerPrice || qIt.p3Rate || qIt.specialPrice)) sp = Number(qIt.dealerPrice || qIt.p3Rate || qIt.specialPrice);
                            const grpName = getProductGroup(qIt);
                            const brName = getProductBrand(qIt);
                            const isActiveCursor = idx === billCatalogActiveIdx;
                            const combinedHighlightQuery = [billProdSearch, billSkuSearch].filter(Boolean).join(' ');
                            return (
                              <button
                                key={`cat_${qIt._id || qIt.id}`}
                                ref={(el) => { billCatalogOptionRefs.current[idx] = el; }}
                                type="button"
                                onMouseEnter={() => setBillCatalogActiveIdx(idx)}
                                onClick={() => {
                                  const prodId = qIt._id || qIt.id;
                                  const existing = (formData.items || []).find(i => i.productId === prodId);
                                  if (existing) {
                                    handleItemChange(existing.id, 'quantity', (Number(existing.quantity) || 0) + 1);
                                  } else {
                                    appendItemsAndRecalc([{
                                      productId: prodId,
                                      name: qIt.name,
                                      category: qIt.category || "General",
                                      quantity: 1,
                                      rate: sp,
                                      unit: qIt.unit || "pcs",
                                      gstRate: Number(qIt.gstRate || 0),
                                      hsnCode: qIt.hsnCode || "",
                                      total: sp,
                                      discountPercent: 0,
                                      discountAmount: 0
                                    }]);
                                  }
                                }}
                                className={`p-2 rounded-lg flex items-center justify-between gap-2 text-left transition cursor-pointer border ${
                                  isActiveCursor
                                    ? "bg-indigo-100 border-indigo-600 ring-2 ring-indigo-500 shadow-sm"
                                    : fullMatch && (billProdSearch || billSkuSearch)
                                    ? "bg-amber-50/70 hover:bg-amber-100/80 border-amber-300"
                                    : "bg-white hover:bg-indigo-50 border-indigo-200"
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="font-bold text-xs text-slate-900 truncate flex items-center gap-1">
                                    {fullMatch && (billProdSearch || billSkuSearch) && (
                                      <span className="shrink-0 text-[9px] bg-amber-200 text-amber-900 px-1 rounded font-black">⭐</span>
                                    )}
                                    <span className="truncate">{renderHighlightedMatch(qIt.name, billProdSearch)}</span>
                                  </div>
                                  <div className="text-[10px] text-slate-500 truncate">
                                    {renderHighlightedMatch([qIt.category, grpName, brName, qIt.sku ? `SKU:${qIt.sku}` : ""].filter(Boolean).join(" • ") || "General", combinedHighlightQuery)}
                                  </div>
                                </div>
                                <span className="shrink-0 text-xs font-black text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                                  ₹{sp} +
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>

                  <div className="md:col-span-3">
                    <div className="flex justify-between items-center mb-1 flex-wrap gap-1">
                      <label className="text-xs font-medium text-gray-600">Item Name</label>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {business.isHardware && (
                          <button type="button" onClick={() => setShowHardwareModal(true)} className="text-xs text-emerald-700 hover:text-emerald-900 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-300 font-bold flex items-center gap-1">📐 Hardware/Paint Calc</button>
                        )}
                        {business.isGarments && (
                          <button type="button" onClick={() => setShowGarmentsModal(true)} className="text-xs text-purple-700 hover:text-purple-900 bg-purple-50 px-2 py-0.5 rounded border border-purple-300 font-bold flex items-center gap-1">👗 Size/Color Matrix</button>
                        )}
                        {business.isPharma && (
                          <button type="button" onClick={() => setShowPharmaModal(true)} className="text-xs text-teal-700 hover:text-teal-900 bg-teal-50 px-2 py-0.5 rounded border border-teal-300 font-bold flex items-center gap-1">💊 Batch & Expiry</button>
                        )}
                        {business.isGamezone && (
                          <button type="button" onClick={() => setShowGamezoneModal(true)} className="text-xs text-purple-700 hover:text-purple-900 bg-purple-50 px-2 py-0.5 rounded border border-purple-300 font-bold flex items-center gap-1">🎮 Gamezone Timers & Tokens</button>
                        )}
                        {business.isRestaurant && (
                          <>
                            <button type="button" onClick={() => setShowDigitalMenuModal(true)} className="text-xs text-purple-700 hover:text-purple-900 bg-purple-50 px-2 py-0.5 rounded border border-purple-300 font-bold flex items-center gap-1">📸 AI Digital Menu</button>
                            <button type="button" onClick={() => setShowRestaurantModal(true)} className="text-xs text-amber-700 hover:text-amber-900 bg-amber-50 px-2 py-0.5 rounded border border-amber-300 font-bold flex items-center gap-1">🍽️ Table KOT</button>
                            <button type="button" onClick={() => setShowPlannerModal(true)} className="text-xs text-emerald-700 hover:text-emerald-900 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-300 font-bold flex items-center gap-1">🥘 Party / Event Planner</button>
                            <button type="button" onClick={() => setShowPrepPredictionModal(true)} className="text-xs text-orange-700 hover:text-orange-900 bg-orange-50 px-2 py-0.5 rounded border border-orange-300 font-bold flex items-center gap-1">🤖 AI Prep Prediction</button>
                            <button type="button" onClick={() => setShowAggregatorModal(true)} className="text-xs text-orange-700 hover:text-orange-900 bg-orange-50 px-2 py-0.5 rounded border border-orange-300 font-bold flex items-center gap-1">🛵 Swiggy/Zomato Payout</button>
                          </>
                        )}
                        {business.isBanquet && (
                          <button type="button" onClick={() => setShowBanquetModal(true)} className="text-xs text-indigo-700 hover:text-indigo-900 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-300 font-bold flex items-center gap-1">🏰 Banquet & Catering</button>
                        )}
                        {business.isElectronics && (
                          <button type="button" onClick={() => setShowImeiModal(true)} className="text-xs text-blue-700 hover:text-blue-900 bg-blue-50 px-2 py-0.5 rounded border border-blue-300 font-bold flex items-center gap-1">📱 Mobile & IMEI</button>
                        )}
                        {(business.isHardware || business.isElectronics) && (
                          <button type="button" onClick={() => setShowWireModal(true)} className="text-xs text-amber-700 hover:text-amber-900 bg-amber-50 px-2 py-0.5 rounded border border-amber-300 font-bold flex items-center gap-1">⚡ Wire & Electricals</button>
                        )}
                        <button type="button" onClick={() => setShowQuickProductModal(true)} className="text-xs text-blue-600 hover:text-blue-800 font-bold flex items-center gap-1"><Plus size={12}/> Advanced Tatkal</button>
                      </div>
                    </div>
                    <div className="relative">
                      <input
                        id="item-name"
                        type="text"
                        autoComplete="off"
                        placeholder="Product Name / SKU सर्च करें (⬆️⬇️ Arrow + Enter)"
                        className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                        value={newItem.name}
                        onFocus={() => {
                          if (String(newItem.name || "").trim()) setShowItemNameDropdown(true);
                        }}
                        onBlur={() => {
                          setTimeout(() => setShowItemNameDropdown(false), 180);
                        }}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNewItem({ ...newItem, name: val, productId: "" });
                          setItemNameActiveIdx(0);
                          setShowItemNameDropdown(Boolean(val.trim()));
                        }}
                        onKeyDown={(e) => {
                          if (showItemNameDropdown && smartItemNameMatches.length > 0) {
                            if (e.key === "ArrowDown") {
                              e.preventDefault();
                              const nextIdx = (itemNameActiveIdx + 1) % smartItemNameMatches.length;
                              setItemNameActiveIdx(nextIdx);
                              itemNameOptionRefs.current[nextIdx]?.scrollIntoView({ block: "nearest" });
                              return;
                            }
                            if (e.key === "ArrowUp") {
                              e.preventDefault();
                              const prevIdx = (itemNameActiveIdx - 1 + smartItemNameMatches.length) % smartItemNameMatches.length;
                              setItemNameActiveIdx(prevIdx);
                              itemNameOptionRefs.current[prevIdx]?.scrollIntoView({ block: "nearest" });
                              return;
                            }
                            if (e.key === "Escape") {
                              e.preventDefault();
                              setShowItemNameDropdown(false);
                              return;
                            }
                            if (e.key === "Enter") {
                              const picked = smartItemNameMatches[itemNameActiveIdx] || smartItemNameMatches[0];
                              if (picked?.product) {
                                e.preventDefault();
                                const matchedProd = picked.product;
                                let appliedRate = matchedProd.sellingPrice || matchedProd.price || 0;
                                if (formData.priceLevel === 'wholesale' && matchedProd.wholesalePrice) appliedRate = matchedProd.wholesalePrice;
                                if (formData.priceLevel === 'special' && (matchedProd.dealerPrice || matchedProd.p3Rate || matchedProd.specialPrice)) appliedRate = matchedProd.dealerPrice || matchedProd.p3Rate || matchedProd.specialPrice;
                                setNewItem({
                                  ...newItem,
                                  name: matchedProd.name,
                                  productId: matchedProd._id || matchedProd.id,
                                  category: matchedProd.category || "",
                                  rate: appliedRate,
                                  unit: matchedProd.unit || "pcs",
                                  gstRate: Number(matchedProd.gstRate || 0),
                                  hsnCode: matchedProd.hsnCode || "",
                                  warranty: matchedProd.warrantyMonths ? `${matchedProd.warrantyMonths} Months` : "",
                                  expiryDate: matchedProd.expiryDate || "",
                                });
                                setShowItemNameDropdown(false);
                                setTimeout(() => document.getElementById('item-qty')?.focus(), 60);
                                return;
                              }
                            }
                          }
                          handleEnterNavigation(e, 'item-category');
                        }}
                      />

                      {showItemNameDropdown && smartItemNameMatches.length > 0 && (
                        <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white border-2 border-indigo-400 rounded-xl shadow-2xl max-h-72 overflow-y-auto divide-y divide-slate-100">
                          <div className="px-3 py-1 bg-indigo-50 text-[10px] font-black text-indigo-800 flex items-center justify-between sticky top-0 z-10 border-b border-indigo-200">
                            <span>⭐ {smartItemNameMatches.length} मैच मिले (सबसे सटीक ऊपर)</span>
                            <span>⬆️⬇️ + Enter चुनें | + सीधे जोड़ें</span>
                          </div>
                          {smartItemNameMatches.map(({ product: matchedProd, fullMatch }, idx) => {
                            let appliedRate = Number(matchedProd.sellingPrice || matchedProd.price || 0);
                            if (formData.priceLevel === 'wholesale' && matchedProd.wholesalePrice) appliedRate = Number(matchedProd.wholesalePrice);
                            if (formData.priceLevel === 'special' && (matchedProd.dealerPrice || matchedProd.p3Rate || matchedProd.specialPrice)) appliedRate = Number(matchedProd.dealerPrice || matchedProd.p3Rate || matchedProd.specialPrice);
                            const isActive = idx === itemNameActiveIdx;
                            const grpName = getProductGroup(matchedProd);
                            const brName = getProductBrand(matchedProd);
                            return (
                              <div
                                key={matchedProd._id || matchedProd.id || idx}
                                ref={(el) => { itemNameOptionRefs.current[idx] = el; }}
                                onMouseEnter={() => setItemNameActiveIdx(idx)}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  setNewItem({
                                    ...newItem,
                                    name: matchedProd.name,
                                    productId: matchedProd._id || matchedProd.id,
                                    category: matchedProd.category || "",
                                    rate: appliedRate,
                                    unit: matchedProd.unit || "pcs",
                                    gstRate: Number(matchedProd.gstRate || 0),
                                    hsnCode: matchedProd.hsnCode || "",
                                    warranty: matchedProd.warrantyMonths ? `${matchedProd.warrantyMonths} Months` : "",
                                    expiryDate: matchedProd.expiryDate || "",
                                  });
                                  setShowItemNameDropdown(false);
                                  setTimeout(() => document.getElementById('item-qty')?.focus(), 60);
                                }}
                                className={`px-3 py-2 flex items-center justify-between gap-2 cursor-pointer transition ${
                                  isActive
                                    ? "bg-indigo-100 border-l-4 border-l-indigo-600"
                                    : fullMatch
                                    ? "bg-amber-50/40 hover:bg-indigo-50"
                                    : "bg-white hover:bg-slate-50"
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-extrabold text-slate-900 truncate flex items-center gap-1">
                                    {fullMatch && (
                                      <span className="text-[9px] bg-amber-200 text-amber-900 px-1 rounded font-black shrink-0">TOP</span>
                                    )}
                                    <span className="truncate">{renderHighlightedMatch(matchedProd.name, newItem.name)}</span>
                                  </div>
                                  <div className="text-[10px] text-slate-600 truncate">
                                    {renderHighlightedMatch(
                                      [matchedProd.category, grpName, brName, matchedProd.sku ? `SKU:${matchedProd.sku}` : ""].filter(Boolean).join(" • "),
                                      newItem.name
                                    )}
                                    {" • "}
                                    <span className="font-bold text-slate-700">स्टॉक: {Number(matchedProd.currentStock || 0)} {matchedProd.unit || "pcs"}</span>
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="text-xs font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                    ₹{appliedRate}
                                  </span>
                                  <button
                                    type="button"
                                    title="सीधे 1 पीस बिल में जोड़ें"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      const prodId = matchedProd._id || matchedProd.id;
                                      const existing = (formData.items || []).find(i => i.productId === prodId);
                                      if (existing) {
                                        handleItemChange(existing.id, 'quantity', (Number(existing.quantity) || 0) + 1);
                                      } else {
                                        appendItemsAndRecalc([{
                                          productId: prodId,
                                          name: matchedProd.name,
                                          category: matchedProd.category || "General",
                                          quantity: 1,
                                          rate: appliedRate,
                                          unit: matchedProd.unit || "pcs",
                                          gstRate: Number(matchedProd.gstRate || 0),
                                          hsnCode: matchedProd.hsnCode || "",
                                          total: appliedRate,
                                          discountPercent: 0,
                                          discountAmount: 0
                                        }]);
                                      }
                                    }}
                                    className="px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-black rounded shadow-xs cursor-pointer"
                                  >
                                    + जोड़ें
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <div className="flex gap-2 mt-1">
                      <input
                        type="text"
                        placeholder="IMEI/Serial No"
                        className="w-full px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-500 text-blue-700 placeholder-blue-300"
                        value={newItem.serialNumber || ''}
                        onChange={(e) => setNewItem({ ...newItem, serialNumber: e.target.value })}
                        onKeyDown={(e) => handleEnterNavigation(e, 'item-category')}
                      />
                      <input
                        type="text"
                        placeholder="Warranty"
                        className="w-full px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-green-500 text-green-700 placeholder-green-300"
                        value={newItem.warranty || ''}
                        onChange={(e) => setNewItem({ ...newItem, warranty: e.target.value })}
                        onKeyDown={(e) => handleEnterNavigation(e, 'item-category')}
                      />
                    </div>
                    <div className="flex gap-2 mt-1">
                      <input
                        type="text"
                        placeholder="Batch No"
                        className="w-full px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-purple-500 text-purple-700 placeholder-purple-300"
                        value={newItem.batchNumber || ''}
                        onChange={(e) => setNewItem({ ...newItem, batchNumber: e.target.value })}
                        onKeyDown={(e) => handleEnterNavigation(e, 'item-category')}
                      />
                      <input
                        type="text"
                        placeholder="Mfg (MM/YY)"
                        className="w-full px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-purple-500 text-purple-700 placeholder-purple-300"
                        value={newItem.mfgDate || ''}
                        onChange={(e) => setNewItem({ ...newItem, mfgDate: e.target.value })}
                        onKeyDown={(e) => handleEnterNavigation(e, 'item-category')}
                      />
                      <input
                        type="text"
                        placeholder="Exp (MM/YY)"
                        className="w-full px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-red-500 text-red-700 placeholder-red-300"
                        value={newItem.expiryDate || ''}
                        onChange={(e) => setNewItem({ ...newItem, expiryDate: e.target.value })}
                        onKeyDown={(e) => handleEnterNavigation(e, 'item-category')}
                      />
                    </div>
                  </div>
                  <div className="md:col-span-2">
                    <label className="text-xs font-medium text-gray-600 mb-1 block">Category</label>
                    <input
                      id="item-category"
                      type="text"
                      placeholder="Category"
                      className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                      value={newItem.category}
                      onChange={(e) =>
                        setNewItem({ ...newItem, category: e.target.value })
                      }
                      onKeyDown={(e) => handleEnterNavigation(e, 'item-hsn')}
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="text-xs font-medium text-gray-600 mb-1 block">HSN Code</label>
                    <input
                      id="item-hsn"
                      type="text"
                      placeholder="HSN"
                      className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                      value={newItem.hsnCode}
                      onChange={(e) => setNewItem({ ...newItem, hsnCode: e.target.value })}
                      onKeyDown={(e) => handleEnterNavigation(e, 'item-qty')}
                    />
                  </div>
                  <div className="md:col-span-1">
                    <label className="text-xs font-medium text-gray-600 mb-1 block">Qty</label>
                    <input
                      id="item-qty"
                      type="text"
                      inputMode="decimal"
                      placeholder="Qty"
                      className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                      value={newItem.quantity}
                      onChange={(e) =>
                        setNewItem({
                          ...newItem,
                          quantity: parseFloat(e.target.value) || 0,
                        })
                      }
                      onKeyDown={(e) => handleEnterNavigation(e, 'item-unit')}
                    />
                  </div>
                  <div className="md:col-span-1">
                    <label className="text-xs font-medium text-gray-600 mb-1 block">Unit</label>
                    <input
                      id="item-unit"
                      list="unit-options"
                      value={newItem.unit}
                      onChange={(e) => setNewItem({ ...newItem, unit: e.target.value })}
                      className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="Unit"
                      onKeyDown={(e) => handleEnterNavigation(e, 'item-rate')}
                    />
                    <datalist id="unit-options">
                      {unitsList.map((u) => <option key={u} value={u} />)}
                    </datalist>
                  </div>
                  <div className="md:col-span-2">
                    <label className="text-xs font-medium text-gray-600 mb-1 block">Rate (₹)</label>
                    <input
                      id="item-rate"
                      type="text"
                      inputMode="decimal"
                      placeholder="Price"
                      className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                      value={newItem.rate}
                      onChange={(e) =>
                        setNewItem({
                          ...newItem,
                          rate: parseFloat(e.target.value) || 0,
                        })
                      }
                      onKeyDown={(e) => handleEnterNavigation(e, 'submit-item')}
                    />
                    {lastRateMsg && <p className="text-[10px] text-green-700 mt-1 font-bold absolute whitespace-nowrap">{lastRateMsg}</p>}
                  </div>
                  <div className="md:col-span-1 flex flex-col justify-end">
                    <button
                      id="submit-item"
                      type="button"
                      onClick={addItem}
                      className="w-full px-2 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 transition font-medium flex items-center justify-center shadow-sm"
                      title="Add Item"
                    >
                      <Plus size={20} />
                    </button>
                    <label className="flex items-center justify-center gap-1 mt-1 cursor-pointer text-gray-500 hover:text-gray-700" title="Save this item to inventory permanently">
                      <input type="checkbox" className="w-3 h-3 cursor-pointer" checked={saveToInventory} onChange={(e) => setSaveToInventory(e.target.checked)} />
                      <span className="text-[10px] font-medium leading-none">Save Inv.</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Items Table */}
              {formData.items.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full border border-gray-300 rounded-lg overflow-hidden">
                    <thead className="bg-gray-100">
                      <tr>
                        <th className="px-4 py-2 text-left">Item Name</th>
                        <th className="px-4 py-2 text-left">Category</th>
                        <th className="px-4 py-2 text-center">Qty (Unit)</th>
                        <th className="px-4 py-2 text-center">Rate</th>
                        <th className="px-4 py-2 text-center">HSN</th>
                        <th className="px-4 py-2 text-center">Total</th>
                        <th className="px-4 py-2 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {formData.items.map((item) => (
                        <tr key={item.id} className="border-t hover:bg-gray-50">
                          <td className="px-4 py-2">
                            <div className="flex items-center gap-2">
                              {item.image && (
                                <button
                                  type="button"
                                  onClick={() => setPreviewImage(item.image)}
                                  className="w-8 h-8 rounded-lg overflow-hidden border border-purple-300 hover:scale-110 transition shrink-0 bg-slate-100 shadow-sm"
                                  title="डिजाइन फोटो देखें (स्क्रीन पर - बिल पर प्रिंट नहीं होगी)"
                                >
                                  <img src={item.image} alt={item.name} className="w-full h-full object-cover" />
                                </button>
                              )}
                              <input
                                type="text"
                                value={item.name}
                                onChange={(e) => handleItemChange(item.id, 'name', e.target.value)}
                                className="w-full font-medium bg-transparent border-b border-transparent hover:border-gray-300 focus:border-blue-500 focus:outline-none px-1 py-1"
                              />
                            </div>
                            <div className="flex gap-2 mt-1">
                              <input
                                type="text"
                                value={item.serialNumber || ''}
                                onChange={(e) => handleItemChange(item.id, 'serialNumber', e.target.value)}
                                className="w-full text-xs text-blue-600 bg-transparent border-b border-transparent hover:border-blue-300 focus:border-blue-500 focus:outline-none px-1"
                                placeholder="IMEI / Serial No"
                              />
                              <input
                                type="text"
                                value={item.warranty || ''}
                                onChange={(e) => handleItemChange(item.id, 'warranty', e.target.value)}
                                className="w-full text-xs text-green-600 bg-transparent border-b border-transparent hover:border-green-300 focus:border-green-500 focus:outline-none px-1"
                                placeholder="Warranty"
                              />
                            </div>
                            <div className="flex gap-2 mt-1">
                              <input
                                type="text"
                                value={item.batchNumber || ''}
                                onChange={(e) => handleItemChange(item.id, 'batchNumber', e.target.value)}
                                className="w-full text-xs text-purple-600 bg-transparent border-b border-transparent hover:border-purple-300 focus:border-purple-500 focus:outline-none px-1"
                                placeholder="Batch No"
                              />
                              <input
                                type="text"
                                value={item.mfgDate || ''}
                                onChange={(e) => handleItemChange(item.id, 'mfgDate', e.target.value)}
                                className="w-full text-xs text-purple-600 bg-transparent border-b border-transparent hover:border-purple-300 focus:border-purple-500 focus:outline-none px-1"
                                placeholder="Mfg Date"
                              />
                              <input
                                type="text"
                                value={item.expiryDate || ''}
                                onChange={(e) => handleItemChange(item.id, 'expiryDate', e.target.value)}
                                className="w-full text-xs text-red-600 bg-transparent border-b border-transparent hover:border-red-300 focus:border-red-500 focus:outline-none px-1"
                                placeholder="Exp Date"
                              />
                            </div>
                            {item.isFree && <span className="ml-2 text-xs bg-green-100 text-green-800 px-2 py-0.5 rounded-full">FREE</span>}
                          </td>
                          <td className="px-4 py-2 text-gray-600 text-sm">{item.category || '-'}</td>
                          <td className="px-4 py-2 text-center">{item.quantity} {item.unit || 'pcs'}</td>
                          <td className="px-4 py-2 text-center">
  <div className="flex flex-col items-center gap-1">
    <input
      type="number"
      value={item.rate ?? 0}
      onChange={(e) => handleItemChange(item.id, 'rate', parseFloat(e.target.value) || 0)}
      className="w-24 px-1.5 py-0.5 text-center font-bold text-gray-900 border rounded focus:ring-1 focus:ring-blue-500 text-xs"
    />
    {(() => {
      const matchedProd = inventory.find(p => p._id === item.productId || String(p?.name || '').toLowerCase() === String(item?.name || '').toLowerCase());
      if (!matchedProd) return null;
      const rateA = matchedProd.sellingPrice || matchedProd.price || 0;
      const rateB = matchedProd.wholesalePrice || rateA;
      const rateC = matchedProd.dealerPrice || matchedProd.specialPrice || rateB;

      return (
        <div className="flex items-center gap-1 mt-0.5">
          <button
            type="button"
            onClick={() => handleItemChange(item.id, 'rate', rateA)}
            className={`px-1.5 py-0.5 text-[10px] font-bold rounded border transition ${
              item.rate === rateA ? 'bg-green-600 text-white border-green-600' : 'bg-white text-gray-600 hover:bg-gray-100 border-gray-300'
            }`}
            title={`Rate A: ₹${rateA}`}
          >
            A
          </button>
          <button
            type="button"
            onClick={() => handleItemChange(item.id, 'rate', rateB)}
            className={`px-1.5 py-0.5 text-[10px] font-bold rounded border transition ${
              item.rate === rateB ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 hover:bg-gray-100 border-gray-300'
            }`}
            title={`Rate B: ₹${rateB}`}
          >
            B
          </button>
          <button
            type="button"
            onClick={() => handleItemChange(item.id, 'rate', rateC)}
            className={`px-1.5 py-0.5 text-[10px] font-bold rounded border transition ${
              item.rate === rateC ? 'bg-purple-600 text-white border-purple-600' : 'bg-white text-gray-600 hover:bg-gray-100 border-gray-300'
            }`}
            title={`Rate C: ₹${rateC}`}
          >
            C
          </button>
        </div>
      );
    })()}
  </div>
</td>
                          <td className="px-4 py-2 text-center">{item.hsnCode || '-'}</td>
                          <td className="px-4 py-2 text-center font-semibold">₹{(item.total ?? (item.quantity * (item.rate ?? item.price ?? 0))).toFixed(2)}</td>
                          <td className="px-4 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => removeItem(item.id)}
                              className="px-3 py-1 bg-red-500 text-white rounded hover:bg-red-600 text-sm"
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Total Section */}
            <div className="bg-gray-50 p-4 rounded-lg flex flex-col gap-3 mt-4 border border-gray-200">
              <div className="flex justify-end items-center gap-4">
                 <label className="text-sm font-medium text-gray-700">Subtotal:</label>
                 <span className="text-lg font-semibold w-32 text-right">₹{Number(formData?.total || 0).toFixed(2)}</span>
              </div>
              <div className="flex justify-end items-center gap-4">
                 <label className="text-sm font-medium text-gray-700">Tax / GST (₹):</label>
                 <input 
                   type="text" 
                   inputMode="decimal"
                   className="w-32 px-3 py-1 border border-gray-300 rounded focus:ring-blue-500 text-right"
                   value={formData.tax || ""}
                   onChange={(e) => setFormData({...formData, tax: parseFloat(e.target.value) || 0})}
                   onFocus={(e) => e.target.select()}
                   placeholder="0"
                 />
              </div>
              <div className="flex justify-end items-center gap-4">
                 <label className="text-sm font-medium text-gray-700">Discount (₹):</label>
                 <input 
                   type="text" 
                   inputMode="decimal"
                   className="w-32 px-3 py-1 border border-gray-300 rounded focus:ring-blue-500 text-right"
                   value={formData.discount || ""}
                   onChange={(e) => setFormData({...formData, discount: parseFloat(e.target.value) || 0})}
                   onFocus={(e) => e.target.select()}
                   placeholder="0"
                 />
              </div>
              <div className="flex justify-end items-center gap-4">
                 <label className="text-sm font-medium text-gray-700">Freight / Transport (₹):</label>
                 <input 
                   type="text" 
                   inputMode="decimal"
                   className="w-32 px-3 py-1 border border-gray-300 rounded focus:ring-blue-500 text-right"
                   value={formData.freightCharges || ""}
                   onChange={(e) => setFormData({...formData, freightCharges: parseFloat(e.target.value) || 0})}
                   onFocus={(e) => e.target.select()}
                   placeholder="0"
                 />
              </div>
              <div className="flex justify-end items-center gap-4">
                 <label className="text-sm font-medium text-gray-700">Packing & Forwarding (₹):</label>
                 <input 
                   type="text" 
                   inputMode="decimal"
                   className="w-32 px-3 py-1 border border-gray-300 rounded focus:ring-blue-500 text-right"
                   value={formData.packingForwardingCharges || ""}
                   onChange={(e) => setFormData({...formData, packingForwardingCharges: parseFloat(e.target.value) || 0})}
                   onFocus={(e) => e.target.select()}
                   placeholder="0"
                 />
              </div>
              <div className="flex justify-end items-center gap-4">
                 <label className="text-sm font-medium text-gray-700">Labor / Installation (₹):</label>
                 <input 
                   type="text" 
                   inputMode="decimal"
                   className="w-32 px-3 py-1 border border-gray-300 rounded focus:ring-blue-500 text-right"
                   value={formData.laborCharges || ""}
                   onChange={(e) => setFormData({...formData, laborCharges: parseFloat(e.target.value) || 0})}
                   onFocus={(e) => e.target.select()}
                   placeholder="0"
                 />
              </div>
              <div className="flex justify-end items-center gap-4 border-t pt-3 mt-1">
                 <span className="text-lg font-bold">Grand Total:</span>
                 <span className="text-2xl font-bold text-blue-600 w-32 text-right">
                   ₹{(formData.total + (parseFloat(formData.tax) || 0) - (parseFloat(formData.discount) || 0) + (parseFloat(formData.freightCharges) || 0) + (parseFloat(formData.laborCharges) || 0) + (parseFloat(formData.packingForwardingCharges) || 0)).toFixed(2)}
                 </span>
              </div>
            </div>

            {/* Terms & Conditions */}
            <div className="mt-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">Terms &amp; Conditions / Note</label>
              <textarea
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                rows="2"
                placeholder="e.g., Goods once sold will not be taken back. 1 year warranty applicable."
                value={formData.termsAndConditions || ""}
                onChange={(e) => setFormData({...formData, termsAndConditions: e.target.value})}
              />
            </div>

            {/* Form Buttons */}
            <div className="flex gap-2 pt-4 border-t">
              <button
                type="submit"
                disabled={formData.items.length === 0}
                className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition font-medium disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {editingId ? "Update" : "Create"} Invoice
              </button>
              <button
                type="button"
                onClick={handleHoldBill}
                className="px-6 py-2 bg-amber-500 text-white rounded-lg hover:bg-amber-600 transition font-medium flex items-center gap-2"
              >
                <PauseCircle size={18} /> Hold Bill
              </button>
              <button
                type="button"
                onClick={resetForm}
                className="px-6 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Advanced Tatkal Quick Product Create Modal */}
      {showQuickProductModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-3xl p-6 relative max-h-[90vh] overflow-y-auto">
            <button type="button" onClick={() => setShowQuickProductModal(false)} className="absolute top-4 right-4 text-gray-400 hover:text-gray-700">
              <X size={24} />
            </button>
            <h2 className="text-xl font-bold text-gray-900 mb-4 flex items-center gap-2"><Plus size={20} className="text-blue-600"/> Advanced Tatkal Item</h2>
            
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Basic Details */}
              <div className="col-span-3 border-b pb-3 mb-2"><h3 className="font-semibold text-gray-700">Basic Info</h3></div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-gray-600 mb-1">Item Name <span className="text-red-500">*</span></label>
                <input type="text" autoFocus className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.name} onChange={e => setQuickProduct({...quickProduct, name: e.target.value})} placeholder="Item Name"/>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Category</label>
                <input type="text" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.category} onChange={e => setQuickProduct({...quickProduct, category: e.target.value})} placeholder="General"/>
              </div>

              {/* Identifiers & Taxes */}
              <div className="col-span-3 border-b pb-3 mb-2 mt-2"><h3 className="font-semibold text-gray-700">Codes & Taxes</h3></div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Item ID / Code</label>
                <input type="text" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.itemId} onChange={e => setQuickProduct({...quickProduct, itemId: e.target.value})} placeholder="ITM-001"/>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Barcode / SKU</label>
                <input type="text" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.barcode} onChange={e => setQuickProduct({...quickProduct, barcode: e.target.value})} placeholder="Scan or Type"/>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">HSN Code</label>
                <input type="text" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.hsnCode} onChange={e => setQuickProduct({...quickProduct, hsnCode: e.target.value})} placeholder="HSN"/>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">GST Rate (%)</label>
                <input type="number" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.gstRate} onChange={e => setQuickProduct({...quickProduct, gstRate: e.target.value})} placeholder="e.g. 18"/>
              </div>

              {/* Purchasing & MRP */}
              <div className="col-span-3 border-b pb-3 mb-2 mt-2"><h3 className="font-semibold text-gray-700">Purchase & MRP (Kharidi)</h3></div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Purchase Rate (₹)</label>
                <input type="number" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.purchaseRate} onChange={e => setQuickProduct({...quickProduct, purchaseRate: e.target.value})} placeholder="0.00"/>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Less (Purchase Discount ₹)</label>
                <input type="number" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none text-red-600" value={quickProduct.purchaseDiscount} onChange={e => setQuickProduct({...quickProduct, purchaseDiscount: e.target.value})} placeholder="0.00"/>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">MRP (₹)</label>
                <input type="number" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.mrp} onChange={e => setQuickProduct({...quickProduct, mrp: e.target.value})} placeholder="0.00"/>
              </div>

              {/* Selling Rates */}
              <div className="col-span-3 border-b pb-3 mb-2 mt-2"><h3 className="font-semibold text-gray-700">Selling Rates (3 Levels) & Stock</h3></div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Rate 1: Retail Price <span className="text-red-500">*</span></label>
                <input type="number" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none bg-blue-50 font-bold" value={quickProduct.retailPrice} onChange={e => setQuickProduct({...quickProduct, retailPrice: e.target.value})} placeholder="0.00"/>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Rate 2: Wholesale Price</label>
                <input type="number" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none bg-green-50" value={quickProduct.wholesalePrice} onChange={e => setQuickProduct({...quickProduct, wholesalePrice: e.target.value})} placeholder="0.00"/>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Rate 3: Special Price</label>
                <input type="number" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none bg-purple-50" value={quickProduct.specialPrice} onChange={e => setQuickProduct({...quickProduct, specialPrice: e.target.value})} placeholder="0.00"/>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Opening Stock</label>
                <div className="flex gap-2">
                  <input type="number" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.currentStock} onChange={e => setQuickProduct({...quickProduct, currentStock: e.target.value})} placeholder="0"/>
                  <input type="text" className="w-20 px-2 py-2 border rounded outline-none" value={quickProduct.unit} onChange={e => setQuickProduct({...quickProduct, unit: e.target.value})} placeholder="pcs"/>
                </div>
              </div>
              
              {/* Industry Specific (Business Segregation) */}
              <div className="col-span-3 border-b pb-3 mb-2 mt-2 flex justify-between items-center">
                <h3 className="font-semibold text-gray-700">Industry Specific Details</h3>
                <select 
                  className="px-3 py-1.5 border border-purple-300 text-purple-700 rounded bg-purple-50 text-sm focus:ring-purple-500 font-medium"
                  value={quickProduct.itemType || 'general'}
                  onChange={e => setQuickProduct({...quickProduct, itemType: e.target.value})}
                >
                  <option value="general">General Product</option>
                  <option value="pharma">Pharma / Grocery (Expiry)</option>
                  <option value="electronics">Electronics (Warranty)</option>
                  <option value="clothing">Clothing / Footwear (Variants)</option>
                </select>
              </div>

              {quickProduct.itemType === 'pharma' && (
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Expiry Date</label>
                  <input type="date" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.expiryDate} onChange={e => setQuickProduct({...quickProduct, expiryDate: e.target.value})} />
                </div>
              )}
              {quickProduct.itemType === 'electronics' && (
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Warranty / Guarantee (Months)</label>
                  <input type="number" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.warrantyMonths} onChange={e => setQuickProduct({...quickProduct, warrantyMonths: e.target.value})} placeholder="e.g. 12"/>
                </div>
              )}
              {quickProduct.itemType === 'clothing' && (
                <>
                  <div><label className="block text-xs font-medium text-gray-600 mb-1">Size</label>
                  <input type="text" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.size} onChange={e => setQuickProduct({...quickProduct, size: e.target.value})} placeholder="S, M, L, XL, 42..."/></div>
                  <div><label className="block text-xs font-medium text-gray-600 mb-1">Color</label>
                  <input type="text" className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-blue-500 outline-none" value={quickProduct.color} onChange={e => setQuickProduct({...quickProduct, color: e.target.value})} placeholder="Red, Blue..."/></div>
                </>
              )}
            </div>
            
            <div className="mt-6 flex justify-end gap-3 border-t pt-4">
              <button type="button" onClick={() => setShowQuickProductModal(false)} className="px-4 py-2 border rounded hover:bg-gray-50 font-medium">Cancel</button>
              <button type="button" onClick={handleQuickProductSave} className="px-6 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 font-medium shadow-sm">Save Advanced Item</button>
            </div>
          </div>
        </div>
      )}

      {/* Held Bills Modal */}
      {showHeldBillsModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg p-6 relative">
            <button type="button" onClick={() => setShowHeldBillsModal(false)} className="absolute top-4 right-4 text-gray-400 hover:text-gray-700">
              <X size={24} />
            </button>
            <h2 className="text-xl font-bold text-gray-900 mb-4 flex items-center gap-2"><PauseCircle className="text-amber-500"/> Suspended / Held Bills</h2>
            
            <div className="space-y-3 max-h-80 overflow-y-auto">
              {heldBills.map((hb) => (
                <div key={hb.holdId} className="flex items-center justify-between p-4 border border-gray-200 rounded-lg hover:bg-gray-50">
                  <div>
                    <h3 className="font-bold text-gray-800">{hb.holdName}</h3>
                    <p className="text-xs text-gray-500">{new Date(hb.holdTime).toLocaleTimeString()} • {hb.items.length} Items • ₹{hb.total}</p>
                  </div>
                  <button onClick={() => handleRestoreHeldBill(hb)} className="px-4 py-1.5 bg-blue-600 text-white rounded font-medium text-sm hover:bg-blue-700">
                    Restore
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Invoices Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-600 uppercase">
                  Invoice
                </th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-600 uppercase">
                  📅 बिल दिनांक (Date)
                </th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-600 uppercase">
                  Customer
                </th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-600 uppercase">
                  Amount
                </th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-600 uppercase">
                  Due Date
                </th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-600 uppercase">
                  Status
                </th>
                <th className="px-6 py-4 text-center text-xs font-semibold text-gray-600 uppercase">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="7" className="px-6 py-8 text-center text-gray-500">
                    Loading invoices...
                  </td>
                </tr>
              ) : filteredBills.length > 0 ? (
                filteredBills.map((bill) => (
                  <tr
                    key={bill._id}
                    className="border-b border-gray-200 hover:bg-gray-50 transition"
                  >
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <FileText className="text-blue-600" size={18} />
                        <div>
                          <button
                            type="button"
                            onClick={() => {
                              setQuickViewBill(bill);
                              setShowQuickViewModal(true);
                            }}
                            className="font-semibold text-blue-600 hover:text-blue-800 hover:underline text-left block"
                            title="क्लिक करके बिल का त्वरित प्रीव्यू देखें"
                          >
                            {bill.billNumber}
                          </button>
                          <div className="text-[11px] text-gray-400 font-mono">
                            {bill.date || bill.createdAt ? new Date(bill.date || bill.createdAt).toLocaleDateString("hi-IN") : ""}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 text-gray-800 font-bold text-sm">
                        <Calendar size={15} className="text-blue-500 shrink-0" />
                        <span>
                          {bill.date || bill.createdAt
                            ? new Date(bill.date || bill.createdAt).toLocaleDateString("hi-IN", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric"
                              })
                            : "-"}
                        </span>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2 text-gray-700">
                        <User size={16} className="text-gray-400" />
                        <div>
                          <div className="font-medium">{bill.customerName}</div>
                          {bill.customerMobile && (
                            <div className="text-xs text-gray-500">{bill.customerMobile}</div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <span className="font-bold text-gray-900">
                        ₹{bill.total?.toLocaleString()}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2 text-gray-700">
                        <Calendar size={16} className="text-gray-400" />
                        {bill.dueDate
                          ? new Date(bill.dueDate).toLocaleDateString("en-IN")
                          : "N/A"}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <StatusBadge status={bill.status} />
                      {(bill.status === "issued" || bill.isUdharProtected) && (
                        <div className="mt-1">
                          {bill.isOtpVerified || bill.handoverStatus === "VERIFIED_HANDED_OVER" ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                              <CheckCircle2 size={11} /> सत्यापित (Verified)
                            </span>
                          ) : bill.handoverStatus === "BYPASSED" ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
                              बायपास
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setUdharBillData(bill);
                                setShowUdharOtpModal(true);
                              }}
                              className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 px-2 py-0.5 rounded-full border border-amber-300 cursor-pointer shadow-2xs transition"
                              title="स्वीकृति लंबित है - क्लिक कर WhatsApp पर लिंक भेजें या OTP सत्यापित करें"
                            >
                              <Clock size={11} className="text-amber-600" />
                              <span>स्वीकृति लंबित ↗</span>
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex justify-center gap-2">
                        <button
                          onClick={() => {
                            setQuickViewBill(bill);
                            setShowQuickViewModal(true);
                          }}
                          className="p-2 hover:bg-blue-100 rounded-lg text-blue-600 transition"
                          title="त्वरित प्रीव्यू देखें (Quick Preview)"
                        >
                          <Eye size={18} />
                        </button>
                        <button
                          onClick={() => handleDownloadPDF(bill)}
                          className="p-2 hover:bg-purple-100 rounded-lg text-purple-600 transition"
                          title="Download PDF"
                        >
                          <Download size={18} />
                        </button>
                        <WhatsappSender bill={bill} />
                        <button
                          onClick={() => handleEdit(bill)}
                          className="p-2 hover:bg-green-100 rounded-lg text-green-600 transition"
                          title="Edit"
                        >
                          <Edit size={18} />
                        </button>
                        <button
                          onClick={() => handleDelete(bill._id)}
                          className="p-2 hover:bg-red-100 rounded-lg text-red-600 transition"
                          title="Delete"
                        >
                          <Trash2 size={18} />
                        </button>
                        {bill.editHistory && bill.editHistory.length > 0 && (
                          <button
                            onClick={() => handleViewHistory(bill)}
                            className="p-2 hover:bg-orange-100 rounded-lg text-orange-600 transition"
                            title="View Edit History (Audit Trail)"
                          >
                            <Clock size={18} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="7" className="px-6 py-12 text-center text-gray-500">
                    <div className="flex flex-col items-center justify-center">
                      <div className="bg-gray-100 p-4 rounded-full mb-3">
                        <FileText size={32} className="text-gray-400" />
                      </div>
                      <p className="text-lg font-medium text-gray-900">No invoices found</p>
                      <p className="text-sm text-gray-500 mb-4">Create your first invoice to get started.</p>
                      <button onClick={handleCreateInvoice} className="text-blue-600 hover:text-blue-700 font-medium">
                        + Create New Invoice
                      </button>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          
          {/* Load More Button at the bottom of the table */}
          {hasMore && filteredBills.length > 0 && (
            <div className="flex justify-center p-4 border-t border-gray-200">
              <button 
                onClick={handleLoadMore} 
                disabled={loadingMore}
                className="px-6 py-2 bg-gray-800 text-white rounded-full shadow hover:bg-gray-900 disabled:bg-gray-400 transition-all"
              >
                {loadingMore ? "Loading..." : "Load More Bills"}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Audit Trail / History Modal */}
      {showHistoryModal && selectedHistoryBill && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex justify-center items-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-lg w-full max-w-2xl p-6 max-h-[80vh] flex flex-col">
            <div className="flex justify-between items-center mb-4 border-b pb-2">
              <h2 className="text-xl font-bold text-gray-800">Audit Trail: {selectedHistoryBill.billNumber}</h2>
              <button onClick={() => setShowHistoryModal(false)} className="text-gray-500 hover:text-gray-800"><X size={24} /></button>
            </div>
            <div className="overflow-y-auto flex-1 p-2 space-y-4">
              {selectedHistoryBill.editHistory.map((history, idx) => (
                <div key={idx} className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                  <div className="flex justify-between items-start mb-2">
                    <p className="font-semibold text-gray-800 flex items-center gap-2">
                      <User size={16} className="text-blue-500" /> {history.editedByName || 'Staff'}
                    </p>
                    <span className="text-xs font-medium text-gray-500 bg-white px-2 py-1 rounded border shadow-sm">
                      {new Date(history.editedAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-sm text-gray-600 mb-3">{history.changesSummary || 'Updated bill details.'}</p>
                  <div className="flex gap-4 text-sm font-bold">
                    <div className="bg-red-50 text-red-700 px-3 py-1.5 rounded border border-red-100">Old Total: ₹{Number(history?.previousTotal || 0).toFixed(2)}</div>
                    <div className="bg-green-50 text-green-700 px-3 py-1.5 rounded border border-green-100">New Total: ₹{Number(history?.newTotal || 0).toFixed(2)}</div>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4 pt-4 border-t text-right">
              <button onClick={() => setShowHistoryModal(false)} className="px-6 py-2 bg-gray-800 text-white rounded-lg hover:bg-gray-900 font-medium">Close</button>
            </div>
          </div>
        </div>
      )}

      {/* Hardware & Paints Dimension / Area / Steel / Shade Modal */}
      <HardwareDimensionModal
        isOpen={showHardwareModal}
        onClose={() => setShowHardwareModal(false)}
        onApplyItem={handleApplyHardwareItem}
        inventory={inventory}
      />

      {/* Gamezone Stations, Timers & Recharge Modal */}
      <GamezoneStationModal
        isOpen={showGamezoneModal}
        onClose={() => setShowGamezoneModal(false)}
        onApplyGamezoneItems={handleApplyGamezoneItems}
      />

      {/* Kitchen Production & AI Prep Modals */}
      {showPlannerModal && (
        <KitchenProductionPlannerModal
          isOpen={showPlannerModal}
          onClose={() => setShowPlannerModal(false)}
          inventory={inventory}
        />
      )}
      {showPrepPredictionModal && (
        <KitchenPrepPredictionModal
          isOpen={showPrepPredictionModal}
          onClose={() => setShowPrepPredictionModal(false)}
          bills={bills}
          inventory={inventory}
        />
      )}
      {showAggregatorModal && (
        <OnlineFoodAggregatorModal
          isOpen={showAggregatorModal}
          onClose={() => setShowAggregatorModal(false)}
          onApplyPayoutToBill={(payoutItem) => appendItemsAndRecalc([payoutItem])}
        />
      )}

      {/* Garments & Footwear Size-Color Matrix Modal */}
      <GarmentsMatrixModal
        isOpen={showGarmentsModal}
        onClose={() => setShowGarmentsModal(false)}
        onCreated={() => loadInventory()}
      />

      
      {/* Pharma Batch & Expiry Modal */}
      <PharmaBatchModal
        isOpen={showPharmaModal}
        onClose={() => setShowPharmaModal(false)}
        onApplyItem={handleApplyPharmaItem}
        inventory={inventory}
      />

      {/* AI Digital Menu & Photo Scanner Modal */}
      <DigitalMenuManagerModal
        isOpen={showDigitalMenuModal}
        onClose={() => setShowDigitalMenuModal(false)}
        inventory={inventory}
        initialTab="scan"
        onMenuUpdated={() => loadInventory()}
        onSendToKot={handleApplyRestaurantKot}
      />

      {/* Restaurant Table & KOT Modal */}
      <RestaurantKotModal
        isOpen={showRestaurantModal}
        onClose={() => setShowRestaurantModal(false)}
        onApplyKot={handleApplyRestaurantKot}
        inventory={inventory}
        onMenuUpdated={() => loadInventory()}
      />

      
      {/* Restaurant Recipe BOM Modal */}
      {showRecipeModal && (
        <RestaurantRecipeModal
          isOpen={showRecipeModal}
          onClose={() => setShowRecipeModal(false)}
          inventory={inventory}
          onRecipeSaved={() => loadInventory()}
        />
      )}

      {/* Banquet & Catering Modal */}
      <BanquetCateringModal
        isOpen={showBanquetModal}
        onClose={() => setShowBanquetModal(false)}
        onApplyBanquet={handleApplyBanquetItem}
      />

      
      {/* Electronics IMEI & Warranty Modal */}
      <ElectronicsImeiModal
        isOpen={showImeiModal}
        onClose={() => setShowImeiModal(false)}
        onApplyImeiItem={handleApplyImeiItem}
        inventory={inventory}
      />

      {/* Electricals Wire & LED Warranty Modal */}
      <ElectricalWireModal
        isOpen={showWireModal}
        onClose={() => setShowWireModal(false)}
        onApplyWireItem={handleApplyWireItem}
        inventory={inventory}
      />

      
      {/* Salon & Spa Modal */}
      <SalonSpaModal
        isOpen={showSalonModal}
        onClose={() => setShowSalonModal(false)}
        onApplySalonService={handleApplySalonService}
        inventory={inventory}
      />

      {/* Automobile Job Card Modal */}
      <AutomobileJobCardModal
        isOpen={showAutoModal}
        onClose={() => setShowAutoModal(false)}
        onApplyJobCard={handleApplyJobCard}
        inventory={inventory}
      />

      {/* Design Image Preview Popup (Screen Only - Not Printed) */}
      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-in fade-in"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="bg-white p-4 rounded-2xl max-w-sm w-full shadow-2xl relative border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setPreviewImage(null)}
              className="absolute top-3 right-3 p-1.5 rounded-full bg-slate-900/70 text-white hover:bg-slate-900 transition"
            >
              <X size={16} />
            </button>
            <div className="w-full h-72 rounded-xl bg-slate-100 overflow-hidden flex items-center justify-center border border-slate-200">
              <img src={previewImage} alt="Design Preview" className="w-full h-full object-contain" />
            </div>
            <div className="mt-3 text-center">
              <span className="text-xs font-bold text-purple-700 bg-purple-50 px-2.5 py-1 rounded-full border border-purple-200">
                👗 Visual Design Preview
              </span>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">
                (स्क्रीन देखने के लिए — बिल प्रिंट में नहीं छपेगा)
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 🧾 INSTANT INVOICE QUICK PREVIEW MODAL (बिना पेज छोड़े तुरंत बिल देखें) */}
      {showQuickViewModal && quickViewBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-gradient-to-r from-slate-900 to-slate-800 text-white flex justify-between items-center shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-400 border border-amber-400/30 flex items-center justify-center font-bold text-lg">
                  🧾
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {selectedCompany?.name && (
                      <span className="text-[11px] font-black text-amber-300 uppercase tracking-wide">
                        🏢 {selectedCompany.name} •
                      </span>
                    )}
                    <h3 className="font-black text-base text-white">{quickViewBill.billNumber}</h3>
                    <span className="text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-amber-400 text-slate-950">
                      {quickViewBill.orderType || (quickViewBill.customerAddress?.includes("Parcel") ? "Takeaway" : "Dine-in")}
                    </span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                      quickViewBill.status === 'paid' ? 'bg-emerald-500 text-white' : 'bg-rose-500 text-white'
                    }`}>
                      {quickViewBill.status || 'Paid'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 mt-0.5">
                    {new Date(quickViewBill.createdAt || quickViewBill.date).toLocaleString('hi-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short'
                    })}
                  </p>
                </div>
              </div>

              <button
                onClick={() => {
                  setShowQuickViewModal(false);
                  setQuickViewBill(null);
                }}
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto flex-1 space-y-4 text-xs">
              {/* Customer & Dining Info Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">ग्राहक (Customer)</span>
                  <p className="font-black text-slate-900 mt-0.5">{quickViewBill.customerName || "Walk-in Guest"}</p>
                  {quickViewBill.customerMobile && (
                    <p className="text-[11px] font-mono text-slate-500">{quickViewBill.customerMobile}</p>
                  )}
                </div>

                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">टेबल / पता (Table / Location)</span>
                  <p className="font-bold text-slate-800 mt-0.5">
                    🍽️ {quickViewBill.tableNo || quickViewBill.customerAddress || quickViewBill.table || "Dine-in Hall"}
                  </p>
                  {quickViewBill.waiter && (
                    <p className="text-[11px] text-slate-500">कैप्टन: <b className="text-slate-700">{quickViewBill.waiter}</b></p>
                  )}
                </div>

                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">भुगतान विधि (Payment Method)</span>
                  <p className="font-bold text-emerald-700 mt-0.5 capitalize">
                    💳 {quickViewBill.paymentMethod || quickViewBill.paymentMode || "UPI / Cash"}
                  </p>
                  <p className="text-[11px] text-slate-500">स्टेटस: <b className="text-emerald-600">सफल (Completed)</b></p>
                </div>
              </div>

              {/* Special Table Notes (if any) */}
              {quickViewBill.tableNotes && (
                <div className="p-2.5 bg-amber-50 rounded-xl border border-amber-200 flex items-start gap-2">
                  <span className="text-base">📝</span>
                  <div>
                    <span className="font-bold text-amber-900 block text-[11px]">विशेष टेबल निर्देश:</span>
                    <p className="text-slate-700 font-medium text-xs">{quickViewBill.tableNotes}</p>
                  </div>
                </div>
              )}

              {/* Items List Table */}
              <div>
                <h4 className="font-bold text-slate-800 mb-2 text-xs uppercase tracking-wider">आर्डर किए गए व्यंजन व उत्पाद (Ordered Items):</h4>
                <div className="border border-slate-200 rounded-2xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 border-b border-slate-200 font-bold text-slate-700">
                      <tr>
                        <th className="p-2.5">व्यंजन / आइटम का नाम</th>
                        <th className="p-2.5 text-center">मात्रा</th>
                        <th className="p-2.5 text-right">दर (Rate)</th>
                        <th className="p-2.5 text-right">रकम (Total)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(quickViewBill.items || []).map((it, idx) => (
                        <tr key={idx} className="hover:bg-slate-50/50">
                          <td className="p-2.5">
                            <span className="font-bold text-slate-900 block">{it.name}</span>
                            {it.cookingInstructions && (
                              <span className="inline-block mt-0.5 text-[10px] bg-amber-100 text-amber-900 px-1.5 py-0.2 rounded font-medium">
                                👨‍🍳 निर्देश: {it.cookingInstructions}
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 text-center font-mono font-bold text-slate-700">
                            {it.quantity} {it.unit || "pcs"}
                          </td>
                          <td className="p-2.5 text-right font-mono text-slate-600">
                            ₹{it.rate || it.price}
                          </td>
                          <td className="p-2.5 text-right font-mono font-bold text-slate-900">
                            ₹{it.total || (it.rate * it.quantity)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Financial Calculation Breakdown */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-1.5 text-xs max-w-sm ml-auto">
                <div className="flex justify-between text-slate-600">
                  <span>उप-योग (Subtotal):</span>
                  <span className="font-mono font-bold text-slate-800">
                    ₹{quickViewBill.total || quickViewBill.subTotal || 0}
                  </span>
                </div>

                {quickViewBill.discountAmount > 0 && (
                  <div className="flex justify-between text-emerald-600 font-medium">
                    <span>कूपन छूट (Discount):</span>
                    <span className="font-mono">-₹{quickViewBill.discountAmount}</span>
                  </div>
                )}

                <div className="flex justify-between text-slate-600">
                  <span>जीएसटी (GST / Tax):</span>
                  <span className="font-mono font-bold text-slate-800">
                    ₹{quickViewBill.tax || 0}
                  </span>
                </div>

                <div className="flex justify-between items-center text-sm font-black text-slate-900 pt-2 border-t border-slate-200">
                  <span>कुल देय राशि (Grand Total):</span>
                  <span className="text-base text-amber-700 font-mono font-black">
                    ₹{(quickViewBill.finalAmount || quickViewBill.total || 0).toLocaleString('en-IN')}
                  </span>
                </div>
              </div>
            </div>

            {/* Modal Actions Footer */}
            <div className="p-4 bg-slate-100 border-t border-slate-200 flex justify-between items-center gap-2 shrink-0 flex-wrap">
              <button
                onClick={() => {
                  navigate(`/billing/${quickViewBill._id}`);
                  setShowQuickViewModal(false);
                }}
                className="px-3 py-2 rounded-xl text-blue-600 hover:bg-blue-50 font-bold text-xs flex items-center gap-1.5 transition"
              >
                <span>↗️ पूर्ण पेज पर खोलें (Full Page)</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleDownloadPDF(quickViewBill)}
                  className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl font-black text-xs shadow-sm flex items-center gap-1.5 transition"
                >
                  <Download size={14} />
                  <span>🖨️ PDF / प्रिंट</span>
                </button>
                <WhatsappSender bill={quickViewBill} />
                <button
                  onClick={() => {
                    setShowQuickViewModal(false);
                    setQuickViewBill(null);
                  }}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl font-bold text-xs transition"
                >
                  बंद करें (Close)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 🛡️ UDHAR OTP & ENCRYPTED DIGITAL APPROVAL MODAL */}
      <UdharOtpVerificationModal
        isOpen={showUdharOtpModal}
        onClose={() => setShowUdharOtpModal(false)}
        billData={udharBillData}
        onVerified={() => {
          loadBills(1);
        }}
      />

      {/* 💳 QUICK CREDIT LIMIT EDIT MODAL */}
      {showCreditLimitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl">
                  <CreditCard size={18} />
                </div>
                <div>
                  <h4 className="font-black text-sm text-slate-800">पार्टी क्रेडिट लिमिट सेट करें</h4>
                  <p className="text-[11px] text-slate-500">{formData.customerName || "ग्राहक"}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCreditLimitModal(false)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700 block">स्वीकृत उधारी लिमिट (₹):</label>
              <input
                type="number"
                placeholder="उदा. 25000"
                value={newCreditLimitInput}
                onChange={(e) => setNewCreditLimitInput(e.target.value)}
                className="w-full px-3.5 py-2.5 text-base font-black text-slate-900 border border-slate-300 rounded-xl focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200 outline-none"
              />
              <p className="text-[10px] text-slate-400">
                0 दर्ज करने पर कोई लिमिट नहीं रहेगी (अनलिमिटेड उधारी)।
              </p>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreditLimitModal(false)}
                className="flex-1 py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer"
              >
                रद्द करें
              </button>
              <button
                type="button"
                onClick={handleSaveCreditLimit}
                className="flex-1 py-2 px-3 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs rounded-xl shadow-xs cursor-pointer active:scale-95 transition"
              >
                लिमिट सेव करें
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, change, icon }) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5 hover:shadow-md transition">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm text-gray-600 font-medium">{label}</p>
          <p className="text-2xl font-bold text-gray-900 mt-2">{value}</p>
          {change && <p className="text-xs text-green-600 mt-2">{change}</p>}
        </div>
        <span className="text-3xl">{icon}</span>
      </div>
    </div>
  );
}

function StatusBadge({ status }) {
  const statuses = {
    paid: { bg: "bg-green-100", text: "text-green-800", label: "Cash" },
    issued: { bg: "bg-blue-100", text: "text-blue-800", label: "Credit (Udhar)" },
    draft: { bg: "bg-gray-100", text: "text-gray-800", label: "Draft" },
    cancelled: { bg: "bg-red-100", text: "text-red-800", label: "Cancelled" },
  };

  const style = statuses[status] || statuses.draft;

  return (
    <span
      className={`inline-block px-3 py-1 rounded-full text-xs font-semibold ${style.bg} ${style.text}`}
    >
      {style.label}
    </span>
  );
}
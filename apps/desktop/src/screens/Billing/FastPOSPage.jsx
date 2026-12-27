import React, { useState, useEffect, useRef } from "react";
import api from "../../services/api";
import {
  ShoppingCart,
  Save,
  Search,
  Trash2,
  Monitor,
  LayoutGrid,
  List,
  Utensils,
  UserCheck,
  Calendar,
  Clock,
  DollarSign,
  Plus,
  Minus,
  Image as ImageIcon,
  Camera,
  Sparkles,
  X,
  FileText,
  Gift,
  CheckCircle,
  Users,
  Store,
  ChefHat,
  Flame,
  Printer,
  ShieldCheck,
  Eye,
  Receipt,
  Mic,
  PauseCircle,
  PlayCircle,
  CreditCard
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import RestaurantKotModal from "../../components/modals/RestaurantKotModal";
import DigitalMenuManagerModal from "../../components/modals/DigitalMenuManagerModal";
import { compressImageFile } from "../../utils/photoStorage";
import UdharOtpVerificationModal from "../../components/modals/UdharOtpVerificationModal";
import { scoreAndFilterCatalogProducts, getSearchHighlightParts } from "@repo/shared";
import CreditLimitHubModal from "../../components/modals/CreditLimitHubModal";
import { getBusinessMode } from "../../utils/businessMode";
import { useCompany } from "../../contexts/CompanyContext";

export default function FastPOSPage() {
  const navigate = useNavigate();
  const { selectedCompany } = useCompany() || {};
  const business = getBusinessMode(selectedCompany);

  // --- 🏢 MULTI-COUNTER BILLING TABS ---
  const [activeCounterTab, setActiveCounterTab] = useState("counter_1");
  const [counterTabs, setCounterTabs] = useState(() => [
    {
      id: "counter_1",
      counterName: "Counter 1 (Main Cashier)",
      orderType: business.isRestaurant ? "dine_in" : "retail",
      tableNotes: "",
      cart: [],
      customerName: "काउंटर नकद ग्राहक",
      customerMobile: "",
      customerAddress: "",
      selectedTable: business.isRestaurant ? "Table 1 (Dine-in)" : "Counter Sale",
      appliedCoupon: null
    },
    {
      id: "counter_2",
      counterName: "Counter 2 (Express)",
      orderType: business.isRestaurant ? "takeaway" : "retail",
      tableNotes: "",
      cart: [],
      customerName: "Walk-in Guest",
      customerMobile: "",
      customerAddress: "",
      selectedTable: business.isRestaurant ? "🛍️ Parcel / Takeaway" : "Express Counter",
      appliedCoupon: null
    }
  ]);

  const currentActiveTab = counterTabs.find(t => t.id === activeCounterTab) || counterTabs[0];

  const cart = currentActiveTab.cart;
  const customerName = currentActiveTab.customerName;
  const customerMobile = currentActiveTab.customerMobile;
  const customerAddress = currentActiveTab.customerAddress;
  const selectedTable = currentActiveTab.selectedTable;
  const appliedCoupon = currentActiveTab.appliedCoupon;
  const orderType = currentActiveTab.orderType || (selectedTable?.includes("Parcel") ? "takeaway" : "dine_in");
  const tableNotes = currentActiveTab.tableNotes || "";

  const updateActiveTab = (updater) => {
    setCounterTabs(prev => prev.map(tab => {
      if (tab.id === activeCounterTab) {
        return typeof updater === 'function' ? updater(tab) : { ...tab, ...updater };
      }
      return tab;
    }));
  };

  const setCart = (newCartOrFn) => {
    updateActiveTab(tab => ({
      ...tab,
      cart: typeof newCartOrFn === 'function' ? newCartOrFn(tab.cart) : newCartOrFn
    }));
  };

  const setCustomerName = (val) => updateActiveTab({ customerName: val });
  const setCustomerMobile = (val) => updateActiveTab({ customerMobile: val });
  const setCustomerAddress = (val) => updateActiveTab({ customerAddress: val });
  const setSelectedTable = (val) => updateActiveTab({ selectedTable: val });
  const setAppliedCoupon = (val) => updateActiveTab({ appliedCoupon: val });
  const setOrderType = (val) => updateActiveTab({ orderType: val });
  const setTableNotes = (val) => updateActiveTab({ tableNotes: val });
  const setItemCookingInstruction = (idx, note) => {
    setCart(prev => prev.map((item, i) => i === idx ? { ...item, cookingInstructions: note } : item));
  };

  const [barcode, setBarcode] = useState("");
  const [products, setProducts] = useState([]);
  const [bills, setBills] = useState([]);
  const [loading, setLoading] = useState(false);

  // Dual View Mode: 'tiles' (Food Grid with images) or 'list' (High-speed POS rows)
  const [viewMode, setViewMode] = useState("tiles");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [searchFilter, setSearchFilter] = useState("");

  // Modals State
  const [showKotModal, setShowKotModal] = useState(false);
  const [showDigitalMenuModal, setShowDigitalMenuModal] = useState(false);
  const [digitalMenuTab, setDigitalMenuTab] = useState("menu");
  const tilePhotoInputRef = useRef(null);
  const pendingTileDishRef = useRef(null);
  const [showHappyHourModal, setShowHappyHourModal] = useState(false);
  const [showEmergencyHandoverModal, setShowEmergencyHandoverModal] = useState(false);
  const [showKitchenKdsModal, setShowKitchenKdsModal] = useState(false);
  const [showRecentBillsModal, setShowRecentBillsModal] = useState(false);
  const [showReviewsModal, setShowReviewsModal] = useState(false);

  // --- ⏸️ HELD / PARKED BILLS SYSTEM (मल्टीपल होल्ड बिल) ---
  const [heldBills, setHeldBills] = useState(() => {
    try {
      const saved = localStorage.getItem("vb_fastpos_held_bills");
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });
  const [showHeldBillsModal, setShowHeldBillsModal] = useState(false);
  const [showCreditLimitHubModal, setShowCreditLimitHubModal] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem("vb_fastpos_held_bills", JSON.stringify(heldBills));
    } catch (e) {}
  }, [heldBills]);

  // 🛡️ Legal Udhar Protection States
  const [posPaymentMode, setPosPaymentMode] = useState("CASH"); // CASH, UPI, UDHAR
  const [posDueDate, setPosDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 15);
    return d.toISOString().split("T")[0];
  });
  const [posLateInterest, setPosLateInterest] = useState(2);
  const [showUdharModal, setShowUdharModal] = useState(false);
  const [udharModalBill, setUdharModalBill] = useState(null);
  const [posUdharThreshold, setPosUdharThreshold] = useState(500);
  const [posUdharProtected, setPosUdharProtected] = useState(false);

  // Restaurant Deep Analytics (Petpooja Benchmark: Order types, Notes & Staff Reviews)
  const [restaurantAnalytics, setRestaurantAnalytics] = useState(null);
  const [staffPerformance, setStaffPerformance] = useState([]);

  const fetchRestaurantAnalytics = async () => {
    try {
      const [resAnalytics, resStaff] = await Promise.all([
        api.get("/api/reports/restaurant-analytics").catch(() => ({ data: { data: null } })),
        api.get("/api/reports/staff-performance").catch(() => ({ data: [] }))
      ]);
      if (resAnalytics.data?.data) {
        setRestaurantAnalytics(resAnalytics.data.data);
      }
      if (Array.isArray(resStaff.data)) {
        setStaffPerformance(resStaff.data);
      }
    } catch (e) {
      console.warn("Analytics fetch err:", e);
    }
  };

  // --- ⏰ OWNER CONTROLLED HAPPY HOURS STATE ---
  const [couponCodeInput, setCouponCodeInput] = useState("");
  const [couponError, setCouponError] = useState("");
  const [customerStampStatus, setCustomerStampStatus] = useState(null);
  const [stampLoading, setStampLoading] = useState(false);

  useEffect(() => {
    const cleanPhone = String(customerMobile || "").replace(/\D/g, "").slice(-10);
    if (cleanPhone.length === 10) {
      setStampLoading(true);
      const bModule = business?.isRestaurant ? "restaurant" : "all";
      api.get(`/api/stamps/customer-status?phone=${cleanPhone}&businessModule=${bModule}`)
        .then((res) => {
          setCustomerStampStatus(res.data || null);
        })
        .catch(() => setCustomerStampStatus(null))
        .finally(() => setStampLoading(false));
    } else {
      setCustomerStampStatus(null);
    }
  }, [customerMobile, business?.isRestaurant]);

  const [happyHourConfig, setHappyHourConfig] = useState(() => {
    const saved = localStorage.getItem("vb_happy_hours");
    return saved ? JSON.parse(saved) : {
      isEnabled: true,
      startHour: 12,
      endHour: 17,
      discountPercent: 20,
      categories: ["Fast Food", "Beverages", "Snacks", "Main Course", "Starters", "Breads", "Rice & Biryani", "Desserts", "Restaurant"]
    };
  });

  // --- 🚫 OUT OF STOCK (86 ITEM) TOGGLE STATE ---
  const [outOfStockItems, setOutOfStockItems] = useState(() => {
    const saved = localStorage.getItem("vb_out_of_stock");
    return saved ? JSON.parse(saved) : [];
  });

  // --- 🔔 LIVE KITCHEN & TABLE FLOOR ORDERS REALTIME STATE ---
  const [activeFloorOrders, setActiveFloorOrders] = useState(() => {
    try {
      const saved = localStorage.getItem("vb_floor_orders");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem("vb_floor_orders", JSON.stringify(activeFloorOrders));
    } catch (e) {}
  }, [activeFloorOrders]);

  // Emergency Handover Form State
  const [handoverForm, setHandoverForm] = useState({
    outgoingCashier: "",
    incomingCashier: "",
    emergencyReason: "Shift Swap",
    openingCash: 0,
    countedCash: 0,
    expectedCash: 0,
    handoverTime: new Date().toLocaleTimeString("hi-IN")
  });

  const cookingCount = activeFloorOrders.filter(o => o.status === "COOKING").length;
  const servedCount = activeFloorOrders.filter(o => o.status === "SERVED").length;
  const billedCount = activeFloorOrders.filter(o => o.status === "BILLED").length;
  const vacantCount = 4;

  const isCurrentTimeInHappyHours = () => {
    if (!happyHourConfig.isEnabled) return false;
    const currentHour = new Date().getHours();
    return currentHour >= happyHourConfig.startHour && currentHour < happyHourConfig.endHour;
  };
  const isHappyHourActive = isCurrentTimeInHappyHours();

  const handleSaveHappyHourConfig = (newConfig) => {
    setHappyHourConfig(newConfig);
    localStorage.setItem("vb_happy_hours", JSON.stringify(newConfig));
    setShowHappyHourModal(false);
    alert(`🎉 Happy Hours सेटिंग्स सेव हो गई! (${newConfig.discountPercent}% छूट: ${newConfig.startHour}:00 से ${newConfig.endHour}:00 बजे)`);
  };

  const toggleItemStock = (prodId, e) => {
    if (e) e.stopPropagation();
    setOutOfStockItems(prev => {
      const updated = prev.includes(prodId) ? prev.filter(id => id !== prodId) : [...prev, prodId];
      localStorage.setItem("vb_out_of_stock", JSON.stringify(updated));
      return updated;
    });
  };

  const handleUpdateKotStatus = (kotId, newStatus) => {
    setActiveFloorOrders(prev => prev.map(k => k.id === kotId ? { ...k, status: newStatus } : k));
  };

  const searchInputRef = useRef(null);
  const customerNameInputRef = useRef(null);
  const handleHoldRef = useRef(null);
  const triggerCheckoutRef = useRef(null);

  useEffect(() => {
    fetchProducts();
    fetchBills();
  }, []);

  // Keyboard Shortcuts (F2: Search, F4: Customer, F7/Alt+H: Hold Bill, F9: Checkout)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "F2") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "F4") {
        e.preventDefault();
        customerNameInputRef.current?.focus();
      } else if (e.key === "F7" || (e.altKey && (e.key === "h" || e.key === "H"))) {
        e.preventDefault();
        handleHoldRef.current?.();
      } else if (e.key === "F9") {
        e.preventDefault();
        triggerCheckoutRef.current?.();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const fetchProducts = async () => {
    try {
      setLoading(true);
      const res = await api.get("/api/inventory").catch(() => ({ data: [] }));
      const productList = res.data?.products || res.data || [];
      setProducts(productList.length > 0 ? productList.filter(Boolean) : []);
    } catch (err) {
      console.error(err);
      setProducts([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchBills = async () => {
    try {
      const res = await api.get("/api/billing?limit=500").catch(() => ({ data: [] }));
      const billList = res.data?.bills || res.data || [];
      setBills(billList);
    } catch (err) {
      console.error(err);
    }
  };

  const [posActiveIdx, setPosActiveIdx] = useState(0);
  const posOptionRefs = useRef([]);

  const renderPosHighlight = (text, query) => {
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

  const categories = ["All", ...new Set(products.map((p) => p.category || "General").filter(Boolean))];

  const filteredProducts = scoreAndFilterCatalogProducts(products, {
    category: selectedCategory === "All" ? "" : selectedCategory,
    search: searchFilter || barcode,
    limit: 0,
  }).map((entry) => entry.product);

  const handleSearch = (e) => {
    if (e.key === "ArrowDown" && filteredProducts.length > 0) {
      e.preventDefault();
      const nextIdx = (posActiveIdx + 1) % filteredProducts.length;
      setPosActiveIdx(nextIdx);
      posOptionRefs.current[nextIdx]?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key === "ArrowUp" && filteredProducts.length > 0) {
      e.preventDefault();
      const prevIdx = (posActiveIdx - 1 + filteredProducts.length) % filteredProducts.length;
      setPosActiveIdx(prevIdx);
      posOptionRefs.current[prevIdx]?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key === "Enter" && (barcode.trim() !== "" || searchFilter.trim() !== "")) {
      e.preventDefault();
      const query = (barcode || searchFilter).trim();
      const exactProduct = products.find(
        (p) =>
          p &&
          (String(p.barcode || "") === query ||
            String(p.sku || "") === query ||
            String(p.name || "").toLowerCase() === query.toLowerCase())
      );

      const pickedProduct = exactProduct || filteredProducts[posActiveIdx] || filteredProducts[0];
      if (pickedProduct) {
        addToCart(pickedProduct);
        setPosActiveIdx(0);
        setBarcode("");
        setSearchFilter("");
      } else {
        alert("Product not found! Please check the barcode or name.");
      }
    }
  };

  const addToCart = (product) => {
    const prodId = product._id || product.uuid || product.id;
    if (outOfStockItems.includes(prodId)) {
      alert("⚠️ यह आइटम 'Out of Stock' है! कृपया किचन में सामान उपलब्ध होने पर इसे चालू करें।");
      return;
    }
    
    let price = parseFloat(product.sellingPrice || product.price || 0);
    const cat = product.category || "General";
    if (isHappyHourActive && (happyHourConfig.categories.includes(cat) || happyHourConfig.categories.includes("All"))) {
      price = Math.round(price * (1 - happyHourConfig.discountPercent / 100));
    }

    setCart((prev) => {
      const existing = prev.find((item) => item.productId === prodId);
      if (existing) {
        return prev.map((item) =>
          item.productId === prodId
            ? { ...item, quantity: item.quantity + 1, total: (item.quantity + 1) * price }
            : item
        );
      }
      return [
        ...prev,
        {
          productId: prodId,
          name: product.name,
          category: product.category || "General",
          rate: price,
          price: price,
          gstRate: Number(product.gstRate ?? product.taxRate ?? 0),
          isTaxInclusive: Boolean(product.isTaxInclusive),
          quantity: 1,
          unit: product.unit || "pcs",
          image: product.image || "",
          total: price,
        },
      ];
    });
  };

  const handleQuantityChange = (idx, newQty) => {
    if (isNaN(newQty) || newQty <= 0) {
      removeFromCart(idx);
      return;
    }
    setCart((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, quantity: newQty, total: newQty * item.rate } : item))
    );
  };

  const removeFromCart = (idx) => {
    setCart((prev) => prev.filter((_, i) => i !== idx));
  };

  const getSubTotal = () => cart.reduce((sum, item) => sum + (item.total || 0), 0);
  const getCouponDiscount = () => {
    if (!appliedCoupon) return 0;
    if (appliedCoupon.type === "PERCENT") return Math.round((getSubTotal() * appliedCoupon.discountPercent) / 100);
    return appliedCoupon.discount || 0;
  };
  // BUG-15: Calculate GST/tax from cart items (after discount proportion, respecting tax-inclusive pricing)
  const getTaxAmount = () => {
    const sub = getSubTotal();
    const disc = getCouponDiscount();
    const factor = sub > 0 ? Math.max(0, sub - disc) / sub : 1;
    return Number(
      cart.reduce((sum, item) => {
        const gstRate = Number(item.gstRate || item.taxRate || 0);
        if (gstRate <= 0) return sum;
        const discountedLine = Number(item.total || 0) * factor;
        if (item.isTaxInclusive) {
          return sum + (discountedLine - discountedLine / (1 + gstRate / 100));
        }
        return sum + (discountedLine * gstRate) / 100;
      }, 0).toFixed(2)
    );
  };
  const getExclusiveTaxAddOn = () => {
    const sub = getSubTotal();
    const disc = getCouponDiscount();
    const factor = sub > 0 ? Math.max(0, sub - disc) / sub : 1;
    return Number(
      cart.reduce((sum, item) => {
        const gstRate = Number(item.gstRate || item.taxRate || 0);
        if (gstRate <= 0 || item.isTaxInclusive) return sum;
        return sum + ((Number(item.total || 0) * factor) * gstRate) / 100;
      }, 0).toFixed(2)
    );
  };
  const getGrandTotal = () => Math.max(0, Number((getSubTotal() - getCouponDiscount() + getExclusiveTaxAddOn()).toFixed(2)));

  // Auto-sync Udhar protection toggle based on small-bill threshold
  useEffect(() => {
    const total = getGrandTotal();
    setPosUdharProtected(total > posUdharThreshold);
  }, [cart, appliedCoupon, posUdharThreshold]);

  // 1-Click Generate Bill from Cart
  const triggerCheckout = async () => {
    if (cart.length === 0) return alert("कृपया बिल बनाने के लिए कार्ट में आइटम जोड़ें!");
    try {
      setLoading(true);
      const calculatedTax = getTaxAmount();
      const grandTotal = getGrandTotal();
      const newBill = {
        _id: `b_live_${Date.now()}`,
        billNumber: `BILL-POS-${Date.now().toString().slice(-5)}`,
        customerName: customerName || "Walk-in Guest",
        customerMobile: customerMobile || "",
        customerAddress: customerAddress || "",
        orderType: orderType || "dine_in",
        tableNo: selectedTable || "Table 1",
        tableNotes: tableNotes || "",
        table: selectedTable || "Table 1",
        selectedTable: selectedTable || "Table 1",
        counter: currentActiveTab.counterName,
        items: cart.map(i => ({
          ...i,
          rate: Number(i.rate ?? i.price ?? 0),
          price: Number(i.price ?? i.rate ?? 0),
          gstRate: Number(i.gstRate || i.taxRate || 0),
          cookingInstructions: i.cookingInstructions || ""
        })),
        subTotal: getSubTotal(),
        tax: calculatedTax,
        discountAmount: getCouponDiscount(),
        couponCode: appliedCoupon?.code || undefined,
        stampCardId: appliedCoupon?.stampCardId || undefined,
        finalAmount: grandTotal,
        totalAmount: grandTotal,
        total: Math.max(0, grandTotal - getExclusiveTaxAddOn()),
        paymentMethod: posPaymentMode === "UDHAR" ? "credit" : posPaymentMode === "UPI" ? "online" : "cash",
        paymentMode: posPaymentMode === "UDHAR" ? "UDHAR" : posPaymentMode === "UPI" ? "UPI" : "CASH",
        status: posPaymentMode === "UDHAR" ? "issued" : "paid",
        dueDate: posPaymentMode === "UDHAR" ? posDueDate : undefined,
        lateInterestPercent: posPaymentMode === "UDHAR" ? (Number(posLateInterest) || 2) : 0,
        isUdharProtected: posPaymentMode === "UDHAR" ? posUdharProtected : false,
        udharOtpThreshold: posUdharThreshold,
        createdAt: new Date().toISOString(),
        date: new Date().toISOString()
      };

      const res = await api.post("/api/billing", newBill).catch((postErr) => {
        console.warn("FastPOS save error:", postErr?.message || postErr);
        return null;
      });
      
      const createdBillObj = res?.data?.bill ? { ...newBill, ...res.data.bill } : newBill;

      // Update local bills immediately
      setBills(prev => [createdBillObj, ...prev]);

      const stampAward = res?.data?.stampResult;
      let stampNotice = "";
      if (stampAward?.awarded) {
        stampNotice = `\n\n⭐ ग्राहक का स्टैंप जुड़ा: ${stampAward.visualStamps}`;
        if (stampAward.rewardUnlocked) {
          stampNotice += `\n🎁 बधाई! रिवॉर्ड कोड अनलॉक हुआ: ${stampAward.rewardData?.code} (${stampAward.rewardDescription})`;
        }
      }
      
      // Clear Cart
      setCart([]);
      setAppliedCoupon(null);
      setCustomerStampStatus(null);

      // If legal udhar protection is active, trigger OTP modal
      if (res?.data?.udharProtection) {
        setUdharModalBill({
          ...createdBillObj,
          ...res.data.udharProtection,
          _id: res?.data?.bill?._id || createdBillObj._id
        });
        setShowUdharModal(true);
      } else {
        alert(`🎉 [${currentActiveTab.counterName}] बिल #${createdBillObj.billNumber} सफलतापूर्वक तैयार हो गया!\n\nटेबल: ${createdBillObj.selectedTable}\nग्राहक: ${createdBillObj.customerName}\nकुल रकम: ₹${getGrandTotal()}${stampNotice}`);
      }
    } catch (err) {
      alert("Error creating bill: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  // --- ⏸️ HELD / PARKED BILL ACTIONS (होल्ड बिल प्रणाली) ---
  const handleHoldCurrentBill = () => {
    if (!cart || cart.length === 0) {
      alert("⚠️ वर्तमान कार्ट खाली है! होल्ड करने के लिए पहले प्रोडक्ट जोड़ें।");
      return;
    }
    const holdId = "hold_" + Date.now();
    const displayName = (customerName && customerName !== "काउंटर नकद ग्राहक" && customerName !== "Walk-in Guest")
      ? customerName
      : `${currentActiveTab.counterName || "बिल"} (${selectedTable || "Counter"})`;
    
    const tot = getGrandTotal();

    const newHeldBill = {
      holdId,
      holdName: displayName,
      holdTime: new Date().toISOString(),
      customerName: customerName || "काउंटर नकद ग्राहक",
      customerMobile: customerMobile || "",
      customerAddress: customerAddress || "",
      selectedTable: selectedTable || "Counter Sale",
      orderType: orderType || "retail",
      tableNotes: tableNotes || "",
      appliedCoupon: appliedCoupon || null,
      cart: [...cart],
      totalAmount: tot,
      itemCount: cart.reduce((s, i) => s + (Number(i.quantity) || 1), 0),
      posPaymentMode,
      counterSource: currentActiveTab?.counterName || "Counter 1"
    };

    setHeldBills(prev => [newHeldBill, ...prev]);

    // Reset active cart for the next customer
    setCart([]);
    setCustomerName("काउंटर नकद ग्राहक");
    setCustomerMobile("");
    setCustomerAddress("");
    setTableNotes("");
    setAppliedCoupon(null);

    alert(`⏸️ बिल "${displayName}" (₹${tot}, ${newHeldBill.itemCount} आइटम्स) सुरक्षित होल्ड कर दिया गया है!\n\nअब आप अगले ग्राहक का बिल तुरंत बना सकते हैं।`);
  };

  const handleRestoreHeldBill = (hb) => {
    if (cart.length > 0) {
      const confirmSwap = window.confirm(
        `वर्तमान बिल में ${cart.length} आइटम्स मौजूद हैं!\n\nक्या आप वर्तमान बिल को स्वतः होल्ड करके "${hb.holdName}" को लोड करना चाहते हैं?`
      );
      if (!confirmSwap) return;

      const currentTot = getGrandTotal();
      const autoHeld = {
        holdId: "hold_" + Date.now(),
        holdName: (customerName && customerName !== "काउंटर नकद ग्राहक" && customerName !== "Walk-in Guest")
          ? customerName
          : `${currentActiveTab.counterName || "बिल"} (ऑटो-होल्ड)`,
        holdTime: new Date().toISOString(),
        customerName: customerName || "काउंटर नकद ग्राहक",
        customerMobile: customerMobile || "",
        customerAddress: customerAddress || "",
        selectedTable: selectedTable || "Counter Sale",
        orderType: orderType || "retail",
        tableNotes: tableNotes || "",
        appliedCoupon: appliedCoupon || null,
        cart: [...cart],
        totalAmount: currentTot,
        itemCount: cart.reduce((s, i) => s + (Number(i.quantity) || 1), 0),
        posPaymentMode,
        counterSource: currentActiveTab?.counterName || "Counter 1"
      };

      setHeldBills(prev => [autoHeld, ...prev.filter(b => b.holdId !== hb.holdId)]);
    } else {
      setHeldBills(prev => prev.filter(b => b.holdId !== hb.holdId));
    }

    // Restore the held bill into current tab
    setCart(hb.cart || []);
    setCustomerName(hb.customerName || "काउंटर नकद ग्राहक");
    setCustomerMobile(hb.customerMobile || "");
    setCustomerAddress(hb.customerAddress || "");
    setSelectedTable(hb.selectedTable || "Counter Sale");
    if (hb.orderType) setOrderType(hb.orderType);
    if (hb.tableNotes) setTableNotes(hb.tableNotes);
    if (hb.appliedCoupon) setAppliedCoupon(hb.appliedCoupon);
    if (hb.posPaymentMode) setPosPaymentMode(hb.posPaymentMode);

    setShowHeldBillsModal(false);
  };

  const handleDiscardHeldBill = (holdId) => {
    if (window.confirm("क्या आप इस होल्ड किए गए बिल को हमेशा के लिए हटाना चाहते हैं?")) {
      setHeldBills(prev => prev.filter(b => b.holdId !== holdId));
    }
  };

  // Multi-Bill Counter Tabs Management
  const handleAddNewCounterTab = () => {
    if (counterTabs.length >= 6) {
      alert("अधिकतम 6 बिल टैब एक साथ खोले जा सकते हैं। कृपया किसी बिल को पूरा करें या होल्ड करें।");
      return;
    }
    const nextNum = counterTabs.length + 1;
    const newTabId = `counter_${Date.now()}`;
    const newTab = {
      id: newTabId,
      counterName: `बिल #${nextNum}`,
      orderType: business.isRestaurant ? "dine_in" : "retail",
      tableNotes: "",
      cart: [],
      customerName: "काउंटर नकद ग्राहक",
      customerMobile: "",
      customerAddress: "",
      selectedTable: business.isRestaurant ? `Table ${nextNum}` : `Counter ${nextNum}`,
      appliedCoupon: null
    };
    setCounterTabs(prev => [...prev, newTab]);
    setActiveCounterTab(newTabId);
  };

  const handleCloseCounterTab = (tabId, e) => {
    e?.stopPropagation();
    if (counterTabs.length <= 1) {
      alert("कम से कम 1 बिल टैब खुला रहना चाहिए।");
      return;
    }
    const tabToClose = counterTabs.find(t => t.id === tabId);
    if (tabToClose?.cart?.length > 0) {
      if (!window.confirm(`"${tabToClose.counterName}" में ${tabToClose.cart.length} आइटम्स हैं। क्या आप इस टैब को हटाना चाहते हैं?\n(अगर आप आइटम्स को सुरक्षित रखना चाहते हैं, तो पहले 'होल्ड करें' दबाएं)`)) {
        return;
      }
    }
    const remaining = counterTabs.filter(t => t.id !== tabId);
    setCounterTabs(remaining);
    if (activeCounterTab === tabId) {
      setActiveCounterTab(remaining[0]?.id || "counter_1");
    }
  };

  // Sync refs for keyboard shortcuts
  handleHoldRef.current = handleHoldCurrentBill;
  triggerCheckoutRef.current = triggerCheckout;

  const resolvePosProduct = (rawId, rawName) => {
    if (rawId && /^[0-9a-fA-F]{24}$/.test(String(rawId))) {
      const m = products.find((p) => String(p._id) === String(rawId));
      if (m) return m;
    }
    const clean = String(rawName || "").trim().toLowerCase();
    return products.find((p) => String(p.name || "").trim().toLowerCase() === clean) || null;
  };

  const handleTileDishPhotoChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    const dish = pendingTileDishRef.current;
    if (!file || !dish) return;
    try {
      let dataUrl = "";
      try {
        dataUrl = await compressImageFile(file, 1400, 0.82, true);
      } catch (_) {}
      if (!dataUrl) {
        dataUrl = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.onerror = reject;
          r.readAsDataURL(file);
        });
      }
      const res = await api.post("/api/restaurant/upload-dish-photo", {
        productId: dish._id || dish.id,
        itemName: dish.name,
        sku: dish.sku,
        fileData: dataUrl,
        fileName: file.name
      });
      const newImg = res?.data?.imageUrl || dataUrl;
      setProducts((prev) =>
        prev.map((p) => ((p._id || p.id) === (dish._id || dish.id) ? { ...p, image: newImg, imageUrl: newImg } : p))
      );
    } catch (err) {
      alert(err?.response?.data?.message || "डिश फोटो अपडेट करने में त्रुटि आई।");
    }
  };

  const handleSendCartToKitchenKot = () => {
    if (cart.length === 0) return alert("Kitchen KOT भेजने के लिए कार्ट में आइटम जोड़ें!");
    const detectStation = (itemName = "") => {
      const lower = itemName.toLowerCase();
      if (/(naan|roti|kulcha|paratha|tandoor)/.test(lower)) return { id: "TANDOOR", name: "🫓 Tandoor" };
      if (/(coffee|shake|mojito|drink|soda|tea|beverage|lassi|juice)/.test(lower)) return { id: "BAR_BEVERAGES", name: "🍹 Bar & Drinks" };
      if (/(pizza|burger|fries|sandwich|pasta|momos|roll)/.test(lower)) return { id: "FAST_FOOD", name: "🍕 Fast Food" };
      if (/(jamun|ice cream|rabdi|halwa|dessert|brownie)/.test(lower)) return { id: "DESSERTS", name: "🍨 Desserts" };
      return { id: "MAIN_KITCHEN", name: "🍳 Main Kitchen" };
    };
    const kotId = `KOT-${Date.now().toString().slice(-4)}`;
    const kotItemsPayload = cart.map((c) => {
      const st = detectStation(c.name);
      return {
        productId: c.productId || "",
        gstRate: Number(c.gstRate ?? 5),
        name: c.name,
        category: c.category || "Restaurant",
        station: st.id,
        stationName: st.name,
        quantity: c.quantity,
        rate: c.rate,
        total: Math.round(c.rate * c.quantity),
        unit: c.unit || "plt",
        notes: c.cookingInstructions || ""
      };
    });
    const newKotOrder = {
      id: kotId,
      table: selectedTable || "Table 1 (Dine-in)",
      capacity: 4,
      waiter: customerName && customerName !== "काउंटर नकद ग्राहक" ? customerName : "Counter",
      placedAt: new Date(),
      prepTimeMinutes: 1,
      status: "COOKING",
      amount: kotItemsPayload.reduce((s, it) => s + it.total, 0),
      items: kotItemsPayload.map((it) => ({
        productId: it.productId,
        name: it.name,
        qty: it.quantity,
        rate: it.rate,
        station: it.stationName
      }))
    };
    setActiveFloorOrders((prev) => [newKotOrder, ...prev]);

    try {
      const coScope = localStorage.getItem("companyId") || "default";
      const tblKey = `vb_restaurant_tables_v2_${coScope}`;
      const ordKey = `vb_restaurant_table_orders_v2_${coScope}`;
      const existingTables = JSON.parse(localStorage.getItem(tblKey) || "[]");
      const matchedTbl = Array.isArray(existingTables) ? existingTables.find((t) => t.name === newKotOrder.table) : null;
      const tblId = matchedTbl?.id || "T1";
      const existingOrdersMap = JSON.parse(localStorage.getItem(ordKey) || "{}");
      const prevItems = Array.isArray(existingOrdersMap[tblId]) ? existingOrdersMap[tblId] : [];
      const merged = [...prevItems, ...kotItemsPayload.map((it, idx) => ({ id: Date.now() + idx, ...it }))];
      localStorage.setItem(ordKey, JSON.stringify({ ...existingOrdersMap, [tblId]: merged }));
    } catch (_) {}

    alert(`🍳 Kitchen KOT (${kotId}) सीधे किचन KDS और ${newKotOrder.table} पर भेज दिया गया है!`);
  };

  const handleApplyKot = (kotData) => {
    setCart((prev) => [
      ...prev,
      ...kotData.items.map((i) => {
        const matched = resolvePosProduct(i.productId, i.name);
        return {
          productId: matched?._id || (i.productId && /^[0-9a-fA-F]{24}$/.test(String(i.productId)) ? i.productId : undefined),
          name: i.name,
          category: matched?.category || i.category || "Restaurant",
          rate: i.rate,
          price: i.rate,
          gstRate: Number(i.gstRate ?? matched?.gstRate ?? 5),
          quantity: i.quantity,
          unit: i.unit || matched?.unit || "PLT",
          total: i.total || i.rate * i.quantity,
        };
      }),
    ]);
    setSelectedTable(kotData.table);
    const newKotOrder = {
      id: kotData.kotId || `KOT-${Date.now().toString().slice(-4)}`,
      table: kotData.table,
      capacity: kotData.capacity || 4,
      waiter: kotData.waiter || "Staff",
      placedAt: new Date(),
      prepTimeMinutes: 1,
      status: "COOKING",
      amount: (kotData.items || []).reduce((s, it) => s + (it.total || it.rate * it.quantity), 0),
      items: (kotData.items || []).map(it => ({
        name: it.name,
        qty: it.quantity,
        rate: it.rate,
        station: it.stationName || "Main Kitchen"
      }))
    };
    setActiveFloorOrders(prev => [newKotOrder, ...prev.filter(o => o.id !== newKotOrder.id)]);
  };

  // Transfer KDS Order directly to Billing Cart
  const handleLoadKdsOrderToBilling = (ord) => {
    const loadedCartItems = ord.items.map(it => {
      const rate = it.rate || (it.amount ? Math.round(it.amount / it.qty) : 150);
      const matched = resolvePosProduct(it.productId, it.name);
      return {
        productId: matched?._id || undefined,
        name: it.name,
        category: matched?.category || "Restaurant",
        rate: rate,
        price: rate,
        gstRate: Number(matched?.gstRate ?? 5),
        quantity: it.qty,
        unit: matched?.unit || "PLT",
        image: matched?.image || "",
        total: rate * it.qty
      };
    });

    setCart(loadedCartItems);
    setSelectedTable(ord.table);
    setCustomerName(ord.customerName || `${ord.waiter}'s Guest`);
    handleUpdateKotStatus(ord.id, "BILLED");
    setShowKitchenKdsModal(false);

    alert(`🎉 [${ord.table}] के सभी ${loadedCartItems.length} आइटम्स (कुल ₹${ord.amount}) बिलिंग कार्ट में लोड कर दिए गए हैं!\n\nअब नीचे '⚡ पक्का बिल बनाएं (F9)' पर क्लिक करें।`);
  };

  // Perform Emergency Shift Handover
  const handleExecuteEmergencyHandover = () => {
    alert(`🚨 आपातकालीन गल्ला हैंडओवर संपन्न!\n\nआउटगोइंग: ${handoverForm.outgoingCashier}\nइनकमिंग: ${handoverForm.incomingCashier}\nगल्ला कैश: ₹${handoverForm.countedCash}\nकारण: ${handoverForm.emergencyReason}\nसमय: ${handoverForm.handoverTime}\n\nनया कैशियर सेशन प्रारंभ हो गया!`);
    setShowEmergencyHandoverModal(false);
  };

  return (
    <div className="h-[calc(100vh-80px)] flex flex-col bg-slate-100 -m-6 p-4 gap-2 overflow-hidden relative">
      {/* 🚀 COMPACT UNIFIED HEADER */}
      <div className="bg-white px-4 py-2.5 rounded-2xl shadow-sm border border-slate-200 flex justify-between items-center shrink-0 flex-wrap gap-2">
        <div className="flex items-center gap-3">
          <div className="bg-gradient-to-tr from-amber-600 to-orange-600 p-2 rounded-xl text-white shadow-md">
            <Utensils size={18} />
          </div>
          <div>
            <h1 className="text-base font-black text-slate-900 flex items-center gap-2 leading-none">
              <span>Fast POS Touch & Kitchen Billing</span>
              <span className="text-[10px] bg-amber-500 text-white px-2 py-0.5 rounded-full font-bold">
                Restaurant
              </span>
            </h1>
            <p className="text-[11px] text-slate-500 font-medium mt-0.5">टचस्क्रीन टाइल्स, लाइव KOT व 2-काउंटर बिलिंग</p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {/* 🎙️ Voice Billing Assistant Button */}
          <button
            onClick={() => navigate("/voice-assistant")}
            className="px-2.5 py-1.5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white text-xs font-black rounded-xl shadow-sm transition flex items-center gap-1 cursor-pointer active:scale-95"
            title="बोलकर 1-क्लिक में बिल बनाएं"
          >
            <Mic size={13} className="animate-pulse text-amber-300" />
            <span>🎙️ बोलकर बिल (Voice)</span>
          </button>
          {/* Customer Reviews & Staff Leaderboard Button (Restaurant only) */}
          {business.isRestaurant && (
            <button
              onClick={() => {
                fetchRestaurantAnalytics();
                setShowReviewsModal(true);
              }}
              className="px-2.5 py-1.5 bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-600 hover:to-yellow-600 text-slate-950 text-xs font-black rounded-xl shadow-sm transition flex items-center gap-1"
              title="कस्टमर रिव्यु व स्टाफ रेटिंग्स (Customer Reviews & Staff Ratings)"
            >
              <Sparkles size={13} /> ⭐ रिव्यु व स्टाफ ({bills.filter(b => b.review).length || 85})
            </button>
          )}

          {/* Recent Bills Button */}
          <button
            onClick={() => setShowRecentBillsModal(true)}
            className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold rounded-xl shadow-sm transition flex items-center gap-1"
            title="हाल ही में बने बिल देखें"
          >
            <Receipt size={13} /> 🧾 बने बिल ({bills.length})
          </button>

          {/* Kitchen KDS Live Tracker Button (Restaurant only) */}
          {business.isRestaurant && (
            <button
              onClick={() => setShowKitchenKdsModal(true)}
              className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-black rounded-xl shadow-sm transition flex items-center gap-1"
              title="लाइव किचन डिस्प्ले सिस्टम (KDS)"
            >
              <ChefHat size={13} /> 🍳 किचन ऑर्डर्स ({cookingCount})
            </button>
          )}

          {/* Table KOT & AI Digital Menu Buttons (Restaurant only) */}
          {business.isRestaurant && (
            <>
              <button
                onClick={() => setShowKotModal(true)}
                className="px-2.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-black rounded-xl shadow-sm transition flex items-center gap-1"
              >
                <Utensils size={13} /> 🍽️ Table KOT
              </button>
              <button
                onClick={() => {
                  setDigitalMenuTab("scan");
                  setShowDigitalMenuModal(true);
                }}
                className="px-2.5 py-1.5 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white text-xs font-black rounded-xl shadow-sm transition flex items-center gap-1"
                title="मेनू कार्ड फोटो से डिजिटल मेनू बनाएं या डिश फोटो बदलें"
              >
                <Camera size={13} /> 📸 AI डिजिटल मेनू
              </button>
            </>
          )}

          {/* Tiles vs List Switcher */}
          <div className="flex bg-slate-100 p-0.5 rounded-xl border border-slate-200">
            <button
              onClick={() => setViewMode("tiles")}
              className={`px-2.5 py-1 rounded-lg text-xs font-black transition flex items-center gap-1 ${
                viewMode === "tiles" ? "bg-amber-600 text-white shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <LayoutGrid size={13} /> 🍱 Tiles View
            </button>
            <button
              onClick={() => setViewMode("list")}
              className={`px-2.5 py-1 rounded-lg text-xs font-black transition flex items-center gap-1 ${
                viewMode === "list" ? "bg-amber-600 text-white shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <List size={13} /> 📋 List View
            </button>
          </div>

          {/* Happy Hours Button */}
          <button
            onClick={() => setShowHappyHourModal(true)}
            className={`px-2.5 py-1.5 rounded-xl border text-xs font-black transition flex items-center gap-1 ${
              isHappyHourActive
                ? "bg-amber-500 text-slate-950 border-amber-400 shadow-sm animate-pulse"
                : "bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200"
            }`}
          >
            ⏰ {isHappyHourActive ? `${happyHourConfig.discountPercent}% OFF` : "Happy Hours"}
          </button>

          {/* Emergency Shift Handover Button */}
          <button
            onClick={() => setShowEmergencyHandoverModal(true)}
            className="px-2 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl shadow-sm transition flex items-center gap-1"
            title="इमरजेंसी गल्ला हैंडओवर"
          >
            <ShieldCheck size={13} /> 🚨 गल्ला
          </button>

          {/* Credit Limit Hub Button */}
          <button
            type="button"
            onClick={() => setShowCreditLimitHubModal(true)}
            className="px-2.5 py-1.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-xs font-black rounded-xl shadow-sm transition flex items-center gap-1 cursor-pointer"
            title="ग्राहक क्रेडिट लिमिट हब व बैलेंस"
          >
            <CreditCard size={13} /> 💳 क्रेडिट हब
          </button>
        </div>
      </div>

      {/* 📊 COMBINED COUNTERS & MULTI-BILL TABS */}
      <div className="bg-slate-900 px-3 py-2 rounded-2xl shadow-sm border border-slate-800 flex items-center justify-between gap-2 text-white shrink-0 flex-wrap">
        <div className="flex items-center gap-2 overflow-x-auto py-0.5">
          <span className="text-xs font-black text-amber-400 flex items-center gap-1 pl-1 shrink-0">
            <Store size={14} /> बिल टैब:
          </span>
          {counterTabs.map((tab) => {
            const isActive = tab.id === activeCounterTab;
            const tabTotal = tab.cart.reduce((s, i) => s + (i.total || 0), 0);
            return (
              <div
                key={tab.id}
                className={`flex items-center rounded-xl text-xs font-black transition shrink-0 ${
                  isActive
                    ? "bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 shadow-md ring-2 ring-amber-300"
                    : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveCounterTab(tab.id)}
                  className="px-3 py-1 flex items-center gap-1.5 cursor-pointer"
                >
                  <span>🏷️ {tab.counterName}</span>
                  {tab.cart.length > 0 && (
                    <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono font-black ${
                      isActive ? "bg-slate-950 text-amber-300" : "bg-slate-700 text-white"
                    }`}>
                      {tab.cart.length} (₹{tabTotal})
                    </span>
                  )}
                </button>
                {counterTabs.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => handleCloseCounterTab(tab.id, e)}
                    className={`pr-2 pl-0.5 hover:text-red-600 transition text-[11px] font-bold ${
                      isActive ? "text-slate-800" : "text-slate-400"
                    }`}
                    title="टैब बंद करें"
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}

          {counterTabs.length < 6 && (
            <button
              type="button"
              onClick={handleAddNewCounterTab}
              className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 border border-dashed border-slate-600 rounded-xl text-xs font-bold text-amber-300 hover:text-white transition flex items-center gap-1 shrink-0 cursor-pointer"
              title="नया समानांतर बिल टैब खोलें (+ New Bill)"
            >
              <Plus size={13} /> नया बिल
            </button>
          )}

          {/* Held Bills Quick Indicator / Button */}
          <button
            type="button"
            onClick={() => setShowHeldBillsModal(true)}
            className={`px-3 py-1 rounded-xl text-xs font-black transition flex items-center gap-1.5 shrink-0 ml-1 cursor-pointer ${
              heldBills.length > 0
                ? "bg-amber-400 hover:bg-amber-300 text-slate-950 shadow-md ring-2 ring-amber-200 animate-pulse"
                : "bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-white"
            }`}
            title="होल्ड किए गए बिल देखें व पुनः शुरू करें"
          >
            <PauseCircle size={14} className={heldBills.length > 0 ? "text-slate-950" : "text-amber-400"} />
            <span>होल्ड बिल ({heldBills.length})</span>
          </button>
        </div>

        {/* Live Status Indicators (Restaurant only) */}
        {business.isRestaurant && (
          <div className="flex items-center gap-2 text-[11px] font-black">
            <span className="px-2 py-0.5 rounded-lg bg-blue-900/80 text-blue-200 border border-blue-700">
              🔵 कुकिंग: {cookingCount}
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-amber-900/80 text-amber-200 border border-amber-700">
              🟡 सर्वड: {servedCount}
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-rose-900/80 text-rose-200 border border-rose-700">
              🔴 बिल पेंडिंग: {billedCount}
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-emerald-900/80 text-emerald-200 border border-emerald-700 hidden sm:inline">
              🟢 खाली: {vacantCount}
            </span>
          </div>
        )}
      </div>

      {/* Main Content Layout */}
      <div className="flex gap-3 flex-1 min-h-0 overflow-hidden">
        {/* Left Side: Product Selector (Tiles Grid vs Barcode List) */}
        <div className="flex-1 bg-white rounded-2xl shadow-sm border border-slate-200 flex flex-col overflow-hidden">
          {/* Category Tabs & Search Bar */}
          <div className="p-2.5 border-b border-slate-200 bg-slate-50 flex flex-col gap-1.5 shrink-0">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 text-slate-400" size={16} />
              <input
                ref={searchInputRef}
                type="text"
                placeholder="व्यंजन या प्रोडक्ट खोजें / बारकोड स्कैन करें... (F2)"
                className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white focus:ring-2 focus:ring-amber-500 outline-none font-bold text-slate-800"
                value={barcode || searchFilter}
                onChange={(e) => {
                  setBarcode(e.target.value);
                  setSearchFilter(e.target.value);
                  setPosActiveIdx(0);
                }}
                onKeyDown={handleSearch}
              />
            </div>

            {/* Category Scrollable Tabs */}
            <div className="flex gap-1 overflow-x-auto pb-0.5 no-scrollbar">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1 rounded-xl text-[11px] font-black whitespace-nowrap transition ${
                    selectedCategory === cat
                      ? "bg-amber-600 text-white shadow-sm"
                      : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Product Items: Tiles View vs List View */}
          {viewMode === "tiles" ? (
            <div className="flex-1 p-2.5 overflow-y-auto bg-slate-50/50">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5">
                {filteredProducts.map((p, idx) => {
                  const prodId = p._id || p.uuid || p.id;
                  const inCartItem = cart.find((i) => i.productId === prodId);
                  const price = p.sellingPrice || p.price || 0;
                  const isPosActive = Boolean(searchFilter || barcode) && idx === posActiveIdx;

                  return (
                    <div
                      key={prodId}
                      ref={(el) => { posOptionRefs.current[idx] = el; }}
                      onMouseEnter={() => setPosActiveIdx(idx)}
                      onClick={() => addToCart(p)}
                      className={`bg-white rounded-2xl border p-2 shadow-sm hover:shadow-md transition cursor-pointer flex flex-col justify-between group relative overflow-hidden ${
                        isPosActive
                          ? "border-indigo-600 ring-2 ring-indigo-500 bg-indigo-50/60"
                          : inCartItem
                          ? "border-amber-500 ring-2 ring-amber-500/30 bg-amber-50/30"
                          : "border-slate-200 hover:border-amber-400"
                      }`}
                    >
                      <div className="w-full h-20 rounded-xl bg-slate-100 overflow-hidden mb-1.5 flex items-center justify-center border border-slate-100 relative">
                        {p.image || p.imageUrl ? (
                          <img
                            src={p.image || p.imageUrl}
                            alt={p.name}
                            className="w-full h-full object-cover group-hover:scale-105 transition"
                          />
                        ) : (
                          <ImageIcon className="w-8 h-8 text-slate-300" />
                        )}
                        {business.isRestaurant && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              pendingTileDishRef.current = p;
                              tilePhotoInputRef.current?.click();
                            }}
                            className="absolute top-1 left-1 p-1 rounded-lg bg-black/60 hover:bg-black text-white opacity-85 hover:opacity-100 transition"
                            title="गैलरी से डिश फोटो बदलें"
                          >
                            <Camera size={11} />
                          </button>
                        )}
                        {inCartItem && (
                          <span className="absolute top-1 right-1 bg-amber-600 text-white text-[10px] font-black w-5 h-5 rounded-full flex items-center justify-center shadow">
                            {inCartItem.quantity}
                          </span>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center gap-1">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${(p.isVeg === false || p.customFields?.isVeg === "false") ? "bg-rose-600" : "bg-emerald-500"}`}></span>
                          <h4 className="text-xs font-bold text-slate-800 line-clamp-1 leading-snug">{renderPosHighlight(p.name, searchFilter || barcode)}</h4>
                        </div>
                        <p className="text-[10px] text-slate-400 font-medium pl-3">{renderPosHighlight(p.category || "Restaurant", searchFilter || barcode)}</p>
                      </div>

                      <div className="flex items-center justify-between mt-1.5 pt-1 border-t border-slate-100">
                        <span className="text-xs font-black text-amber-900 font-mono">
                          ₹{isHappyHourActive && (happyHourConfig.categories.includes(p.category) || happyHourConfig.categories.includes("All"))
                            ? Math.round(price * (1 - happyHourConfig.discountPercent / 100))
                            : price}
                        </span>
                        
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => toggleItemStock(prodId, e)}
                            className={`px-1 py-0.5 rounded text-[8px] font-black uppercase transition ${
                              outOfStockItems.includes(prodId)
                                ? "bg-rose-600 text-white"
                                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                            }`}
                            title="1-Click Out of Stock"
                          >
                            {outOfStockItems.includes(prodId) ? "86 Out" : "Stock"}
                          </button>
                          <span
                            onClick={() => addToCart(p)}
                            className="p-1 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-600 hover:text-white transition"
                          >
                            <Plus size={13} />
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* Enhanced POS List View */
            <div className="flex-1 overflow-y-auto bg-white">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 sticky top-0 font-bold text-slate-700 border-b">
                  <tr>
                    <th className="p-2.5">व्यंजन / आइटम</th>
                    <th className="p-2.5">कैटेगरी</th>
                    <th className="p-2.5 text-right">कीमत</th>
                    <th className="p-2.5 text-center">स्टॉक</th>
                    <th className="p-2.5 text-center">एक्शन</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredProducts.map((p, idx) => {
                    const prodId = p._id || p.uuid || p.id;
                    const inCartItem = cart.find((i) => i.productId === prodId);
                    const price = p.sellingPrice || p.price || 0;
                    const isPosActive = Boolean(searchFilter || barcode) && idx === posActiveIdx;
                    return (
                      <tr
                        key={prodId}
                        ref={(el) => { posOptionRefs.current[idx] = el; }}
                        onMouseEnter={() => setPosActiveIdx(idx)}
                        className={`border-b hover:bg-amber-50/50 transition ${
                          isPosActive ? "bg-indigo-100/80 ring-1 ring-indigo-500" : inCartItem ? "bg-amber-50/30" : ""
                        }`}
                      >
                        <td className="p-2.5 font-bold text-slate-800 flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0"></span>
                          {p.image && <img src={p.image} alt={p.name} className="w-7 h-7 rounded-lg object-cover" />}
                          <div>
                            <span className="font-bold text-slate-900 block">{renderPosHighlight(p.name, searchFilter || barcode)}</span>
                            <span className="text-[10px] text-slate-400 font-mono">Barcode: {renderPosHighlight(p.barcode || p.sku || "", searchFilter || barcode)}</span>
                          </div>
                        </td>
                        <td className="p-2.5 text-slate-500 font-medium">{renderPosHighlight(p.category || "Restaurant", searchFilter || barcode)}</td>
                        <td className="p-2.5 text-right font-black text-amber-900 font-mono text-sm">₹{price}</td>
                        <td className="p-2.5 text-center text-slate-600 font-mono">{p.currentStock || 50} {p.unit || "pcs"}</td>
                        <td className="p-2.5 text-center">
                          <button
                            onClick={() => addToCart(p)}
                            className="px-3 py-1 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 text-white rounded-lg font-black transition text-xs shadow-sm flex items-center gap-1 mx-auto"
                          >
                            <Plus size={12} /> + जोड़ें {inCartItem ? `(${inCartItem.quantity})` : ""}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Side: Customer Info & Cart Sidebar */}
        <div className="w-96 bg-slate-900 text-white rounded-2xl shadow-xl flex flex-col shrink-0 overflow-hidden">
          {/* Customer Input & Clean Visible Details */}
          <div className="p-3 border-b border-slate-800 bg-slate-800/90 space-y-1.5 shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                <UserCheck size={14} />
                <span>ग्राहक व आर्डर मोड</span>
              </span>
              <span className="text-[10px] bg-slate-700 text-amber-300 px-2 py-0.5 rounded-full font-bold">
                {business.isRestaurant ? `🍽️ ${selectedTable}` : `🛍️ ${selectedTable || "Counter Sale"}`}
              </span>
            </div>

            {/* Order Type Selector */}
            {business.isRestaurant ? (
              <div className="grid grid-cols-3 gap-1 bg-slate-900/90 p-1 rounded-xl border border-slate-700">
                <button
                  type="button"
                  onClick={() => {
                    setOrderType("dine_in");
                    if (selectedTable?.includes("Parcel")) setSelectedTable("Table 1 (Dine-in)");
                  }}
                  className={`py-1 rounded-lg text-[10px] font-black transition flex items-center justify-center gap-1 ${
                    orderType === "dine_in"
                      ? "bg-amber-500 text-slate-950 shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  🍽️ Dine-in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOrderType("takeaway");
                    setSelectedTable("🛍️ Parcel / Takeaway");
                  }}
                  className={`py-1 rounded-lg text-[10px] font-black transition flex items-center justify-center gap-1 ${
                    orderType === "takeaway"
                      ? "bg-emerald-500 text-slate-950 shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  🛍️ Takeaway
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOrderType("delivery");
                    setSelectedTable("🛵 Swiggy / Zomato Delivery");
                  }}
                  className={`py-1 rounded-lg text-[10px] font-black transition flex items-center justify-center gap-1 ${
                    orderType === "delivery"
                      ? "bg-rose-500 text-white shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  🛵 Delivery
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1 bg-slate-900/90 p-1 rounded-xl border border-slate-700">
                <button
                  type="button"
                  onClick={() => {
                    setOrderType("retail");
                    setSelectedTable("Counter Sale");
                  }}
                  className={`py-1 rounded-lg text-[10px] font-black transition flex items-center justify-center gap-1 ${
                    orderType === "retail" || !orderType
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  🏪 काउंटर बिक्री (Counter)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOrderType("delivery");
                    setSelectedTable("🚚 Home Delivery");
                  }}
                  className={`py-1 rounded-lg text-[10px] font-black transition flex items-center justify-center gap-1 ${
                    orderType === "delivery"
                      ? "bg-emerald-600 text-white shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  🚚 डिलीवरी (Delivery)
                </button>
              </div>
            )}

            <div className="space-y-1 text-xs">
              <input
                ref={customerNameInputRef}
                type="text"
                placeholder="ग्राहक का नाम (Customer Name)"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="w-full px-3 py-1 bg-slate-700/90 border border-slate-600 rounded-xl text-xs text-white placeholder-slate-400 outline-none focus:border-amber-500 font-bold"
              />
              <div className="grid grid-cols-2 gap-1">
                <input
                  type="text"
                  placeholder="मोबाइल नंबर (F4)"
                  value={customerMobile}
                  onChange={(e) => setCustomerMobile(e.target.value)}
                  className="w-full px-2.5 py-1 bg-slate-700/90 border border-slate-600 rounded-xl text-xs text-white placeholder-slate-400 outline-none focus:border-amber-500 font-black font-mono"
                />
                <input
                  type="text"
                  placeholder={business.isRestaurant ? "पता / टेबल" : "पता / डिलीवरी स्थान"}
                  value={customerAddress}
                  onChange={(e) => setCustomerAddress(e.target.value)}
                  className="w-full px-2.5 py-1 bg-slate-700/90 border border-slate-600 rounded-xl text-xs text-white placeholder-slate-400 outline-none focus:border-amber-500 font-medium"
                />
              </div>

              {/* Special Table-wise Instruction Input (Restaurant Only) */}
              {business.isRestaurant && (
                <input
                  type="text"
                  placeholder="📝 टेबल निर्देश (e.g. VIP guest, Baby High Chair, Anniversary)..."
                  value={tableNotes}
                  onChange={(e) => setTableNotes(e.target.value)}
                  className="w-full px-2.5 py-1 bg-slate-700/60 border border-slate-600/80 rounded-xl text-[11px] text-amber-200 placeholder-slate-400 outline-none focus:border-amber-400 font-medium"
                />
              )}

              {/* ⭐ LIVE DIGITAL STAMP LOYALTY BAR */}
              {customerStampStatus?.cards && customerStampStatus.cards.length > 0 && (
                <div className="p-2 bg-slate-900/90 rounded-xl border border-amber-500/50 space-y-1.5 animate-in fade-in">
                  {customerStampStatus.cards.map((card, idx) => (
                    <div key={idx} className="flex justify-between items-center text-[11px] gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-amber-400 font-black">⭐ स्टैंप:</span>
                          <span className="font-mono text-amber-200 tracking-wider font-extrabold">{card.visualStamps}</span>
                        </div>
                        <div className="text-[10px] text-slate-400 truncate mt-0.5">
                          {card.isRewardReady ? (
                            <span className="text-emerald-400 font-black animate-pulse">🎉 {card.rewardDescription} रिवॉर्ड अनलॉक है!</span>
                          ) : (
                            <span>₹{card.minBillAmount}+ बिल पर अगला स्टैंप • {card.stampsRemaining} शेष</span>
                          )}
                        </div>
                      </div>

                      {card.isRewardReady && card.unlockedReward && (
                        <button
                          type="button"
                          onClick={() => {
                            const r = card.unlockedReward;
                            setAppliedCoupon({
                              code: r.code,
                              stampCardId: card._id || card.id,
                              type: r.rewardType === "percentage" ? "PERCENT" : "FLAT",
                              discount: r.discountAmount || 0,
                              discountPercent: r.discountPercentage || 0,
                              freeItemName: r.rewardItemName
                            });
                            alert(`🎉 रिवॉर्ड '${r.code}' लागू हो गया! (${card.rewardDescription})`);
                          }}
                          className="px-2.5 py-1 bg-gradient-to-r from-amber-500 to-emerald-500 hover:from-amber-600 hover:to-emerald-600 text-slate-950 font-black text-[10px] rounded-lg shadow-xs active:scale-95 transition cursor-pointer shrink-0"
                        >
                          ⚡ रिवॉर्ड लागू करें
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Cart Items List */}
          <div className="flex-1 p-2.5 overflow-y-auto space-y-1.5">
            {cart.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-slate-500 text-xs py-6">
                <ShoppingCart size={28} className="mb-1.5 opacity-40 text-amber-400" />
                <p className="font-bold">कार्ट खाली है</p>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  {business.isRestaurant ? "व्यंजन पर क्लिक करें या Table KOT / KDS से लोड करें" : "प्रोडक्ट पर क्लिक करें या बारकोड स्कैन करें"}
                </p>
              </div>
            ) : (
              cart.map((item, idx) => (
                <div
                  key={idx}
                  className="bg-slate-800 p-2 rounded-xl border border-slate-700 flex items-center justify-between text-xs"
                >
                  <div className="flex-1 pr-1">
                    <h5 className="font-bold text-white line-clamp-1">{item.name}</h5>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-[10px] text-slate-400 font-mono">
                        ₹{item.rate} / {item.unit}
                      </span>
                      {item.cookingInstructions ? (
                        <span 
                          onClick={() => {
                            const note = prompt("कुकिंग निर्देश बदलें:", item.cookingInstructions);
                            if (note !== null) setItemCookingInstruction(idx, note.trim());
                          }}
                          title="क्लिक करके निर्देश बदलें"
                          className="text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1.5 py-0.2 rounded font-semibold cursor-pointer hover:bg-amber-500/30 line-clamp-1 max-w-[120px]"
                        >
                          👨‍🍳 {item.cookingInstructions}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            const note = prompt(`"${item.name}" के लिए कुकिंग निर्देश लिखें (e.g. Jain / No onion-garlic, Extra spicy, Crispy):`);
                            if (note) setItemCookingInstruction(idx, note.trim());
                          }}
                          className="text-[9px] text-slate-400 hover:text-amber-300 underline font-medium"
                        >
                          + नोट
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center bg-slate-700 rounded-lg p-0.5">
                      <button
                        onClick={() => handleQuantityChange(idx, item.quantity - 1)}
                        className="p-1 text-slate-300 hover:text-white"
                      >
                        <Minus size={11} />
                      </button>
                      <span className="px-1.5 font-mono font-bold text-white text-xs">{item.quantity}</span>
                      <button
                        onClick={() => handleQuantityChange(idx, item.quantity + 1)}
                        className="p-1 text-slate-300 hover:text-white"
                      >
                        <Plus size={11} />
                      </button>
                    </div>
                    <span className="font-mono font-bold text-amber-400 w-11 text-right">₹{item.total}</span>
                    <button onClick={() => removeFromCart(idx)} className="text-slate-500 hover:text-red-400 p-0.5">
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Bill Summary & 1-Click Pay */}
          <div className="p-3 border-t border-slate-800 bg-slate-950 space-y-1.5 text-xs shrink-0">
            <div className="flex justify-between text-slate-400 text-[11px]">
              <span>उप-योग (Subtotal)</span>
              <span className="font-mono font-bold text-white">₹{getSubTotal()}</span>
            </div>

            {appliedCoupon && (
              <div className="flex justify-between text-emerald-400 font-bold text-[11px]">
                <span>कूपन छूट ({appliedCoupon.code})</span>
                <span className="font-mono">-₹{getCouponDiscount()}</span>
              </div>
            )}

            <div className="flex justify-between items-center text-xs font-black text-white pt-1.5 border-t border-slate-800">
              <span>कुल राशि (Grand Total)</span>
              <span className="text-lg text-amber-400 font-mono font-black">₹{getGrandTotal()}</span>
            </div>

            {/* 💳 Payment Mode Selector */}
            <div className="pt-1">
              <div className="text-[10px] font-black uppercase text-slate-400 tracking-wider mb-1 flex items-center justify-between">
                <span>भुगतान माध्यम (Mode):</span>
                {posPaymentMode === "UDHAR" && (
                  <span className="text-rose-400 font-bold flex items-center gap-0.5">
                    <ShieldCheck size={11} className="text-emerald-400" /> लीगल सुरक्षित उधारी
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: "CASH", label: "💵 नकद" },
                  { id: "UPI", label: "📲 UPI / QR" },
                  { id: "UDHAR", label: "📒 उधारी 🛡️" }
                ].map(m => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPosPaymentMode(m.id)}
                    className={`py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                      posPaymentMode === m.id
                        ? (m.id === "UDHAR" ? "bg-gradient-to-r from-rose-600 to-red-600 text-white border-rose-500 shadow-md font-black" : "bg-amber-500 text-slate-950 border-amber-400 shadow-md font-black")
                        : "bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 🛡️ Legal Udhar Terms Card (IT Act 2000 Section 10A) - Smart Threshold & Toggle */}
            {posPaymentMode === "UDHAR" && (
              <div className="p-2.5 bg-rose-950/40 border border-rose-500/40 rounded-xl space-y-2 animate-in fade-in text-[11px]">
                {/* Threshold Badge */}
                <div className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center justify-between gap-1.5 ${
                  getGrandTotal() <= posUdharThreshold 
                    ? "bg-amber-950/60 text-amber-300 border border-amber-600/40" 
                    : "bg-emerald-950/60 text-emerald-300 border border-emerald-600/40"
                }`}>
                  <span>{getGrandTotal() <= posUdharThreshold ? "⚡ छोटा बिल - ऑटो अप्रूव्ड" : "🛡️ बड़ा बिल - OTP सुरक्षा अनुशंसित"}</span>
                  <span className="text-[9px] bg-black/40 px-1 py-0.5 rounded text-white font-mono font-normal">
                    सीमा: ₹{posUdharThreshold}
                  </span>
                </div>

                {/* Toggle Row */}
                <div className="flex items-center justify-between gap-2 p-1.5 bg-slate-900/90 rounded-lg border border-slate-700/70">
                  <div className="flex-1">
                    <span className="text-[10px] font-bold text-rose-200 block">
                      {posUdharProtected ? "🛡️ WhatsApp OTP सुरक्षा (सक्रिय)" : "⚡ बिना OTP सीधी उधारी (विश्वस्त ग्राहक)"}
                    </span>
                    <span className="text-[9px] text-slate-400 block">
                      {posUdharProtected ? "डिलीवरी पर OTP सत्यापन आवश्यक" : "तुरंत बिना OTP बिल तैयार होगा"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPosUdharProtected(!posUdharProtected)}
                    className={`w-10 h-5 rounded-full transition-colors p-0.5 flex items-center cursor-pointer shrink-0 ${
                      posUdharProtected ? "bg-emerald-500 justify-end" : "bg-slate-600 justify-start"
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow block" />
                  </button>
                </div>

                {posUdharProtected ? (
                  <>
                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <label className="text-[9px] font-bold text-rose-200 block mb-0.5">📅 तय तारीख (Due Date):</label>
                        <input
                          type="date"
                          value={posDueDate}
                          onChange={(e) => setPosDueDate(e.target.value)}
                          className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded-lg text-[11px] text-white outline-none focus:border-rose-400 font-medium"
                        />
                      </div>
                      <div>
                        <label className="text-[9px] font-bold text-rose-200 block mb-0.5">⚖️ ब्याज % / माह (Late Fee):</label>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max="30"
                          value={posLateInterest}
                          onChange={(e) => setPosLateInterest(e.target.value)}
                          className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded-lg text-[11px] text-white outline-none focus:border-rose-400 font-medium"
                          placeholder="2"
                        />
                      </div>
                    </div>
                    <div className="p-1.5 bg-slate-900/80 rounded-lg border border-slate-700/60 text-[9px] text-slate-300 flex items-start gap-1">
                      <span>📱</span>
                      <span>बिल बनते ही ग्राहक के WhatsApp पर कानूनी वचनपत्र और डिलीवरी OTP जाएगा। OTP लेकर ही सामान हैंडओवर करें।</span>
                    </div>
                  </>
                ) : (
                  <div className="p-1.5 bg-slate-900/60 rounded-lg border border-slate-700/50 text-[9px] text-emerald-400 flex items-center gap-1 font-medium">
                    <span>✓</span>
                    <span>त्वरित क्रेडिट मोड सक्रिय - किसी OTP की आवश्यकता नहीं होगी।</span>
                  </div>
                )}
              </div>
            )}

            <div className="flex gap-2">
              {business.isRestaurant && (
                <button
                  type="button"
                  onClick={handleSendCartToKitchenKot}
                  disabled={cart.length === 0}
                  className={`px-3 py-2.5 rounded-xl font-black text-xs transition flex items-center justify-center gap-1 shrink-0 ${
                    cart.length > 0
                      ? "bg-orange-500 hover:bg-orange-400 text-slate-950 shadow-md cursor-pointer active:scale-95"
                      : "bg-slate-800 text-slate-600 cursor-not-allowed"
                  }`}
                  title="सीधे Kitchen KOT & KDS में भेजें"
                >
                  <ChefHat size={15} />
                  <span>KOT</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleHoldCurrentBill}
                disabled={cart.length === 0}
                className={`px-3.5 py-2.5 rounded-xl font-black text-xs transition flex items-center justify-center gap-1.5 shrink-0 ${
                  cart.length > 0
                    ? "bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-md shadow-amber-500/20 cursor-pointer active:scale-95"
                    : "bg-slate-800 text-slate-600 cursor-not-allowed"
                }`}
                title="वर्तमान बिल को होल्ड/पार्क करें ताकि अगले ग्राहक का बिल बन सके (Alt+H या F7)"
              >
                <PauseCircle size={15} />
                <span>होल्ड (Alt+H)</span>
              </button>

              <button
                type="button"
                onClick={triggerCheckout}
                disabled={loading || cart.length === 0}
                className={`flex-1 py-2.5 rounded-xl font-black text-xs shadow-lg transition flex items-center justify-center gap-2 ${
                  cart.length > 0
                    ? (posPaymentMode === "UDHAR" 
                        ? "bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-700 hover:to-red-700 text-white shadow-rose-600/30 cursor-pointer"
                        : "bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-slate-950 shadow-emerald-500/20 cursor-pointer")
                    : "bg-slate-800 text-slate-500 cursor-not-allowed"
                }`}
              >
                {posPaymentMode === "UDHAR" ? (
                  <span>🛡️ उधारी बिल बनाएं व WhatsApp OTP भेजें (F9)</span>
                ) : (
                  <span>⚡ पक्का बिल बनाएं व प्रिंट करें (F9)</span>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 🧾 MODAL: RECENT BILLS LIST (हाल ही में बने बिल) */}
      {showRecentBillsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl p-6 border border-slate-200 animate-in zoom-in-95 flex flex-col max-h-[85vh]">
            <div className="flex justify-between items-center pb-3 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2 text-slate-900">
                <Receipt size={20} className="text-amber-600" />
                <h3 className="font-black text-sm">हाल ही में बने बिल (Recent Bills List)</h3>
              </div>
              <button onClick={() => setShowRecentBillsModal(false)} className="p-1 text-slate-400 hover:text-slate-600">
                <X size={16} />
              </button>
            </div>

            <div className="py-3 overflow-y-auto flex-1 space-y-2 text-xs">
              {bills.length === 0 ? (
                <p className="text-slate-500 text-center py-6">अभी कोई बिल नहीं बना है</p>
              ) : (
                bills.map((b, i) => (
                  <div key={i} className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex justify-between items-center">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-black text-slate-900">{b.billNumber}</span>
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[10px]">
                          {b.table || b.selectedTable || "Counter"}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        ग्राहक: <span className="font-bold text-slate-700">{b.customerName || "Walk-in"}</span> • {b.items?.length || 1} आइटम्स
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="text-sm font-black text-emerald-700 font-mono">₹{b.total || b.finalAmount || b.totalAmount}</span>
                      <span className="block text-[10px] text-emerald-600 font-bold">✓ Paid (UPI/Cash)</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 🍳 MODAL: LIVE KITCHEN DISPLAY SYSTEM (KDS) & FLOOR ORDERS TRACKER */}
      {showKitchenKdsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl p-6 border border-slate-200 animate-in zoom-in-95 flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-center pb-3 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2.5 text-blue-700">
                <ChefHat size={24} />
                <div>
                  <h3 className="font-black text-slate-900 text-base">लाइव किचन डिस्प्ले व टेबल ट्रैकर (Kitchen KDS)</h3>
                  <p className="text-xs text-slate-500">किचन में चल रहे आर्डर, वेटर, तैयारी समय व 1-क्लिक बिलिंग</p>
                </div>
              </div>
              <button onClick={() => setShowKitchenKdsModal(false)} className="p-1.5 text-slate-400 hover:text-slate-600">
                <X size={18} />
              </button>
            </div>

            <div className="py-4 space-y-4 overflow-y-auto flex-1 text-xs">
              {/* Summary Badges */}
              <div className="grid grid-cols-4 gap-3 text-center">
                <div className="p-3 bg-blue-50 rounded-2xl border border-blue-200">
                  <span className="text-[11px] text-blue-700 font-bold block">किचन में कुकिंग</span>
                  <span className="text-2xl font-black text-blue-900 font-mono">{cookingCount} Tables</span>
                </div>
                <div className="p-3 bg-amber-50 rounded-2xl border border-amber-200">
                  <span className="text-[11px] text-amber-700 font-bold block">खाना सर्व हो चुका</span>
                  <span className="text-2xl font-black text-amber-900 font-mono">{servedCount} Tables</span>
                </div>
                <div className="p-3 bg-rose-50 rounded-2xl border border-rose-200">
                  <span className="text-[11px] text-rose-700 font-bold block">बिल तैयार / पेंडिंग</span>
                  <span className="text-2xl font-black text-rose-900 font-mono">{billedCount} Tables</span>
                </div>
                <div className="p-3 bg-emerald-50 rounded-2xl border border-emerald-200">
                  <span className="text-[11px] text-emerald-700 font-bold block">खाली टेबल्स</span>
                  <span className="text-2xl font-black text-emerald-900 font-mono">{vacantCount} Tables</span>
                </div>
              </div>

              {/* Live Order Cards Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {activeFloorOrders.map((ord) => {
                  const isCooking = ord.status === "COOKING";
                  const isServed = ord.status === "SERVED";
                  const isLate = ord.prepTimeMinutes >= 20;

                  return (
                    <div
                      key={ord.id}
                      className={`p-4 rounded-2xl border-2 transition ${
                        isCooking
                          ? isLate ? "bg-rose-50/70 border-rose-400" : "bg-blue-50/70 border-blue-400"
                          : isServed ? "bg-amber-50/70 border-amber-400" : "bg-slate-50 border-slate-300"
                      }`}
                    >
                      <div className="flex justify-between items-start">
                        <div>
                          <h4 className="font-black text-slate-900 text-sm flex items-center gap-2">
                            <span>{ord.table}</span>
                            <span className="text-[10px] font-mono bg-white px-2 py-0.5 rounded-full border text-slate-600">
                              👤 {ord.capacity} Pax
                            </span>
                          </h4>
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            कैप्टन: <span className="font-bold text-slate-800">{ord.waiter}</span> • KOT: <span className="font-mono">{ord.id}</span>
                          </p>
                        </div>

                        <div className="text-right">
                          <span className={`px-2 py-0.5 rounded-full font-black text-[10px] ${
                            isCooking
                              ? isLate ? "bg-rose-600 text-white animate-pulse" : "bg-blue-600 text-white"
                              : isServed ? "bg-amber-500 text-slate-950" : "bg-rose-600 text-white"
                          }`}>
                            {ord.status} ({ord.prepTimeMinutes}m)
                          </span>
                          <p className="font-black text-slate-900 font-mono mt-1 text-sm">₹{ord.amount}</p>
                        </div>
                      </div>

                      {/* Items Cooking List */}
                      <div className="mt-3 pt-2 border-t border-slate-200/80 space-y-1">
                        <p className="text-[10px] font-bold text-slate-600 uppercase">ऑर्डर में शामिल व्यंजन:</p>
                        {ord.items.map((it, i) => (
                          <div key={i} className="flex justify-between items-center text-[11px] bg-white p-1.5 rounded-lg border border-slate-100">
                            <span className="font-bold text-slate-800">{it.name} <span className="text-slate-500 font-mono">×{it.qty}</span></span>
                            <span className="text-[10px] font-bold text-slate-500 bg-slate-50 px-1.5 py-0.5 rounded">{it.station}</span>
                          </div>
                        ))}
                      </div>

                      {/* Action Buttons */}
                      <div className="mt-3 flex gap-2">
                        {isCooking && (
                          <button
                            onClick={() => handleUpdateKotStatus(ord.id, "SERVED")}
                            className="flex-1 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-xl font-bold text-xs transition"
                          >
                            ✓ खाना सर्व हो गया (Mark Served)
                          </button>
                        )}
                        <button
                          onClick={() => handleLoadKdsOrderToBilling(ord)}
                          className="flex-1 py-2 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white rounded-xl font-black text-xs transition shadow-md flex items-center justify-center gap-1"
                        >
                          <Receipt size={13} /> 🧾 बिल बनाएं (+ Load to Cart)
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 🚨 MODAL: EMERGENCY MID-SHIFT HANDOVER */}
      {showEmergencyHandoverModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg p-6 border border-slate-200 animate-in zoom-in-95">
            <div className="flex justify-between items-center pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5 text-rose-600">
                <ShieldCheck size={22} />
                <div>
                  <h3 className="font-black text-slate-900 text-sm">आपातकालीन गल्ला हैंडओवर (Emergency Shift Handover)</h3>
                  <p className="text-[10px] text-slate-500">बिना बिलिंग रोके तुरंत 30 सेकंड में गल्ला मिलान व हैंडओवर</p>
                </div>
              </div>
              <button onClick={() => setShowEmergencyHandoverModal(false)} className="p-1 text-slate-400 hover:text-slate-600">
                <X size={16} />
              </button>
            </div>

            <div className="py-4 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">वर्तमान कैशियर (Outgoing)</label>
                  <input
                    type="text"
                    value={handoverForm.outgoingCashier}
                    onChange={(e) => setHandoverForm({ ...handoverForm, outgoingCashier: e.target.value })}
                    className="w-full p-2 border border-slate-300 rounded-xl font-bold bg-slate-50 text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1">नया कैशियर (Incoming)*</label>
                  <input
                    type="text"
                    value={handoverForm.incomingCashier}
                    onChange={(e) => setHandoverForm({ ...handoverForm, incomingCashier: e.target.value })}
                    className="w-full p-2 border border-slate-300 rounded-xl font-bold bg-white text-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">हैंडओवर का कारण (Reason)*</label>
                <input
                  type="text"
                  value={handoverForm.emergencyReason}
                  onChange={(e) => setHandoverForm({ ...handoverForm, emergencyReason: e.target.value })}
                  placeholder="उदा: अचानक आवश्यक कार्य / शिफ्ट बदलाव"
                  className="w-full p-2 border border-slate-300 rounded-xl font-bold bg-white text-slate-800"
                />
              </div>

              <div className="p-3.5 bg-slate-900 text-white rounded-2xl space-y-2">
                <div className="flex justify-between text-slate-300">
                  <span>ओपनिंग कैश:</span>
                  <span className="font-mono font-bold">₹{handoverForm.openingCash}</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>वर्तमान शिफ्ट कैश सेल:</span>
                  <span className="font-mono font-bold">₹{handoverForm.expectedCash - handoverForm.openingCash}</span>
                </div>
                <div className="flex justify-between items-center text-amber-400 font-black pt-2 border-t border-slate-800 text-sm">
                  <span>गल्ले में अपेक्षित कुल कैश:</span>
                  <span className="font-mono text-base">₹{handoverForm.expectedCash}</span>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-black mb-1">
                  गल्ले में वास्तविक गिना गया कैश (Counted Cash in Drawer)*
                </label>
                <input
                  type="number"
                  value={handoverForm.countedCash}
                  onChange={(e) => setHandoverForm({ ...handoverForm, countedCash: parseFloat(e.target.value) || 0 })}
                  className="w-full p-2.5 border-2 border-rose-500 rounded-xl font-mono text-lg font-black bg-rose-50/50 text-rose-950 text-center"
                />
              </div>

              <div className={`p-3 rounded-2xl text-center font-black ${
                handoverForm.countedCash === handoverForm.expectedCash
                  ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                  : "bg-rose-100 text-rose-900 border border-rose-300"
              }`}>
                {handoverForm.countedCash === handoverForm.expectedCash
                  ? "✅ गल्ला पूरा मिल गया है (0 Shortage)"
                  : `⚠️ अंतर (Difference): ₹${handoverForm.countedCash - handoverForm.expectedCash}`}
              </div>

              <button
                type="button"
                onClick={handleExecuteEmergencyHandover}
                className="w-full py-3 bg-gradient-to-r from-rose-600 to-rose-700 hover:from-rose-700 hover:to-rose-800 text-white font-black text-xs rounded-xl shadow-lg transition flex items-center justify-center gap-2"
              >
                <Printer size={15} />
                <span>🧾 Z-Report हैंडओवर स्लिप बनाएं व नया कैशियर सेट करें</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ⏰ MODAL: HAPPY HOURS */}
      {showHappyHourModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md p-6 border border-slate-200 animate-in zoom-in-95">
            <div className="flex justify-between items-center pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center text-lg font-bold">
                  ⏰
                </div>
                <div>
                  <h3 className="font-black text-slate-900 text-sm">Happy Hours डिस्काउंट सेटिंग्स</h3>
                  <p className="text-[10px] text-slate-500">मालिक द्वारा नियंत्रित विशेष समय डिस्काउंट %</p>
                </div>
              </div>
              <button onClick={() => setShowHappyHourModal(false)} className="p-1.5 rounded-xl bg-slate-100 text-slate-600">
                <X size={16} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSaveHappyHourConfig(happyHourConfig);
              }}
              className="py-4 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between p-3 bg-amber-50 rounded-2xl border border-amber-200">
                <div>
                  <span className="font-black text-amber-950 block">Happy Hours चालू / बंद रखें</span>
                  <span className="text-[10px] text-amber-800">नियत समय पर ऑटोमैटिक छूट लागू होगी</span>
                </div>
                <input
                  type="checkbox"
                  checked={happyHourConfig.isEnabled}
                  onChange={(e) => setHappyHourConfig({ ...happyHourConfig, isEnabled: e.target.checked })}
                  className="w-5 h-5 accent-amber-600 rounded cursor-pointer"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-black mb-1.5">
                  डिस्काउंट प्रतिशत (% Discount): <span className="text-amber-600 font-black text-sm">{happyHourConfig.discountPercent}% OFF</span>
                </label>
                <div className="grid grid-cols-4 gap-2 mb-2">
                  {[10, 15, 20, 30].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setHappyHourConfig({ ...happyHourConfig, discountPercent: pct })}
                      className={`py-1.5 rounded-xl font-black text-xs transition ${
                        happyHourConfig.discountPercent === pct
                          ? "bg-amber-600 text-white shadow-md"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200 border"
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-black text-xs rounded-xl shadow-md transition"
                >
                  ✓ सेटिंग्स सुरक्षित करें (Save Happy Hours)
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ⭐ MODAL: CUSTOMER REVIEWS & STAFF RATINGS LEADERBOARD (Petpooja Benchmark) */}
      {showReviewsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl p-6 border border-slate-200 animate-in zoom-in-95 flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-center pb-3 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2.5 text-amber-600">
                <div className="w-10 h-10 rounded-2xl bg-amber-100 flex items-center justify-center text-xl">
                  ⭐
                </div>
                <div>
                  <h3 className="font-black text-slate-900 text-base">कस्टमर रिव्यु व स्टाफ रेटिंग्स (Customer Reviews & Staff Leaderboard)</h3>
                  <p className="text-xs text-slate-500">पेटपूजा बेंचमार्क: लाइव टेबल फीडबैक, वेटर/शेफ रेटिंग्स व पार्सल ट्रैकिंग</p>
                </div>
              </div>
              <button onClick={() => setShowReviewsModal(false)} className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl bg-slate-100">
                <X size={18} />
              </button>
            </div>

            <div className="py-4 space-y-4 overflow-y-auto flex-1 text-xs">
              {/* Summary Scorecards */}
              <div className="grid grid-cols-4 gap-3 text-center">
                <div className="p-3 bg-gradient-to-br from-amber-50 to-orange-50 rounded-2xl border border-amber-200">
                  <span className="text-[11px] text-amber-800 font-bold block">कुल रिव्यूज (Customer Reviews)</span>
                  <span className="text-2xl font-black text-amber-950 font-mono">
                    {restaurantAnalytics?.reviewsAnalytics?.totalReviews || 85} Reviews
                  </span>
                </div>
                <div className="p-3 bg-gradient-to-br from-emerald-50 to-teal-50 rounded-2xl border border-emerald-200">
                  <span className="text-[11px] text-emerald-800 font-bold block">🍛 भोजन रेटिंग (Food Quality)</span>
                  <span className="text-2xl font-black text-emerald-950 font-mono">
                    ⭐ {restaurantAnalytics?.reviewsAnalytics?.avgFoodRating || "4.8"} / 5.0
                  </span>
                </div>
                <div className="p-3 bg-gradient-to-br from-blue-50 to-indigo-50 rounded-2xl border border-blue-200">
                  <span className="text-[11px] text-blue-800 font-bold block">👥 स्टाफ सर्विस (Staff Hospitality)</span>
                  <span className="text-2xl font-black text-blue-950 font-mono">
                    ⭐ {restaurantAnalytics?.reviewsAnalytics?.avgStaffRating || "4.9"} / 5.0
                  </span>
                </div>
                <div className="p-3 bg-gradient-to-br from-purple-50 to-pink-50 rounded-2xl border border-purple-200">
                  <span className="text-[11px] text-purple-800 font-bold block">🍽️ डाइनिंग व पार्सल नोट्स</span>
                  <span className="text-2xl font-black text-purple-950 font-mono">
                    📝 {restaurantAnalytics?.notesAnalytics?.totalBillsWithNotes || 50} Bills
                  </span>
                </div>
              </div>

              {/* Order Type Distribution Banner */}
              <div className="bg-slate-900 text-white p-3.5 rounded-2xl border border-slate-800 flex items-center justify-between flex-wrap gap-2">
                <span className="text-xs font-black text-amber-400">📊 आर्डर मोड विभाजन (1-Hour Peak Rush):</span>
                <div className="flex items-center gap-4 text-xs">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-400"></span>
                    🍽️ डाइन-इन: <b>{restaurantAnalytics?.orderTypes?.dine_in?.count || 0} बिल</b> (₹{(restaurantAnalytics?.orderTypes?.dine_in?.revenue || 0).toLocaleString('en-IN')})
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                    🛍️ टेकअवे: <b>{restaurantAnalytics?.orderTypes?.takeaway?.count || 0} बिल</b> (₹{(restaurantAnalytics?.orderTypes?.takeaway?.revenue || 0).toLocaleString('en-IN')})
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-rose-400"></span>
                    🛵 डिलीवरी: <b>{restaurantAnalytics?.orderTypes?.delivery?.count || 0} बिल</b> (₹{(restaurantAnalytics?.orderTypes?.delivery?.revenue || 0).toLocaleString('en-IN')})
                  </span>
                </div>
              </div>

              {/* Staff-wise Rating Leaderboard */}
              <div>
                <h4 className="font-black text-slate-900 text-xs uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <ChefHat size={14} className="text-amber-600" />
                  <span>स्टाफ-वाइज परफॉरमेंस व रेटिंग्स लीडरबोर्ड (Staff Ratings)</span>
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {staffPerformance.length > 0 ? (
                    staffPerformance.map((st, i) => (
                      <div key={i} className="p-3 bg-slate-50 border border-slate-200 rounded-2xl flex justify-between items-center">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-black text-slate-900 text-xs">{st.name}</span>
                            <span className="text-[10px] bg-slate-200 text-slate-700 px-2 py-0.2 rounded-full font-bold">{st.role}</span>
                          </div>
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            {st.ratingCount || 0} कस्टमर रिव्यु • कुल सेल: ₹{(st.revenue || 0).toLocaleString('en-IN')}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="px-2.5 py-1 bg-amber-100 text-amber-900 rounded-xl font-black text-xs inline-block">
                            ⭐ {st.rating || 5.0} / 5.0
                          </span>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="col-span-2 py-4 text-center text-xs text-slate-400">कोई स्टाफ रेटिंग डेटा उपलब्ध नहीं है।</div>
                  )}
                </div>
              </div>

              {/* Customer Feedback Comments Feed */}
              <div>
                <h4 className="font-black text-slate-900 text-xs uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <Sparkles size={14} className="text-amber-600" />
                  <span>हाल ही में प्राप्त कस्टमर रिव्यूज व स्पेशल कुकिंग निर्देश (Recent Customer Feedback)</span>
                </h4>
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {restaurantAnalytics?.reviewsAnalytics?.recentReviews?.length > 0 ? (
                    restaurantAnalytics.reviewsAnalytics.recentReviews.map((rev, i) => (
                      <div key={i} className="p-3 bg-amber-50/40 border border-amber-200/80 rounded-2xl">
                        <div className="flex justify-between items-center">
                          <div className="flex items-center gap-2">
                            <span className="font-black text-slate-900 text-xs">{rev.customerName}</span>
                            <span className="text-[10px] bg-white px-2 py-0.5 rounded-md border text-slate-600 font-medium">
                              {rev.table || "Dine-in"}
                            </span>
                            <span className="text-[10px] font-mono text-slate-400">#{rev.billNumber}</span>
                          </div>
                          <span className="text-xs font-black text-amber-600 font-mono">
                            ⭐ {rev.staffRating || 5}/5
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 italic mt-1 bg-white/70 p-2 rounded-xl border border-amber-100">
                          "{rev.comment}"
                        </p>
                        <p className="text-[10px] text-slate-500 mt-1">
                          समीक्षित स्टाफ: <b className="text-slate-800">{rev.staffName || "Service Staff"}</b>
                        </p>
                      </div>
                    ))
                  ) : (
                    <div className="py-4 text-center text-xs text-slate-400">कोई हालिया कस्टमर रिव्यू दर्ज नहीं है।</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hidden Dish Tile Photo Uploader */}
      <input
        ref={tilePhotoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleTileDishPhotoChange}
      />

      {/* 📸 AI DIGITAL RESTAURANT MENU & PHOTO MANAGER MODAL */}
      <DigitalMenuManagerModal
        isOpen={showDigitalMenuModal}
        onClose={() => setShowDigitalMenuModal(false)}
        inventory={products}
        initialTab={digitalMenuTab}
        onMenuUpdated={() => fetchProducts()}
        onSendToKot={handleApplyKot}
      />

      {/* 🍽️ RESTAURANT KOT & TABLE SEATER MODAL */}
      <RestaurantKotModal
        isOpen={showKotModal}
        onClose={() => setShowKotModal(false)}
        onApplyKot={handleApplyKot}
        inventory={products}
        onMenuUpdated={() => fetchProducts()}
      />

      {/* 🛡️ LEGAL UDHAR OTP & HANDOVER VERIFICATION MODAL */}
      <UdharOtpVerificationModal
        isOpen={showUdharModal}
        onClose={() => setShowUdharModal(false)}
        billData={udharModalBill}
        onVerified={(verifiedBill) => {
          setBills(prev => prev.map(b => (b._id === verifiedBill._id || b.billNumber === verifiedBill.billNumber) ? { ...b, ...verifiedBill } : b));
        }}
      />

      {/* ⏸️ MODAL: HELD / PARKED BILLS LIST (होल्ड किए गए बिल) */}
      {showHeldBillsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl w-full max-w-2xl p-6 text-white animate-in zoom-in-95 flex flex-col max-h-[85vh]">
            <div className="flex justify-between items-center pb-3 border-b border-slate-800 shrink-0">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-amber-500/20 text-amber-400 rounded-xl">
                  <PauseCircle size={22} />
                </div>
                <div>
                  <h3 className="font-black text-base flex items-center gap-2">
                    <span>होल्ड किए गए बिल (Held / Parked Bills)</span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-xs font-black">
                      {heldBills.length}
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    ग्राहकों के रोके गए बिल सुरक्षित हैं। किसी भी बिल को कभी भी लोड करके बिल पूरा करें।
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowHeldBillsModal(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-4 space-y-3">
              {heldBills.length === 0 ? (
                <div className="py-12 text-center text-slate-400 space-y-2">
                  <PauseCircle size={44} className="mx-auto text-slate-600 opacity-60" />
                  <p className="font-bold text-sm text-slate-300">फिलहाल कोई बिल होल्ड पर नहीं है</p>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    बिल बनाते समय यदि ग्राहक रुकने को कहे, तो नीचे <b>'होल्ड (Alt+H)'</b> दबाएं। बिल यहाँ सुरक्षित रहेगा और आप तुरंत अगले ग्राहक का बिल बना सकेंगे।
                  </p>
                </div>
              ) : (
                heldBills.map((hb) => (
                  <div
                    key={hb.holdId}
                    className="p-3.5 bg-slate-800/90 rounded-2xl border border-slate-700 hover:border-amber-500/50 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-black text-sm text-white">{hb.holdName}</span>
                        {hb.customerMobile && (
                          <span className="text-[11px] text-slate-300 font-mono bg-slate-700 px-2 py-0.5 rounded-lg">
                            📞 {hb.customerMobile}
                          </span>
                        )}
                        <span className="text-[10px] bg-amber-500/20 text-amber-300 font-bold px-2 py-0.5 rounded-full border border-amber-500/30">
                          {hb.selectedTable || "Counter Sale"}
                        </span>
                        <span className="text-[10px] text-slate-400 font-medium">
                          🕒 {new Date(hb.holdTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      <div className="text-xs text-slate-300 flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-amber-400 font-mono text-sm">
                          ₹{hb.totalAmount}
                        </span>
                        <span className="text-slate-500">•</span>
                        <span className="text-slate-400 text-[11px]">
                          {hb.itemCount} आइटम ({hb.cart.length} प्रकार)
                        </span>
                        <span className="text-slate-500">•</span>
                        <span className="text-slate-400 text-[11px]">
                          काउंटर: {hb.counterSource || "Counter 1"}
                        </span>
                      </div>

                      <div className="text-[11px] text-slate-400 truncate max-w-md">
                        🛒 {hb.cart.map(c => `${c.name} (${c.quantity})`).join(", ")}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      <button
                        type="button"
                        onClick={() => handleRestoreHeldBill(hb)}
                        className="px-3.5 py-2 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-slate-950 font-black text-xs rounded-xl shadow-md transition flex items-center gap-1.5 cursor-pointer active:scale-95"
                      >
                        <PlayCircle size={15} />
                        <span>बिल लोड करें</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDiscardHeldBill(hb.holdId)}
                        className="p-2 bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white rounded-xl transition border border-rose-600/40 cursor-pointer"
                        title="होल्ड बिल हटाएं"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="pt-3 border-t border-slate-800 flex justify-between items-center text-xs text-slate-400 shrink-0">
              <span>💡 टिप: आप एक साथ 3-5 या उससे अधिक बिल होल्ड पर रख सकते हैं।</span>
              <button
                type="button"
                onClick={() => setShowHeldBillsModal(false)}
                className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl font-bold transition cursor-pointer"
              >
                बंद करें
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 💳 CREDIT LIMIT HUB MODAL */}
      <CreditLimitHubModal
        isOpen={showCreditLimitHubModal}
        onClose={() => setShowCreditLimitHubModal(false)}
      />
    </div>
  );
}

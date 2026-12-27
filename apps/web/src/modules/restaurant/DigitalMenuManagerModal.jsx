import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  X,
  Camera,
  Upload,
  Sparkles,
  Utensils,
  Plus,
  Trash2,
  ChefHat,
  CheckCircle2,
  Search,
  Image as ImageIcon,
  RefreshCw,
  ShoppingBag,
  Send
} from "lucide-react";
import api from "../../services/api";
import { compressImageFile } from "../../utils/photoStorage";

const STATION_OPTIONS = [
  { id: "MAIN_KITCHEN", label: "🍳 Main Kitchen" },
  { id: "TANDOOR", label: "🫓 Tandoor & Breads" },
  { id: "BAR_BEVERAGES", label: "🍹 Bar & Beverages" },
  { id: "FAST_FOOD", label: "🍕 Pizza & Fast Food" },
  { id: "DESSERTS", label: "🍨 Desserts Counter" }
];

const DEFAULT_TABLES = [
  "Table 1 (Dine-in)",
  "Table 2 (Dine-in)",
  "Table 3 (Dine-in)",
  "Table 4 (Family)",
  "Table 5 (Garden)",
  "🛍️ Parcel / Takeaway",
  "🛵 Swiggy / Zomato Delivery"
];

export default function DigitalMenuManagerModal({
  isOpen,
  onClose,
  inventory = [],
  onMenuUpdated,
  onSendToKot,
  initialTab = "menu"
}) {
  const [activeTab, setActiveTab] = useState(initialTab); // 'scan' | 'menu'
  const [scanning, setScanning] = useState(false);
  const [savingMenu, setSavingMenu] = useState(false);
  const [scanImages, setScanImages] = useState([]);
  const [scanMeta, setScanMeta] = useState({ source: "", restaurantName: "", totalPages: 0 });
  const [draftItems, setDraftItems] = useState([]);

  const [menuItems, setMenuItems] = useState([]);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [uploadingDishKey, setUploadingDishKey] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [vegFilter, setVegFilter] = useState("all"); // 'all' | 'veg' | 'nonveg'

  // Order Tray directly from Digital Menu -> Kitchen KOT / Billing
  const [orderCart, setOrderCart] = useState([]);
  const [targetTable, setTargetTable] = useState("Table 1 (Dine-in)");
  const [waiterName, setWaiterName] = useState("Captain");
  const [kitchenNote, setKitchenNote] = useState("");

  const cameraRef = useRef(null);
  const galleryRef = useRef(null);
  const dishPhotoInputRef = useRef(null);
  const draftPhotoInputRef = useRef(null);
  const pendingPhotoTargetRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab || "menu");
      loadUnifiedMenu();
    }
  }, [isOpen, initialTab]);

  const loadUnifiedMenu = async () => {
    setLoadingMenu(true);
    try {
      const [restRes, invRes] = await Promise.all([
        api.get("/api/restaurant").catch(() => ({ data: { data: [] } })),
        inventory && inventory.length > 0
          ? Promise.resolve({ data: { products: inventory } })
          : api.get("/api/inventory").catch(() => ({ data: { products: [] } }))
      ]);

      const restRows = Array.isArray(restRes?.data?.data) ? restRes.data.data : [];
      const invRows = Array.isArray(invRes?.data?.products)
        ? invRes.data.products
        : Array.isArray(invRes?.data)
        ? invRes.data
        : [];

      const restByName = new Map();
      const restByProdId = new Map();
      restRows.forEach((r) => {
        if (r.name) restByName.set(String(r.name).trim().toLowerCase(), r);
        if (r.productId) restByProdId.set(String(r.productId), r);
      });

      const merged = [];
      const seenNames = new Set();

      invRows.forEach((p) => {
        if (!p?.name || p.isRawMaterial) return;
        const nameKey = String(p.name).trim().toLowerCase();
        seenNames.add(nameKey);
        const rMatch = restByProdId.get(String(p._id || p.id)) || restByName.get(nameKey);
        const isVegVal =
          typeof rMatch?.isVeg === "boolean"
            ? rMatch.isVeg
            : typeof p.isVeg === "boolean"
            ? p.isVeg
            : p.customFields?.isVeg !== "false";

        merged.push({
          key: String(p._id || p.id || nameKey),
          productId: p._id || p.id || "",
          menuItemId: rMatch?._id || "",
          sku: p.sku || "",
          name: p.name,
          category: p.category || rMatch?.category || "Main Course",
          sellingPrice: Number(p.sellingPrice ?? p.price ?? rMatch?.sellingPrice ?? 0),
          unit: p.unit || rMatch?.unit || "plt",
          gstRate: Number(p.gstRate ?? rMatch?.gstRate ?? 5),
          imageUrl: p.image || p.imageUrl || rMatch?.imageUrl || "",
          isVeg: isVegVal,
          kitchenStation:
            p.kitchenStation ||
            p.customFields?.kitchenStation ||
            rMatch?.kitchenStation ||
            "MAIN_KITCHEN",
          description: p.description || rMatch?.description || ""
        });
      });

      restRows.forEach((r) => {
        if (!r?.name) return;
        const nameKey = String(r.name).trim().toLowerCase();
        if (seenNames.has(nameKey)) return;
        seenNames.add(nameKey);
        merged.push({
          key: String(r._id || nameKey),
          productId: r.productId || "",
          menuItemId: r._id || "",
          sku: "",
          name: r.name,
          category: r.category || "Main Course",
          sellingPrice: Number(r.sellingPrice || 0),
          unit: r.unit || "plt",
          gstRate: Number(r.gstRate ?? 5),
          imageUrl: r.imageUrl || "",
          isVeg: r.isVeg !== false,
          kitchenStation: r.kitchenStation || "MAIN_KITCHEN",
          description: r.description || ""
        });
      });

      setMenuItems(merged);
    } finally {
      setLoadingMenu(false);
    }
  };

  const compressToDataUrl = async (file) => {
    try {
      const comp = await compressImageFile(file, 1400, 0.82, true);
      if (comp) return comp;
    } catch (_) {}
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  };

  const handleScanMenuFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;

    setScanning(true);
    try {
      const base64Images = await Promise.all(files.map(compressToDataUrl));
      setScanImages(base64Images);

      const openAiKey = localStorage.getItem("OPENAI_API_KEY") || "";
      const geminiKey = localStorage.getItem("GEMINI_API_KEY") || "";

      const res = await api.post("/api/restaurant/parse-menu-image", {
        images: base64Images,
        openaiApiKey: openAiKey.trim() || undefined,
        geminiApiKey: geminiKey.trim() || undefined
      });

      const items = Array.isArray(res?.data?.items) ? res.data.items : [];
      setScanMeta({
        source: res?.data?.source || "",
        restaurantName: res?.data?.restaurantName || "",
        totalPages: base64Images.length
      });

      if (items.length === 0) {
        alert("मेनू फोटो से आइटम साफ़ नहीं पढ़े जा सके। कृपया अच्छी रोशनी में स्पष्ट फोटो अपलोड करें या नीचे मैनुअल जोड़ें।");
      }
      setDraftItems(items);
    } catch (err) {
      alert(err?.response?.data?.message || err.message || "मेनू स्कैन करने में त्रुटि आई।");
    } finally {
      setScanning(false);
    }
  };

  const handleAddBlankDraftRow = () => {
    setDraftItems((prev) => [
      ...prev,
      {
        tempId: `manual_${Date.now()}`,
        name: "",
        category: "Main Course",
        sellingPrice: 0,
        unit: "plt",
        gstRate: 5,
        isVeg: true,
        kitchenStation: "MAIN_KITCHEN",
        description: "",
        imageUrl: ""
      }
    ]);
  };

  const handleDraftPhotoSelected = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    const targetTempId = pendingPhotoTargetRef.current;
    if (!file || !targetTempId) return;
    const dataUrl = await compressToDataUrl(file);
    setDraftItems((prev) =>
      prev.map((it) => (it.tempId === targetTempId ? { ...it, imageUrl: dataUrl } : it))
    );
  };

  const handleSaveDigitizedMenu = async () => {
    const cleanItems = draftItems.filter((it) => String(it.name || "").trim().length >= 2);
    if (cleanItems.length === 0) {
      return alert("कम से कम 1 डिश का नाम दर्ज करें।");
    }

    setSavingMenu(true);
    try {
      const res = await api.post("/api/restaurant/import-digital-menu", {
        items: cleanItems,
        defaultStock: 100
      });
      alert(`🎉 ${res.data?.importedCount || cleanItems.length} व्यंजन डिजिटल मेनू, इन्वेंटरी और किचन KOT में सेव हो गए!`);
      setDraftItems([]);
      setScanImages([]);
      setActiveTab("menu");
      await loadUnifiedMenu();
      if (onMenuUpdated) await onMenuUpdated(res.data?.products || []);
    } catch (err) {
      alert(err?.response?.data?.message || "डिजिटल मेनू सेव करने में त्रुटि आई।");
    } finally {
      setSavingMenu(false);
    }
  };

  const handleDishPhotoSelected = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    const dish = pendingPhotoTargetRef.current;
    if (!file || !dish) return;

    setUploadingDishKey(dish.key);
    try {
      const dataUrl = await compressToDataUrl(file);
      const res = await api.post("/api/restaurant/upload-dish-photo", {
        productId: dish.productId || undefined,
        menuItemId: dish.menuItemId || undefined,
        itemName: dish.name,
        sku: dish.sku || undefined,
        fileData: dataUrl,
        fileName: file.name
      });

      const finalUrl = res?.data?.imageUrl || dataUrl;
      setMenuItems((prev) =>
        prev.map((m) => (m.key === dish.key ? { ...m, imageUrl: finalUrl } : m))
      );
      if (onMenuUpdated) await onMenuUpdated();
    } catch (err) {
      alert(err?.response?.data?.message || "डिश की फोटो बदलने में त्रुटि आई।");
    } finally {
      setUploadingDishKey("");
    }
  };

  const adjustOrderQty = (dish, delta) => {
    setOrderCart((prev) => {
      const idx = prev.findIndex((i) => i.key === dish.key);
      if (idx === -1 && delta > 0) {
        return [...prev, { ...dish, quantity: 1 }];
      }
      if (idx === -1) return prev;
      const nextQty = prev[idx].quantity + delta;
      if (nextQty <= 0) return prev.filter((i) => i.key !== dish.key);
      return prev.map((i, k) => (k === idx ? { ...i, quantity: nextQty } : i));
    });
  };

  const handleDispatchMenuToKitchenKot = () => {
    if (orderCart.length === 0) return alert("ऑर्डर भेजने के लिए कम से कम 1 डिश चुनें!");
    const stationLabels = {
      MAIN_KITCHEN: "🍳 Main Kitchen",
      TANDOOR: "🫓 Tandoor",
      BAR_BEVERAGES: "🍹 Bar & Drinks",
      FAST_FOOD: "🍕 Fast Food",
      DESSERTS: "🍨 Desserts"
    };

    const kotItemsPayload = orderCart.map((c) => ({
      productId: c.productId || "",
      name: c.name,
      category: c.category || "Restaurant",
      gstRate: Number(c.gstRate ?? 5),
      station: c.kitchenStation || "MAIN_KITCHEN",
      stationName: stationLabels[c.kitchenStation] || "🍳 Main Kitchen",
      quantity: c.quantity,
      rate: c.sellingPrice,
      total: Math.round(c.sellingPrice * c.quantity),
      unit: c.unit || "plt",
      notes: kitchenNote.trim() ? `Kitchen Note: ${kitchenNote.trim()}` : ""
    }));

    // Persist directly to shared Restaurant Table KOT storage so RestaurantKotModal also sees active items
    try {
      const coScope = localStorage.getItem("companyId") || "default";
      const tblKey = `vb_restaurant_tables_v2_${coScope}`;
      const ordKey = `vb_restaurant_table_orders_v2_${coScope}`;
      const existingTables = JSON.parse(localStorage.getItem(tblKey) || "[]");
      const matchedTbl = Array.isArray(existingTables)
        ? existingTables.find((t) => t.name === targetTable)
        : null;
      const tblId = matchedTbl?.id || (targetTable.includes("Parcel") ? "P1" : targetTable.includes("Swiggy") ? "SW" : "T1");
      const existingOrdersMap = JSON.parse(localStorage.getItem(ordKey) || "{}");
      const prevItems = Array.isArray(existingOrdersMap[tblId]) ? existingOrdersMap[tblId] : [];
      const mergedKot = [
        ...prevItems,
        ...kotItemsPayload.map((it, idx) => ({ id: Date.now() + idx, ...it }))
      ];
      localStorage.setItem(ordKey, JSON.stringify({ ...existingOrdersMap, [tblId]: mergedKot }));
      if (Array.isArray(existingTables) && existingTables.length > 0) {
        const tableSum = mergedKot.reduce((s, x) => s + (Number(x.total) || 0), 0);
        const updatedTables = existingTables.map((t) =>
          t.id === tblId ? { ...t, status: "cooking", runningTotal: tableSum, orderStartedAt: t.orderStartedAt || Date.now() } : t
        );
        localStorage.setItem(tblKey, JSON.stringify(updatedTables));
      }
    } catch (_) {}

    if (onSendToKot) {
      onSendToKot({
        kotId: `KOT-${Date.now().toString().slice(-4)}`,
        table: targetTable,
        waiter: waiterName || "Captain",
        items: kotItemsPayload
      });
    }

    setOrderCart([]);
    setKitchenNote("");
    onClose();
  };

  const categories = useMemo(() => {
    const cats = new Set(menuItems.map((m) => m.category).filter(Boolean));
    return ["All", ...Array.from(cats)];
  }, [menuItems]);

  const filteredMenu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((m) => {
      if (selectedCategory !== "All" && m.category !== selectedCategory) return false;
      if (vegFilter === "veg" && m.isVeg === false) return false;
      if (vegFilter === "nonveg" && m.isVeg !== false) return false;
      if (q && !m.name.toLowerCase().includes(q) && !m.category.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [menuItems, selectedCategory, vegFilter, searchQuery]);

  if (!isOpen) return null;

  const orderTotal = orderCart.reduce((s, c) => s + c.sellingPrice * c.quantity, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-6xl border border-slate-200 flex flex-col max-h-[94vh] overflow-hidden animate-in fade-in zoom-in-95">
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-amber-950 to-orange-950 p-4 sm:p-5 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-amber-500/20 rounded-2xl border border-amber-400/40">
              <Utensils className="w-6 h-6 text-amber-300" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black flex items-center gap-2">
                <span>AI डिजिटल रेस्टोरेंट मेनू &amp; फोटो मैनेजर</span>
                <span className="text-[10px] bg-amber-500 text-slate-950 px-2 py-0.5 rounded-full font-black">
                  Connected to Kitchen KOT
                </span>
              </h2>
              <p className="text-[11px] text-amber-200">
                मेनू कार्ड की फोटो से AI द्वारा डिश निकालें • गैलरी से डिश फोटो बदलें • सीधे Table KOT &amp; Kitchen KDS में ऑर्डर भेजें
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-center">
            <div className="flex bg-slate-900/80 p-1 rounded-xl border border-slate-700 text-xs font-black">
              <button
                type="button"
                onClick={() => setActiveTab("menu")}
                className={`px-3 py-1.5 rounded-lg transition ${
                  activeTab === "menu" ? "bg-amber-500 text-slate-950" : "text-slate-300 hover:text-white"
                }`}
              >
                🍽️ डिजिटल मेनू ({menuItems.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("scan")}
                className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1 ${
                  activeTab === "scan" ? "bg-purple-500 text-white" : "text-slate-300 hover:text-white"
                }`}
              >
                <Sparkles size={13} /> 📸 AI मेनू स्कैनर
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Hidden file inputs */}
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={handleScanMenuFiles} />
        <input ref={galleryRef} type="file" accept="image/*" multiple className="hidden" onChange={handleScanMenuFiles} />
        <input ref={dishPhotoInputRef} type="file" accept="image/*" className="hidden" onChange={handleDishPhotoSelected} />
        <input ref={draftPhotoInputRef} type="file" accept="image/*" className="hidden" onChange={handleDraftPhotoSelected} />

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-50 space-y-4">
          {activeTab === "scan" ? (
            <div className="space-y-4">
              {/* Upload Banner */}
              <div className="bg-white border-2 border-dashed border-purple-300 rounded-2xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
                <div className="space-y-1 text-center sm:text-left">
                  <h3 className="text-sm sm:text-base font-black text-slate-900 flex items-center justify-center sm:justify-start gap-2">
                    <Sparkles size={18} className="text-purple-600" />
                    <span>अपने प्रिंटेड या हाथ से लिखे मेनू कार्ड की फोटो अपलोड करें</span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    1 या एक से अधिक पन्नों (Page 1, Page 2...) की फोटो दें — AI अपने-आप कैटेगरी, रेट, Half/Full, Veg/Non-Veg और Kitchen Station बना देगा।
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={scanning}
                    onClick={() => cameraRef.current?.click()}
                    className="px-4 py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow-md disabled:opacity-50"
                  >
                    <Camera size={15} /> {scanning ? "AI पढ़ रहा है..." : "कैमरा से फोटो लें"}
                  </button>
                  <button
                    type="button"
                    disabled={scanning}
                    onClick={() => galleryRef.current?.click()}
                    className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow-md disabled:opacity-50"
                  >
                    <Upload size={15} /> गैलरी से चुनें
                  </button>
                </div>
              </div>

              {scanImages.length > 0 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {scanImages.map((src, i) => (
                    <img key={i} src={src} alt={`Menu Page ${i + 1}`} className="h-20 w-20 rounded-xl object-cover border border-slate-300 shadow-xs shrink-0" />
                  ))}
                  {scanMeta.source && (
                    <div className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl px-3 py-2 font-bold">
                      ✅ {scanMeta.totalPages} Page Scanned • {draftItems.length} Dishes Extracted ({scanMeta.source})
                    </div>
                  )}
                </div>
              )}

              {/* Extracted Draft Review Table */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-3 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-800">
                    डिजिटल मेनू प्रिव्यू ({draftItems.length} व्यंजन) — सेव करने से पहले कोई भी नाम, रेट या फोटो बदल सकते हैं:
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAddBlankDraftRow}
                      className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl text-xs font-bold text-slate-700 flex items-center gap-1"
                    >
                      <Plus size={13} /> नया आइटम जोड़ें
                    </button>
                    <button
                      type="button"
                      disabled={savingMenu || draftItems.length === 0}
                      onClick={handleSaveDigitizedMenu}
                      className="px-4 py-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow disabled:opacity-50"
                    >
                      <CheckCircle2 size={14} />
                      {savingMenu ? "सेव हो रहा है..." : "🚀 रेस्टोरेंट मेनू & KOT में मर्ज करें"}
                    </button>
                  </div>
                </div>

                {draftItems.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    ऊपर मेनू कार्ड की फोटो अपलोड करें — सभी डिश यहाँ डिजिटल लिस्ट में दिखेंगी।
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[42vh] overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 sticky top-0 border-b text-slate-600 font-bold">
                        <tr>
                          <th className="p-2.5">फोटो</th>
                          <th className="p-2.5">डिश का नाम</th>
                          <th className="p-2.5">कैटेगरी</th>
                          <th className="p-2.5">Veg/NV</th>
                          <th className="p-2.5">₹ रेट</th>
                          <th className="p-2.5">किचन स्टेशन</th>
                          <th className="p-2.5 text-center">हटाएं</th>
                        </tr>
                      </thead>
                      <tbody>
                        {draftItems.map((it) => (
                          <tr key={it.tempId} className="border-b hover:bg-amber-50/40">
                            <td className="p-2">
                              <button
                                type="button"
                                onClick={() => {
                                  pendingPhotoTargetRef.current = it.tempId;
                                  draftPhotoInputRef.current?.click();
                                }}
                                className="w-11 h-11 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:border-amber-500 flex items-center justify-center overflow-hidden"
                                title="डिश की असली फोटो लगाएं"
                              >
                                {it.imageUrl ? (
                                  <img src={it.imageUrl} alt={it.name} className="w-full h-full object-cover" />
                                ) : (
                                  <Camera size={15} className="text-slate-400" />
                                )}
                              </button>
                            </td>
                            <td className="p-2 min-w-[180px]">
                              <input
                                type="text"
                                value={it.name}
                                onChange={(e) =>
                                  setDraftItems((prev) =>
                                    prev.map((x) => (x.tempId === it.tempId ? { ...x, name: e.target.value } : x))
                                  )
                                }
                                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-bold text-slate-900"
                              />
                            </td>
                            <td className="p-2 min-w-[140px]">
                              <input
                                type="text"
                                value={it.category}
                                onChange={(e) =>
                                  setDraftItems((prev) =>
                                    prev.map((x) => (x.tempId === it.tempId ? { ...x, category: e.target.value } : x))
                                  )
                                }
                                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-medium"
                              />
                            </td>
                            <td className="p-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setDraftItems((prev) =>
                                    prev.map((x) => (x.tempId === it.tempId ? { ...x, isVeg: !x.isVeg } : x))
                                  )
                                }
                                className={`px-2 py-1 rounded-lg font-black text-[10px] border ${
                                  it.isVeg ? "bg-emerald-50 text-emerald-700 border-emerald-300" : "bg-rose-50 text-rose-700 border-rose-300"
                                }`}
                              >
                                {it.isVeg ? "🟢 Veg" : "🔴 Non-Veg"}
                              </button>
                            </td>
                            <td className="p-2 w-24">
                              <input
                                type="number"
                                value={it.sellingPrice}
                                onChange={(e) =>
                                  setDraftItems((prev) =>
                                    prev.map((x) => (x.tempId === it.tempId ? { ...x, sellingPrice: Number(e.target.value) || 0 } : x))
                                  )
                                }
                                className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-black font-mono text-right"
                              />
                            </td>
                            <td className="p-2 min-w-[140px]">
                              <select
                                value={it.kitchenStation}
                                onChange={(e) =>
                                  setDraftItems((prev) =>
                                    prev.map((x) => (x.tempId === it.tempId ? { ...x, kitchenStation: e.target.value } : x))
                                  )
                                }
                                className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-bold bg-white"
                              >
                                {STATION_OPTIONS.map((st) => (
                                  <option key={st.id} value={st.id}>
                                    {st.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="p-2 text-center">
                              <button
                                type="button"
                                onClick={() => setDraftItems((prev) => prev.filter((x) => x.tempId !== it.tempId))}
                                className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                              >
                                <Trash2 size={14} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* TAB 2: UNIFIED DIGITAL MENU GALLERY + PHOTO REPLACE + ORDER TO KOT */
            <div className="space-y-3">
              {/* Filter Bar */}
              <div className="bg-white p-3 rounded-2xl border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search size={15} className="absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="मेनू में डिश या कैटेगरी खोजें..."
                    className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl font-bold outline-none focus:border-amber-500"
                  />
                </div>

                <div className="flex items-center gap-1.5 text-[11px] font-black">
                  {[
                    { id: "all", label: "सभी" },
                    { id: "veg", label: "🟢 Veg" },
                    { id: "nonveg", label: "🔴 Non-Veg" }
                  ].map((vf) => (
                    <button
                      key={vf.id}
                      type="button"
                      onClick={() => setVegFilter(vf.id)}
                      className={`px-2.5 py-1 rounded-lg border ${
                        vegFilter === vf.id ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-700 border-slate-300"
                      }`}
                    >
                      {vf.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={loadUnifiedMenu}
                    className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                    title="Refresh Menu"
                  >
                    <RefreshCw size={14} className={loadingMenu ? "animate-spin" : ""} />
                  </button>
                </div>
              </div>

              {/* Categories */}
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3 py-1 rounded-xl text-xs font-black whitespace-nowrap ${
                      selectedCategory === cat
                        ? "bg-amber-600 text-white shadow-sm"
                        : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {/* Dish Cards Grid */}
              {filteredMenu.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 py-12 text-center space-y-2">
                  <Utensils size={34} className="mx-auto text-slate-300" />
                  <p className="text-sm font-bold text-slate-600">अभी कोई मेनू डिश नहीं मिली</p>
                  <button
                    type="button"
                    onClick={() => setActiveTab("scan")}
                    className="px-4 py-2 bg-purple-600 text-white rounded-xl text-xs font-black inline-flex items-center gap-1.5"
                  >
                    <Sparkles size={14} /> फोटो से AI मेनू स्कैन करें
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {filteredMenu.map((dish) => {
                    const inOrder = orderCart.find((o) => o.key === dish.key);
                    const isUploading = uploadingDishKey === dish.key;

                    return (
                      <div
                        key={dish.key}
                        className="bg-white rounded-2xl border border-slate-200 p-2.5 shadow-xs flex flex-col justify-between gap-2 hover:border-amber-400 transition"
                      >
                        <div className="relative w-full h-28 rounded-xl bg-slate-100 overflow-hidden flex items-center justify-center border border-slate-100">
                          {dish.imageUrl ? (
                            <img src={dish.imageUrl} alt={dish.name} className="w-full h-full object-cover" />
                          ) : (
                            <div className="flex flex-col items-center text-slate-400">
                              <ImageIcon size={24} />
                              <span className="text-[10px] font-semibold mt-0.5">No Photo</span>
                            </div>
                          )}

                          <button
                            type="button"
                            disabled={isUploading}
                            onClick={() => {
                              pendingPhotoTargetRef.current = dish;
                              dishPhotoInputRef.current?.click();
                            }}
                            className="absolute bottom-1.5 right-1.5 px-2 py-1 rounded-lg bg-black/75 hover:bg-black text-white text-[10px] font-bold flex items-center gap-1 shadow"
                            title="गैलरी या कैमरे से फोटो बदलें"
                          >
                            <Camera size={11} />
                            <span>{isUploading ? "..." : dish.imageUrl ? "फोटो बदलें" : "+ फोटो लगाएं"}</span>
                          </button>

                          <span
                            className={`absolute top-1.5 left-1.5 w-3.5 h-3.5 rounded-xs border-2 bg-white flex items-center justify-center ${
                              dish.isVeg ? "border-emerald-600" : "border-rose-600"
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${dish.isVeg ? "bg-emerald-600" : "bg-rose-600"}`} />
                          </span>
                        </div>

                        <div>
                          <div className="font-black text-xs text-slate-900 line-clamp-1">{dish.name}</div>
                          <div className="text-[10px] text-slate-500 font-medium line-clamp-1">
                            {dish.category} • {STATION_OPTIONS.find((s) => s.id === dish.kitchenStation)?.label || "Kitchen"}
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                          <span className="text-sm font-black text-amber-900 font-mono">₹{dish.sellingPrice}</span>

                          {inOrder ? (
                            <div className="flex items-center gap-1.5 bg-amber-100 rounded-lg px-1.5 py-0.5">
                              <button
                                type="button"
                                onClick={() => adjustOrderQty(dish, -1)}
                                className="px-1.5 font-black text-amber-900"
                              >
                                -
                              </button>
                              <span className="text-xs font-black text-slate-900">{inOrder.quantity}</span>
                              <button
                                type="button"
                                onClick={() => adjustOrderQty(dish, 1)}
                                className="px-1.5 font-black text-amber-900"
                              >
                                +
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => adjustOrderQty(dish, 1)}
                              className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-black flex items-center gap-1"
                            >
                              <Plus size={12} /> Order / KOT
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Direct-to-Kitchen Order Bar (Merges straight into KOT / KDS / Billing) */}
        {orderCart.length > 0 && (
          <div className="bg-slate-900 text-white p-3 sm:p-4 border-t border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 font-black flex items-center gap-1">
                <ShoppingBag size={13} /> {orderCart.reduce((s, c) => s + c.quantity, 0)} Items • ₹{orderTotal}
              </span>
              <select
                value={targetTable}
                onChange={(e) => setTargetTable(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-white font-bold text-xs"
              >
                {DEFAULT_TABLES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={waiterName}
                onChange={(e) => setWaiterName(e.target.value)}
                placeholder="Captain / Waiter"
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-white font-medium text-xs w-28"
              />
              <input
                type="text"
                value={kitchenNote}
                onChange={(e) => setKitchenNote(e.target.value)}
                placeholder="Kitchen Note (Less spicy...)"
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-white text-xs flex-1 min-w-[140px]"
              />
            </div>

            <button
              type="button"
              onClick={handleDispatchMenuToKitchenKot}
              className="px-4 py-2 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-slate-950 font-black text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-lg shrink-0"
            >
              <ChefHat size={15} />
              <span>सीधे Kitchen KOT &amp; POS में भेजें</span>
              <Send size={13} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

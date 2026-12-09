import React, { useState, useEffect, useRef } from "react";
import {
  Mic,
  Sparkles,
  Receipt,
  PackagePlus,
  Trash2,
  Plus,
  Minus,
  CheckCircle,
  ShieldCheck,
  ArrowLeft,
  Volume2,
  RefreshCw,
  FileText,
  Users,
  Calendar,
  MapPin,
  Phone,
  IndianRupee
} from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  syncQueue,
  parseVoicePartyLedger,
  formatLocalIsoDate,
  findHardwareCandidates,
  extractScopedFilterCounts,
  getProductBrand,
} from "@repo/shared";
import api from "../../services/api";
import { storageManager } from "../../services/storageManager";
import { parseSpeechToItems } from "../../utils/voiceOrderParser";
import UdharOtpVerificationModal from "../../components/modals/UdharOtpVerificationModal";
import { useCompany } from "../../contexts/CompanyContext";

const VALID_MODES = ["billing", "quotation", "party_ledger", "inventory"];

export default function VoiceAssistantPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { selectedCompany } = useCompany() || {};

  const initialModeParam = searchParams.get("mode");
  const [activeMode, setActiveMode] = useState(
    VALID_MODES.includes(initialModeParam) ? initialModeParam : "billing"
  );

  // Sync mode when query param changes externally (e.g. from /m or /parties shortcut)
  useEffect(() => {
    const m = searchParams.get("mode");
    if (m && VALID_MODES.includes(m) && m !== activeMode) {
      setActiveMode(m);
    }
  }, [searchParams]);

  const handleSelectMode = (mode) => {
    setActiveMode(mode);
    setSuccessMessage(null);
    setSearchParams(mode === "billing" ? {} : { mode }, { replace: true });
  };

  // Speech Recognition States
  const [isListening, setIsListening] = useState(false);
  const [recognitionLanguage, setRecognitionLanguage] = useState("hi-IN"); // hi-IN or en-IN
  const [transcript, setTranscript] = useState("");
  const [interimText, setInterimText] = useState("");
  const [speechSupported, setSpeechSupported] = useState(true);
  const recognitionRef = useRef(null);

  // Manual text input fallback
  const [manualText, setManualText] = useState("");

  // Loaded inventory & parties for fuzzy matching
  const [inventoryList, setInventoryList] = useState([]);
  const [partiesList, setPartiesList] = useState([]);
  const [preferredBrand, setPreferredBrand] = useState("");
  const [autoSaveAlias, setAutoSaveAlias] = useState(true);
  const [aiParsing, setAiParsing] = useState(false);
  const [aiStatusBanner, setAiStatusBanner] = useState("");
  const [activeRowPickerId, setActiveRowPickerId] = useState(null);
  const [rowSearchQuery, setRowSearchQuery] = useState("");

  // Parsed Items List for Billing / Quotation / Inventory modes
  const [parsedItems, setParsedItems] = useState([]);

  // Billing & Quotation Customer Details
  const [customerName, setCustomerName] = useState("नकद ग्राहक (Walk-in)");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [paymentMode, setPaymentMode] = useState("CASH"); // CASH, UPI, UDHAR
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 15);
    return d.toISOString().split("T")[0];
  });
  const [lateInterestPercent, setLateInterestPercent] = useState(2);

  // Quotation-specific fields
  const [quotationValidDays, setQuotationValidDays] = useState(15);
  const [quotationNotes, setQuotationNotes] = useState("");

  // Inventory default category
  const [defaultCategory, setDefaultCategory] = useState("General");

  // Party + Multi-Date Bills Mode States (Clean & Isolated from Item Cart)
  const [selectedExistingPartyId, setSelectedExistingPartyId] = useState("");
  const [partyForm, setPartyForm] = useState({
    name: "",
    phone: "",
    address: "",
    partyType: "customer" // 'customer' | 'supplier'
  });
  const [ledgerEntries, setLedgerEntries] = useState([]); // [{ id, date, entryType, amount, billNumber, details }]

  // Udhar OTP modal state
  const [showUdharModal, setShowUdharModal] = useState(false);
  const [activeUdharBill, setActiveUdharBill] = useState(null);
  const [udharThreshold, setUdharThreshold] = useState(500);
  const [isUdharProtected, setIsUdharProtected] = useState(false);

  // Submit / Loading State
  const [submitting, setSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState(null);

  // Refs for stable SpeechRecognition callback without restarts
  const activeModeRef = useRef(activeMode);
  const inventoryListRef = useRef(inventoryList);
  const partiesListRef = useRef(partiesList);
  const transcriptRef = useRef(transcript);
  const preferredBrandRef = useRef(preferredBrand);

  useEffect(() => {
    activeModeRef.current = activeMode;
  }, [activeMode]);

  useEffect(() => {
    inventoryListRef.current = inventoryList;
  }, [inventoryList]);

  useEffect(() => {
    partiesListRef.current = partiesList;
  }, [partiesList]);

  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  useEffect(() => {
    preferredBrandRef.current = preferredBrand;
  }, [preferredBrand]);

  const voiceBrandsList = React.useMemo(
    () => extractScopedFilterCounts(inventoryList).brands.map((b) => b.name),
    [inventoryList]
  );

  // Load Inventory & Parties on mount
  useEffect(() => {
    loadInventory();
    loadParties();
  }, [selectedCompany?._id]);

  const getActiveCoId = () =>
    String(selectedCompany?._id || selectedCompany?.id || localStorage.getItem("companyId") || "default").trim();

  const loadInventory = async () => {
    try {
      const coId = getActiveCoId();
      const cached = storageManager.getProducts?.(coId);
      if (Array.isArray(cached) && cached.length > 0) {
        setInventoryList(cached);
      }
      const res = await api.get("/api/inventory?limit=all").catch(() => null);
      const items = res?.data?.products || res?.products || res?.inventory || res?.data || [];
      if (Array.isArray(items) && items.length > 0) {
        setInventoryList(items);
        storageManager.saveProducts?.(coId, items);
      }
    } catch (err) {
      console.warn("Failed to load inventory for voice matching:", err);
    }
  };

  const loadParties = async () => {
    try {
      const coId = getActiveCoId();
      const cached = storageManager.getParties?.(coId);
      if (Array.isArray(cached) && cached.length > 0) {
        setPartiesList(cached);
      }
      const res = await api.get("/api/party").catch(() => null);
      const list = res?.data?.parties || res?.data?.data || (Array.isArray(res?.data) ? res.data : null);
      if (Array.isArray(list)) {
        setPartiesList(list);
      }
    } catch (err) {
      console.warn("Failed to load parties for voice ledger matching:", err);
    }
  };

  // Setup Web Speech API cleanly
  useEffect(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSpeechSupported(false);
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = recognitionLanguage;

    recognition.onresult = (event) => {
      let currentInterim = "";
      let finalSpeech = "";

      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal) {
          finalSpeech += event.results[i][0].transcript + " ";
        } else {
          currentInterim += event.results[i][0].transcript;
        }
      }

      setInterimText(currentInterim);

      if (finalSpeech.trim()) {
        const chunk = finalSpeech.trim();
        const full = (transcriptRef.current + " " + chunk).trim();
        transcriptRef.current = full;
        setTranscript(full);
        handleSpeechChunk(chunk);
      }
    };

    recognition.onerror = (event) => {
      console.warn("Speech recognition error:", event.error);
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setIsListening(false);
        alert("माइक्रोफोन की अनुमति नहीं मिली। कृपया ब्राउज़र में माइक्रोफ़ोन की अनुमति दें।");
      }
    };

    recognition.onend = () => {
      setIsListening(false);
      setInterimText("");
    };

    recognitionRef.current = recognition;

    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch (e) {}
      }
    };
  }, [recognitionLanguage]);

  // Toggle Mic
  const toggleListening = () => {
    if (!speechSupported) {
      alert("आपके ब्राउज़र में आवाज़ पहचान (Web Speech API) उपलब्ध नहीं है। आप नीचे बॉक्स में बोलकर टाइप या लिख सकते हैं।");
      return;
    }

    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch (e) {}
      setIsListening(false);
    } else {
      try {
        recognitionRef.current?.start();
        setIsListening(true);
        setSuccessMessage(null);
      } catch (err) {
        console.error("Start speech error:", err);
      }
    }
  };

  // Parse incoming speech chunk according to active tab mode (Layer 1: Size-aware + Aliases + Brand)
  const handleSpeechChunk = (speechChunk) => {
    if (!speechChunk || !speechChunk.trim()) return;
    if (activeModeRef.current === "party_ledger") {
      applyParsedPartyLedger(speechChunk.trim());
    } else {
      const newItems = parseSpeechToItems(speechChunk, inventoryListRef.current, {
        preferredBrand: preferredBrandRef.current
      });
      if (newItems.length > 0) {
        setParsedItems((prev) => [...prev, ...newItems]);
      }
    }
  };

  // Apply parsed party + date-wise ledger entries (supports incremental speaking too!)
  const applyParsedPartyLedger = (text) => {
    const result = parseVoicePartyLedger(text, partiesListRef.current);
    const { party, entries } = result;

    if (party) {
      if (party.matchedParty && !selectedExistingPartyId) {
        const mp = party.matchedParty;
        setSelectedExistingPartyId(String(mp._id || mp.id || ""));
        setPartyForm({
          name: mp.name || party.name || "",
          phone: mp.mobileNumber || mp.phone || party.phone || "",
          address: mp.address || party.address || "",
          partyType: mp.partyType || mp.type || party.partyType || "customer"
        });
      } else {
        setPartyForm((prev) => ({
          name: party.name ? party.name : prev.name,
          phone: party.phone ? party.phone : prev.phone,
          address: party.address ? party.address : prev.address,
          partyType: party.partyType || prev.partyType
        }));
      }
    }

    if (entries && entries.length > 0) {
      setLedgerEntries((prev) => [...prev, ...entries]);
      return true;
    }

    return Boolean(party && (party.name || party.phone || party.address));
  };

  // Manual Text Submit
  const handleManualParse = (e) => {
    if (e) e.preventDefault();
    const cleaned = manualText.trim();
    if (!cleaned) return;

    const full = (transcriptRef.current + " " + cleaned).trim();
    transcriptRef.current = full;
    setTranscript(full);

    if (activeMode === "party_ledger") {
      const parsedAny = applyParsedPartyLedger(cleaned);
      if (parsedAny) {
        setManualText("");
      } else {
        alert("पार्टी या तारीख़-वार राशि स्पष्ट लिखें, जैसे: 'रमेश शर्मा, सारंगढ़, 9876543210, 15 मार्च बिल 4500, 5 मई 2000 जमा'");
      }
      return;
    }

    const newItems = parseSpeechToItems(cleaned, inventoryList, { preferredBrand });
    if (newItems.length > 0) {
      setParsedItems((prev) => [...prev, ...newItems]);
      setManualText("");
    } else {
      alert("कोई सामान नहीं पहचाना गया। कृपया सही प्रारूप में लिखें जैसे: '2 पीस 4\" टी' या ऊपर '🤖 AI से समझें' दबाएं।");
    }
  };

  // Layer 3: Assign confirmed inventory product to a row + optionally save spoken phrase into Product Aliases forever!
  const handleAssignVoiceCandidate = async (itemId, prod) => {
    if (!prod) return;
    const targetRow = parsedItems.find((x) => x.id === itemId);
    const spokenPhrase = String(targetRow?.spokenName || targetRow?.rawSpokenText || "").trim();

    setParsedItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const qty = Number(it.quantity) || 1;
        const rate = Number(prod.sellingPrice || prod.price || it.rate || 0);
        return {
          ...it,
          productId: prod._id || prod.id,
          name: prod.name,
          unit: prod.unit || it.unit || "pcs",
          rate,
          costPrice: Number(prod.costPrice || prod.purchasePrice || Math.round(rate * 0.75)),
          total: Math.round(qty * rate),
          category: prod.category || it.category || "General",
          brand: getProductBrand(prod) || "",
          sku: prod.sku || "",
          isMatched: true,
          matchScore: 100,
          matchSource: "alias-saved",
          matchedInventoryItem: prod,
          isNewItem: false,
          autoCreateInInventory: false
        };
      })
    );
    setActiveRowPickerId(null);
    setRowSearchQuery("");

    // Save Alias in Product Memory (so next time 4" tee -> singale tee 110 mm happens automatically offline too!)
    if (
      autoSaveAlias &&
      spokenPhrase &&
      spokenPhrase.length >= 2 &&
      spokenPhrase.toLowerCase() !== String(prod.name || "").toLowerCase()
    ) {
      const pid = prod._id || prod.id;
      try {
        // Optimistic local alias update immediately
        setInventoryList((prev) => {
          const updated = prev.map((p) => {
            if (String(p._id || p.id) !== String(pid)) return p;
            const curAliases = Array.isArray(p.aliases) ? [...p.aliases] : [];
            if (!curAliases.some((a) => String(a).toLowerCase() === spokenPhrase.toLowerCase())) {
              curAliases.push(spokenPhrase);
            }
            return { ...p, aliases: curAliases };
          });
          storageManager.saveProducts?.(getActiveCoId(), updated);
          return updated;
        });

        await api.post("/api/billing/link-item-alias", {
          productId: pid,
          productName: prod.name,
          alias: spokenPhrase
        });
        setAiStatusBanner(`🧠 याद कर लिया गया: अगली बार "${spokenPhrase}" बोलने पर सीधे "${prod.name}" आएगा!`);
        setTimeout(() => setAiStatusBanner(""), 4500);
      } catch (e) {}
    }
  };

  // Dedicated AI Smart Parse & Catalog Match Button (Gemini / OpenAI backend)
  const handleRunAiVoiceParse = async () => {
    const rawInput = (manualText.trim() || transcript.trim()).trim();
    if (!rawInput) {
      alert("⚠️ कृपया पहले माइक से बोलें या नीचे बॉक्स में कुछ लिखें, फिर '🤖 AI से समझें' दबाएं!");
      return;
    }

    setAiParsing(true);
    setAiStatusBanner("🤖 AI आपके बोले हुए शब्दों को दुकान की इन्वेंटरी से मिला रहा है...");
    try {
      const res = await api.post("/api/ai-advisor/voice-parse", {
        transcript: rawInput,
        mode: activeMode,
        preferredBrand
      });
      const payload = res?.data || res;

      if (!payload?.success) {
        // Clean local Layer 1 fallback if AI key missing / offline
        if (activeMode === "party_ledger") {
          applyParsedPartyLedger(rawInput);
        } else {
          const fallbackItems = parseSpeechToItems(rawInput, inventoryList, { preferredBrand });
          if (fallbackItems.length > 0) setParsedItems(fallbackItems);
        }
        setAiStatusBanner(`⚠️ ${payload?.message || "AI उपलब्ध नहीं है — लोकल हार्डवेयर मैच से आइटम तैयार किए गए हैं।"}`);
        return;
      }

      if (activeMode === "party_ledger") {
        const { party, entries } = payload.data || {};
        if (party) {
          if (party.matchedPartyId) setSelectedExistingPartyId(String(party.matchedPartyId));
          setPartyForm((prev) => ({
            name: party.name || prev.name,
            phone: party.phone || prev.phone,
            address: party.address || prev.address,
            partyType: party.partyType || prev.partyType
          }));
        }
        if (Array.isArray(entries) && entries.length > 0) {
          setLedgerEntries(
            entries.map((en, i) => ({
              id: `ai_led_${Date.now()}_${i}`,
              date: en.date || formatLocalIsoDate(new Date()),
              entryType: en.entryType === "payment" ? "payment" : "bill",
              amount: Number(en.amount) || 0,
              billNumber: en.billNumber || "",
              details: en.details || (en.entryType === "payment" ? "जमा" : "बिल")
            }))
          );
        }
        setAiStatusBanner(`🤖 ${payload.provider || "AI"} द्वारा पार्टी व ${entries?.length || 0} एंट्रियां सफलतापूर्वक निकाली गईं!`);
        return;
      }

      const aiData = payload.data || {};
      if (aiData.customerName && aiData.customerName.trim()) {
        setCustomerName(aiData.customerName.trim());
      }
      const mapped = (aiData.items || []).map((it, idx) => ({
        id: `ai_voice_${Date.now()}_${idx}`,
        rawSpokenText: it.spokenPhrase || it.name,
        name: it.name,
        spokenName: it.spokenPhrase || it.name,
        brand: it.brand || "",
        sku: it.sku || "",
        quantity: Number(it.quantity) || 1,
        unit: it.unit || "pcs",
        rate: Number(it.rate) || 0,
        costPrice: Number(it.costPrice) || 0,
        total: Math.round((Number(it.quantity) || 1) * (Number(it.rate) || 0)),
        category: it.category || "General",
        productId: it.productId || null,
        isMatched: Boolean(it.productId),
        matchScore: Number(it.confidence || (it.productId ? 95 : 0)),
        matchSource: it.productId ? "ai" : "none",
        aiReason: it.reason || "",
        matchedInventoryItem: it.matchedProduct || null,
        candidates: Array.isArray(it.candidates) ? it.candidates : [],
        isNewItem: !it.productId,
        autoCreateInInventory: !it.productId
      }));
      if (mapped.length > 0) {
        setParsedItems(mapped);
        setManualText("");
      }
      setAiStatusBanner(`🤖 ${payload.provider || "AI"} ने ${mapped.filter((m) => m.isMatched).length}/${mapped.length} आइटम्स इन्वेंटरी से सही मैच कर दिए!`);
    } catch (err) {
      setAiStatusBanner("⚠️ AI अनुरोध विफल: " + (err?.response?.data?.message || err.message));
    } finally {
      setAiParsing(false);
    }
  };

  // ==========================================================================
  // ITEM LIST HELPERS (Billing / Quotation / Inventory)
  // ==========================================================================
  const updateItemQty = (id, delta) => {
    setParsedItems((prev) =>
      prev.map((it) => {
        if (it.id === id) {
          const newQty = Math.max(0.5, (Number(it.quantity) || 1) + delta);
          return {
            ...it,
            quantity: newQty,
            total: Math.round(newQty * (Number(it.rate) || 0))
          };
        }
        return it;
      })
    );
  };

  const updateItemField = (id, field, value) => {
    setParsedItems((prev) =>
      prev.map((it) => {
        if (it.id === id) {
          const updated = { ...it, [field]: value };
          if (field === "rate" || field === "quantity") {
            const q = Number(field === "quantity" ? value : it.quantity) || 1;
            const r = Number(field === "rate" ? value : it.rate) || 0;
            updated.total = Math.round(q * r);
          }
          return updated;
        }
        return it;
      })
    );
  };

  const removeItem = (id) => {
    setParsedItems((prev) => prev.filter((it) => it.id !== id));
  };

  const addNewBlankItem = () => {
    setParsedItems((prev) => [
      ...prev,
      {
        id: `manual_${Date.now()}`,
        name: "",
        spokenName: "",
        quantity: 1,
        unit: "pcs",
        rate: 0,
        costPrice: 0,
        total: 0,
        category: defaultCategory || "General",
        productId: null,
        isMatched: false,
        matchScore: 0,
        isNewItem: true,
        autoCreateInInventory: true
      }
    ]);
  };

  const grandTotal = parsedItems.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
  const totalStockToAdd = parsedItems.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);

  useEffect(() => {
    setIsUdharProtected(grandTotal > udharThreshold);
  }, [grandTotal, udharThreshold]);

  // ==========================================================================
  // LEDGER ENTRY HELPERS (Party + Date-wise Bills Mode)
  // ==========================================================================
  const addBlankLedgerEntry = (entryType = "bill") => {
    setLedgerEntries((prev) => [
      ...prev,
      {
        id: `manual_entry_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        date: formatLocalIsoDate(new Date()),
        entryType,
        amount: "",
        billNumber: "",
        details: entryType === "bill" ? "बकाया बिल" : "नकद / ऑनलाइन जमा",
        rawText: ""
      }
    ]);
  };

  const updateLedgerEntry = (id, field, value) => {
    setLedgerEntries((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: value } : row))
    );
  };

  const removeLedgerEntry = (id) => {
    setLedgerEntries((prev) => prev.filter((row) => row.id !== id));
  };

  const handleSelectExistingParty = (partyIdVal) => {
    setSelectedExistingPartyId(partyIdVal);
    if (!partyIdVal) return;
    const found = partiesList.find((p) => String(p._id || p.id) === String(partyIdVal));
    if (found) {
      setPartyForm({
        name: found.name || "",
        phone: found.mobileNumber || found.phone || "",
        address: found.address || "",
        partyType: found.partyType || found.type || "customer"
      });
    }
  };

  const totalLedgerBills = ledgerEntries.reduce(
    (sum, r) => (r.entryType === "bill" ? sum + (Number(r.amount) || 0) : sum),
    0
  );
  const totalLedgerPayments = ledgerEntries.reduce(
    (sum, r) => (r.entryType === "payment" ? sum + (Number(r.amount) || 0) : sum),
    0
  );
  const netLedgerEntryDelta = totalLedgerBills - totalLedgerPayments;

  // ==========================================================================
  // SUBMIT HANDLERS
  // ==========================================================================
  const handleCreateVoiceBill = async () => {
    if (parsedItems.length === 0) {
      return alert("कृपया पहले बोलकर या लिखकर कम से कम 1 सामान जोड़ें!");
    }
    const invalidItems = parsedItems.filter((i) => !i.name || !i.name.trim());
    if (invalidItems.length > 0) {
      return alert("कृपया सभी सामानों के नाम भरें!");
    }

    let billPayload = null;
    try {
      setSubmitting(true);
      const genBillNo = `VOICE-${Date.now().toString().slice(-6)}`;
      const finalCustName = customerName.trim() || "नकद ग्राहक (Walk-in)";
      const finalPhone = customerPhone.trim();

      billPayload = {
        billNumber: genBillNo,
        customerName: finalCustName,
        partyName: finalCustName,
        customerMobile: finalPhone || undefined,
        customerPhone: finalPhone || undefined,
        paymentMode,
        paymentMethod: paymentMode === "UDHAR" ? "credit" : paymentMode === "UPI" ? "online" : "cash",
        status: paymentMode === "UDHAR" ? "issued" : "paid",
        dueDate: paymentMode === "UDHAR" ? dueDate : undefined,
        lateInterestPercent: paymentMode === "UDHAR" ? Number(lateInterestPercent) || 2 : 0,
        isUdharProtected: paymentMode === "UDHAR" ? isUdharProtected : false,
        udharOtpThreshold: udharThreshold,
        autoCreateNewProducts: true,
        items: parsedItems.map((item) => ({
          productId: item.productId || undefined,
          name: item.name.trim(),
          category: item.category || defaultCategory || "General",
          quantity: Number(item.quantity) || 1,
          unit: item.unit || "pcs",
          rate: Number(item.rate) || 0,
          costPrice: Number(item.costPrice) || Math.round((Number(item.rate) || 0) * 0.75),
          total: Number(item.total) || 0,
          autoCreateInInventory: item.isNewItem || !item.productId
        })),
        subTotal: grandTotal,
        finalAmount: grandTotal,
        totalAmount: grandTotal,
        total: grandTotal,
        notes: `Voice Order via AI (${parsedItems.length} items)`
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await syncQueue.enqueue({ method: "POST", url: "/api/billing", data: billPayload, entity: "bill", entityId: genBillNo });
        setSuccessMessage(`📶 ऑफ़लाइन मोड: बिल #${genBillNo} कतार में सुरक्षित सेव हो गया!`);
        setParsedItems([]);
        setTranscript("");
        return;
      }

      const res = await api.post("/api/billing", billPayload);
      const createdBill = res?.data?.bill || billPayload;

      setSuccessMessage(`🎉 बिल #${createdBill.billNumber || genBillNo} सफलतापूर्वक तैयार हो गया! कुल राशि: ₹${grandTotal}`);

      if (res?.data?.udharProtection) {
        setActiveUdharBill({
          ...createdBill,
          ...res.data.udharProtection,
          _id: createdBill._id || res?.data?.bill?._id
        });
        setShowUdharModal(true);
      }

      setParsedItems([]);
      setTranscript("");
    } catch (err) {
      console.error("Create voice bill error:", err);
      const status = Number(err?.status || err?.response?.status || 0);
      if ((!status || status >= 500) && billPayload) {
        await syncQueue.enqueue({ method: "POST", url: "/api/billing", data: billPayload, entity: "bill", entityId: billPayload.billNumber }).catch(() => {});
      }
      alert("बिल बनाने में त्रुटि: " + (err?.message || err?.error || err?.response?.data?.message || "Unknown error"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveVoiceQuotation = async () => {
    if (parsedItems.length === 0) {
      return alert("कृपया पहले बोलकर या लिखकर कम से कम 1 सामान जोड़ें!");
    }
    const invalidItems = parsedItems.filter((i) => !i.name || !i.name.trim());
    if (invalidItems.length > 0) {
      return alert("कृपया सभी सामानों के नाम भरें!");
    }

    try {
      setSubmitting(true);
      const coId = getActiveCoId();
      const validTillDate = new Date();
      validTillDate.setDate(validTillDate.getDate() + (Number(quotationValidDays) || 15));

      const finalName = customerName.trim() && customerName.trim() !== "नकद ग्राहक (Walk-in)"
        ? customerName.trim()
        : "संभावित ग्राहक (Voice Quote)";

      const payload = {
        customerName: finalName,
        customerPhone: customerPhone.trim() || undefined,
        customerAddress: customerAddress.trim() || undefined,
        date: formatLocalIsoDate(new Date()),
        validUntil: formatLocalIsoDate(validTillDate),
        notes: quotationNotes.trim() || `बोलकर बनाया गया कोटेशन (${parsedItems.length} आइटम्स)`,
        items: parsedItems.map((item) => ({
          productId: item.productId || undefined,
          name: item.name.trim(),
          category: item.category || defaultCategory || "General",
          quantity: Number(item.quantity) || 1,
          unit: item.unit || "Pcs",
          rate: Number(item.rate) || 0,
          taxRate: 0,
          total: Number(item.total) || 0,
          isUnknown: Boolean(item.isNewItem || !item.productId)
        })),
        subTotal: grandTotal,
        taxAmount: 0,
        discount: 0,
        totalAmount: grandTotal,
        finalAmount: grandTotal
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await syncQueue.enqueue({ method: "POST", url: "/api/quotations", data: payload, entity: "quotation", entityId: `voice_quo_${Date.now()}` });
        setSuccessMessage(`📶 ऑफ़लाइन मोड: कोटेशन कतार में सेव हो गया!`);
        setParsedItems([]);
        setTranscript("");
        setQuotationNotes("");
        return;
      }

      const res = await api.post("/api/quotations", payload);
      const savedQuo = res?.data?.data || res?.data || payload;

      try {
        const localQuos = storageManager.getQuotations?.(coId) || [];
        const qId = savedQuo._id || savedQuo.id || `voice_quo_${Date.now()}`;
        storageManager.saveQuotations?.(coId, [savedQuo, ...localQuos.filter((q) => (q._id || q.id) !== qId)]);
      } catch (cacheErr) {}

      setSuccessMessage(`📋 कोटेशन #${savedQuo.quotationNumber || "NEW"} सफलतापूर्वक सेव हो गया! कुल राशि: ₹${grandTotal}`);
      setParsedItems([]);
      setTranscript("");
      setQuotationNotes("");
    } catch (err) {
      console.error("Create voice quotation error:", err);
      alert("कोटेशन सेव करने में त्रुटि: " + (err.response?.data?.message || err.message));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveVoiceInventory = async () => {
    if (parsedItems.length === 0) {
      return alert("कृपया पहले बोलकर सामान जोड़ें!");
    }
    const invalid = parsedItems.filter((i) => !i.name || !i.name.trim());
    if (invalid.length > 0) {
      return alert("कृपया सभी सामानों के नाम दर्ज करें!");
    }

    try {
      setSubmitting(true);
      const payload = {
        items: parsedItems.map((item) => ({
          name: item.name.trim(),
          category: item.category || defaultCategory || "General",
          unit: item.unit || "Pcs",
          quantity: Number(item.quantity) || 0,
          stock: Number(item.quantity) || 0,
          sellingPrice: Number(item.rate) || 0,
          costPrice: Number(item.costPrice) || Math.round((Number(item.rate) || 0) * 0.75)
        }))
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await syncQueue.enqueue({ method: "POST", url: "/api/inventory/voice-batch-add", data: payload, entity: "inventory", entityId: `voice_inv_${Date.now()}` });
        setSuccessMessage(`📶 ऑफ़लाइन मोड: इन्वेंटरी आइटम्स सिंक कतार में सुरक्षित हैं!`);
        setParsedItems([]);
        setTranscript("");
        return;
      }

      const res = await api.post("/api/inventory/voice-batch-add", payload);
      setSuccessMessage(`📦 ${res.data.message || "इन्वेंटरी सफलतापूर्वक अपडेट हो गई!"}`);

      loadInventory();
      setParsedItems([]);
      setTranscript("");
    } catch (err) {
      console.error("Voice batch inventory error:", err);
      alert("इन्वेंटरी जोड़ने में त्रुटि: " + (err.response?.data?.message || err.message));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSavePartyAndLedger = async () => {
    const trimmedName = partyForm.name.trim();
    if (!trimmedName) {
      return alert("कृपया पार्टी का नाम दर्ज करें!");
    }

    const validEntries = ledgerEntries.filter((e) => Number(e.amount) > 0);
    if (ledgerEntries.length > 0 && validEntries.length === 0) {
      return alert("कृपया तारीख़-वार बिल या जमा की सही राशि (₹) दर्ज करें!");
    }

    const coId = getActiveCoId();
    const isSupplier = partyForm.partyType === "supplier";

    try {
      setSubmitting(true);

      let targetPartyId = selectedExistingPartyId;
      let targetPartyObj = partiesList.find((p) => String(p._id || p.id) === String(targetPartyId)) || null;

      // Also avoid duplicates if user typed same name + phone manually without picking dropdown
      if (!targetPartyObj) {
        const cleanPhone = partyForm.phone.replace(/\D/g, "").slice(-10);
        const dup = partiesList.find((p) => {
          const sameName = (p.name || "").trim().toLowerCase() === trimmedName.toLowerCase();
          const pPhone = String(p.mobileNumber || p.phone || "").replace(/\D/g, "").slice(-10);
          return sameName && (!cleanPhone || !pPhone || cleanPhone === pPhone);
        });
        if (dup) {
          targetPartyObj = dup;
          targetPartyId = String(dup._id || dup.id || "");
        }
      }

      let savedOffline = false;

      // Step 1: Create New Party if not matched/selected
      if (!targetPartyId) {
        const partyPayload = {
          name: trimmedName,
          mobileNumber: partyForm.phone.trim() || "0000000000",
          address: partyForm.address.trim() || "Local",
          partyType: isSupplier ? "supplier" : "customer",
          openingBalance: 0,
          currentBalance: 0,
          balanceType: isSupplier ? "PAY" : "RECEIVE"
        };

        try {
          const partyRes = await api.post("/api/party", partyPayload);
          const created = partyRes?.data?.party || partyRes?.data?.data || partyRes?.data;
          if (created && (created._id || created.id)) {
            targetPartyObj = created;
            targetPartyId = String(created._id || created.id);
            storageManager.saveParty?.(coId, created);
          }
        } catch (partyErr) {
          if (!navigator.onLine || partyErr.message === "Network Error") {
            savedOffline = true;
            targetPartyId = `offline_party_${Date.now()}`;
            targetPartyObj = { ...partyPayload, _id: targetPartyId, id: targetPartyId, isOfflineCreated: true };
            storageManager.saveParty?.(coId, targetPartyObj);
            syncQueue.enqueue({ method: "POST", url: "/api/party", data: partyPayload });
          } else {
            throw partyErr;
          }
        }
      }

      // Step 2: Post Date-wise Bills & Payments cleanly to `/api/payment/bulk-entry`
      if (validEntries.length > 0) {
        const transactionsPayload = validEntries.map((row) => {
          const amt = Number(row.amount) || 0;
          // Customer: bill = debit (+), payment = credit (-)
          // Supplier: purchase bill = credit (-payable), payment paid = debit (+reduces payable)
          const debit = isSupplier
            ? (row.entryType === "payment" ? amt : 0)
            : (row.entryType === "bill" ? amt : 0);
          const credit = isSupplier
            ? (row.entryType === "bill" ? amt : 0)
            : (row.entryType === "payment" ? amt : 0);

          const billTag = row.billNumber && !String(row.details || "").includes(row.billNumber)
            ? `बिल #${row.billNumber} - `
            : "";

          return {
            date: row.date || formatLocalIsoDate(new Date()),
            debit,
            credit,
            details: `${billTag}${(row.details || "").trim() || (row.entryType === "bill" ? "बिल" : "जमा / भुगतान")}`
          };
        });

        const bulkPayload = {
          partyId: targetPartyId,
          partyName: targetPartyObj?.name || trimmedName,
          partyType: isSupplier ? "supplier" : "customer",
          mobileNumber: partyForm.phone.trim() || undefined,
          address: partyForm.address.trim() || undefined,
          transactions: transactionsPayload
        };

        try {
          if (savedOffline || String(targetPartyId).startsWith("offline_party_")) {
            throw new Error("Offline Mode");
          }
          const bulkRes = await api.post("/api/payment/bulk-entry", bulkPayload);
          if (bulkRes?.data?.currentBalance !== undefined && targetPartyObj) {
            storageManager.saveParty?.(coId, {
              ...targetPartyObj,
              _id: bulkRes.data.partyId || targetPartyId,
              currentBalance: bulkRes.data.currentBalance,
              balance: bulkRes.data.currentBalance
            });
          }
        } catch (bulkErr) {
          if (savedOffline || !navigator.onLine || bulkErr.message === "Network Error" || bulkErr.message === "Offline Mode") {
            savedOffline = true;
            const signedDelta = isSupplier ? -netLedgerEntryDelta : netLedgerEntryDelta;
            const prevBal = Number(targetPartyObj?.currentBalance ?? targetPartyObj?.balance ?? 0);
            if (targetPartyObj) {
              storageManager.saveParty?.(coId, {
                ...targetPartyObj,
                currentBalance: prevBal + signedDelta,
                balance: prevBal + signedDelta
              });
            }
            syncQueue.enqueue({
              method: "POST",
              url: "/api/payment/bulk-entry",
              data: { ...bulkPayload, partyId: undefined }
            });
          } else {
            throw bulkErr;
          }
        }
      }

      const offlineTag = savedOffline ? " (ऑफ़लाइन सेव — इंटरनेट आते ही सिंक होगा)" : "";
      setSuccessMessage(
        `✅ पार्टी '${trimmedName}' व ${validEntries.length} तारीख़-वार प्रविष्टियां सफलतापूर्वक सेव हो गईं!${offlineTag}`
      );

      // Refresh local parties cache & reset form cleanly
      loadParties();
      setSelectedExistingPartyId("");
      setPartyForm({ name: "", phone: "", address: "", partyType: "customer" });
      setLedgerEntries([]);
      setTranscript("");
    } catch (err) {
      console.error("Voice party ledger save error:", err);
      alert("पार्टी व बिल सेव करने में त्रुटि: " + (err.response?.data?.message || err.message));
    } finally {
      setSubmitting(false);
    }
  };

  // Helper text per active mode
  const getModeMicHint = () => {
    switch (activeMode) {
      case "party_ledger":
        return "उदा: 'रमेश शर्मा, सारंगढ़, मोबाइल 9876543210, 15 मार्च का बिल 4500 रुपये, 22 अप्रैल का बिल 3200, 5 मई को 2000 जमा'";
      case "quotation":
        return "उदा: '10 बोरी अल्ट्राटेक सीमेंट 380 और 50 किलो सरिया 68'";
      case "inventory":
        return "उदा: 'दस पैकेट अमूल दूध 30 रुपए' या 'बीस पैकेट फॉर्च्यून तेल 145 रुपए'";
      default:
        return "उदा: 'दो प्लेट पनीर बटर मसाला 250 और 4 बटर नान 40' या '5 किलो बासमती चावल 60'";
    }
  };

  const getManualPlaceholder = () => {
    if (activeMode === "party_ledger") {
      return "बोलें या लिखें (उदा. रमेश शर्मा, सारंगढ़, 15 मार्च बिल 4500, 5 मई 2000 जमा)...";
    }
    return "या यहाँ बोलकर/टाइप करें (उदा. 3 पीस पारले जी 10 वाला)...";
  };

  const isItemCartMode = activeMode === "billing" || activeMode === "quotation" || activeMode === "inventory";

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 flex flex-col font-sans">
      {/* 🔝 HEADER BAR */}
      <header className="bg-slate-950 border-b border-slate-800 px-4 py-3 sticky top-0 z-30 flex items-center justify-between shadow-md">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate(-1)}
            className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
            title="वापस जाएं"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-rose-500 via-purple-500 to-indigo-500 flex items-center justify-center shadow-lg shadow-purple-500/20">
              <Sparkles size={18} className="text-white" />
            </div>
            <div>
              <h1 className="font-black text-sm text-white tracking-wide flex items-center gap-1.5">
                <span>AI स्मार्ट वॉइस असिस्टेंट</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/40 font-mono font-bold hidden sm:inline">
                  All-in-One Voice Hub
                </span>
              </h1>
              <p className="text-[10px] text-slate-400">
                1 ही जगह बोलकर बिल, कोटेशन, पार्टी + तारीख़-वार खाता व स्टॉक जोड़ें
              </p>
            </div>
          </div>
        </div>

        {/* Language Selector */}
        <div className="flex items-center gap-2">
          <select
            value={recognitionLanguage}
            onChange={(e) => setRecognitionLanguage(e.target.value)}
            className="bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-1 text-xs font-bold text-slate-200 outline-none focus:border-purple-500 cursor-pointer"
          >
            <option value="hi-IN">🇮🇳 हिन्दी (Hindi)</option>
            <option value="en-IN">🇬🇧 Hinglish / English</option>
          </select>
        </div>
      </header>

      {/* 🔀 CLEAN 4-MODE SEGMENTED TABS (Zero Mixup, Zero Clutter) */}
      <div className="max-w-4xl w-full mx-auto p-3 sm:p-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-950/90 p-1.5 rounded-2xl border border-slate-800">
          <button
            type="button"
            onClick={() => handleSelectMode("billing")}
            className={`py-2.5 px-2 rounded-xl text-xs font-extrabold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              activeMode === "billing"
                ? "bg-gradient-to-r from-emerald-500 to-teal-600 text-slate-950 shadow-md font-black"
                : "text-slate-400 hover:text-white hover:bg-slate-900"
            }`}
          >
            <Receipt size={15} />
            <span>🧾 बोलकर बिल</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectMode("quotation")}
            className={`py-2.5 px-2 rounded-xl text-xs font-extrabold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              activeMode === "quotation"
                ? "bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 shadow-md font-black"
                : "text-slate-400 hover:text-white hover:bg-slate-900"
            }`}
          >
            <FileText size={15} />
            <span>📋 कोटेशन बनाएं</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectMode("party_ledger")}
            className={`py-2.5 px-2 rounded-xl text-xs font-extrabold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              activeMode === "party_ledger"
                ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-md font-black"
                : "text-slate-400 hover:text-white hover:bg-slate-900"
            }`}
          >
            <Users size={15} />
            <span>👥 पार्टी + तारीख़ बिल</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectMode("inventory")}
            className={`py-2.5 px-2 rounded-xl text-xs font-extrabold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              activeMode === "inventory"
                ? "bg-gradient-to-r from-purple-500 to-indigo-600 text-white shadow-md font-black"
                : "text-slate-400 hover:text-white hover:bg-slate-900"
            }`}
          >
            <PackagePlus size={15} />
            <span>📦 स्टॉक जोड़ें</span>
          </button>
        </div>
      </div>

      {/* 🎙️ CENTRAL VOICE CAPTURE HUB */}
      <div className="max-w-4xl w-full mx-auto px-3 sm:px-4 flex-1 flex flex-col space-y-4 pb-10">
        <div className="bg-slate-950 rounded-3xl border border-slate-800/80 p-4 sm:p-6 flex flex-col items-center justify-center text-center shadow-2xl relative overflow-hidden">
          {isListening && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-20">
              <div className="w-64 h-64 rounded-full bg-purple-500 animate-ping" />
            </div>
          )}

          {/* Big Mic Button */}
          <button
            onClick={toggleListening}
            className={`w-20 h-20 sm:w-24 sm:h-24 rounded-full flex items-center justify-center shadow-2xl transition-all duration-300 cursor-pointer active:scale-90 ${
              isListening
                ? "bg-gradient-to-r from-rose-500 via-red-500 to-rose-600 ring-8 ring-rose-500/30 text-white animate-pulse"
                : activeMode === "party_ledger"
                ? "bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white ring-4 ring-sky-500/20"
                : activeMode === "quotation"
                ? "bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white ring-4 ring-amber-500/20"
                : "bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white ring-4 ring-purple-500/20"
            }`}
            title={isListening ? "आवाज़ सुनना रोकें" : "बोलना शुरू करें"}
          >
            {isListening ? <Mic size={38} className="animate-bounce" /> : <Mic size={36} />}
          </button>

          {/* Status Label */}
          <div className="mt-3 space-y-1">
            <h3 className="font-black text-sm sm:text-base text-white">
              {isListening ? "🔴 सुन रहे हैं... कृपया बोलें" : "🎙️ बोलने के लिए माइक पर क्लिक करें"}
            </h3>
            <p className="text-[11px] text-slate-400 max-w-lg leading-relaxed">
              {getModeMicHint()}
            </p>
          </div>

          {/* Live Transcript Display */}
          {(interimText || transcript) && (
            <div className="mt-4 w-full max-w-xl bg-slate-900/90 border border-slate-700/60 rounded-2xl p-3 text-left animate-in fade-in">
              <div className="flex items-center justify-between text-[10px] text-slate-400 font-bold mb-1">
                <span>🔊 आवाज़ रिकॉर्डिंग:</span>
                {transcript && (
                  <button
                    type="button"
                    onClick={() => {
                      transcriptRef.current = "";
                      setTranscript("");
                      setInterimText("");
                    }}
                    className="text-rose-400 hover:underline cursor-pointer"
                  >
                    साफ़ करें
                  </button>
                )}
              </div>
              <p className="text-xs text-slate-200 font-medium">
                {transcript}
                {interimText && <span className="text-purple-300 font-bold italic animate-pulse"> {interimText}</span>}
              </p>
            </div>
          )}

          {/* Success Notification */}
          {successMessage && (
            <div className="mt-4 p-3 bg-emerald-950/70 border border-emerald-500/50 rounded-2xl text-emerald-200 text-xs font-bold flex flex-wrap items-center justify-between gap-2 w-full max-w-xl">
              <div className="flex items-center gap-2 text-left">
                <CheckCircle size={16} className="text-emerald-400 shrink-0" />
                <span>{successMessage}</span>
              </div>
              {activeMode === "party_ledger" && (
                <button
                  type="button"
                  onClick={() => navigate("/parties")}
                  className="px-2.5 py-1 bg-emerald-500 text-slate-950 rounded-lg font-black text-[11px] hover:bg-emerald-400 transition cursor-pointer shrink-0"
                >
                  📒 पार्टियां देखें
                </button>
              )}
              {activeMode === "quotation" && (
                <button
                  type="button"
                  onClick={() => navigate("/quotations")}
                  className="px-2.5 py-1 bg-amber-400 text-slate-950 rounded-lg font-black text-[11px] hover:bg-amber-300 transition cursor-pointer shrink-0"
                >
                  📋 कोटेशन देखें
                </button>
              )}
            </div>
          )}

          {/* Text / Phone Keyboard Mic Fallback + Dedicated AI Smart Match Button */}
          <form onSubmit={handleManualParse} className="mt-4 w-full max-w-xl flex flex-wrap gap-2">
            <input
              type="text"
              placeholder={getManualPlaceholder()}
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              className="flex-1 min-w-[200px] px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 outline-none focus:border-purple-500"
            />
            <button
              type="submit"
              className="px-3.5 py-2 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs rounded-xl shadow-sm transition cursor-pointer shrink-0"
              title="तुरंत लोकल हार्डवेयर नियम (4 inch = 110mm, Alias Memory) से जोड़ें"
            >
              + सिस्टम से जोड़ें
            </button>
            <button
              type="button"
              disabled={aiParsing || (!manualText.trim() && !transcript.trim())}
              onClick={handleRunAiVoiceParse}
              className="px-3.5 py-2 bg-gradient-to-r from-amber-400 to-orange-500 hover:from-amber-300 hover:to-orange-400 disabled:opacity-45 text-slate-950 font-black text-xs rounded-xl shadow-md transition cursor-pointer shrink-0 flex items-center gap-1"
              title="बोलचाल के कठिन नाम (जैसे '4 inch tee' -> 'singale tee 110 mm') को AI से समझकर सही मैच करें"
            >
              <Sparkles size={13} />
              <span>{aiParsing ? "AI सोच रहा..." : "🤖 AI से समझें"}</span>
            </button>
          </form>

          {/* Brand Preference & Self-Learning Alias Toggle Bar */}
          {isItemCartMode && (
            <div className="mt-3 w-full max-w-xl flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-800/80 text-[11px]">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-400 font-bold">🏷️ ब्रांड प्राथमिकता:</span>
                <select
                  value={preferredBrand}
                  onChange={(e) => setPreferredBrand(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold text-amber-300 outline-none"
                >
                  <option value="">सभी ब्रांड्स ({voiceBrandsList.length})</option>
                  {voiceBrandsList.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>
              <label className="inline-flex items-center gap-1.5 text-slate-300 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSaveAlias}
                  onChange={(e) => setAutoSaveAlias(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>🧠 सही चुनते ही बोल हमेशा के लिए याद रखें (Alias)</span>
              </label>
            </div>
          )}

          {aiStatusBanner && (
            <div className="mt-2.5 w-full max-w-xl px-3 py-2 rounded-xl bg-indigo-950/80 border border-indigo-500/40 text-indigo-200 text-[11px] font-bold text-left">
              {aiStatusBanner}
            </div>
          )}
        </div>

        {/* ==================================================================== */}
        {/* 👥 MODE 3: PARTY + MULTI-DATE BILLS & JAMA (COMPLETELY CLEAN VIEW)   */}
        {/* ==================================================================== */}
        {activeMode === "party_ledger" && (
          <div className="space-y-4 animate-in fade-in">
            {/* CARD A: Party Details & Existing Party Match */}
            <div className="bg-slate-950 rounded-3xl border border-slate-800 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-sky-400" />
                  <h4 className="font-black text-sm text-white">
                    1. पार्टी की जानकारी (नयी बनाएं या पुरानी चुनें)
                  </h4>
                </div>
                {partiesList.length > 0 && (
                  <select
                    value={selectedExistingPartyId}
                    onChange={(e) => handleSelectExistingParty(e.target.value)}
                    className="bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs font-bold text-sky-300 outline-none focus:border-sky-500 max-w-xs cursor-pointer"
                  >
                    <option value="">✨ नयी पार्टी बनाएं (New Party)</option>
                    {partiesList.map((p) => {
                      const pId = String(p._id || p.id || "");
                      return (
                        <option key={pId} value={pId}>
                          📒 {p.name} {p.address ? `(${p.address})` : ""}
                        </option>
                      );
                    })}
                  </select>
                )}
              </div>

              {selectedExistingPartyId && (
                <div className="px-3 py-2 bg-sky-950/60 border border-sky-500/40 rounded-xl text-[11px] font-bold text-sky-200 flex items-center justify-between">
                  <span>✓ पहले से मौजूद पार्टी चुनी गई — तारीख़-वार एंट्री सीधे इसी खाते में जुड़ेंगी</span>
                  <button
                    type="button"
                    onClick={() => setSelectedExistingPartyId("")}
                    className="text-sky-400 hover:underline cursor-pointer ml-2 shrink-0"
                  >
                    नयी बनाएं
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-slate-400 font-bold flex items-center gap-1 mb-1">
                    <Users size={12} className="text-sky-400" />
                    <span>पार्टी का नाम * (Party Name)</span>
                  </label>
                  <input
                    type="text"
                    value={partyForm.name}
                    onChange={(e) => setPartyForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="उदा. रमेश शर्मा / श्री गणेश ट्रेडर्स"
                    className="w-full p-2.5 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white font-bold outline-none focus:border-sky-500"
                  />
                </div>

                <div>
                  <label className="text-[11px] text-slate-400 font-bold flex items-center gap-1 mb-1">
                    <Phone size={12} className="text-emerald-400" />
                    <span>मोबाइल नंबर (Mobile)</span>
                  </label>
                  <input
                    type="tel"
                    value={partyForm.phone}
                    onChange={(e) => setPartyForm((prev) => ({ ...prev, phone: e.target.value }))}
                    placeholder="10 अंकों का मोबाइल नंबर"
                    className="w-full p-2.5 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white font-mono outline-none focus:border-sky-500"
                  />
                </div>

                <div>
                  <label className="text-[11px] text-slate-400 font-bold flex items-center gap-1 mb-1">
                    <MapPin size={12} className="text-amber-400" />
                    <span>पता / गाँव / शहर (Address)</span>
                  </label>
                  <input
                    type="text"
                    value={partyForm.address}
                    onChange={(e) => setPartyForm((prev) => ({ ...prev, address: e.target.value }))}
                    placeholder="उदा. सारंगढ़ / मेन मार्केट"
                    className="w-full p-2.5 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white font-medium outline-none focus:border-sky-500"
                  />
                </div>

                <div>
                  <label className="text-[11px] text-slate-400 font-bold block mb-1">
                    खाते का प्रकार (Party Type)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPartyForm((prev) => ({ ...prev, partyType: "customer" }))}
                      className={`py-2 px-2 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                        partyForm.partyType === "customer"
                          ? "bg-emerald-600 text-white border-emerald-500 shadow"
                          : "bg-slate-900 text-slate-400 border-slate-700"
                      }`}
                    >
                      👤 ग्राहक (लेना है)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPartyForm((prev) => ({ ...prev, partyType: "supplier" }))}
                      className={`py-2 px-2 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                        partyForm.partyType === "supplier"
                          ? "bg-rose-600 text-white border-rose-500 shadow"
                          : "bg-slate-900 text-slate-400 border-slate-700"
                      }`}
                    >
                      🏭 सप्लायर (देना है)
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* CARD B: Date-wise Bills & Payments List */}
            <div className="bg-slate-950 rounded-3xl border border-slate-800 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div className="flex items-center gap-2">
                  <Calendar size={16} className="text-sky-400" />
                  <h4 className="font-black text-sm text-white">
                    2. तारीख़-वार बिल व जमा प्रविष्टियां ({ledgerEntries.length})
                  </h4>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => addBlankLedgerEntry("bill")}
                    className="px-2.5 py-1 bg-rose-950/70 hover:bg-rose-900 text-rose-200 text-xs font-bold rounded-lg border border-rose-500/40 transition cursor-pointer flex items-center gap-1"
                  >
                    <Plus size={12} /> + तारीख़ बिल
                  </button>
                  <button
                    type="button"
                    onClick={() => addBlankLedgerEntry("payment")}
                    className="px-2.5 py-1 bg-emerald-950/70 hover:bg-emerald-900 text-emerald-200 text-xs font-bold rounded-lg border border-emerald-500/40 transition cursor-pointer flex items-center gap-1"
                  >
                    <Plus size={12} /> + जमा / भुगतान
                  </button>
                  {ledgerEntries.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setLedgerEntries([])}
                      className="px-2 py-1 text-slate-400 hover:text-rose-400 text-xs transition cursor-pointer"
                    >
                      सभी हटाएं
                    </button>
                  )}
                </div>
              </div>

              {ledgerEntries.length === 0 ? (
                <div className="py-6 text-center text-slate-500 text-xs space-y-1.5">
                  <Calendar size={28} className="mx-auto opacity-30 text-sky-400" />
                  <p className="font-bold text-slate-300">अभी कोई तारीख़-वार बिल नहीं जुड़ा है</p>
                  <p className="text-[11px] text-slate-400 max-w-md mx-auto">
                    माइक पर बोलें: &quot;15 मार्च का बिल 4500 रुपये, 22 अप्रैल का बिल 3200, 5 मई को 2000 जमा&quot; — या ऊपर बटन से लाइन जोड़ें।
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {ledgerEntries.map((entry, idx) => (
                    <div
                      key={entry.id}
                      className="p-3 bg-slate-900 rounded-2xl border border-slate-800 space-y-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold text-slate-400">#{idx + 1}</span>
                          <div className="inline-flex rounded-lg bg-slate-800 p-0.5 border border-slate-700">
                            <button
                              type="button"
                              onClick={() => updateLedgerEntry(entry.id, "entryType", "bill")}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-extrabold transition cursor-pointer ${
                                entry.entryType === "bill"
                                  ? "bg-rose-600 text-white"
                                  : "text-slate-400 hover:text-white"
                              }`}
                            >
                              {partyForm.partyType === "supplier" ? "📦 खरीद बिल" : "🧾 उधार बिल"}
                            </button>
                            <button
                              type="button"
                              onClick={() => updateLedgerEntry(entry.id, "entryType", "payment")}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-extrabold transition cursor-pointer ${
                                entry.entryType === "payment"
                                  ? "bg-emerald-600 text-white"
                                  : "text-slate-400 hover:text-white"
                              }`}
                            >
                              {partyForm.partyType === "supplier" ? "💸 भुगतान दिया" : "💰 जमा मिला"}
                            </button>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeLedgerEntry(entry.id)}
                          className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 rounded-lg transition cursor-pointer"
                          title="हटाएं"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div>
                          <label className="text-[10px] text-slate-400 block mb-0.5">📅 तारीख़ (Date):</label>
                          <input
                            type="date"
                            value={entry.date}
                            onChange={(e) => updateLedgerEntry(entry.id, "date", e.target.value)}
                            className="w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white font-bold outline-none focus:border-sky-400"
                          />
                        </div>

                        <div>
                          <label className="text-[10px] text-slate-400 block mb-0.5">💵 राशि (Amount ₹):</label>
                          <div className="relative">
                            <IndianRupee size={11} className="absolute left-2 top-2.5 text-amber-400" />
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={entry.amount}
                              onChange={(e) => updateLedgerEntry(entry.id, "amount", e.target.value)}
                              placeholder="0"
                              className="w-full pl-6 pr-2 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-amber-300 font-black font-mono text-right outline-none focus:border-sky-400"
                            />
                          </div>
                        </div>

                        <div className="col-span-2">
                          <label className="text-[10px] text-slate-400 block mb-0.5">📝 बिल नं. / विवरण (Details):</label>
                          <input
                            type="text"
                            value={entry.details}
                            onChange={(e) => updateLedgerEntry(entry.id, "details", e.target.value)}
                            placeholder="उदा. बिल #45 - सरिया सीमेंट"
                            className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white font-medium outline-none focus:border-sky-400"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Totals & Save Action */}
              <div className="pt-3 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <div className="px-3 py-1.5 bg-rose-950/50 border border-rose-500/30 rounded-xl">
                    <span className="text-slate-400 block text-[10px]">कुल बिल:</span>
                    <span className="font-black font-mono text-rose-300">₹{totalLedgerBills}</span>
                  </div>
                  <div className="px-3 py-1.5 bg-emerald-950/50 border border-emerald-500/30 rounded-xl">
                    <span className="text-slate-400 block text-[10px]">कुल जमा / भुगतान:</span>
                    <span className="font-black font-mono text-emerald-300">₹{totalLedgerPayments}</span>
                  </div>
                  <div className="px-3 py-1.5 bg-sky-950/60 border border-sky-500/40 rounded-xl">
                    <span className="text-slate-400 block text-[10px]">शुद्ध बाकी हिसाब:</span>
                    <span className="font-black font-mono text-amber-300">
                      ₹{Math.abs(netLedgerEntryDelta)} ({netLedgerEntryDelta >= 0 ? (partyForm.partyType === "supplier" ? "देना है" : "लेना है") : "अतिरिक्त जमा"})
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSavePartyAndLedger}
                  disabled={submitting || !partyForm.name.trim()}
                  className="w-full sm:w-auto px-7 py-3 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 disabled:opacity-50 text-white font-black text-sm rounded-2xl shadow-xl transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? <RefreshCw size={18} className="animate-spin" /> : <CheckCircle size={18} />}
                  <span>
                    {submitting
                      ? "सेव हो रहा है..."
                      : ledgerEntries.length > 0
                      ? `💾 पार्टी व ${ledgerEntries.length} बिल सेव करें`
                      : "💾 पार्टी सेव करें"}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================================================================== */}
        {/* 📋 REVIEW & EDIT ITEMS SECTION (Billing / Quotation / Inventory)     */}
        {/* ==================================================================== */}
        {isItemCartMode && (
          <div className="bg-slate-950 rounded-3xl border border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <h4 className="font-black text-sm text-white">
                  सत्यापन व बदलाव ({parsedItems.length} आइटम्स)
                </h4>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={addNewBlankItem}
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-lg border border-slate-700 transition cursor-pointer flex items-center gap-1"
                >
                  <Plus size={12} /> नया आइटम
                </button>
                {parsedItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setParsedItems([])}
                    className="px-2 py-1 text-slate-400 hover:text-rose-400 text-xs transition cursor-pointer"
                  >
                    सभी हटाएं
                  </button>
                )}
              </div>
            </div>

            {parsedItems.length === 0 ? (
              <div className="py-8 text-center text-slate-500 text-xs space-y-2">
                <Volume2 size={32} className="mx-auto opacity-30 text-purple-400" />
                <p className="font-bold">अभी कोई सामान नहीं जुड़ा है</p>
                <p className="text-[11px] text-slate-400 max-w-sm mx-auto">
                  माइक बटन दबाएं और बोलें। आपके बोलने के अनुसार सिस्टम तुरंत सामान पहचानेगा और यहाँ दिखाएगा।
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                {parsedItems.map((item, idx) => (
                  <div
                    key={item.id}
                    className="p-3 bg-slate-900 rounded-2xl border border-slate-800 hover:border-slate-700 transition space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-400 font-mono text-[11px]">#{idx + 1}</span>
                          <input
                            type="text"
                            value={item.name}
                            onChange={(e) => updateItemField(item.id, "name", e.target.value)}
                            placeholder="सामान का नाम..."
                            className="px-2 py-1 bg-slate-800 border border-slate-700 rounded-lg font-bold text-xs text-white outline-none focus:border-purple-400 flex-1 min-w-[150px]"
                          />
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                          {item.isMatched && item.matchedInventoryItem ? (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-950/80 border border-emerald-500/40 text-emerald-300 font-bold flex items-center gap-1">
                              {item.matchSource === "alias" || item.matchSource === "alias-saved"
                                ? "🧠 Alias Memory:"
                                : item.matchSource === "ai"
                                ? "🤖 AI Match:"
                                : `✓ ${item.matchScore}% हार्डवेयर मैच:`}{" "}
                              {item.matchedInventoryItem.name}
                              {item.brand ? ` [${item.brand}]` : ""} (स्टॉक: {item.matchedInventoryItem.currentStock || 0})
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-amber-950/80 border border-amber-500/40 text-amber-300 font-bold flex items-center gap-1">
                              ⚠️ पुष्टि करें या नीचे स्टॉक से चुनें (नहीं मिला)
                            </span>
                          )}
                          {item.aiReason && (
                            <span className="text-indigo-300 font-semibold">({item.aiReason})</span>
                          )}
                          {item.spokenName && item.spokenName !== item.name && (
                            <span className="text-slate-400">बोला गया: &quot;{item.spokenName}&quot;</span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setActiveRowPickerId(activeRowPickerId === item.id ? null : item.id);
                              setRowSearchQuery(item.spokenName || item.name || "");
                            }}
                            className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-indigo-700 text-indigo-300 hover:text-white border border-slate-700 font-bold cursor-pointer"
                          >
                            🔍 स्टॉक से चुनें
                          </button>
                        </div>

                        {/* Layer 2: Top Catalog Candidate Pills (1-tap confirmation + Layer 3 Alias save) */}
                        {(() => {
                          const cands =
                            Array.isArray(item.candidates) && item.candidates.length > 0
                              ? item.candidates
                              : findHardwareCandidates(item.spokenName || item.name, inventoryList, {
                                  preferredBrand,
                                  limit: 5
                                });
                          if (!cands || cands.length === 0) return null;
                          return (
                            <div className="flex items-center gap-1.5 flex-wrap pt-1">
                              <span className="text-[9px] text-slate-400 font-bold">सुझाव:</span>
                              {cands.slice(0, 4).map((cand) => {
                                const cid = String(cand._id || cand.id || cand.name);
                                const isSel = String(item.productId || "") === String(cand._id || cand.id || "");
                                return (
                                  <button
                                    key={cid}
                                    type="button"
                                    onClick={() => handleAssignVoiceCandidate(item.id, cand)}
                                    className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                                      isSel
                                        ? "bg-emerald-600 text-white border-emerald-500"
                                        : "bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700"
                                    }`}
                                    title="चुनने पर बोला गया नाम इस प्रोडक्ट में याद कर लिया जाएगा"
                                  >
                                    {cand.brand ? `[${cand.brand}] ` : ""}
                                    {cand.name} • ₹{cand.sellingPrice || cand.price || 0}
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })()}

                        {/* Inline Full Inventory Search Picker for Exact Manual Mapping + Alias Save */}
                        {activeRowPickerId === item.id && (
                          <div className="mt-1.5 p-2 bg-slate-950 border border-indigo-500/40 rounded-xl space-y-1.5">
                            <input
                              type="text"
                              value={rowSearchQuery}
                              onChange={(e) => setRowSearchQuery(e.target.value)}
                              placeholder="सही प्रोडक्ट खोजें (जैसे 110mm tee)..."
                              className="w-full px-2.5 py-1 bg-slate-900 border border-slate-700 rounded-lg text-[11px] text-white outline-none"
                            />
                            <div className="max-h-36 overflow-y-auto divide-y divide-slate-800">
                              {(() => {
                                const hCands = findHardwareCandidates(rowSearchQuery || item.spokenName || "", inventoryList, { preferredBrand, limit: 8 });
                                const qLower = String(rowSearchQuery || "").toLowerCase().trim();
                                const txtCands = qLower
                                  ? inventoryList.filter((p) => {
                                      const nm = String(p.name || "").toLowerCase();
                                      const words = qLower.split(/\s+/).filter(Boolean);
                                      return nm.includes(qLower) || words.every((w) => nm.includes(w));
                                    }).slice(0, 10)
                                  : [];
                                const seenP = new Set();
                                const mergedP = [];
                                [...hCands, ...txtCands].forEach((p) => {
                                  const k = String(p._id || p.id || p.name);
                                  if (!seenP.has(k)) {
                                    seenP.add(k);
                                    mergedP.push(p);
                                  }
                                });
                                return mergedP.slice(0, 10).map((p) => (
                                  <button
                                    key={p._id || p.id || p.name}
                                    type="button"
                                    onClick={() => handleAssignVoiceCandidate(item.id, p)}
                                    className="w-full text-left px-2 py-1.5 hover:bg-indigo-950/60 flex items-center justify-between gap-2 text-[11px] cursor-pointer"
                                  >
                                    <span className="font-bold text-slate-100 truncate">
                                      {p.brand ? `[${p.brand}] ` : ""}{p.name}
                                    </span>
                                    <span className="font-mono text-emerald-400 font-bold shrink-0">
                                      ₹{p.sellingPrice || p.price || 0}
                                    </span>
                                  </button>
                                ));
                              })()}
                            </div>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 rounded-lg transition cursor-pointer"
                        title="हटाएं"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-slate-800/60">
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-0.5">मात्रा (Qty):</label>
                        <div className="flex items-center bg-slate-800 rounded-lg border border-slate-700 p-0.5">
                          <button
                            type="button"
                            onClick={() => updateItemQty(item.id, -1)}
                            className="w-6 h-6 flex items-center justify-center text-slate-300 hover:bg-slate-700 rounded transition cursor-pointer"
                          >
                            <Minus size={11} />
                          </button>
                          <input
                            type="number"
                            step="any"
                            value={item.quantity}
                            onChange={(e) => updateItemField(item.id, "quantity", parseFloat(e.target.value) || 1)}
                            className="w-full text-center bg-transparent text-xs font-bold text-white outline-none font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => updateItemQty(item.id, 1)}
                            className="w-6 h-6 flex items-center justify-center text-slate-300 hover:bg-slate-700 rounded transition cursor-pointer"
                          >
                            <Plus size={11} />
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="text-[10px] text-slate-400 block mb-0.5">यूनिट (Unit):</label>
                        <select
                          value={item.unit}
                          onChange={(e) => updateItemField(item.id, "unit", e.target.value)}
                          className="w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs font-medium text-white outline-none focus:border-purple-400 cursor-pointer"
                        >
                          {["pcs", "kg", "gm", "ltr", "plate", "packet", "box", "meter", "bag", "dozen"].map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[10px] text-slate-400 block mb-0.5">
                          {activeMode === "inventory" ? "बिक्री दर (Sale Price ₹):" : "दर (Rate ₹):"}
                        </label>
                        <input
                          type="number"
                          value={item.rate}
                          onChange={(e) => updateItemField(item.id, "rate", parseFloat(e.target.value) || 0)}
                          className="w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs font-bold text-white outline-none focus:border-purple-400 font-mono text-right"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-slate-400 block mb-0.5">
                          {activeMode === "inventory" ? "खरीद दर (Cost ₹):" : "कुल (Total ₹):"}
                        </label>
                        {activeMode === "inventory" ? (
                          <input
                            type="number"
                            value={item.costPrice}
                            onChange={(e) => updateItemField(item.id, "costPrice", parseFloat(e.target.value) || 0)}
                            className="w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs font-bold text-white outline-none focus:border-purple-400 font-mono text-right"
                            placeholder="0"
                          />
                        ) : (
                          <div className="px-2 py-1.5 bg-slate-800/60 border border-slate-700/60 rounded-lg text-xs font-black text-amber-400 font-mono text-right">
                            ₹{item.total}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ==================================================================== */}
        {/* 💳 ACTION & SUBMIT PANEL (Billing / Quotation / Inventory)           */}
        {/* ==================================================================== */}
        {isItemCartMode && parsedItems.length > 0 && (
          <div className="bg-slate-950 rounded-3xl border border-slate-800 p-4 space-y-3 mb-6">
            {activeMode === "billing" && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[10px] text-slate-400 font-bold block mb-1">
                      👤 ग्राहक का नाम:
                    </label>
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="ग्राहक का नाम..."
                      className="w-full p-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white font-bold outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 font-bold block mb-1">
                      📱 WhatsApp मोबाइल (पर्ची / OTP हेतु):
                    </label>
                    <input
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="10-अंकों का मोबाइल नंबर..."
                      className="w-full p-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white font-mono outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-slate-400 font-bold mb-1">भुगतान माध्यम (Payment Mode):</div>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: "CASH", label: "💵 नकद (Cash)" },
                      { id: "UPI", label: "📲 UPI / QR" },
                      { id: "UDHAR", label: "📒 उधारी 🛡️" }
                    ].map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPaymentMode(m.id)}
                        className={`py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                          paymentMode === m.id
                            ? m.id === "UDHAR"
                              ? "bg-rose-600 text-white border-rose-500 shadow-md font-black"
                              : "bg-emerald-600 text-white border-emerald-500 shadow-md font-black"
                            : "bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {paymentMode === "UDHAR" && (
                  <div className="p-3 bg-rose-950/40 border border-rose-500/40 rounded-2xl space-y-2.5 animate-in fade-in">
                    <div
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center justify-between gap-2 ${
                        grandTotal <= udharThreshold
                          ? "bg-amber-950/60 text-amber-300 border border-amber-600/40"
                          : "bg-emerald-950/60 text-emerald-300 border border-emerald-600/40"
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span>{grandTotal <= udharThreshold ? "⚡" : "🛡️"}</span>
                        <span>
                          {grandTotal <= udharThreshold
                            ? `छोटा बिल (₹${grandTotal} ≤ ₹${udharThreshold}) - ऑटो-अप्रूव्ड`
                            : `बड़ा बिल (₹${grandTotal} > ₹${udharThreshold}) - OTP सुरक्षा अनुशंसित`}
                        </span>
                      </div>
                      <span className="text-[10px] bg-black/40 px-2 py-0.5 rounded-md text-white font-mono font-normal">
                        सीमा: ₹{udharThreshold}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-3 p-2 bg-slate-900/90 rounded-xl border border-slate-700/70">
                      <div className="flex-1">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-rose-200">
                          <ShieldCheck size={15} className={isUdharProtected ? "text-emerald-400" : "text-slate-500"} />
                          <span>लीगल WhatsApp OTP सुरक्षा {isUdharProtected ? "(सक्रिय)" : "(बंद)"}</span>
                        </div>
                        <span className="text-[10px] text-slate-400 block mt-0.5">
                          {isUdharProtected ? "सामान देने से पहले WhatsApp OTP सत्यापन आवश्यक होगा" : "विश्वस्त ग्राहक: बिना OTP के त्वरित उधारी दर्ज करें"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsUdharProtected(!isUdharProtected)}
                        className={`w-11 h-6 rounded-full transition-colors p-0.5 flex items-center cursor-pointer shrink-0 ${
                          isUdharProtected ? "bg-emerald-500 justify-end" : "bg-slate-600 justify-start"
                        }`}
                      >
                        <span className="w-5 h-5 rounded-full bg-white shadow block" />
                      </button>
                    </div>

                    {isUdharProtected ? (
                      <>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-[10px] text-slate-300 block mb-0.5">📅 तय तारीख (Due Date):</label>
                            <input
                              type="date"
                              value={dueDate}
                              onChange={(e) => setDueDate(e.target.value)}
                              className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white outline-none focus:border-rose-400 font-medium"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-300 block mb-0.5">⚖️ विलंब ब्याज % (प्रति माह):</label>
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              max="30"
                              value={lateInterestPercent}
                              onChange={(e) => setLateInterestPercent(e.target.value)}
                              className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white outline-none focus:border-rose-400 font-medium"
                              placeholder="2"
                            />
                          </div>
                        </div>
                        <p className="text-[10px] text-slate-400">
                          📱 बिल बनते ही ग्राहक के WhatsApp पर कानूनी वचनपत्र और डिलीवरी OTP जाएगा। OTP लेकर ही डिलीवरी सत्यापित करें।
                        </p>
                      </>
                    ) : (
                      <div className="p-2 bg-slate-900/60 rounded-xl border border-slate-700/50 text-[10px] text-emerald-400 flex items-center gap-1.5 font-medium">
                        <span>✓</span>
                        <span>त्वरित क्रेडिट मोड सक्रिय - बिना OTP बिल तुरंत सुरक्षित रूप से जारी होगा।</span>
                      </div>
                    )}
                  </div>
                )}

                <div className="pt-2 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div>
                    <span className="text-xs text-slate-400 block">कुल देय राशि (Grand Total):</span>
                    <span className="text-2xl font-black text-amber-400 font-mono">₹{grandTotal}</span>
                  </div>

                  <button
                    type="button"
                    onClick={handleCreateVoiceBill}
                    disabled={submitting}
                    className={`w-full sm:w-auto px-8 py-3 rounded-2xl font-black text-sm shadow-xl transition flex items-center justify-center gap-2 cursor-pointer ${
                      paymentMode === "UDHAR"
                        ? "bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-700 hover:to-red-700 text-white shadow-rose-600/30"
                        : "bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-slate-950 shadow-emerald-500/20"
                    }`}
                  >
                    {submitting ? <RefreshCw size={18} className="animate-spin" /> : <CheckCircle size={18} />}
                    <span>
                      {submitting
                        ? "बिल तैयार हो रहा है..."
                        : paymentMode === "UDHAR"
                        ? "🛡️ उधारी बिल बनाएं व लीगल OTP भेजें"
                        : "⚡ बिल बनाएं व प्रिंट करें"}
                    </span>
                  </button>
                </div>
              </>
            )}

            {activeMode === "quotation" && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[10px] text-slate-400 font-bold block mb-1">
                      👤 पार्टी / ग्राहक का नाम:
                    </label>
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="ग्राहक का नाम..."
                      className="w-full p-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white font-bold outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 font-bold block mb-1">
                      📱 मोबाइल नंबर:
                    </label>
                    <input
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="10-अंकों का मोबाइल नंबर"
                      className="w-full p-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white font-mono outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 font-bold block mb-1">
                      ⏳ वैधता (दिनों में):
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={quotationValidDays}
                      onChange={(e) => setQuotationValidDays(e.target.value)}
                      className="w-full p-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white font-mono outline-none focus:border-amber-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] text-slate-400 font-bold block mb-1">
                    📍 पता / कोटेशन नोट्स (वैकल्पिक):
                  </label>
                  <input
                    type="text"
                    value={quotationNotes || customerAddress}
                    onChange={(e) => {
                      setQuotationNotes(e.target.value);
                      setCustomerAddress(e.target.value);
                    }}
                    placeholder="शर्तें, डिलीवरी पता या नोट..."
                    className="w-full p-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white outline-none focus:border-amber-500"
                  />
                </div>

                <div className="pt-2 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div>
                    <span className="text-xs text-slate-400 block">कोटेशन कुल राशि (Estimate Total):</span>
                    <span className="text-2xl font-black text-amber-400 font-mono">₹{grandTotal}</span>
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveVoiceQuotation}
                    disabled={submitting}
                    className="w-full sm:w-auto px-8 py-3 bg-gradient-to-r from-amber-400 to-orange-500 hover:from-amber-300 hover:to-orange-400 text-slate-950 font-black text-sm rounded-2xl shadow-xl transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {submitting ? <RefreshCw size={18} className="animate-spin" /> : <FileText size={18} />}
                    <span>{submitting ? "कोटेशन सेव हो रहा है..." : "📋 कोटेशन सेव करें"}</span>
                  </button>
                </div>
              </>
            )}

            {activeMode === "inventory" && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[10px] text-slate-400 font-bold block mb-1">
                      🏷️ डिफ़ॉल्ट श्रेणी (Default Category):
                    </label>
                    <input
                      type="text"
                      value={defaultCategory}
                      onChange={(e) => setDefaultCategory(e.target.value)}
                      placeholder="General / किराना / रेस्टोरेंट..."
                      className="w-full p-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white font-bold outline-none focus:border-purple-500"
                    />
                  </div>
                  <div className="flex flex-col justify-end">
                    <span className="text-[10px] text-slate-400 font-bold">
                      📦 जुड़ने वाले कुल सामान:
                    </span>
                    <span className="text-lg font-black text-purple-300 font-mono">
                      {parsedItems.length} उत्पाद ({totalStockToAdd} कुल मात्रा)
                    </span>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-800 flex justify-end">
                  <button
                    type="button"
                    onClick={handleSaveVoiceInventory}
                    disabled={submitting}
                    className="w-full sm:w-auto px-8 py-3 bg-gradient-to-r from-purple-500 to-indigo-600 hover:from-purple-600 hover:to-indigo-700 text-white font-black text-sm rounded-2xl shadow-xl transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {submitting ? <RefreshCw size={18} className="animate-spin" /> : <PackagePlus size={18} />}
                    <span>{submitting ? "इन्वेंटरी में जुड़ रहा है..." : "📦 सभी सामान इन्वेंटरी में जोड़ें"}</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* 🛡️ LEGAL UDHAR OTP MODAL */}
      <UdharOtpVerificationModal
        isOpen={showUdharModal}
        onClose={() => setShowUdharModal(false)}
        billData={activeUdharBill}
        onVerified={(verified) => {
          alert(`🎉 [बिल #${verified.billNumber}] डिलीवरी OTP सफलतापूर्वक सत्यापित हो गया! सामान हैंडओवर करें।`);
          setShowUdharModal(false);
        }}
      />
    </div>
  );
}

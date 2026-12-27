import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  X,
  Plus,
  Search,
  Phone,
  MapPin,
  Calendar,
  Clock,
  Bot,
  FileText,
  Edit,
  Trash2,
  CheckCircle,
  ArrowLeft,
  RefreshCw,
  Share2,
  UserCheck,
  Sparkles,
  ArrowRightLeft,
  Camera,
  Upload,
} from "lucide-react";
import api from "../../services/api";
import { storageManager } from "../../services/storageManager";
import { syncQueue } from "@repo/shared";
import { compressImageFile, savePhotosToIndexedDB } from "../../utils/photoStorage";

const STATUS_META = {
  new: { label: "🆕 नया कॉल / डिमांड", cls: "bg-blue-50 text-blue-700 border-blue-200" },
  contacted: { label: "📞 बात हुई / पेंडिंग", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  qualified: { label: "🔥 पक्का इंटरेस्ट", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  converted: { label: "✅ ऑर्डर / ग्राहक बना", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  unqualified: { label: "❌ रद्द / बंद", cls: "bg-slate-100 text-slate-500 border-slate-200" },
};

const SLOT_OPTIONS = [
  { id: "evening", label: "🌇 कल शाम (Evening)" },
  { id: "morning", label: "🌅 सुबह (Morning)" },
  { id: "afternoon", label: "☀️ दोपहर" },
  { id: "anytime", label: "🕒 कभी भी" },
];

const formatDisplayDate = (val) => {
  if (!val) return "";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

const toDateInput = (val, fallbackToday = false) => {
  if (!val) return fallbackToday ? new Date().toISOString().split("T")[0] : "";
  const s = String(val);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return fallbackToday ? new Date().toISOString().split("T")[0] : "";
  return d.toISOString().split("T")[0];
};

const cleanDigits = (phone) => {
  let d = String(phone || "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d;
};

export default function MobileCrmLeadsModal({
  isOpen,
  onClose,
  parties = [],
  quotations = [],
  currentCompany,
  onSwitchToQuotation,
  onCreateQuotationFromLead,
}) {
  if (!isOpen) return null;

  const companyId = useMemo(
    () =>
      String(
        currentCompany?._id ||
          currentCompany?.id ||
          (typeof localStorage !== "undefined" && (localStorage.getItem("companyId") || localStorage.getItem("selectedCompany"))) ||
          "default"
      ).trim(),
    [currentCompany]
  );

  const [viewMode, setViewMode] = useState("list"); // 'list' | 'form'
  const [leads, setLeads] = useState(() => storageManager.getLeads(companyId));
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterTab, setFilterTab] = useState("all"); // 'all' | 'ai_queue' | 'followup_due' | 'converted'

  // Form State
  const [editingLeadId, setEditingLeadId] = useState(null);
  const [customerMode, setCustomerMode] = useState("new"); // 'new' | 'existing'
  const [selectedPartyId, setSelectedPartyId] = useState("");
  const [name, setName] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [city, setCity] = useState("");
  const [demandDetails, setDemandDetails] = useState("");
  const [quotationId, setQuotationId] = useState("");
  const [quotationNumber, setQuotationNumber] = useState("");
  const [source, setSource] = useState("Phone Call");
  const [status, setStatus] = useState("new");
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [expectedDate, setExpectedDate] = useState("");
  const [followUpDate, setFollowUpDate] = useState("");
  const [aiCallingEnabled, setAiCallingEnabled] = useState(true);
  const [aiPreferredSlot, setAiPreferredSlot] = useState("evening");
  const [imageUrls, setImageUrls] = useState([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState(null);

  const localQuotations = useMemo(() => {
    if (Array.isArray(quotations) && quotations.length > 0) return quotations;
    return storageManager.getQuotations(companyId) || [];
  }, [quotations, companyId]);

  const fetchLeads = useCallback(async () => {
    const cached = storageManager.getLeads(companyId);
    if (cached.length > 0) setLeads(cached);
    setLoading(cached.length === 0);
    try {
      const res = await api.get("/api/leads");
      const raw = res?.data?.data || res?.data || res?.leads || [];
      if (Array.isArray(raw) && !res?._isOfflineCached) {
        const merged = storageManager.mergeLeads(companyId, raw);
        setLeads(merged);
      }
    } catch (e) {
      // Offline: stay seamlessly on local cache
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    fetchLeads();
  }, [fetchLeads]);

  const resetForm = () => {
    setEditingLeadId(null);
    setCustomerMode("new");
    setSelectedPartyId("");
    setName("");
    setMobileNumber("");
    setCity("");
    setDemandDetails("");
    setQuotationId("");
    setQuotationNumber("");
    setSource("Phone Call");
    setStatus("new");
    setEntryDate(new Date().toISOString().split("T")[0]);
    setExpectedDate("");
    setFollowUpDate("");
    setAiCallingEnabled(true);
    setAiPreferredSlot("evening");
    setImageUrls([]);
  };

  const handleLeadPhotoSelect = async (filesInput) => {
    const files = Array.from(filesInput || []).slice(0, 4);
    if (files.length === 0) return;
    setUploadingPhoto(true);
    try {
      for (const f of files) {
        const comp = await compressImageFile(f, 1200, 0.78, true);
        if (!comp) continue;
        let url = comp;
        try {
          const up = await api.post("/api/upload/bill-image", {
            fileData: comp,
            fileName: f.name || "crm_paper.jpg",
            targetType: "lead",
          });
          if (up?.url || up?.data?.url) url = up?.url || up?.data?.url;
        } catch (err) {}
        setImageUrls((prev) => Array.from(new Set([...(prev || []), url])).slice(0, 6));
      }
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleOpenCreate = () => {
    resetForm();
    setViewMode("form");
  };

  const handleOpenEdit = (lead) => {
    setEditingLeadId(lead._id || lead.id);
    const hasParty = Boolean(lead.partyId?._id || lead.partyId);
    setCustomerMode(hasParty ? "existing" : "new");
    setSelectedPartyId(lead.partyId?._id || lead.partyId || "");
    setName(lead.name || "");
    setMobileNumber(lead.mobileNumber || "");
    setCity(lead.city || "");
    setDemandDetails(lead.demandDetails || lead.notes || "");
    const qId = lead.quotationId?._id || lead.quotationId || "";
    setQuotationId(qId);
    setQuotationNumber(lead.quotationNumber || lead.quotationId?.quotationNumber || "");
    setSource(lead.source || "Phone Call");
    setStatus(lead.status || "new");
    setEntryDate(toDateInput(lead.entryDate || lead.createdAt, true));
    setExpectedDate(toDateInput(lead.expectedDate, false));
    setFollowUpDate(toDateInput(lead.followUpDate, false));
    setAiCallingEnabled(lead.aiCallingEnabled !== false);
    setAiPreferredSlot(lead.aiPreferredSlot || "evening");
    setImageUrls(Array.isArray(lead.imageUrls) ? lead.imageUrls.filter(Boolean) : []);
    setViewMode("form");
  };

  const handlePartySelect = (pId) => {
    setSelectedPartyId(pId);
    if (!pId) return;
    const p = parties.find((x) => String(x._id || x.id) === String(pId));
    if (p) {
      setName(p.name || "");
      setMobileNumber(p.mobileNumber || p.phone || "");
      setCity(p.city || p.village || (p.address && p.address !== "Local" ? p.address : "") || "");
    }
  };

  const handleQuotationPick = (qId) => {
    setQuotationId(qId);
    const q = localQuotations.find((x) => String(x._id || x.id) === String(qId));
    if (q) {
      setQuotationNumber(q.quotationNumber || "");
      if (!name.trim()) setName(q.customerName || q.partyId?.name || "");
      if (!mobileNumber.trim()) setMobileNumber(q.customerPhone || q.partyId?.mobileNumber || "");
      if (!city.trim()) setCity(q.customerAddress || q.partyId?.city || "");
      if (!expectedDate && q.expectedPurchaseDate) setExpectedDate(toDateInput(q.expectedPurchaseDate, false));
      if (!followUpDate && q.followUpDate) setFollowUpDate(toDateInput(q.followUpDate, false));
      if (!demandDetails.trim() && Array.isArray(q.items) && q.items.length > 0) {
        const itemSummary = q.items.map((it) => `${it.name || it.itemName} (${it.quantity || 1} ${it.unit || "Pcs"})`).join(", ");
        setDemandDetails(`कोटेशन #${q.quotationNumber || ""}: ${itemSummary}`);
      }
    } else {
      setQuotationNumber("");
    }
  };

  const handleSaveLead = async (e) => {
    if (e) e.preventDefault();
    if (!name.trim()) {
      alert("कृपया ग्राहक का नाम दर्ज करें!");
      return;
    }

    setSaving(true);
    try {
      const tempId = editingLeadId || `lead_local_${Date.now()}`;
      const cleanPhone = mobileNumber.trim();
      const payload = {
        partyId: customerMode === "existing" && selectedPartyId ? selectedPartyId : undefined,
        name: name.trim(),
        mobileNumber: cleanPhone,
        city: city.trim(),
        demandDetails: demandDetails.trim(),
        notes: demandDetails.trim(),
        quotationId: quotationId && !String(quotationId).startsWith("quo_local_") && !String(quotationId).startsWith("offline_") ? quotationId : undefined,
        quotationNumber: quotationNumber.trim(),
        source: source || "Phone Call",
        status: status || "new",
        entryDate: entryDate || new Date().toISOString().split("T")[0],
        expectedDate: expectedDate || null,
        followUpDate: followUpDate || null,
        aiCallingEnabled: Boolean(aiCallingEnabled),
        aiPreferredSlot: aiPreferredSlot || "evening",
        imageUrls: Array.isArray(imageUrls) ? imageUrls.filter(Boolean).slice(0, 6) : [],
      };

      const isLocalOnlyId = Boolean(editingLeadId && String(editingLeadId).startsWith("lead_local_"));
      let savedRecord = null;
      let syncedOnline = false;

      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        try {
          if (editingLeadId && !isLocalOnlyId) {
            const res = await api.put(`/api/leads/${editingLeadId}`, payload);
            if (res?.data?.success || res?.data?._id) {
              savedRecord = res?.data?.data || res?.data;
              syncedOnline = true;
            }
          } else {
            const res = await api.post("/api/leads", payload);
            if (res?.data?.success || res?.data?._id) {
              savedRecord = res?.data?.data || res?.data;
              syncedOnline = true;
            }
          }
        } catch (err) {
          syncedOnline = false;
        }
      }

      if (!savedRecord) {
        savedRecord = {
          _id: tempId,
          ...payload,
          aiCallStatus: aiCallingEnabled ? "PENDING" : "PAUSED",
          createdAt: new Date().toISOString(),
          _offline: true,
        };
        try {
          await syncQueue.addToQueue({
            entity: "lead",
            entityId: tempId,
            method: editingLeadId && !isLocalOnlyId ? "PUT" : "POST",
            url: editingLeadId && !isLocalOnlyId ? `/api/leads/${editingLeadId}` : "/api/leads",
            data: payload,
            payload,
          });
        } catch (qErr) {}
      }

      const existingList = storageManager.getLeads(companyId);
      let nextList;
      if (editingLeadId) {
        nextList = existingList.map((l) => ((l._id || l.id) === editingLeadId ? savedRecord : l));
        if (!existingList.some((l) => (l._id || l.id) === editingLeadId)) {
          nextList = [savedRecord, ...existingList];
        }
      } else {
        nextList = [savedRecord, ...existingList.filter((l) => (l._id || l.id) !== savedRecord._id)];
      }
      storageManager.saveLeads(companyId, nextList);
      setLeads(nextList);
      if (payload.imageUrls?.length > 0 && savedRecord?._id) {
        savePhotosToIndexedDB(savedRecord._id, payload.imageUrls).catch(() => {});
      }

      resetForm();
      setViewMode("list");
      const hasPhone = cleanDigits(cleanPhone).length >= 10;
      const aiMsg = aiCallingEnabled && hasPhone
        ? (followUpDate
            ? `🤖 DealCloseAI को फ़ॉलो-अप (${formatDisplayDate(followUpDate)}) कतार में भेज दिया गया!`
            : `🤖 फ़ॉलो-अप डेट खाली है — DealCloseAI कल / कल शाम को ग्राहक से स्वतः फ़ॉलो-अप कॉल ले लेगा!`)
        : `✅ ग्राहक डिमांड सेव हो गई${syncedOnline ? "" : " (ऑफ़लाइन — नेटवर्क आते ही सिंक होगी)"}!`;
      alert(aiMsg);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAiCalling = async (lead) => {
    const lId = lead._id || lead.id;
    const nextEnabled = !(lead.aiCallingEnabled !== false);
    const updated = {
      ...lead,
      aiCallingEnabled: nextEnabled,
      aiCallStatus: nextEnabled ? "SCHEDULED" : "PAUSED",
    };

    const nextList = leads.map((item) => ((item._id || item.id) === lId ? updated : item));
    storageManager.saveLeads(companyId, nextList);
    setLeads(nextList);

    if (!String(lId).startsWith("lead_local_")) {
      try {
        await api.put(`/api/leads/${lId}`, {
          aiCallingEnabled: nextEnabled,
          aiCallStatus: nextEnabled ? "SCHEDULED" : "PAUSED",
        });
      } catch (e) {
        try {
          await syncQueue.addToQueue({
            entity: "lead",
            entityId: lId,
            method: "PUT",
            url: `/api/leads/${lId}`,
            data: { aiCallingEnabled: nextEnabled, aiCallStatus: nextEnabled ? "SCHEDULED" : "PAUSED" },
          });
        } catch (qErr) {}
      }
    }
  };

  const handleDeleteLead = async (lead) => {
    const lId = lead._id || lead.id;
    if (!lId) return;
    if (!window.confirm(`क्या आप वाकई "${lead.name}" की CRM डिमांड हटाना चाहते हैं?`)) return;

    const nextList = leads.filter((item) => (item._id || item.id) !== lId);
    storageManager.saveLeads(companyId, nextList);
    setLeads(nextList);

    try {
      const delIds = JSON.parse(localStorage.getItem("vb_deleted_entry_ids") || "[]");
      if (!delIds.includes(lId)) {
        localStorage.setItem("vb_deleted_entry_ids", JSON.stringify([...delIds, lId]));
      }
    } catch (e) {}

    if (!String(lId).startsWith("lead_local_")) {
      try {
        await api.delete(`/api/leads/${lId}`);
      } catch (e) {
        try {
          await syncQueue.addToQueue({
            entity: "lead",
            entityId: lId,
            method: "DELETE",
            url: `/api/leads/${lId}`,
          });
        } catch (qErr) {}
      }
    } else {
      try {
        await syncQueue.addToQueue({ entity: "lead", entityId: lId, method: "DELETE" });
      } catch (e) {}
    }
  };

  const handleShareWhatsApp = (lead) => {
    let rawPhone = String(lead.mobileNumber || "").trim();
    if (cleanDigits(rawPhone).length < 10) {
      const entered = window.prompt("ग्राहक का 10-अंकीय WhatsApp नंबर डालें:", rawPhone);
      if (!entered) return;
      rawPhone = entered.trim();
    }
    const shopName = currentCompany?.businessName || currentCompany?.name || "हमारी दुकान";
    const msg =
      `नमस्ते *${lead.name}* जी!\n` +
      `*${shopName}* की तरफ से धन्यवाद।\n` +
      `आपकी डिमांड: *${lead.demandDetails || lead.notes || "सामान पूछताछ"}*\n` +
      `${lead.expectedDate ? `📅 संभावित ज़रूरत: ${formatDisplayDate(lead.expectedDate)}\n` : ""}` +
      `कृपया बताएं कब तक सामान पैक करके भिजवाना है या रेट/कोटेशन भेजें?`;
    const waUrl = `https://wa.me/91${cleanDigits(rawPhone)}?text=${encodeURIComponent(msg)}`;
    window.open(waUrl, "_blank");
  };

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const todayIso = new Date().toISOString().split("T")[0];
    return (leads || []).filter((lead) => {
      if (!lead || lead.isDeleted) return false;
      const st = String(lead.status || "new").toLowerCase();
      const hasPhone = cleanDigits(lead.mobileNumber).length >= 10;
      const isAiActive = lead.aiCallingEnabled !== false && hasPhone && st !== "converted" && st !== "unqualified";
      const fIso = lead.followUpDate ? toDateInput(lead.followUpDate, false) : "";

      if (filterTab === "ai_queue" && !isAiActive) return false;
      if (filterTab === "followup_due" && (st === "converted" || st === "unqualified" || (fIso && fIso > todayIso))) return false;
      if (filterTab === "converted" && st !== "converted") return false;

      if (!q) return true;
      const hay = `${lead.name || ""} ${lead.mobileNumber || ""} ${lead.city || ""} ${lead.demandDetails || ""} ${lead.notes || ""} ${lead.quotationNumber || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [leads, searchQuery, filterTab]);

  const aiQueueCount = useMemo(
    () =>
      (leads || []).filter(
        (l) =>
          l &&
          !l.isDeleted &&
          l.aiCallingEnabled !== false &&
          cleanDigits(l.mobileNumber).length >= 10 &&
          l.status !== "converted" &&
          l.status !== "unqualified"
      ).length,
    [leads]
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex flex-col justify-end sm:justify-center items-center safe-top animate-in fade-in duration-200">
      <div className="bg-white w-full max-w-lg h-[94vh] sm:h-[90vh] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-slate-200">
        {/* TOP HEADER WITH 1-TAP SWITCH TO QUOTATION */}
        <div className="bg-gradient-to-r from-violet-700 via-purple-700 to-indigo-900 text-white px-4 py-3.5 flex items-center justify-between shadow-md shrink-0 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {viewMode === "form" ? (
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className="p-1.5 -ml-1 rounded-xl bg-white/15 active:bg-white/25 text-white transition"
              >
                <ArrowLeft size={18} />
              </button>
            ) : (
              <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center font-bold text-amber-300 shrink-0">
                📞
              </div>
            )}
            <div className="min-w-0">
              <h2 className="text-sm font-black tracking-wide truncate">
                {viewMode === "form" ? (editingLeadId ? "CRM डिमांड एडिट करें" : "नई कॉल / ग्राहक डिमांड") : "CRM डिमांड व AI कॉलिंग"}
              </h2>
              <p className="text-[10px] text-purple-200 truncate">
                {viewMode === "form"
                  ? "DealCloseAI स्वतः अगले दिन फ़ॉलो-अप करेगा"
                  : `${leads.length} रिकॉर्ड • 🤖 ${aiQueueCount} AI कॉल कतार में`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {typeof onSwitchToQuotation === "function" && (
              <button
                type="button"
                onClick={() => onSwitchToQuotation()}
                className="px-2.5 py-1.5 bg-white/15 hover:bg-white/25 text-white font-black text-[11px] rounded-xl border border-white/25 transition active:scale-95 flex items-center gap-1"
                title="कोटेशन हब में स्विच करें"
              >
                <ArrowRightLeft size={12} /> 📝 कोटेशन
              </button>
            )}
            {viewMode === "list" && (
              <button
                type="button"
                onClick={handleOpenCreate}
                className="px-2.5 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs rounded-xl shadow-xs transition active:scale-95 flex items-center gap-1"
              >
                <Plus size={14} /> + नई कॉल
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* LIST VIEW */}
        {viewMode === "list" && (
          <div className="flex-1 flex flex-col overflow-hidden bg-slate-50">
            {/* Search & Tabs */}
            <div className="p-3 bg-white border-b border-slate-200 shrink-0 space-y-2">
              <div className="flex gap-2 items-center">
                <div className="relative flex-1">
                  <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ग्राहक नाम, शहर, फोन या डिमांड (जैसे 'Paint')..."
                    className="w-full pl-9 pr-3 py-2 bg-slate-100 rounded-xl text-xs text-slate-900 font-semibold outline-none focus:ring-2 focus:ring-purple-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={fetchLeads}
                  className="p-2 rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200"
                  title="सिंक / रिफ्रेश करें"
                >
                  <RefreshCw size={14} className={loading ? "animate-spin text-purple-600" : ""} />
                </button>
              </div>

              <div className="flex gap-1.5 overflow-x-auto text-[11px] font-bold no-scrollbar">
                {[
                  { id: "all", label: `सभी (${leads.length})` },
                  { id: "ai_queue", label: `🤖 AI कॉल कतार (${aiQueueCount})` },
                  { id: "followup_due", label: "⏰ आज / खाली फ़ॉलो-अप" },
                  { id: "converted", label: "✅ ग्राहक बना" },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setFilterTab(t.id)}
                    className={`px-3 py-1 rounded-xl whitespace-nowrap transition ${
                      filterTab === t.id ? "bg-purple-700 text-white shadow-xs" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* DealCloseAI Info Banner */}
            <div className="px-3 pt-2.5 shrink-0">
              <div className="bg-gradient-to-r from-indigo-50 via-purple-50 to-fuchsia-50 border border-purple-200 rounded-2xl p-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-purple-700 text-white flex items-center justify-center shrink-0">
                    <Bot size={16} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-black text-purple-950 truncate">DealCloseAI ऑटो फ़ॉलो-अप सिंक चालू है</p>
                    <p className="text-[10px] text-purple-800 leading-tight">
                      फ़ॉलो-अप डेट खाली छोड़ने पर भी लीड कल / कल शाम AI कॉल एजेंट को चली जाती है।
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleOpenCreate}
                  className="px-2.5 py-1.5 bg-purple-700 text-white text-[11px] font-black rounded-xl shrink-0 active:scale-95"
                >
                  + जोड़ें
                </button>
              </div>
            </div>

            {/* Cards List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              {loading && filteredLeads.length === 0 ? (
                <div className="py-12 text-center text-slate-400">
                  <RefreshCw size={22} className="animate-spin mx-auto mb-2 text-purple-600" />
                  <p className="text-xs font-medium">CRM डिमांड लोड हो रही हैं...</p>
                </div>
              ) : filteredLeads.length === 0 ? (
                <div className="bg-white rounded-2xl p-7 text-center border border-slate-200 space-y-2">
                  <div className="w-12 h-12 rounded-full bg-purple-50 text-purple-700 flex items-center justify-center mx-auto">
                    <Phone size={22} />
                  </div>
                  <h4 className="text-sm font-black text-slate-800">कोई ग्राहक डिमांड / कॉल रिकॉर्ड नहीं है</h4>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto">
                    जब भी किसी ग्राहक का कॉल आए (जैसे पेंट, पाइप या किसी सामान की पूछताछ), यहाँ सेव करें — DealCloseAI खुद फ़ॉलो-अप कर लेगा।
                  </p>
                  <button
                    type="button"
                    onClick={handleOpenCreate}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-700 text-white text-xs font-black shadow-xs"
                  >
                    <Plus size={15} /> + पहली कॉल / डिमांड जोड़ें
                  </button>
                </div>
              ) : (
                filteredLeads.map((lead) => {
                  const lId = lead._id || lead.id;
                  const st = STATUS_META[String(lead.status || "new").toLowerCase()] || STATUS_META.new;
                  const hasPhone = cleanDigits(lead.mobileNumber).length >= 10;
                  const aiOn = lead.aiCallingEnabled !== false;
                  const addedText = formatDisplayDate(lead.entryDate || lead.createdAt) || "आज";
                  const neededText = formatDisplayDate(lead.expectedDate);
                  const followText = formatDisplayDate(lead.followUpDate);

                  return (
                    <div
                      key={lId}
                      className="bg-white rounded-2xl p-3 border border-slate-200 shadow-xs space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h4 className="text-xs font-black text-slate-900">👤 {lead.name}</h4>
                            {lead.city && (
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold flex items-center gap-0.5">
                                <MapPin size={10} /> {lead.city}
                              </span>
                            )}
                            {lead._offline && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-bold">
                                ऑफ़लाइन सिंक बाकी
                              </span>
                            )}
                          </div>
                          {lead.mobileNumber && (
                            <a
                              href={`tel:${lead.mobileNumber}`}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 mt-0.5"
                            >
                              <Phone size={11} /> {lead.mobileNumber}
                            </a>
                          )}
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border shrink-0 ${st.cls}`}>
                          {st.label}
                        </span>
                      </div>

                      {/* Demand Details / Linked Quotation / Attached Paper Photos */}
                      {(lead.demandDetails || lead.notes || lead.quotationNumber || (Array.isArray(lead.imageUrls) && lead.imageUrls.length > 0)) && (
                        <div className="bg-slate-50 border border-slate-100 rounded-xl p-2 text-xs text-slate-700 space-y-1.5">
                          {lead.quotationNumber && (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 text-[10px] font-black">
                              <FileText size={10} /> कोटेशन #{lead.quotationNumber}
                            </div>
                          )}
                          {(lead.demandDetails || lead.notes) && (
                            <p className="text-[11px] font-medium whitespace-pre-wrap leading-relaxed text-slate-800">
                              💬 {lead.demandDetails || lead.notes}
                            </p>
                          )}
                          {Array.isArray(lead.imageUrls) && lead.imageUrls.length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                              {lead.imageUrls.map((imgUrl, idx) => (
                                <img
                                  key={idx}
                                  src={imgUrl}
                                  alt={`कागज़ ${idx + 1}`}
                                  onClick={() => setPreviewPhotoUrl(imgUrl)}
                                  className="w-11 h-11 rounded-lg object-cover border border-purple-200 cursor-pointer hover:opacity-90"
                                />
                              ))}
                              <span className="text-[10px] font-bold text-purple-700">📸 {lead.imageUrls.length} कागज़ फोटो</span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Flexible Dates Strip */}
                      <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                        <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600">
                          📅 जोड़ा: {addedText}
                        </span>
                        {neededText && (
                          <span className="px-2 py-0.5 rounded-lg bg-blue-50 text-blue-800 border border-blue-200">
                            📦 चाहिए: {neededText}
                          </span>
                        )}
                        {followText ? (
                          <span className="px-2 py-0.5 rounded-lg bg-amber-50 text-amber-900 border border-amber-200">
                            ⏰ फ़ॉलो-अप: {followText}
                          </span>
                        ) : aiOn && hasPhone ? (
                          <span className="px-2 py-0.5 rounded-lg bg-purple-50 text-purple-800 border border-purple-200">
                            🤖 AI कॉल: कल/शाम स्वतः कतार में
                          </span>
                        ) : null}
                      </div>

                      {/* Bottom Actions */}
                      <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-1.5 flex-wrap">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleToggleAiCalling(lead)}
                            className={`px-2 py-1 rounded-xl text-[10px] font-black border flex items-center gap-1 transition ${
                              aiOn
                                ? "bg-purple-700 text-white border-purple-700"
                                : "bg-slate-100 text-slate-500 border-slate-200"
                            }`}
                            title="DealCloseAI Calling एजेंट ऑन/ऑफ करें"
                          >
                            <Bot size={12} /> {aiOn ? "AI कॉल ON" : "AI कॉल OFF"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleShareWhatsApp(lead)}
                            className="px-2 py-1 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold flex items-center gap-1"
                          >
                            <Share2 size={11} /> WA
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          {typeof onCreateQuotationFromLead === "function" && (
                            <button
                              type="button"
                              onClick={() => onCreateQuotationFromLead(lead)}
                              className="px-2.5 py-1 rounded-xl bg-blue-600 text-white text-[10px] font-black flex items-center gap-1 shadow-xs"
                            >
                              <FileText size={11} /> कोटेशन बनाएं
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(lead)}
                            className="p-1.5 border border-slate-200 text-slate-600 rounded-xl hover:bg-slate-50"
                            title="एडिट करें"
                          >
                            <Edit size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteLead(lead)}
                            className="p-1.5 border border-rose-200 bg-rose-50 text-rose-600 rounded-xl hover:bg-rose-100"
                            title="हटाएं"
                          >
                            <Trash2 size={13} />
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

        {/* CREATE / EDIT FORM VIEW */}
        {viewMode === "form" && (
          <form onSubmit={handleSaveLead} className="flex-1 flex flex-col overflow-hidden bg-slate-50">
            <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
              {/* Customer Section */}
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2.5 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <h3 className="text-xs font-black text-slate-800">👤 ग्राहक विवरण (लचीली एंट्री)</h3>
                  <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200 text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => setCustomerMode("new")}
                      className={`px-2 py-1 rounded-md transition ${
                        customerMode === "new" ? "bg-white text-purple-700 shadow-xs" : "text-slate-600"
                      }`}
                    >
                      ✍️ नया ग्राहक
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomerMode("existing")}
                      className={`px-2 py-1 rounded-md transition ${
                        customerMode === "existing" ? "bg-white text-purple-700 shadow-xs" : "text-slate-600"
                      }`}
                    >
                      मौजूदा पार्टी
                    </button>
                  </div>
                </div>

                {customerMode === "existing" && (
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-1">पार्टी चुनें (Optional)</label>
                    <select
                      value={selectedPartyId}
                      onChange={(e) => handlePartySelect(e.target.value)}
                      className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none"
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

                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">ग्राहक का नाम *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="जैसे: रमेश वर्मा (पेंट ग्राहक)..."
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-black text-slate-900 outline-none focus:ring-2 focus:ring-purple-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">मोबाइल नंबर (Optional)</label>
                    <input
                      type="tel"
                      value={mobileNumber}
                      onChange={(e) => setMobileNumber(e.target.value)}
                      placeholder="10-अंकीय नंबर (AI कॉल हेतु)"
                      className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-purple-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">शहर / गाँव (Optional)</label>
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="जैसे: रायपुर / बिलासपुर"
                      className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-purple-500"
                    />
                  </div>
                </div>
              </div>

              {/* Demand Details & Optional Quotation Link */}
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2.5 shadow-xs">
                <h3 className="text-xs font-black text-slate-800 border-b border-slate-100 pb-1.5">
                  💬 ग्राहक की डिमांड / चर्चा का विवरण
                </h3>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                    ग्राहक क्या माँग रहा है या कॉल पर क्या बात हुई?
                  </label>
                  <textarea
                    rows={3}
                    value={demandDetails}
                    onChange={(e) => setDemandDetails(e.target.value)}
                    placeholder="उदाहरण: आज कॉल पर Asian Paint 20L बाल्टी, Wall Putty व Primer का रेट पूछा है। कल कन्फर्म करेंगे..."
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 outline-none focus:ring-2 focus:ring-purple-500"
                  />
                </div>

                {/* 📄 Paper Note / Sketch Image Attachment for CRM */}
                <div className="p-2.5 bg-purple-50/50 border border-purple-200 rounded-xl space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black text-purple-950">
                      📄 कागज़ / पर्ची फोटो सेव करें ({imageUrls.length}/6)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <label className="px-2 py-1 bg-purple-700 text-white rounded-lg text-[10px] font-black cursor-pointer flex items-center gap-1">
                        <Camera size={11} /> कैमरा
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="hidden"
                          onChange={(e) => {
                            handleLeadPhotoSelect(e.target.files);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      <label className="px-2 py-1 bg-white border border-purple-300 text-purple-800 rounded-lg text-[10px] font-black cursor-pointer flex items-center gap-1">
                        <Upload size={11} /> गैलरी
                        <input
                          type="file"
                          multiple
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            handleLeadPhotoSelect(e.target.files);
                            e.target.value = "";
                          }}
                        />
                      </label>
                    </div>
                  </div>
                  {uploadingPhoto && <p className="text-[10px] font-bold text-purple-700">फोटो कॉम्प्रेस/अपलोड हो रही है...</p>}
                  {imageUrls.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {imageUrls.map((imgUrl, idx) => (
                        <div key={idx} className="relative">
                          <img
                            src={imgUrl}
                            alt={`Lead Note ${idx + 1}`}
                            onClick={() => setPreviewPhotoUrl(imgUrl)}
                            className="w-14 h-14 rounded-lg object-cover border border-purple-300 cursor-pointer"
                          />
                          <button
                            type="button"
                            onClick={() => setImageUrls((prev) => prev.filter((_, i) => i !== idx))}
                            className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-rose-600 text-white text-[9px] font-black flex items-center justify-center"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {localQuotations.length > 0 && (
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                      यदि कोई कोटेशन बनाया हो तो जोड़ें (Optional)
                    </label>
                    <select
                      value={quotationId}
                      onChange={(e) => handleQuotationPick(e.target.value)}
                      className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none"
                    >
                      <option value="">-- बिना कोटेशन (सिर्फ डिमांड सेव करें) --</option>
                      {localQuotations.slice(0, 60).map((q) => (
                        <option key={q._id || q.id} value={q._id || q.id}>
                          #{q.quotationNumber || "QUO"} — {q.customerName || "ग्राहक"} (₹{Number(q.totalAmount || 0).toLocaleString("en-IN")})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">स्रोत (Source)</label>
                    <select
                      value={source}
                      onChange={(e) => setSource(e.target.value)}
                      className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none"
                    >
                      <option value="Phone Call">📞 फ़ोन कॉल</option>
                      <option value="Walk-in">🏪 दुकान विज़िट</option>
                      <option value="WhatsApp">💬 WhatsApp</option>
                      <option value="Quotation">📝 कोटेशन</option>
                      <option value="Referral">👥 रेफ़रल / मिस्त्री</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">स्थिति (Status)</label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value)}
                      className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none"
                    >
                      <option value="new">🆕 नया कॉल / डिमांड</option>
                      <option value="contacted">📞 बात हुई / पेंडिंग</option>
                      <option value="qualified">🔥 पक्का इंटरेस्ट</option>
                      <option value="converted">✅ ऑर्डर / ग्राहक बना</option>
                      <option value="unqualified">❌ रद्द / बंद</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Flexible Dates + DealCloseAI Calling Switch */}
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2.5 shadow-xs">
                <h3 className="text-xs font-black text-slate-800 border-b border-slate-100 pb-1.5">
                  📅 तारीखें व DealCloseAI कॉलिंग स्विच
                </h3>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">कब Add किया</label>
                    <input
                      type="date"
                      value={entryDate}
                      onChange={(e) => setEntryDate(e.target.value)}
                      className="w-full p-1.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-bold text-slate-900 outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-blue-900 block mb-0.5">कब तक चाहिए</label>
                    <input
                      type="date"
                      value={expectedDate}
                      onChange={(e) => setExpectedDate(e.target.value)}
                      className="w-full p-1.5 bg-blue-50/40 border border-blue-200 rounded-xl text-[11px] font-bold text-slate-900 outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-amber-900 block mb-0.5">फ़ॉलो-अप डेट</label>
                    <input
                      type="date"
                      value={followUpDate}
                      onChange={(e) => setFollowUpDate(e.target.value)}
                      className="w-full p-1.5 bg-amber-50/50 border border-amber-200 rounded-xl text-[11px] font-bold text-slate-900 outline-none"
                    />
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-gradient-to-r from-purple-50 to-indigo-50 border border-purple-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-black text-purple-950 flex items-center gap-1">
                        <Bot size={14} className="text-purple-700" /> DealCloseAI Calling Agent में भेजें
                      </p>
                      <p className="text-[10px] text-purple-800 leading-snug">
                        {followUpDate
                          ? `AI एजेंट ${formatDisplayDate(followUpDate)} को इस ग्राहक से फ़ॉलो-अप लेगा।`
                          : "फ़ॉलो-अप डेट खाली है — AI एजेंट कल / कल शाम को ग्राहक को ऑटो कॉल कर लेगा!"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAiCallingEnabled((v) => !v)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-black transition shrink-0 ${
                        aiCallingEnabled
                          ? "bg-purple-700 text-white shadow-xs"
                          : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {aiCallingEnabled ? "ON ✓" : "OFF"}
                    </button>
                  </div>

                  {aiCallingEnabled && (
                    <div>
                      <label className="text-[10px] font-bold text-purple-900 block mb-1">पसंदीदा AI कॉल समय (Flexible Slot):</label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {SLOT_OPTIONS.map((slot) => (
                          <button
                            key={slot.id}
                            type="button"
                            onClick={() => setAiPreferredSlot(slot.id)}
                            className={`px-2 py-1 rounded-lg text-[10px] font-bold border text-left transition ${
                              aiPreferredSlot === slot.id
                                ? "bg-purple-700 text-white border-purple-700"
                                : "bg-white text-purple-900 border-purple-200"
                            }`}
                          >
                            {slot.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Save Bar */}
            <div className="p-3 bg-white border-t border-slate-200 shrink-0 flex gap-2">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
              >
                रद्द करें
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 px-4 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-black shadow-md flex items-center justify-center gap-1.5 active:scale-95 transition"
              >
                <CheckCircle size={15} />
                <span>{saving ? "सेव हो रहा है..." : editingLeadId ? "अपडेट करें व AI सिंक" : "सेव करें व AI को भेजें"}</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {previewPhotoUrl && (
        <div
          className="fixed inset-0 z-[70] bg-black/85 flex items-center justify-center p-4"
          onClick={() => setPreviewPhotoUrl(null)}
        >
          <div className="relative max-w-lg w-full bg-white rounded-2xl p-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center pb-2 mb-2 border-b">
              <span className="text-xs font-black text-slate-800">📄 ग्राहक डिमांड / कागज़ फोटो</span>
              <button type="button" onClick={() => setPreviewPhotoUrl(null)} className="p-1 text-slate-500 hover:text-slate-900">
                <X size={18} />
              </button>
            </div>
            <img src={previewPhotoUrl} alt="CRM Paper Note" className="w-full max-h-[75vh] object-contain rounded-xl bg-slate-900" />
          </div>
        </div>
      )}
    </div>
  );
}

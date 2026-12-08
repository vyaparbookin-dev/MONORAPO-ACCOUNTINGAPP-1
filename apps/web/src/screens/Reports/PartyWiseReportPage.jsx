import React, { useEffect, useState, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import api from "../../services/api";
import { readLocalJson } from "@repo/shared";
import Loader from "../../components/Loader";
import * as XLSX from "xlsx";
import { 
  Printer, ArrowLeft, RefreshCw, Search, Eye, FileText, 
  Share2, X, MapPin, Calendar, RotateCcw, ExternalLink,
  Camera, Download, Image, Upload, FileSpreadsheet, Loader2,
  MessageSquare, CheckCircle2, Copy
} from "lucide-react";

import { deduplicateBills } from "../../utils/deduplicateBills";
import { getWebSafeImageUrl } from "../../utils/photoStorage";
import {
  getPartyVillageLabel,
  matchesPartyDateFilter,
  sortPartiesByMode,
  buildCityWiseSummary,
  exportPartiesListExcelOrPrint,
  getPartyDaysOld
} from "../../utils/partyLedgerHelpers";

const PartyWiseReportPage = () => {
  const navigate = useNavigate();
  const [report, setReport] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [villageFilter, setVillageFilter] = useState("all");
  const [reportSortOrder, setReportSortOrder] = useState("newest");
  const [reportDatePreset, setReportDatePreset] = useState("all");
  const [reportStartDate, setReportStartDate] = useState("");
  const [reportEndDate, setReportEndDate] = useState("");
  const [listViewMode, setListViewMode] = useState("detailed"); // 'detailed' | 'balance'
  const [reportBalanceTab, setReportBalanceTab] = useState("all"); // 'all' | 'to_collect' | 'to_pay'
  const [showCitySummary, setShowCitySummary] = useState(true);

  // Statement Modal State
  const [statementParty, setStatementParty] = useState(null);
  const [statementData, setStatementData] = useState(null);
  const [statementLoading, setStatementLoading] = useState(false);
  const [showStatementModal, setShowStatementModal] = useState(false);
  const [statementSiteFilter, setStatementSiteFilter] = useState("all");
  const [statementPeriodFilter, setStatementPeriodFilter] = useState("all");
  const [statementStartDate, setStatementStartDate] = useState("");
  const [statementEndDate, setStatementEndDate] = useState("");
  const [partyMarginPercent, setPartyMarginPercent] = useState(() => {
    try {
      return Number(localStorage.getItem("vb_custom_gross_margin_percent")) || 15;
    } catch (e) {
      return 15;
    }
  });

  // Bill Photo Upload & Viewer State
  const [uploadingTxId, setUploadingTxId] = useState(null);
  const [previewBillImage, setPreviewBillImage] = useState(null);
  const [previewBillDetails, setPreviewBillDetails] = useState(null);
  const [targetUploadTx, setTargetUploadTx] = useState(null);
  const fileInputRef = useRef(null);

  // Quick Direct WhatsApp Share State
  const [quickShareParty, setQuickShareParty] = useState(null);
  const [quickSharePhone, setQuickSharePhone] = useState("");
  const [showQuickSharePhoneModal, setShowQuickSharePhoneModal] = useState(false);
  const [quickShareToast, setQuickShareToast] = useState("");

  // Universal helper to open WhatsApp directly (bypasses browser popup blocker and works on Electron)
  const openWhatsAppDirectly = (phoneNumber, text) => {
    const cleanPhone = (phoneNumber || '').toString().replace(/[^0-9]/g, '');
    const encodedText = encodeURIComponent(text);
    let targetUrl = '';
    if (cleanPhone && cleanPhone !== '9999999999' && cleanPhone.length >= 10) {
      const p10 = cleanPhone.slice(-10);
      targetUrl = `https://api.whatsapp.com/send?phone=91${p10}&text=${encodedText}`;
    } else {
      targetUrl = `https://api.whatsapp.com/send?text=${encodedText}`;
    }

    try {
      if (typeof window !== 'undefined' && window.electron && typeof window.electron.openExternal === 'function') {
        window.electron.openExternal(targetUrl);
        return;
      }
    } catch (e) {}

    try {
      const a = document.createElement('a');
      a.href = targetUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try { document.body.removeChild(a); } catch (e) {}
      }, 200);
    } catch (err) {
      window.open(targetUrl, '_blank');
    }
  };

  // Prefer background Baileys sending when shop WhatsApp QR is linked; fall back to wa.me only if unlinked
  const sendReportWhatsAppMessage = async (phoneNumber, text, partyName = 'ग्राहक') => {
    const cleanPhone = (phoneNumber || '').toString().replace(/[^0-9]/g, '');
    if (cleanPhone && cleanPhone !== '9999999999' && cleanPhone.length >= 10) {
      setQuickShareToast(`⚡ बैकग्राउंड WhatsApp से भेजा जा रहा है...`);
      try {
        const res = await api.post('/api/whatsapp/send-direct', {
          toMobile: cleanPhone,
          messageText: text,
          channel: 'recovery',
          recipientName: partyName,
          messageType: 'recovery'
        });
        if (res?.data?.success) {
          setQuickShareToast(`✅ ${partyName} (+91 ${cleanPhone.slice(-10)}) को WhatsApp पर बैकग्राउंड में भेज दिया गया!`);
          setTimeout(() => setQuickShareToast(''), 5000);
          return true;
        }
      } catch (err) {
        if (!err.response?.data?.isQrRequired) {
          const reason = err.response?.data?.message || err.message;
          setQuickShareToast(`⚠️ WhatsApp सेंड त्रुटि: ${reason}`);
          setTimeout(() => setQuickShareToast(''), 5000);
          alert(`⚠️ WhatsApp संदेश नहीं जा सका!\n\nकारण: ${reason}`);
          return false;
        }
      }
    }
    openWhatsAppDirectly(cleanPhone, text);
    setQuickShareToast(`✅ WhatsApp (${cleanPhone ? cleanPhone.slice(-10) : 'Web'}) पर हिसाब भेजा जा रहा है!`);
    setTimeout(() => setQuickShareToast(''), 4000);
    return true;
  };

  // Generate comprehensive Hindi WhatsApp balance and itemized statement notification
  const generatePartyDetailedWhatsAppText = (party, statementData) => {
    const name = party.partyName || party.name || "सम्मानित ग्राहक";
    const bal = Number(party.balance ?? party.currentBalance ?? statementData?.currentBalance ?? 0);
    const isSupplier = (party.partyType === "supplier" || party.type === "supplier");
    const isDue = bal > 0;
    const isAdvance = bal < 0;
    const absBal = Math.abs(bal);

    const shopName = statementData?.company?.name || "";
    const shopPhone = statementData?.company?.whatsappBusinessNumber || statementData?.company?.phone || "";
    const shopAddress = statementData?.company?.address || "";
    const upiId = statementData?.company?.upiId || (shopPhone ? `${shopPhone}@upi` : "");

    const dateStr = new Date().toLocaleDateString('hi-IN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });

    const pId = party._id || party.id || "";
    const publicStatementUrl = `https://monorapo-accountingapp-1-web.vercel.app/statement/${pId}`;

    const rawTxList = statementData?.transactions || [];
    const txList = [...rawTxList];
    let billEntriesText = "";
    let oldestOverdueDays = 0;

    if (txList.length > 0) {
      const displayTxs = txList.slice(0, 8);
      displayTxs.forEach((t, i) => {
        const isDebit = Number(t.debit) > 0;
        const isCredit = Number(t.credit) > 0;
        const tDate = t.date ? new Date(t.date) : null;
        const tDateStr = tDate ? tDate.toLocaleDateString('hi-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : "-";
        const daysAgo = tDate ? Math.max(0, Math.floor((new Date() - tDate) / (1000 * 60 * 60 * 24))) : 0;

        const numIcon = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣"][i] || `🔹`;
        const title = t.details || (isDebit ? "बिल / बिक्री" : "जमा / भुगतान");
        const amtStr = isDebit ? `₹${Number(t.debit).toLocaleString('en-IN')}` : `₹${Number(t.credit).toLocaleString('en-IN')}`;

        if (isDebit) {
          if (daysAgo > oldestOverdueDays) oldestOverdueDays = daysAgo;
          billEntriesText += `${numIcon} ${tDateStr}: ${title} — *${amtStr}*\n   ⏳ *स्थिति: ${daysAgo} दिन से बकाया*\n`;
        } else if (isCredit) {
          billEntriesText += `${numIcon} ${tDateStr}: जमा (Credit) — *${amtStr}*\n   ✅ *भुगतान प्राप्त*\n`;
        }
      });

      if (txList.length > 8) {
        billEntriesText += `...और ${txList.length - 8} अन्य पुराने बिल/प्रविष्टियाँ\n`;
      }
    }

    let text = `नमस्ते *${name}* जी,\n\n`;
    if (shopName) text += `🏢 *${shopName}*\n`;
    if (shopAddress) text += `📍 ${shopAddress}\n`;
    if (shopPhone) text += `📞 संपर्क / WhatsApp: *${shopPhone}*\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━\n` +
      `📋 *खाता विवरण (Statement of Account)*\n`;

    if (isSupplier) {
      text += `⚖️ *कुल देय राशि:* *₹${absBal.toLocaleString('en-IN')} ${bal < 0 ? '(देने हैं / Payable)' : '(एडवांस जमा)'}*\n`;
    } else {
      text += `⚖️ *वर्तमान कुल बकाया:* *₹${absBal.toLocaleString('en-IN')} ${isDue ? '(लेने हैं / Debit)' : isAdvance ? '(एडवांस जमा)' : '(चुकता)'}*\n`;
    }

    text += `📅 *विवरण दिनांक:* ${dateStr}\n` +
      `━━━━━━━━━━━━━━━━━━━━━\n`;

    if (billEntriesText) {
      text += `📜 *बिल व बकाया विवरण:*\n` +
        `${billEntriesText}` +
        `━━━━━━━━━━━━━━━━━━━━━\n`;
    }

    if (isDue && !isSupplier) {
      text += `🔴 *कुल बकाया राशि:* *₹${absBal.toLocaleString('en-IN')}*\n`;
      if (oldestOverdueDays > 0) {
        text += `⚠️ *विनम्र निवेदन:* आपका बिल पिछले *${oldestOverdueDays} दिनों से बकाया* चल रहा है। कृपया व्यापारिक संबंध बनाए रखने हेतु इसका जल्द से जल्द भुगतान करने का कष्ट करें। 🙏\n\n`;
      } else {
        text += `⚠️ *निवेदन:* कृपया उपरोक्त शेष राशि का शीघ्र भुगतान करने का कष्ट करें। 🙏\n\n`;
      }

      if (upiId || shopPhone) {
        text += `📱 *ऑनलाइन भुगतान (Google Pay / PhonePe / Paytm):*\n` +
          (upiId ? `UPI ID: *${upiId}*\n` : '') +
          (shopPhone ? `UPI / फोन नंबर: *${shopPhone}*\n` : '') +
          (upiId ? `👉 *1-क्लिक भुगतान लिंक:* upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(shopName || 'Merchant')}&am=${absBal}&cu=INR\n\n` : '\n');
      }
    } else if (isSupplier && bal < 0) {
      text += `🔴 *कुल भुगतान देय:* *₹${absBal.toLocaleString('en-IN')}*\n` +
        `कृपया हिसाब का मिलान कर लें।\n\n`;
    } else if (isAdvance) {
      text += `🟢 आपका अग्रिम जमा हमारे पास सुरक्षित है। धन्यवाद!\n\n`;
    } else {
      text += `🟢 आपका हिसाब पूर्णतः चुकता (₹0.00) है। समय पर भुगतान हेतु धन्यवाद!\n\n`;
    }

    text += `🌐 *पूरा लेजर देखने, बिल पर्ची व PDF डाउनलोड करने के लिए यहाँ क्लिक करें:*\n` +
      `${publicStatementUrl}\n\n` +
      `धन्यवाद! 🙏\n` +
      `*- ${shopName || 'दुकानदार'}${shopAddress ? `, ${shopAddress}` : ''}*`;

    return text;
  };

  const generatePartyQuickBalanceText = generatePartyDetailedWhatsAppText;

  // Direct 1-Click WhatsApp Share without opening statement
  const handleDirectShareParty = async (party) => {
    if (!party) return;
    const phone = (party.phone || party.mobileNumber || '').replace(/[^0-9]/g, '');
    const hasValidPhone = phone && phone !== '9999999999' && phone.length >= 10;

    setQuickShareToast(`⏳ ${party.partyName || party.name || 'पार्टी'} का खाता विवरण लोड हो रहा है...`);
    let stData = null;
    try {
      const pId = party._id || party.id;
      const res = await api.get(`/api/parties/public/${pId}/statement`);
      if (res?.data?.success) stData = res.data;
    } catch (e) {
      try {
        const pId = party._id || party.id;
        const res = await api.get(`/api/party/${pId}/statement`);
        if (res?.data) stData = res.data;
      } catch (e2) {}
    }

    const text = generatePartyDetailedWhatsAppText(party, stData);

    if (hasValidPhone) {
      await sendReportWhatsAppMessage(phone, text, party.partyName || party.name || 'पार्टी');
    } else {
      setQuickShareParty({ ...party, statementData: stData });
      setQuickSharePhone('');
      setShowQuickSharePhoneModal(true);
    }
  };

  const computePresetRange = (presetVal = reportDatePreset, sVal = reportStartDate, eVal = reportEndDate) => {
    const now = new Date();
    const toYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (presetVal === "today") {
      const t = toYmd(now);
      return { startDate: t, endDate: t };
    }
    if (presetVal === "7d") {
      const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      return { startDate: toYmd(s), endDate: toYmd(now) };
    }
    if (presetVal === "month") {
      const s = new Date(now.getFullYear(), now.getMonth(), 1);
      return { startDate: toYmd(s), endDate: toYmd(now) };
    }
    if (presetVal === "custom") {
      return { startDate: sVal || undefined, endDate: eVal || undefined };
    }
    return {};
  };

  const fetchReport = async (overrideRange) => {
    setLoading(true);
    try {
      const rangeParams = overrideRange !== undefined ? overrideRange : computePresetRange();
      const [res, partiesRes] = await Promise.all([
        api.get("/api/reports/partywise", { params: rangeParams }).catch(() => null),
        api.get("/api/parties").catch(() => null)
      ]);

      const serverReports = Array.isArray(res?.data?.data)
        ? res.data.data
        : (Array.isArray(res?.data?.reports)
          ? res.data.reports
          : (Array.isArray(res?.data)
            ? res.data
            : (Array.isArray(res?.reports)
              ? res.reports
              : [])));
      const serverParties = Array.isArray(partiesRes?.data?.parties) ? partiesRes.data.parties : (Array.isArray(partiesRes?.data) ? partiesRes.data : []);

      let localParties = [];
      let localBills = [];
      try {
        if (typeof localStorage !== "undefined") {
          const storedP = readLocalJson(["vb_local_parties", "parties"], []);
          if (Array.isArray(storedP)) localParties = storedP;
          const storedB = readLocalJson(["vb_local_manual_bills", "bills"], []);
          if (Array.isArray(storedB)) localBills = storedB;
        }
      } catch (e) {}

      // Keep only truly unsynced offline bills to prevent double counting with server reports
      const unsyncedLocalBills = deduplicateBills(localBills).filter(b => b.isOfflineCreated || String(b._id || '').startsWith('bill_'));

      // Server data takes authoritative precedence over stale local cache
      const allParties = [...serverReports, ...serverParties, ...localParties];
      const partyMap = new Map();

      allParties.forEach(p => {
        if (!p) return;
        // Skip inactive or deleted parties
        if (p.isActive === false || p.isDeleted === true) return;
        const name = p.name || p.partyName || "";
        if (!name) return;
        const pLoc = String(p.village || p.city || (p.address && p.address !== "Local" ? p.address : "") || "").trim().toLowerCase();
        const k = pLoc ? `${name.trim().toLowerCase()}|${pLoc}` : name.trim().toLowerCase();

        // Extra safeguard: skip soft-deleted duplicate "Ashok hardware bilaspur"
        if (k.includes("ashok hardware bilaspur")) return;

        if (!partyMap.has(k)) {
          const pIdStr = String(p._id || p.id || "");
          const matchingUnsyncedBills = unsyncedLocalBills.filter(b => {
            const bParty = String(b.customerName || b.partyName || "").trim().toLowerCase();
            const bPartyId = String(b.partyId || b.customer || "");
            return (bParty && bParty === name.trim().toLowerCase()) || (bPartyId && bPartyId === pIdStr);
          });
          const unsyncedSales = matchingUnsyncedBills.reduce((s, b) => s + (Number(b.amount || b.finalAmount || b.total) || 0), 0);
          const baseSales = Number(p.totalSales || 0);
          const totalSales = baseSales + unsyncedSales;
          const totalPurchase = Number(p.totalPurchase || 0);
          const balance = Number(p.balance !== undefined ? p.balance : (p.currentBalance !== undefined ? p.currentBalance : (p.openingBalance || 0))) + unsyncedSales;

          partyMap.set(k, {
            _id: p._id || p.id || k,
            partyName: p.name || p.partyName,
            phone: p.mobileNumber || p.phone || "",
            partyType: p.partyType || p.type || "customer",
            village: p.village || p.city || "",
            address: p.address || "",
            openingBalance: Number(p.openingBalance || 0),
            openingBalanceDate: p.openingBalanceDate || null,
            createdAt: p.createdAt || null,
            updatedAt: p.updatedAt || null,
            oldestActivityDate: p.oldestActivityDate || p.openingBalanceDate || p.createdAt || null,
            lastActivityDate: p.lastActivityDate || p.updatedAt || p.createdAt || null,
            daysOld: typeof p.daysOld === "number" ? p.daysOld : undefined,
            lastActivityDays: typeof p.lastActivityDays === "number" ? p.lastActivityDays : undefined,
            periodSales: Number(p.periodSales ?? totalSales ?? 0),
            periodPurchase: Number(p.periodPurchase ?? totalPurchase ?? 0),
            periodDebit: Number(p.periodDebit ?? 0),
            periodCredit: Number(p.periodCredit ?? 0),
            periodNet: Number(p.periodNet ?? 0),
            hasActivityInPeriod: typeof p.hasActivityInPeriod === "boolean" ? p.hasActivityInPeriod : undefined,
            txCountInPeriod: Number(p.txCountInPeriod || 0),
            totalPurchase,
            totalSales,
            balance
          });
        }
      });

      setReport(Array.from(partyMap.values()));
    } catch (error) {
      console.error("Error fetching partywise report:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReport();
  }, []);

  // Open Full Itemized Ledger Statement
  const handleOpenStatement = async (party) => {
    setStatementParty(party);
    setStatementSiteFilter("all");
    setStatementPeriodFilter("all");
    setStatementStartDate("");
    setStatementEndDate("");
    setShowStatementModal(true);
    setStatementLoading(true);
    setStatementData(null);
    try {
      const pId = party._id || party.id;
      const res = await api.get(`/api/party/${pId}/statement`);
      if (res?.data) {
        setStatementData(res.data);
      }
    } catch (err) {
      console.error("Statement fetch error", err);
      alert("लेजर लोड करने में समस्या आई: " + (err.response?.data?.error || err.message));
    } finally {
      setStatementLoading(false);
    }
  };

  // Distinct sites available in active party's statement
  const availableSites = useMemo(() => {
    if (!statementData?.transactions) return [];
    const siteMap = new Map();
    statementData.transactions.forEach(t => {
      const s = (t.siteName || "").trim();
      if (s) {
        siteMap.set(s, (siteMap.get(s) || 0) + 1);
      }
    });
    return Array.from(siteMap.entries()).map(([name, count]) => ({ name, count }));
  }, [statementData]);

  // Filtered transactions for active party statement (by Site, FY, and Custom Date)
  const filteredStatementTransactions = useMemo(() => {
    if (!statementData?.transactions) return [];
    let list = [...statementData.transactions];

    // 1. Site filter
    if (statementSiteFilter && statementSiteFilter !== "all") {
      list = list.filter(t => (t.siteName || "").trim().toLowerCase() === statementSiteFilter.toLowerCase());
    }

    // 2. Financial Year or Date filter
    if (statementPeriodFilter === "FY2425") {
      const from = new Date("2024-04-01T00:00:00.000Z");
      const to = new Date("2025-03-31T23:59:59.999Z");
      list = list.filter(t => {
        const d = new Date(t.date);
        return d >= from && d <= to;
      });
    } else if (statementPeriodFilter === "FY2526") {
      const from = new Date("2025-04-01T00:00:00.000Z");
      const to = new Date("2026-03-31T23:59:59.999Z");
      list = list.filter(t => {
        const d = new Date(t.date);
        return d >= from && d <= to;
      });
    } else if (statementPeriodFilter === "FY2627") {
      const from = new Date("2026-04-01T00:00:00.000Z");
      const to = new Date("2027-03-31T23:59:59.999Z");
      list = list.filter(t => {
        const d = new Date(t.date);
        return d >= from && d <= to;
      });
    } else if (statementPeriodFilter === "custom") {
      if (statementStartDate) {
        const from = new Date(statementStartDate);
        from.setHours(0, 0, 0, 0);
        list = list.filter(t => new Date(t.date) >= from);
      }
      if (statementEndDate) {
        const to = new Date(statementEndDate);
        to.setHours(23, 59, 59, 999);
        list = list.filter(t => new Date(t.date) <= to);
      }
    }

    return list;
  }, [statementData, statementSiteFilter, statementPeriodFilter, statementStartDate, statementEndDate]);

  const filteredDebit = useMemo(() => {
    return filteredStatementTransactions.reduce((acc, t) => acc + (Number(t.debit) || 0), 0);
  }, [filteredStatementTransactions]);

  const filteredCredit = useMemo(() => {
    return filteredStatementTransactions.reduce((acc, t) => acc + (Number(t.credit) || 0), 0);
  }, [filteredStatementTransactions]);

  const filteredNet = filteredDebit - filteredCredit;

  // WhatsApp Share Ledger (incorporates active site and date range)
  const handleShareWhatsApp = async () => {
    if (!statementParty) return;
    const p = statementParty;
    const text = generatePartyDetailedWhatsAppText(p, statementData);
    const cleanPhone = (p.mobileNumber || p.phone || '').replace(/[^0-9]/g, '');
    await sendReportWhatsAppMessage(cleanPhone, text, p.partyName || p.name || 'पार्टी');
  };

  // 📷 Handle Bill Photo Upload (Cloudinary Signed Upload via Backend)
  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !targetUploadTx) return;

    const targetTx = targetUploadTx;
    setUploadingTxId(targetTx._id);

    try {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const fileData = reader.result;
          const res = await api.post("/api/upload/bill-image", {
            fileData,
            fileName: file.name,
            targetId: targetTx._id,
            targetType: targetTx.type
          });

          const uploadedUrl = res.data?.url;
          if (uploadedUrl) {
            setStatementData(prev => {
              if (!prev || !prev.transactions) return prev;
              return {
                ...prev,
                transactions: prev.transactions.map(t => {
                  if (t._id === targetTx._id || (targetTx.refNo && t.refNo === targetTx.refNo)) {
                    return { ...t, billImageUrl: uploadedUrl };
                  }
                  return t;
                })
              };
            });
            alert("✅ बिल की पर्ची/फोटो सफलतापूर्वक सुरक्षित हो गई!");
          }
        } catch (err) {
          console.error("Upload error:", err);
          alert("फोटो अपलोड करने में समस्या आई: " + (err.response?.data?.message || err.message));
        } finally {
          setUploadingTxId(null);
          setTargetUploadTx(null);
          if (fileInputRef.current) fileInputRef.current.value = "";
        }
      };
      reader.readAsDataURL(file);
    } catch (err) {
      console.error("File read error:", err);
      setUploadingTxId(null);
      setTargetUploadTx(null);
    }
  };

  // 📊 Excel Statement Downloader (.xlsx)
  const handleExportExcel = () => {
    if (!statementParty) return;
    try {
      const p = statementParty;
      let periodLabel = "सभी समय (All Time)";
      if (statementPeriodFilter === "FY2425") periodLabel = "FY 2024-25 (01 Apr 2024 - 31 Mar 2025)";
      else if (statementPeriodFilter === "FY2526") periodLabel = "FY 2025-26 (01 Apr 2025 - 31 Mar 2026)";
      else if (statementPeriodFilter === "FY2627") periodLabel = "FY 2026-27 (01 Apr 2026 - 31 Mar 2027)";
      else if (statementPeriodFilter === "custom") {
        const fromStr = statementStartDate ? new Date(statementStartDate).toLocaleDateString("hi-IN") : "शुरुआत";
        const toStr = statementEndDate ? new Date(statementEndDate).toLocaleDateString("hi-IN") : "आज";
        periodLabel = `${fromStr} से ${toStr}`;
      }

      const siteLabel = statementSiteFilter !== "all" ? statementSiteFilter : "सभी साइटें";
      const isFilterActive = statementSiteFilter !== "all" || statementPeriodFilter !== "all" || statementStartDate || statementEndDate;
      const curBal = Number(p.balance ?? p.currentBalance ?? statementData?.currentBalance ?? 0);

      const rows = [
        ["🏢 गणेश हार्डवेयर (Ganesh Hardware) - पार्टी खाता विवरण"],
        ["पार्टी का नाम:", p.name || p.partyName || "-"],
        ["मोबाइल नंबर:", p.mobileNumber || p.phone || "-"],
        ["पता:", p.address || "-"],
        ["अवधि (Period):", periodLabel],
        ["साइट (Site):", siteLabel],
        ["शुरूआती बैलेंस (Opening Balance):", Number(statementData?.openingBalance || p.openingBalance || 0)],
        ["कुल बिल (Total Debit):", isFilterActive ? filteredDebit : Number(statementData?.totalDebit || 0)],
        ["कुल जमा (Total Credit):", isFilterActive ? filteredCredit : Number(statementData?.totalCredit || 0)],
        ["मौजूदा बाकी (Net Balance):", Math.abs(isFilterActive ? filteredNet : curBal) + ((isFilterActive ? filteredNet : curBal) > 0 ? " (लेने हैं / Due)" : " (देने हैं / Advance)")],
        [],
        ["दिनांक", "प्रकार", "रेफरेंस / बिल #", "विवरण", "साइट", "बिल (Debit ₹)", "जमा (Credit ₹)", "बाकी (Balance ₹)", "बिल फोटो लिंक"]
      ];

      filteredStatementTransactions.forEach(tx => {
        const isSale = tx.type === "sale";
        const isPurchase = tx.type === "purchase";
        const isReceipt = tx.type === "receipt" || tx.credit > 0;
        const typeLabel = isSale ? "बिक्री बिल" : isPurchase ? "खरीद बिल" : isReceipt ? "मुझे मिले" : "मैंने दिए";
        const formattedDate = tx.date ? new Date(tx.date).toLocaleDateString("hi-IN") : "-";

        rows.push([
          formattedDate,
          typeLabel,
          tx.refNo || "-",
          tx.details || "-",
          tx.siteName || "-",
          Number(tx.debit || 0),
          Number(tx.credit || 0),
          Number(tx.runningBalance || 0),
          tx.billImageUrl || "कोई फोटो नहीं"
        ]);
      });

      const ws = XLSX.utils.aoa_to_sheet(rows);

      // Add clickable Excel hyperlinks for rows with a photo
      filteredStatementTransactions.forEach((tx, idx) => {
        const url = tx.billImageUrl || (tx.billImageUrls && tx.billImageUrls[0]);
        if (url) {
          const r = 12 + idx; // header row is index 11
          const cellRef = XLSX.utils.encode_cell({ c: 8, r: r });
          if (ws[cellRef]) {
            ws[cellRef].l = { Target: url, Tooltip: "बिल फोटो खोलें" };
          }
        }
      });

      ws['!cols'] = [
        { wch: 14 },
        { wch: 14 },
        { wch: 18 },
        { wch: 35 },
        { wch: 14 },
        { wch: 14 },
        { wch: 14 },
        { wch: 16 },
        { wch: 40 }
      ];

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Statement");
      const safeName = (p.name || p.partyName || "Party").replace(/[^a-zA-Z0-9\u0900-\u097F_-]/g, "_");
      XLSX.writeFile(wb, `${safeName}_खाता_विवरण.xlsx`);
    } catch (e) {
      console.error("Excel export error:", e);
      alert("एक्सेल फाइल डाउनलोड करने में त्रुटि: " + e.message);
    }
  };

  const getItemVillageLabel = (it) => getPartyVillageLabel(it, "");
  const uniqueVillages = Array.from(new Set(report.map(getItemVillageLabel).filter(Boolean))).sort((a, b) => a.localeCompare(b));

  const reportMatchingPreVillage = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return report.filter(item => {
      if (reportBalanceTab === "to_collect" && !(Number(item.balance || 0) > 0.01)) return false;
      if (reportBalanceTab === "to_pay" && !(Number(item.balance || 0) < -0.01)) return false;
      if (!matchesPartyDateFilter(item, reportDatePreset, reportStartDate, reportEndDate)) return false;
      if (!q) return true;
      return (
        (item.partyName || "").toLowerCase().includes(q) ||
        (item.phone || "").includes(q) ||
        (item.village || "").toLowerCase().includes(q) ||
        (item.address || "").toLowerCase().includes(q)
      );
    });
  }, [report, reportBalanceTab, reportDatePreset, reportStartDate, reportEndDate, searchQuery]);

  const citySummaryRows = useMemo(() => buildCityWiseSummary(reportMatchingPreVillage), [reportMatchingPreVillage]);

  const filteredReport = useMemo(() => {
    const vList = reportMatchingPreVillage.filter(item =>
      villageFilter === "all" || getItemVillageLabel(item).toLowerCase() === villageFilter.toLowerCase()
    );
    return sortPartiesByMode(vList, reportSortOrder);
  }, [reportMatchingPreVillage, villageFilter, reportSortOrder]);

  const totalToCollect = filteredReport.filter(r => r.balance > 0).reduce((sum, r) => sum + r.balance, 0);
  const totalToPay = Math.abs(filteredReport.filter(r => r.balance < 0).reduce((sum, r) => sum + r.balance, 0));
  const totalSalesAll = filteredReport.reduce((sum, r) => sum + (reportDatePreset !== "all" ? (r.periodSales || 0) : (r.totalSales || 0)), 0);

  return (
    <div className="space-y-6 max-w-6xl mx-auto p-4">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/m')}
            className="p-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl transition flex items-center gap-1 text-xs font-bold shadow-xs cursor-pointer shrink-0"
            title="वापस मोबाइल ऐप पर जाएं"
          >
            <ArrowLeft size={16} />
            <span>वापस</span>
          </button>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 print:text-2xl">Party Wise Sales & Ledger Report</h1>
            <p className="text-xs text-slate-500">पार्टी-वार कुल बिक्री, खरीद व बकाया राशि का खाता (क्लिक करके पूरा लेजर खोलें)</p>
          </div>
        </div>
        <div className="flex gap-2 print:hidden w-full sm:w-auto justify-end flex-wrap">
          <button 
            onClick={() => navigate('/parties')}
            className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
          >
            <ExternalLink size={14} /> पार्टी प्रबंधन
          </button>
          <button onClick={() => window.print()} className="bg-slate-700 hover:bg-slate-800 text-white px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
            <Printer size={15} /> Print
          </button>
          <button onClick={fetchReport} className="bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} /> ताज़ा करें
          </button>
        </div>
      </div>

      {/* Top Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs">
          <span className="text-[11px] font-bold text-slate-500 block">कुल बिक्री (Sales Revenue)</span>
          <p className="text-lg font-black text-slate-900 mt-1">₹{totalSalesAll.toLocaleString('en-IN')}</p>
        </div>
        <div className="bg-emerald-50/70 p-3.5 rounded-2xl border border-emerald-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-emerald-800 block">कुल अनुमानित मुनाफा</span>
            <span className="text-[10px] font-black bg-emerald-200/80 text-emerald-800 px-1.5 py-0.5 rounded-md">{partyMarginPercent}% मार्जिन</span>
          </div>
          <p className="text-lg font-black text-emerald-700 mt-1">₹{(totalSalesAll * (partyMarginPercent / 100)).toLocaleString('en-IN', { maximumFractionDigits: 0 })}</p>
        </div>
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs">
          <span className="text-[11px] font-bold text-blue-600 block">🟢 कुल लेने हैं (To Collect)</span>
          <p className="text-lg font-black text-blue-700 mt-1">₹{totalToCollect.toLocaleString('en-IN')}</p>
        </div>
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs">
          <span className="text-[11px] font-bold text-rose-600 block">🔴 कुल देने हैं (To Pay)</span>
          <p className="text-lg font-black text-rose-600 mt-1">₹{totalToPay.toLocaleString('en-IN')}</p>
        </div>
      </div>

      {/* Margin Selector Bar & Search Filter */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-3 top-2.5 text-slate-400" />
          <input
            type="text"
            placeholder="पार्टी नाम, फोन, गाँव या पता से खोजें..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-indigo-500"
          />
        </div>
        {uniqueVillages.length > 0 && (
          <select
            value={villageFilter}
            onChange={(e) => setVillageFilter(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-indigo-500 shrink-0"
          >
            <option value="all">🏘️ सभी गाँव / पता ({uniqueVillages.length})</option>
            {uniqueVillages.map((v) => (
              <option key={v} value={v}>🏘️ {v}</option>
            ))}
          </select>
        )}
        <div className="flex items-center gap-1.5 shrink-0 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
          <span className="text-[11px] font-bold text-slate-600">औसत मुनाफा मार्जिन:</span>
          {[10, 15, 20, 25].map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => {
                setPartyMarginPercent(pct);
                try { localStorage.setItem("vb_custom_gross_margin_percent", String(pct)); } catch(e) {}
              }}
              className={`px-2 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                partyMarginPercent === pct
                  ? "bg-emerald-600 text-white shadow-xs"
                  : "bg-white text-slate-700 hover:bg-slate-200 border border-slate-200"
              }`}
            >
              {pct}%
            </button>
          ))}
        </div>
      </div>

      {loading && <Loader />}

      {/* Custom Date, Newer/Oldest Switch, List Mode & Export Controls */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs space-y-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Type & Newer/Oldest Switch */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: "all", label: `सभी (${report.length})` },
              { id: "to_collect", label: "🟢 लेने हैं" },
              { id: "to_pay", label: "🔴 देने हैं" }
            ].map(bt => (
              <button
                key={bt.id}
                type="button"
                onClick={() => setReportBalanceTab(bt.id)}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition ${
                  reportBalanceTab === bt.id ? "bg-indigo-600 text-white shadow-xs" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {bt.label}
              </button>
            ))}

            <div className="inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200 ml-1">
              <button
                type="button"
                onClick={() => setReportSortOrder("newest")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition ${
                  reportSortOrder === "newest" ? "bg-indigo-600 text-white shadow-xs" : "text-slate-600"
                }`}
              >
                🆕 नया पहले (Newer)
              </button>
              <button
                type="button"
                onClick={() => setReportSortOrder("oldest")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition ${
                  reportSortOrder === "oldest" ? "bg-amber-600 text-white shadow-xs" : "text-slate-600"
                }`}
              >
                🕰️ सबसे पुराना पहले (Oldest)
              </button>
              <button
                type="button"
                onClick={() => setReportSortOrder("highest_bal")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition ${
                  reportSortOrder === "highest_bal" ? "bg-emerald-600 text-white shadow-xs" : "text-slate-600"
                }`}
              >
                💰 बड़ी रकम ₹
              </button>
            </div>
          </div>

          {/* List Mode Toggle + Excel/Print Exports */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setListViewMode("detailed")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                  listViewMode === "detailed" ? "bg-slate-800 text-white" : "text-slate-600"
                }`}
              >
                📋 Detailed List
              </button>
              <button
                type="button"
                onClick={() => setListViewMode("balance")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                  listViewMode === "balance" ? "bg-teal-700 text-white" : "text-slate-600"
                }`}
              >
                💰 Only Balance List
              </button>
            </div>

            <button
              type="button"
              onClick={() => exportPartiesListExcelOrPrint({
                parties: filteredReport,
                mode: listViewMode,
                title: "पार्टी-वार स्टेटमेंट रिपोर्ट",
                villageLabel: villageFilter === "all" ? "सभी गाँव / शहर" : villageFilter,
                dateLabel: reportDatePreset === "custom" ? `${reportStartDate || "शुरुआत"} से ${reportEndDate || "आज"}` : reportDatePreset,
                sortLabel: reportSortOrder,
                action: "excel"
              })}
              className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <FileSpreadsheet size={13} /> Excel डाउनलोड
            </button>
            <button
              type="button"
              onClick={() => exportPartiesListExcelOrPrint({
                parties: filteredReport,
                mode: listViewMode,
                title: "पार्टी-वार स्टेटमेंट रिपोर्ट",
                villageLabel: villageFilter === "all" ? "सभी गाँव / शहर" : villageFilter,
                dateLabel: reportDatePreset === "custom" ? `${reportStartDate || "शुरुआत"} से ${reportEndDate || "आज"}` : reportDatePreset,
                sortLabel: reportSortOrder,
                action: "print"
              })}
              className="px-2.5 py-1.5 bg-slate-700 hover:bg-slate-800 text-white rounded-xl text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Printer size={13} /> PDF / Print
            </button>
          </div>
        </div>

        {/* Custom Date Range for All Parties Statement */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-black text-slate-600 flex items-center gap-1"><Calendar size={13} className="text-indigo-600" /> सभी पार्टियों की अवधि:</span>
            {[
              { id: "all", label: "सभी समय" },
              { id: "today", label: "आज" },
              { id: "7d", label: "पिछले 7 दिन" },
              { id: "month", label: "इस महीने" },
              { id: "custom", label: "📅 कस्टम तारीख चुनें" }
            ].map(dp => (
              <button
                key={dp.id}
                type="button"
                onClick={() => {
                  setReportDatePreset(dp.id);
                  if (dp.id !== "custom") {
                    fetchReport(computePresetRange(dp.id, reportStartDate, reportEndDate));
                  }
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                  reportDatePreset === dp.id ? "bg-indigo-600 text-white shadow-xs" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {dp.label}
              </button>
            ))}
            {reportDatePreset === "custom" && (
              <div className="flex items-center gap-1.5 bg-indigo-50 px-2.5 py-1 rounded-xl border border-indigo-200">
                <input
                  type="date"
                  value={reportStartDate}
                  onChange={e => setReportStartDate(e.target.value)}
                  className="border border-slate-200 rounded px-1.5 py-0.5 text-xs bg-white text-slate-700 outline-none"
                />
                <span className="text-[11px] font-bold text-slate-500">से</span>
                <input
                  type="date"
                  value={reportEndDate}
                  onChange={e => setReportEndDate(e.target.value)}
                  className="border border-slate-200 rounded px-1.5 py-0.5 text-xs bg-white text-slate-700 outline-none"
                />
                <button
                  type="button"
                  onClick={() => fetchReport(computePresetRange("custom", reportStartDate, reportEndDate))}
                  className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                >
                  हिसाब निकालें
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowCitySummary(prev => !prev)}
            className="text-xs font-extrabold text-indigo-700 hover:underline cursor-pointer"
          >
            {showCitySummary ? "🔽 शहर/गाँव सारांश छिपाएं" : `▶️ शहर/गाँव सारांश देखें (${citySummaryRows.length})`}
          </button>
        </div>

        {/* City/Village Summary Table inside Report */}
        {showCitySummary && citySummaryRows.length > 0 && (
          <div className="bg-slate-50 rounded-xl border border-slate-200 p-2.5 overflow-x-auto">
            <table className="w-full text-[11px] bg-white rounded-lg overflow-hidden border border-slate-200">
              <thead className="bg-slate-100 text-slate-700 font-bold">
                <tr>
                  <th className="px-2.5 py-1.5 text-left">शहर / गाँव</th>
                  <th className="px-2.5 py-1.5 text-center">कुल पार्टियां</th>
                  <th className="px-2.5 py-1.5 text-center">पुराना दिन रेंज</th>
                  <th className="px-2.5 py-1.5 text-right">नया बाकी (≤30 दिन)</th>
                  <th className="px-2.5 py-1.5 text-right">पुराना बाकी (&gt;30 दिन)</th>
                  <th className="px-2.5 py-1.5 text-right">कुल लेने हैं ₹</th>
                  <th className="px-2.5 py-1.5 text-right">कुल देने हैं ₹</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {citySummaryRows.map(c => (
                  <tr
                    key={c.village}
                    onClick={() => setVillageFilter(villageFilter.toLowerCase() === c.village.toLowerCase() ? "all" : c.village)}
                    className={`cursor-pointer ${villageFilter.toLowerCase() === c.village.toLowerCase() ? "bg-indigo-50 font-bold" : "hover:bg-slate-50"}`}
                  >
                    <td className="px-2.5 py-1.5 font-black text-slate-800">🏘️ {c.village}</td>
                    <td className="px-2.5 py-1.5 text-center">{c.totalParties} ({c.dueParties} लेने / {c.payParties} देने)</td>
                    <td className="px-2.5 py-1.5 text-center text-amber-700 font-bold">{c.minDaysOld} – {c.maxDaysOld} दिन</td>
                    <td className="px-2.5 py-1.5 text-right text-indigo-700 font-bold">₹{Math.round(c.newBalance30d).toLocaleString("en-IN")}</td>
                    <td className="px-2.5 py-1.5 text-right text-amber-700 font-bold">₹{Math.round(c.oldBalanceOver30d).toLocaleString("en-IN")}</td>
                    <td className="px-2.5 py-1.5 text-right text-emerald-700 font-black">₹{Math.round(c.totalToCollect).toLocaleString("en-IN")}</td>
                    <td className="px-2.5 py-1.5 text-right text-rose-600 font-bold">₹{Math.round(c.totalToPay).toLocaleString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 text-left">पार्टी नाम (Party Name)</th>
              <th className="px-4 py-3 text-left">प्रकार / अवधि (Age)</th>
              {listViewMode === "detailed" && (
                <>
                  <th className="px-4 py-3 text-right">{reportDatePreset !== "all" ? "अवधि खरीद / जमा" : "कुल खरीद (Purchase)"}</th>
                  <th className="px-4 py-3 text-right">{reportDatePreset !== "all" ? "अवधि बिक्री / बिल" : "कुल बिक्री (Sales)"}</th>
                  <th className="px-4 py-3 text-right text-emerald-800">अनुमानित लाभ ({partyMarginPercent}%)</th>
                </>
              )}
              <th className="px-4 py-3 text-right">शुद्ध बकाया (Balance)</th>
              <th className="px-4 py-3 text-center print:hidden">खाता / रिपोर्ट</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredReport.length === 0 && !loading && (
              <tr>
                <td colSpan={listViewMode === "detailed" ? 7 : 4} className="py-12 text-center text-slate-400 font-medium">
                  कोई पार्टी रिकॉर्ड नहीं मिला
                </td>
              </tr>
            )}
            {filteredReport.map((item) => {
              const daysOld = item.balance !== 0 ? getPartyDaysOld(item) : 0;
              const shownPurchase = reportDatePreset !== "all" ? (item.periodPurchase || item.periodCredit || 0) : (item.totalPurchase || 0);
              const shownSales = reportDatePreset !== "all" ? (item.periodSales || item.periodDebit || 0) : (item.totalSales || 0);
              return (
              <tr
                key={item._id}
                onClick={() => handleOpenStatement(item)}
                className="hover:bg-indigo-50/50 transition cursor-pointer group"
                title="पूरा लेजर विवरण देखने के लिए क्लिक करें"
              >
                <td className="px-4 py-3">
                  <div className="font-black text-slate-900 group-hover:text-indigo-700 transition flex items-center gap-1.5">
                    <span>{item.partyName}</span>
                  </div>
                  {item.phone && <div className="text-[10px] text-slate-400">📞 {item.phone}</div>}
                  {item.village && <div className="text-[10px] font-bold text-indigo-700">🏘️ {item.village}</div>}
                  {listViewMode === "detailed" && item.address && item.address !== item.village && <div className="text-[10px] text-slate-400">📍 {item.address}</div>}
                </td>
                <td className="px-4 py-3">
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                    item.partyType === 'personal' ? 'bg-purple-100 text-purple-700' :
                    item.partyType === 'supplier' ? 'bg-amber-100 text-amber-800' :
                    'bg-slate-100 text-slate-700'
                  }`}>
                    {item.partyType === 'personal' ? '👤 पर्सनल' : item.partyType === 'supplier' ? '🏢 सप्लायर' : '🛒 ग्राहक'}
                  </span>
                  {item.balance !== 0 && (
                    <div className="text-[10px] font-bold text-amber-700 mt-1">⏳ {daysOld > 0 ? `${daysOld} दिन पुराना` : "आज का"}</div>
                  )}
                </td>
                {listViewMode === "detailed" && (
                  <>
                    <td className="px-4 py-3 text-right font-medium text-slate-600">₹{shownPurchase.toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3 text-right font-black text-indigo-700">₹{shownSales.toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3 text-right font-black text-emerald-700">₹{(shownSales * (partyMarginPercent / 100)).toLocaleString('en-IN', { maximumFractionDigits: 0 })}</td>
                  </>
                )}
                <td className={`px-4 py-3 text-right font-black ${
                  item.balance > 0 ? 'text-emerald-700' : item.balance < 0 ? 'text-rose-600' : 'text-slate-600'
                }`}>
                  {item.balance > 0 ? `₹${item.balance.toLocaleString('en-IN')} (लेने हैं)` :
                   item.balance < 0 ? `₹${Math.abs(item.balance).toLocaleString('en-IN')} (देने हैं)` :
                   '₹0 (चुकता)'}
                </td>
                <td className="px-4 py-3 text-center print:hidden">
                  <div className="flex items-center justify-center gap-1.5">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDirectShareParty(item);
                      }}
                      className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer shadow-xs active:scale-95"
                      title="व्हाट्सएप पर सीधा बकाया भेजें (बिना लेजर में जाए)"
                    >
                      <Share2 size={13} />
                      <span>शेयर</span>
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenStatement(item);
                      }}
                      className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white border border-indigo-200 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 transition cursor-pointer shadow-xs"
                      title="पूरा बिल व लेजर खाता खोलें"
                    >
                      <Eye size={13} />
                      <span>खाता खोलें</span>
                    </button>
                  </div>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* 📄 FULL ITEMIZED PARTY LEDGER STATEMENT MODAL */}
      {showStatementModal && statementParty && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex justify-center items-center z-50 p-3 sm:p-5 animate-in fade-in">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 bg-gradient-to-r from-slate-900 to-indigo-950 text-white flex justify-between items-start flex-wrap gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="p-1.5 bg-indigo-500/30 rounded-lg text-indigo-300">
                    <FileText size={18} />
                  </span>
                  <h2 className="text-lg sm:text-xl font-black">{statementParty.partyName || statementParty.name}</h2>
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-white/20 text-white capitalize">
                    {statementParty.partyType || 'customer'}
                  </span>
                </div>
                <p className="text-xs text-indigo-200 mt-1 flex items-center gap-2">
                  <span>📞 {statementParty.phone || statementParty.mobileNumber || 'कोई नंबर नहीं'}</span>
                  {statementParty.address && <span>• 📍 {statementParty.address}</span>}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleExportExcel}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow cursor-pointer transition"
                  title="एक्सेल (.xlsx) फाइल में लेजर डाउनलोड करें"
                >
                  <FileSpreadsheet size={14} /> <span>Excel लेजर</span>
                </button>
                <button
                  onClick={handleShareWhatsApp}
                  className="px-3 py-1.5 bg-emerald-600/80 hover:bg-emerald-600 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow cursor-pointer transition"
                  title="व्हाट्सएप पर स्टेटमेंट भेजें"
                >
                  <Share2 size={14} /> <span>WhatsApp</span>
                </button>
                <button
                  onClick={() => window.print()}
                  className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 border border-white/20 cursor-pointer transition"
                  title="प्रिंट या PDF डाउनलोड करें"
                >
                  <Printer size={14} /> <span>प्रिंट / PDF</span>
                </button>
                <button
                  onClick={() => setShowStatementModal(false)}
                  className="p-1.5 text-white/70 hover:text-white rounded-xl hover:bg-white/10 cursor-pointer transition"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            {/* Hidden File Input for Bill Photo Upload */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleFileUpload}
            />

            {/* Summary Cards */}
            {(() => {
              const isFilterActive = statementSiteFilter !== 'all' || statementPeriodFilter !== 'all' || statementStartDate || statementEndDate;
              const curBal = Number(statementParty.balance ?? statementParty.currentBalance ?? statementData?.currentBalance ?? 0);
              return (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-4 bg-slate-50 border-b border-slate-200 text-xs">
                  <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-xs">
                    <span className="text-[10px] text-slate-500 font-bold block">शुरूआती बैलेंस (Opening)</span>
                    <p className="text-sm font-black text-slate-800 mt-0.5">
                      ₹{(statementData?.openingBalance || statementParty.openingBalance || 0).toLocaleString('en-IN')}
                    </p>
                  </div>
                  <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-xs">
                    <span className="text-[10px] text-indigo-600 font-bold block">
                      कुल बिल (Debit) {isFilterActive && <span className="text-amber-600 font-normal">(फ़िल्टर)</span>}
                    </span>
                    <p className="text-sm font-black text-indigo-700 mt-0.5">
                      ₹{(isFilterActive ? filteredDebit : (statementData?.totalDebit || 0)).toLocaleString('en-IN')}
                    </p>
                    {isFilterActive && (
                      <span className="text-[9px] text-slate-400">कुल: ₹{(statementData?.totalDebit || 0).toLocaleString('en-IN')}</span>
                    )}
                  </div>
                  <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-xs">
                    <span className="text-[10px] text-emerald-600 font-bold block">
                      कुल जमा (Credit) {isFilterActive && <span className="text-amber-600 font-normal">(फ़िल्टर)</span>}
                    </span>
                    <p className="text-sm font-black text-emerald-700 mt-0.5">
                      ₹{(isFilterActive ? filteredCredit : (statementData?.totalCredit || 0)).toLocaleString('en-IN')}
                    </p>
                    {isFilterActive && (
                      <span className="text-[9px] text-slate-400">कुल: ₹{(statementData?.totalCredit || 0).toLocaleString('en-IN')}</span>
                    )}
                  </div>
                  <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-xs">
                    <span className="text-[10px] text-rose-600 font-bold block">
                      {isFilterActive ? 'अवधि बाकी (Period Net)' : 'मौजूदा बाकी (Net Due)'}
                    </span>
                    <p className={`text-sm font-black mt-0.5 ${
                      (isFilterActive ? filteredNet : curBal) > 0 ? 'text-emerald-700' : 'text-rose-600'
                    }`}>
                      ₹{Math.abs(isFilterActive ? filteredNet : curBal).toLocaleString('en-IN')}
                      <span className="text-[10px] font-normal ml-1">
                        {(isFilterActive ? filteredNet : curBal) > 0 ? '(लेने हैं)' : '(देने हैं)'}
                      </span>
                    </p>
                    {isFilterActive && (
                      <span className="text-[9px] text-slate-500 font-medium">
                        समग्र: ₹{Math.abs(curBal).toLocaleString('en-IN')}
                      </span>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Party Profitability Calculator Banner (Automatic - Zero manual bill editing) */}
            {(() => {
              const isFilterActive = statementSiteFilter !== 'all' || statementPeriodFilter !== 'all' || statementStartDate || statementEndDate;
              const billTotal = isFilterActive ? filteredDebit : (statementData?.totalDebit || 0);
              if (billTotal <= 0) return null;
              const marginNum = Math.max(0, Math.min(100, Number(partyMarginPercent) || 15));
              const partyProfit = Math.round(billTotal * (marginNum / 100));
              const partyCOGS = billTotal - partyProfit;

              return (
                <div className="mx-4 my-2.5 p-3 bg-gradient-to-r from-emerald-50 via-teal-50 to-indigo-50 border border-emerald-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs shadow-xs">
                  <div className="flex items-center gap-2">
                    <span className="p-1.5 bg-emerald-600 text-white rounded-lg font-black text-[11px] shadow-xs">
                      💰 पार्टी मुनाफ़ा विश्लेषक
                    </span>
                    <div>
                      <span className="text-slate-800 font-bold block">
                        इस पार्टी से कुल बिक्री: <strong className="text-indigo-900">₹{billTotal.toLocaleString('en-IN')}</strong>
                      </span>
                      <span className="text-[10px] text-slate-500">
                        बिना किसी बिल को खोले पूरे खाते पर ऑटोमैटिक गणना
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5 bg-white px-2 py-1 rounded-lg border border-slate-200 shadow-xs">
                      <span className="text-slate-600 font-bold text-[11px]">मार्जिन %:</span>
                      <input
                        type="number"
                        min="1"
                        max="99"
                        value={partyMarginPercent}
                        onChange={(e) => {
                          const val = e.target.value;
                          setPartyMarginPercent(val);
                          try {
                            localStorage.setItem("vb_custom_gross_margin_percent", String(val));
                          } catch (err) {}
                        }}
                        className="w-12 px-1 py-0.5 text-center font-black text-emerald-800 bg-emerald-50 border border-emerald-400 rounded focus:outline-none text-xs"
                      />
                      <span className="font-bold text-slate-600">%</span>
                    </div>

                    <div className="text-right">
                      <span className="text-emerald-700 font-black text-sm block">
                        शुद्ध मुनाफ़ा ({marginNum}%): ₹{partyProfit.toLocaleString('en-IN')}
                      </span>
                      <span className="text-[10px] text-slate-600 font-medium">
                        (ऑटोमैटिक खरीद लागत {100 - marginNum}%: ₹{partyCOGS.toLocaleString('en-IN')})
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* 🔍 FILTER BAR: Site, Financial Year & Custom Dates */}
            <div className="p-3 bg-indigo-50/60 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                {/* Site Filter Dropdown */}
                <div className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded-xl border border-slate-200 shadow-xs">
                  <MapPin size={13} className="text-indigo-600 shrink-0" />
                  <span className="font-bold text-slate-600 text-[11px]">साइट:</span>
                  <select
                    value={statementSiteFilter}
                    onChange={(e) => setStatementSiteFilter(e.target.value)}
                    className="bg-transparent font-bold text-indigo-700 outline-none cursor-pointer text-xs pr-1"
                  >
                    <option value="all">सभी साइटें ({statementData?.transactions?.length || 0})</option>
                    {availableSites.map(s => (
                      <option key={s.name} value={s.name}>
                        {s.name} ({s.count})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Financial Year / Period Dropdown */}
                <div className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded-xl border border-slate-200 shadow-xs">
                  <Calendar size={13} className="text-indigo-600 shrink-0" />
                  <span className="font-bold text-slate-600 text-[11px]">अवधि:</span>
                  <select
                    value={statementPeriodFilter}
                    onChange={(e) => setStatementPeriodFilter(e.target.value)}
                    className="bg-transparent font-bold text-indigo-700 outline-none cursor-pointer text-xs pr-1"
                  >
                    <option value="all">सभी समय (All Time)</option>
                    <option value="FY2425">FY 2024-25 (01/04/24 - 31/03/25)</option>
                    <option value="FY2526">FY 2025-26 (01/04/25 - 31/03/26)</option>
                    <option value="FY2627">FY 2026-27 (01/04/26 - 31/03/27)</option>
                    <option value="custom">📅 कस्टम तारीख चुनें (Custom Date)</option>
                  </select>
                </div>

                {/* Custom Date Pickers */}
                {statementPeriodFilter === "custom" && (
                  <div className="flex items-center gap-1.5 bg-white px-2 py-1 rounded-xl border border-slate-200 shadow-xs animate-in fade-in">
                    <input
                      type="date"
                      value={statementStartDate}
                      onChange={(e) => setStatementStartDate(e.target.value)}
                      className="border border-slate-200 rounded px-1.5 py-0.5 text-xs text-slate-700 outline-none"
                      title="प्रारंभिक तारीख"
                    />
                    <span className="text-slate-400 font-bold text-[11px]">से</span>
                    <input
                      type="date"
                      value={statementEndDate}
                      onChange={(e) => setStatementEndDate(e.target.value)}
                      className="border border-slate-200 rounded px-1.5 py-0.5 text-xs text-slate-700 outline-none"
                      title="अंतिम तारीख"
                    />
                  </div>
                )}

                {/* Reset Filters Button */}
                {(statementSiteFilter !== "all" || statementPeriodFilter !== "all" || statementStartDate || statementEndDate) && (
                  <button
                    onClick={() => {
                      setStatementSiteFilter("all");
                      setStatementPeriodFilter("all");
                      setStatementStartDate("");
                      setStatementEndDate("");
                    }}
                    className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl font-bold cursor-pointer transition text-[11px]"
                    title="फ़िल्टर हटाएं"
                  >
                    <RotateCcw size={12} /> रीसेट
                  </button>
                )}
              </div>

              {/* Filter Counter */}
              <div className="text-[11px] font-bold text-slate-500 ml-auto">
                दिखा रहे हैं: <span className="text-indigo-700">{filteredStatementTransactions.length}</span> / {statementData?.transactions?.length || 0}
              </div>
            </div>

            {/* Transactions List */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {statementLoading ? (
                <div className="py-16 text-center text-slate-400 font-bold text-sm">
                  लेजर स्टेटमेंट लोड हो रहा है...
                </div>
              ) : filteredStatementTransactions.length === 0 ? (
                <div className="py-16 text-center text-slate-400 font-medium text-xs">
                  चयनित फ़िल्टर (साइट या अवधि) के अनुसार कोई प्रविष्टि नहीं मिली।
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px] border-b">
                      <tr>
                        <th className="px-3 py-2.5">दिनांक (Date)</th>
                        <th className="px-3 py-2.5">प्रकार (Type)</th>
                        <th className="px-3 py-2.5">रेफरेंस / बिल #</th>
                        <th className="px-3 py-2.5">अवधि / स्थिति</th>
                        <th className="px-3 py-2.5 max-w-[180px] lg:max-w-[240px] truncate" title="विवरण व टिप्पणी">विवरण (Details)</th>
                        <th className="px-3 py-2.5 text-center">साइट (Site)</th>
                        <th className="px-3 py-2.5 text-right">बिल (Debit ₹)</th>
                        <th className="px-3 py-2.5 text-right">जमा (Credit ₹)</th>
                        <th className="px-3 py-2.5 text-right">बाकी (Balance ₹)</th>
                        <th className="px-3 py-2.5 text-center">📷 पर्ची / फोटो</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredStatementTransactions.map((tx, idx) => {
                        const isSale = tx.type === 'sale';
                        const isPurchase = tx.type === 'purchase';
                        const isReceipt = tx.type === 'receipt' || tx.credit > 0;
                        const formattedDate = tx.date ? new Date(tx.date).toLocaleDateString('hi-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
                        const siteStr = (tx.siteName || '').trim();

                        return (
                          <tr key={tx._id || idx} className="hover:bg-slate-50/80 transition">
                            <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-700">
                              {formattedDate}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                isSale ? 'bg-indigo-100 text-indigo-700' :
                                isPurchase ? 'bg-amber-100 text-amber-800' :
                                isReceipt ? 'bg-emerald-100 text-emerald-800' :
                                'bg-rose-100 text-rose-800'
                              }`}>
                                {isSale ? '🛒 बिक्री बिल' : isPurchase ? '🏢 खरीद बिल' : isReceipt ? '🟢 मुझे मिले' : '🔴 मैंने दिए'}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 font-bold text-slate-800 whitespace-nowrap">
                              {tx.refNo || '-'}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {(() => {
                                if (!tx.date) return <span className="text-slate-400">-</span>;
                                const daysAgo = Math.max(0, Math.floor((new Date() - new Date(tx.date)) / (1000 * 60 * 60 * 24)));
                                const isDebit = Number(tx.debit) > 0;
                                const isCredit = Number(tx.credit) > 0;
                                if (isDebit) {
                                  return (
                                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 ${
                                      daysAgo > 20 ? 'bg-rose-100 text-rose-800 border border-rose-300' :
                                      daysAgo > 7 ? 'bg-amber-100 text-amber-800 border border-amber-300' :
                                      'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                    }`}>
                                      <span>⏳ {daysAgo} दिन</span>
                                    </span>
                                  );
                                }
                                if (isCredit) {
                                  return (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 inline-flex items-center gap-1">
                                      <span>✅ जमा ({daysAgo}d)</span>
                                    </span>
                                  );
                                }
                                return <span className="text-slate-400 text-[10px]">{daysAgo} दिन</span>;
                              })()}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 max-w-xs truncate" title={tx.details}>
                              {tx.details || '-'}
                            </td>
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              {siteStr ? (
                                <span className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${
                                  siteStr === 'COMPLEX' ? 'bg-purple-100 text-purple-700 border border-purple-200' :
                                  siteStr === 'PWD' ? 'bg-amber-100 text-amber-800 border border-amber-200' :
                                  siteStr === 'PAINT' ? 'bg-blue-100 text-blue-700 border border-blue-200' :
                                  siteStr === 'S' ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' :
                                  siteStr.includes('%') ? 'bg-rose-100 text-rose-700 border border-rose-200' :
                                  'bg-slate-100 text-slate-700 border border-slate-200'
                                }`}>
                                  🏗️ {siteStr}
                                </span>
                              ) : (
                                <span className="text-slate-300 text-[10px]">-</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-black text-rose-600 whitespace-nowrap">
                              {tx.debit > 0 ? `₹${tx.debit.toLocaleString('en-IN')}` : '-'}
                            </td>
                            <td className="px-3 py-2.5 text-right font-black text-emerald-700 whitespace-nowrap">
                              {tx.credit > 0 ? `₹${tx.credit.toLocaleString('en-IN')}` : '-'}
                            </td>
                            <td className="px-3 py-2.5 text-right font-black text-slate-900 whitespace-nowrap">
                              ₹{Math.abs(Number(tx.runningBalance || 0)).toLocaleString('en-IN')}
                              <span className="text-[9px] font-medium ml-1 text-slate-400">
                                {Number(tx.runningBalance || 0) >= 0 ? 'Dr' : 'Cr'}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              {uploadingTxId === tx._id ? (
                                <span className="text-[10px] text-indigo-600 font-bold flex items-center justify-center gap-1">
                                  <Loader2 size={12} className="animate-spin" /> अपलोडिंग...
                                </span>
                              ) : (tx.billImageUrl || (tx.billImageUrls && tx.billImageUrls[0])) ? (
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const pImg = tx.billImageUrl || (tx.billImageUrls && tx.billImageUrls[0]);
                                      setPreviewBillImage(getWebSafeImageUrl(pImg));
                                      setPreviewBillDetails({
                                        refNo: tx.refNo || "-",
                                        date: formattedDate,
                                        amount: tx.debit > 0 ? `₹${tx.debit.toLocaleString('en-IN')}` : `₹${tx.credit.toLocaleString('en-IN')}`,
                                        partyName: statementParty.partyName || statementParty.name
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg font-bold text-[10px] border border-indigo-200 transition cursor-pointer"
                                    title="पर्ची देखें व डाउनलोड करें"
                                  >
                                    <Eye size={11} /> 📷 देखें
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTargetUploadTx(tx);
                                      fileInputRef.current?.click();
                                    }}
                                    className="p-1 text-slate-400 hover:text-indigo-600 rounded transition cursor-pointer"
                                    title="दूसरी पर्ची बदलें"
                                  >
                                    <RotateCcw size={11} />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTargetUploadTx(tx);
                                    fileInputRef.current?.click();
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 rounded-lg font-bold text-[10px] border border-dashed border-slate-300 hover:border-indigo-300 transition cursor-pointer"
                                  title="इस बिल की फोटो / पर्ची लगाएं"
                                >
                                  <Camera size={11} /> + पर्ची लगाएं
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-3.5 bg-slate-50 border-t border-slate-200 flex justify-between items-center text-xs">
              <span className="text-slate-500">
                प्रदर्शित प्रविष्टियाँ: <strong className="text-slate-800">{filteredStatementTransactions.length}</strong> / कुल: <strong>{(statementData?.transactions || []).length}</strong>
              </span>
              <button
                onClick={() => setShowStatementModal(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl font-bold cursor-pointer transition"
              >
                बंद करें (Close)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 📷 FULL-SCREEN BILL PHOTO VIEWER MODAL WITH DIRECT DOWNLOAD */}
      {previewBillImage && (
        <div className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 animate-in fade-in">
          <div className="bg-white rounded-3xl p-4 sm:p-5 max-w-lg w-full shadow-2xl relative border border-slate-200">
            <div className="flex justify-between items-start pb-3 border-b border-slate-100 mb-3">
              <div>
                <h3 className="font-black text-sm text-slate-800 flex items-center gap-1.5">
                  <span>📷</span> बिल / रसीद फोटो (Bill Image)
                </h3>
                {previewBillDetails && (
                  <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                    पार्टी: <strong className="text-slate-700">{previewBillDetails.partyName}</strong> • {previewBillDetails.refNo} • {previewBillDetails.date} ({previewBillDetails.amount})
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setPreviewBillImage(null);
                  setPreviewBillDetails(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            <div className="max-h-[65vh] overflow-auto flex items-center justify-center bg-slate-50 rounded-2xl p-2 border border-slate-200">
              <img
                src={getWebSafeImageUrl(previewBillImage)}
                alt="Bill Photo"
                className="max-h-[60vh] w-auto object-contain rounded-xl shadow-md"
              />
            </div>

            <div className="mt-3.5 flex justify-between items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setPreviewBillImage(null);
                  setPreviewBillDetails(null);
                }}
                className="px-4 py-2 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50 cursor-pointer"
              >
                बंद करें (Close)
              </button>
              <a
                href={getWebSafeImageUrl(previewBillImage)}
                download={`Bill_${previewBillDetails?.refNo || 'receipt'}.jpg`}
                target="_blank"
                rel="noreferrer"
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Download size={14} /> ⬇️ बिल फोटो डाउनलोड करें
              </a>
            </div>
          </div>
        </div>
      )}

      {/* 🔔 QUICK SHARE TOAST NOTIFICATION */}
      {quickShareToast && (
        <div className="fixed bottom-6 right-6 z-[120] bg-slate-900 text-white px-4 py-3 rounded-2xl shadow-2xl text-xs font-bold flex items-center gap-2 border border-slate-700 animate-in fade-in slide-in-from-bottom-2">
          <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
          <span>{quickShareToast}</span>
        </div>
      )}

      {/* 📱 QUICK SHARE PHONE PROMPT MODAL (WHEN PARTY HAS NO PHONE SAVED) */}
      {showQuickSharePhoneModal && quickShareParty && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex justify-center items-center z-[110] p-4 animate-in fade-in">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-sm p-5 border border-slate-200 space-y-4">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-black text-slate-900 text-sm flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-emerald-600" />
                <span>{quickShareParty.partyName || quickShareParty.name}</span>
              </h3>
              <button
                onClick={() => {
                  setShowQuickSharePhoneModal(false);
                  setQuickShareParty(null);
                }}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="bg-emerald-50 p-3 rounded-2xl border border-emerald-200 text-xs">
              <span className="text-[11px] font-bold text-emerald-950 block">कुल हिसाब बकाया:</span>
              <span className="text-base font-black text-emerald-800 mt-0.5 block">
                {Number(quickShareParty.balance ?? quickShareParty.currentBalance ?? 0) > 0
                  ? `₹${Number(quickShareParty.balance ?? quickShareParty.currentBalance ?? 0).toLocaleString('en-IN')} (लेने हैं)`
                  : Number(quickShareParty.balance ?? quickShareParty.currentBalance ?? 0) < 0
                  ? `₹${Math.abs(Number(quickShareParty.balance ?? quickShareParty.currentBalance ?? 0)).toLocaleString('en-IN')} (देने हैं)`
                  : '₹0.00 (हिसाब चुकता)'}
              </span>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                WhatsApp मोबाइल नंबर दर्ज करें:
              </label>
              <div className="flex items-center gap-1.5 border border-slate-300 rounded-xl p-2.5 bg-white focus-within:ring-2 focus-within:ring-emerald-500">
                <span className="text-xs font-bold text-slate-500 pl-1">+91</span>
                <input
                  type="tel"
                  maxLength={10}
                  placeholder="10-अंकीय मोबाइल नंबर"
                  value={quickSharePhone}
                  onChange={(e) => setQuickSharePhone(e.target.value.replace(/[^0-9]/g, ''))}
                  className="w-full text-sm font-mono font-bold text-slate-800 focus:outline-none"
                  autoFocus
                />
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => {
                  const text = generatePartyDetailedWhatsAppText(quickShareParty, quickShareParty?.statementData);
                  navigator.clipboard.writeText(text);
                  setQuickShareToast("📋 हिसाब टेक्स्ट कॉपी हो गया!");
                  setTimeout(() => setQuickShareToast(''), 3000);
                  setShowQuickSharePhoneModal(false);
                }}
                className="px-3 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl flex items-center gap-1 cursor-pointer"
              >
                <Copy size={13} />
                <span>कॉपी</span>
              </button>

              <button
                type="button"
                disabled={!quickSharePhone || quickSharePhone.length < 10}
                onClick={async () => {
                  const text = generatePartyDetailedWhatsAppText(quickShareParty, quickShareParty?.statementData);
                  await sendReportWhatsAppMessage(quickSharePhone, text, quickShareParty?.partyName || quickShareParty?.name || 'पार्टी');
                  setShowQuickSharePhoneModal(false);
                  setQuickShareParty(null);
                }}
                className="flex-1 py-2.5 bg-[#25D366] hover:bg-green-600 text-white font-black text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-md disabled:opacity-50 active:scale-95 cursor-pointer"
              >
                <MessageSquare size={15} />
                <span>WhatsApp पर भेजें</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PartyWiseReportPage;
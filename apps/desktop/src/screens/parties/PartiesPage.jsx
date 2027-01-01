import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import api from '../../services/api';
import { Plus, Search, User, Phone, Edit, Trash2, Calendar, DollarSign, X, CreditCard, FileText, Printer, Share2, Image as ImageIcon, Eye, UploadCloud, CheckCircle2, Download, FileSpreadsheet, Upload, AlertCircle, MapPin, RotateCcw, Filter, ArrowLeft, Copy, Check, MessageSquare, RefreshCw, ChevronLeft, ChevronRight, DownloadCloud, Layers, Camera, QrCode, Send, Clock, Mic, Bot, Volume2 } from 'lucide-react';
import { syncQueue, formatCompanyContactsWhatsApp } from "@repo/shared";
import CreditLimitHubModal from '../../components/modals/CreditLimitHubModal';
import TradeContactTaggerModal from '../../components/modals/TradeContactTaggerModal';
import AiCallCommandModal from '../../components/modals/AiCallCommandModal';
import VyaparStampManagerModal from '../../components/modals/VyaparStampManagerModal';
import { getWebSafeImageUrl, compressImageFile, isPdfUrl } from '../../utils/photoStorage';
import { storageManager, normalizePartyKey } from '../../services/storageManager';
import { useCompany } from '../../contexts/CompanyContext';
import { downloadOrPrintA4Statement } from '../../utils/statementPdfGenerator';
import {
  getPartyVillageLabel,
  getPartyNetBalance,
  matchesPartyDateFilter,
  sortPartiesByMode,
  buildCityWiseSummary,
  buildVillageGroupedParties,
  exportPartiesListExcelOrPrint,
  exportVillageGroupedHtmlOrWhatsApp,
  getPartyDaysOld
} from '../../utils/partyLedgerHelpers';

export const openWhatsAppDirectly = (phoneNumber, text) => {
  const cleanPhone = (phoneNumber || '').replace(/[^0-9]/g, '');
  const hasPhone = cleanPhone && cleanPhone !== '9999999999' && cleanPhone.length >= 10;
  const phoneParam = hasPhone ? (cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone) : '';

  const fullText = String(text || '');
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(fullText).catch(() => {});
    }
  } catch (e) {}

  let safeText = fullText;
  if (encodeURIComponent(safeText).length > 3500) {
    safeText = fullText.slice(0, 1200) + "\n...\n_(पूरा विस्तृत विवरण क्लिपबोर्ड पर कॉपी हो गया है — जरूरत पड़ने पर Paste करें)_";
  }

  const url = phoneParam
    ? `https://api.whatsapp.com/send?phone=${phoneParam}&text=${encodeURIComponent(safeText)}`
    : `https://api.whatsapp.com/send?text=${encodeURIComponent(safeText)}`;

  if (window.electron && typeof window.electron.openExternal === 'function') {
    window.electron.openExternal(url);
    return true;
  }

  try {
    const win = window.open(url, '_blank', 'noopener,noreferrer');
    if (win) return true;
  } catch (e) {}

  try {
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch (e) {
    window.location.href = url;
    return true;
  }
};

export const generatePartyDetailedWhatsAppText = (party, statementData, options = {}) => {
  const {
    includeAddress = true,
    includeGps = true,
    includeCallingPhone = true,
    includeBills = true,
    includeOverdueWarning = true,
    includeUpi = true,
    includeOnlineLink = true,
  } = options;

  const name = party.name || party.partyName || "सम्मानित ग्राहक";
  const bal = Number(party.balance ?? party.currentBalance ?? statementData?.currentBalance ?? 0);
  const isSupplier = (party.partyType === "supplier" || party.type === "supplier");
  const isDue = bal > 0;
  const isAdvance = bal < 0;
  const absBal = Math.abs(bal);

  const shopName = statementData?.company?.name || "";
  const shopPhone = statementData?.company?.whatsappBusinessNumber || statementData?.company?.phone || "";
  const callingPhone = statementData?.company?.callingContactNumber || "";
  const shopAddress = statementData?.company?.address || "";
  const mapLocationUrl = statementData?.company?.mapLocationUrl || "";
  const upiId = statementData?.company?.upiId ? String(statementData.company.upiId).trim() : "";

  const dateStr = new Date().toLocaleDateString('hi-IN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });

  const pId = String(statementData?.party?._id || party?._id || party?.id || "").trim();
  const publicStatementUrl = `https://monorapo-accountingapp-1-web.vercel.app/statement/${pId}`;

  // Analyze transactions for aging & delay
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
  if (includeAddress && shopAddress) text += `📍 पता: ${shopAddress}\n`;
  if (includeGps && mapLocationUrl) text += `🗺️ दुकान लोकेशन (Google Maps): ${mapLocationUrl}\n`;
  if (shopPhone) text += `💬 WhatsApp: *${shopPhone}*\n`;
  if (includeCallingPhone && callingPhone && callingPhone !== shopPhone) text += `📞 कॉल / संपर्क हेतु: *${callingPhone}*\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━\n` +
    `📋 *खाता विवरण (Statement of Account)*\n`;

  if (isSupplier) {
    text += `⚖️ *कुल देय राशि:* *₹${absBal.toLocaleString('en-IN')} ${bal < 0 ? '(देने हैं / Payable)' : '(एडवांस जमा)'}*\n`;
  } else {
    text += `⚖️ *वर्तमान कुल बकाया:* *₹${absBal.toLocaleString('en-IN')} ${isDue ? '(लेने हैं / Debit)' : isAdvance ? '(एडवांस जमा)' : '(चुकता)'}*\n`;
  }

  text += `📅 *विवरण दिनांक:* ${dateStr}\n` +
    `━━━━━━━━━━━━━━━━━━━━━\n`;

  if (includeBills && billEntriesText) {
    text += `📜 *बिल व बकाया विवरण:*\n` +
      `${billEntriesText}` +
      `━━━━━━━━━━━━━━━━━━━━━\n`;
  }

  if (isDue && !isSupplier) {
    text += `🔴 *कुल बकाया राशि:* *₹${absBal.toLocaleString('en-IN')}*\n`;
    if (includeOverdueWarning && oldestOverdueDays > 0) {
      text += `⚠️ *विनम्र निवेदन:* आपका बिल पिछले *${oldestOverdueDays} दिनों से बकाया* चल रहा है। कृपया व्यापारिक संबंध बनाए रखने हेतु इसका जल्द से जल्द भुगतान करने का कष्ट करें। 🙏\n\n`;
    } else {
      text += `⚠️ *निवेदन:* कृपया उपरोक्त शेष राशि का शीघ्र भुगतान करने का कष्ट करें। 🙏\n\n`;
    }

    if (includeUpi && upiId) {
      text += `📱 *ऑनलाइन भुगतान (Google Pay / PhonePe / Paytm / BHIM):*\n` +
        `UPI ID: *${upiId}*\n` +
        `👉 *1-क्लिक भुगतान लिंक:* upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(shopName || 'Merchant')}&am=${absBal}&cu=INR\n\n`;
    }
  } else if (isSupplier && bal < 0) {
    text += `🔴 *कुल भुगतान देय:* *₹${absBal.toLocaleString('en-IN')}*\n` +
      `कृपया हिसाब का मिलान कर लें।\n\n`;
  } else if (isAdvance) {
    text += `🟢 आपका अग्रिम जमा हमारे पास सुरक्षित है। धन्यवाद!\n\n`;
  } else {
    text += `🟢 आपका हिसाब पूर्णतः चुकता (₹0.00) है। समय पर भुगतान हेतु धन्यवाद!\n\n`;
  }

  if (includeOnlineLink) {
    text += `🌐 *पूरा लेजर देखने, बिल पर्ची व A4 PDF डाउनलोड करने के लिए यहाँ क्लिक करें:*\n` +
      `${publicStatementUrl}\n\n`;
  }

  text += `धन्यवाद! 🙏\n` +
    `*- ${shopName || 'दुकानदार'}${includeAddress && shopAddress ? `, ${shopAddress}` : ""}*`;

  return text;
};

export const generatePartyQuickBalanceText = generatePartyDetailedWhatsAppText;

export default function PartiesPage() {
  const navigate = useNavigate();
  const { selectedCompany, updateCompany } = useCompany() || {};
  const [showQuickSettings, setShowQuickSettings] = useState(false);
  const [quickUpiInput, setQuickUpiInput] = useState('');
  const [quickGpsInput, setQuickGpsInput] = useState('');
  const [savingQuickSetting, setSavingQuickSetting] = useState(false);
  const [parties, setParties] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [showCreditLimitHub, setShowCreditLimitHub] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterTypeState] = useState(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      return sp.get('filter') || sessionStorage.getItem('desktop_party_filter_tab') || 'all';
    } catch (e) {
      return 'all';
    }
  });

  const setFilterType = useCallback((tab) => {
    try {
      sessionStorage.setItem('desktop_party_filter_tab', tab);
      const url = new URL(window.location.href);
      if (tab === 'all') {
        url.searchParams.delete('filter');
      } else {
        url.searchParams.set('filter', tab);
      }
      window.history.replaceState({}, '', url.toString());
    } catch (e) {}
    setFilterTypeState(tab);
  }, []);

  // 📲 WhatsApp Background QR Engine States & Methods
  const [showWhatsAppQrModal, setShowWhatsAppQrModal] = useState(false);
  const [waStatus, setWaStatus] = useState({
    isConnected: false,
    status: 'DISCONNECTED',
    qrDataUrl: null,
    userPhone: null
  });
  const [loadingWaAction, setLoadingWaAction] = useState(false);
  const [directWaSending, setDirectWaSending] = useState(false);
  const [directWaSuccessMsg, setDirectWaSuccessMsg] = useState('');
  const [quickShareToast, setQuickShareToast] = useState('');
  const quickToastTimerRef = useRef(null);
  const addNameInputRef = useRef(null);
  const editNameInputRef = useRef(null);
  const showNonBlockingToast = useCallback((msg, duration = 4500) => {
    setQuickShareToast(String(msg || ''));
    if (quickToastTimerRef.current) clearTimeout(quickToastTimerRef.current);
    quickToastTimerRef.current = setTimeout(() => setQuickShareToast(''), duration);
  }, []);
  const [showQuickSharePhoneModal, setShowQuickSharePhoneModal] = useState(false);
  const [quickShareParty, setQuickShareParty] = useState(null);
  const [quickSharePhone, setQuickSharePhone] = useState('');
  const [quickShareMessageText, setQuickShareMessageText] = useState('');
  const [waShareMode, setWaShareMode] = useState(() => {
    try {
      return localStorage.getItem('vb_wa_share_mode') === 'pdf' ? 'pdf' : 'text';
    } catch (e) {
      return 'text';
    }
  });

  const updateWaShareMode = (mode) => {
    const normalized = mode === 'pdf' ? 'pdf' : 'text';
    setWaShareMode(normalized);
    try { localStorage.setItem('vb_wa_share_mode', normalized); } catch (e) {}
  };

  const resolveValidPartyPhone = (...partyObjs) => {
    for (const obj of partyObjs) {
      if (!obj) continue;
      const candidates = [obj.mobileNumber, obj.phone, obj.alternatePhone];
      for (const c of candidates) {
        const clean = String(c || '').replace(/[^0-9]/g, '');
        if (clean.length >= 10 && clean !== '9999999999') {
          return clean;
        }
      }
    }
    return '';
  };

  // Top & Bottom synced table scrollbars + sticky action column
  const topTableScrollRef = useRef(null);
  const mainTableScrollRef = useRef(null);
  const tableElementRef = useRef(null);
  const syncingScrollRef = useRef(false);
  const [tableScrollWidth, setTableScrollWidth] = useState(0);

  // 🤖 Party AI Call & Follow-up Modal State
  const [showAiCallModal, setShowAiCallModal] = useState(false);
  const [aiCallParty, setAiCallParty] = useState(null);
  const [aiCallScript, setAiCallScript] = useState('');
  const [aiCallPromiseDate, setAiCallPromiseDate] = useState('');
  const [aiCallNotes, setAiCallNotes] = useState('');
  const [aiCallStatusInput, setAiCallStatusInput] = useState('called');
  const [savingAiCall, setSavingAiCall] = useState(false);

  const buildPartyAiScript = (party) => {
    const shopName = selectedCompany?.businessName || selectedCompany?.name || 'हमारी दुकान';
    const bal = Number(party?.currentBalance ?? party?.balance ?? 0);
    const absBal = Math.abs(bal);
    const isSupp = (party?.partyType || party?.type) === 'supplier';
    if (bal > 0 && !isSupp) {
      return `नमस्ते ${party?.name || 'जी'}! मैं ${shopName} की ओर से AI असिस्टेंट बोल रहा हूँ। आपके खाते में ₹${absBal.toLocaleString('en-IN')} की राशि बकाया है। कृपया भुगतान की संभावित तारीख बताएं ताकि हम आपके खाते में अपडेट कर सकें। धन्यवाद!`;
    }
    if (bal < 0 && isSupp) {
      return `नमस्ते ${party?.name || 'जी'}! मैं ${shopName} से बोल रहा हूँ। आपके सप्लायर खाते का ₹${absBal.toLocaleString('en-IN')} का विवरण कन्फर्म करने और अगले ऑर्डर के लिए कॉल किया गया है। धन्यवाद!`;
    }
    return `नमस्ते ${party?.name || 'जी'}! मैं ${shopName} की ओर से AI असिस्टेंट बोल रहा हूँ। आपके खाते से संबंधित जानकारी व नए ऑर्डर के लिए संपर्क किया गया है। धन्यवाद!`;
  };

  const handleOpenAiCallModal = (party) => {
    if (!party) return;
    setAiCallParty(party);
    setAiCallScript(buildPartyAiScript(party));
    setAiCallPromiseDate(party.nextFollowUpDate ? String(party.nextFollowUpDate).slice(0, 10) : '');
    setAiCallNotes(party.followUpNotes || '');
    setAiCallStatusInput(party.callStatus && party.callStatus !== 'pending' ? party.callStatus : 'called');
    setShowAiCallModal(true);
  };

  const handleSpeakAiScript = (text) => {
    try {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'hi-IN';
        utter.rate = 0.95;
        window.speechSynthesis.speak(utter);
      } else {
        alert('आपके ब्राउज़र में वॉइस प्लेबैक उपलब्ध नहीं है।');
      }
    } catch (e) {}
  };

  const handleTriggerPartyAiCall = async () => {
    if (!aiCallParty) return;
    const pId = aiCallParty._id || aiCallParty.id;
    setSavingAiCall(true);
    try {
      const res = await api.post(`/api/party/${pId}/ai-call`, {
        callStatus: aiCallPromiseDate ? 'promised' : aiCallStatusInput,
        nextFollowUpDate: aiCallPromiseDate || undefined,
        followUpNotes: aiCallNotes.trim() || undefined
      });
      if (res?.data?.aiScript) {
        setAiCallScript(res.data.aiScript);
      }
      setQuickShareToast(`🤖 ${aiCallParty.name} के लिए AI फॉलो-अप कॉल व रिमाइंडर सेव हो गया!`);
      setTimeout(() => setQuickShareToast(''), 4000);
      setShowAiCallModal(false);
      fetchParties();
    } catch (err) {
      alert('AI कॉल दर्ज करने में त्रुटि: ' + (err.response?.data?.message || err.message));
    } finally {
      setSavingAiCall(false);
    }
  };

  const syncTableHorizontalScroll = (source) => {
    if (syncingScrollRef.current) return;
    syncingScrollRef.current = true;
    const topEl = topTableScrollRef.current;
    const mainEl = mainTableScrollRef.current;
    if (source === 'top' && topEl && mainEl) {
      mainEl.scrollLeft = topEl.scrollLeft;
    } else if (source === 'main' && topEl && mainEl) {
      topEl.scrollLeft = mainEl.scrollLeft;
    }
    requestAnimationFrame(() => {
      syncingScrollRef.current = false;
    });
  };

  const slideTableBy = (deltaX) => {
    if (mainTableScrollRef.current) {
      mainTableScrollRef.current.scrollBy({ left: deltaX, behavior: 'smooth' });
    }
  };
  const [quickShareOptions, setQuickShareOptions] = useState({
    includeGps: true,
    includeUpi: true,
    includeBills: true,
    includeAddress: true,
    includeCallingPhone: true,
    includeOnlineLink: true,
    includeOverdueWarning: true
  });

  const toggleQuickShareOption = (key) => {
    const updated = { ...quickShareOptions, [key]: !quickShareOptions[key] };
    setQuickShareOptions(updated);
    if (quickShareParty) {
      const newText = generatePartyDetailedWhatsAppText(quickShareParty, quickShareParty?.statementData, updated);
      setQuickShareMessageText(newText);
    }
  };

  const handleDirectShareParty = async (party) => {
    if (!party) return;
    const phone = resolveValidPartyPhone(party);
    const hasValidPhone = Boolean(phone);
    
    setQuickShareToast(`⏳ ${party.name || 'पार्टी'} का खाता विवरण व बिल लोड हो रहे हैं...`);
    let stData = null;
    try {
      const pId = party._id || party.id;
      const res = await api.get(`/api/parties/public/${pId}/statement`);
      if (res?.data?.success) {
        stData = res.data;
      }
    } catch (e) {
      try {
        const pId = party._id || party.id;
        const res = await api.get(`/api/party/${pId}/statement`);
        if (res?.data) stData = res.data;
      } catch (e2) {}
    }

    const finalPhone = phone || resolveValidPartyPhone(stData?.party);
    const text = generatePartyDetailedWhatsAppText(party, stData, quickShareOptions);
    setQuickShareParty({ ...party, statementData: stData });
    setQuickSharePhone(finalPhone ? finalPhone.slice(-10) : '');
    setQuickShareMessageText(text);
    setShowQuickSharePhoneModal(true);
    setQuickShareToast('');
    fetchWhatsAppStatus();
  };

  const [waJustConnectedMsg, setWaJustConnectedMsg] = useState('');

  const fetchWhatsAppStatus = async () => {
    try {
      const res = await api.get('/api/whatsapp/status?channel=recovery');
      if (res?.data?.success || res?.data?.isConnected !== undefined) {
        const recoveryConn = Boolean(res.data.channels?.recovery?.isConnected);
        const billingConn = Boolean(res.data.channels?.billing?.isConnected);
        const marketingConn = Boolean(res.data.channels?.marketing?.isConnected);
        const effectiveConn = Boolean(res.data.isConnected || recoveryConn || billingConn || marketingConn);
        const effectivePhone = res.data.effectivePhone || res.data.userPhone ||
          (recoveryConn
            ? res.data.channels?.recovery?.userPhone
            : (billingConn ? res.data.channels?.billing?.userPhone : res.data.channels?.marketing?.userPhone));

        const nextStatus = effectiveConn ? 'CONNECTED' : (res.data.status || 'DISCONNECTED');
        const clearStale = nextStatus === 'PAIRING' || nextStatus === 'FAILED' || effectiveConn;
        if (!waStatus.isConnected && effectiveConn) {
          const p = effectivePhone || waStatus.userPhone || '';
          setWaJustConnectedMsg(`✅ WhatsApp ${p ? `(+91 ${String(p).slice(-10)}) ` : ''}सफलतापूर्वक कनेक्ट हो गया!`);
        } else if (!effectiveConn) {
          setWaJustConnectedMsg('');
        }
        setWaStatus(prev => ({
          isConnected: effectiveConn,
          status: nextStatus,
          qrDataUrl: res.data.qrDataUrl || res.data.channels?.recovery?.qrDataUrl || res.data.channels?.billing?.qrDataUrl || res.data.channels?.marketing?.qrDataUrl || (clearStale ? null : prev.qrDataUrl) || null,
          userPhone: effectivePhone || prev.userPhone || null,
          isDedicated: recoveryConn,
          isInherited: !recoveryConn && (billingConn || marketingConn),
          activeConnectedChannel: res.data.activeConnectedChannel || (recoveryConn ? 'recovery' : (billingConn ? 'billing' : (marketingConn ? 'marketing' : null))),
          error: effectiveConn ? null : (res.data.error || null)
        }));
        return effectiveConn;
      }
    } catch (e) {}
    return false;
  };

  useEffect(() => {
    fetchWhatsAppStatus();
    const onFocus = () => fetchWhatsAppStatus();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [selectedCompany?._id]);

  const isWaPendingInBackground = !waStatus.isConnected && (waStatus.status === 'PAIRING' || waStatus.status === 'INITIALIZING');

  useEffect(() => {
    let timer = null;
    if ((showWhatsAppQrModal && !waStatus.isConnected) || isWaPendingInBackground) {
      timer = setInterval(fetchWhatsAppStatus, 1500);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [showWhatsAppQrModal, waStatus.isConnected, isWaPendingInBackground]);

  const handleOpenWhatsAppModal = () => {
    setShowWhatsAppQrModal(true);
    fetchWhatsAppStatus();
    if (!waStatus.isConnected && waStatus.status !== 'PAIRING') {
      handleStartWhatsAppSession(false);
    }
  };

  const handleStartWhatsAppSession = async (forceNew = false) => {
    setLoadingWaAction(true);
    setWaStatus(prev => {
      const keepStatus = !forceNew && (prev.status === 'PAIRING' || prev.status === 'CONNECTED' || prev.isConnected);
      return {
        ...prev,
        error: null,
        ...(forceNew ? { qrDataUrl: null, status: 'INITIALIZING' } : (!keepStatus ? { status: 'INITIALIZING' } : {}))
      };
    });
    try {
      const res = await api.post('/api/whatsapp/start-session', { channel: 'recovery', forceNew });
      if (res?.data?.success) {
        await fetchWhatsAppStatus();
      }
    } catch (err) {
      console.warn("WhatsApp session start warning:", err.message);
      setWaStatus(prev => ({ ...prev, status: 'FAILED', error: err.message || 'QR लोड नहीं हो सका' }));
    } finally {
      setLoadingWaAction(false);
    }
  };

  const handleDisconnectWhatsApp = async () => {
    if (!window.confirm("क्या आप वाकई इस कंपनी का WhatsApp डिस्कनेक्ट करना चाहते हैं?")) return;
    setLoadingWaAction(true);
    try {
      const res = await api.post('/api/whatsapp/disconnect', { channel: waStatus.isDedicated ? 'recovery' : (waStatus.activeConnectedChannel || 'recovery') });
      if (res?.data?.success) {
        setWaStatus({
          isConnected: false,
          status: 'DISCONNECTED',
          qrDataUrl: null,
          userPhone: null
        });
        alert("✅ WhatsApp सफलतापूर्वक डिस्कनेक्ट हो गया!");
      }
    } catch (err) {
      alert("डिस्कनेक्ट विफल: " + (err.response?.data?.error || err.message));
    } finally {
      setLoadingWaAction(false);
    }
  };

  const handleSendDirectWhatsApp = async () => {
    if (!statementParty) return false;
    const text = shareCustomText || generateStatementShareText(shareFormat, statementParty, filteredStatementTransactions);
    const targetPhone = (shareRecipientType === 'party'
      ? resolveValidPartyPhone(statementParty, statementData?.party)
      : String(shareCustomPhone || '').replace(/[^0-9]/g, ''));

    if (!targetPhone || targetPhone.length < 10) {
      alert("⚠️ इस पार्टी का वैध 10-अंकों का मोबाइल नंबर नहीं है! कृपया 'अन्य नंबर चुनें' से नंबर दर्ज करें या '+ नंबर जोड़ें' से सेव करें।");
      return false;
    }

    setDirectWaSending(true);
    setDirectWaSuccessMsg('');
    try {
      let isConn = waStatus.isConnected;
      if (!isConn) {
        isConn = await fetchWhatsAppStatus();
      }
      if (!isConn) {
        handleOpenWhatsAppModal();
        return false;
      }

      const res = await api.post('/api/whatsapp/send-direct', {
        toMobile: targetPhone,
        messageText: text,
        channel: waStatus.activeConnectedChannel || 'recovery',
        recipientName: statementParty?.name || 'ग्राहक',
        messageType: 'recovery'
      });
      if (res?.data?.success) {
        setDirectWaSuccessMsg(`✅ ${statementParty.name} के WhatsApp (${targetPhone.slice(-10)}) पर खाता विवरण बैकग्राउंड में भेज दिया गया!`);
        setTimeout(() => setDirectWaSuccessMsg(''), 6000);
        return true;
      } else {
        alert("WhatsApp संदेश भेजने में त्रुटि: " + (res?.data?.message || "कृपया पुनः प्रयास करें"));
        return false;
      }
    } catch (err) {
      if (err.response?.data?.isQrRequired) {
        await fetchWhatsAppStatus();
        handleOpenWhatsAppModal();
      } else {
        alert("WhatsApp सेंड विफल: " + (err.response?.data?.message || err.message));
      }
      return false;
    } finally {
      setDirectWaSending(false);
    }
  };

  const [pdfSharing, setPdfSharing] = useState(false);

  const handleShareStatementA4Pdf = async (mode = 'auto') => {
    if (!statementParty) return;
    const text = shareCustomText || generateStatementShareText('pdf_attach', statementParty, filteredStatementTransactions);
    const targetPhone = (shareRecipientType === 'party'
      ? resolveValidPartyPhone(statementParty, statementData?.party)
      : String(shareCustomPhone || '').replace(/[^0-9]/g, ''));

    const pdfBody = {
      toMobile: targetPhone,
      channel: waStatus.activeConnectedChannel || 'recovery',
      caption: text,
      recipientName: statementParty?.name || 'ग्राहक',
      party: statementParty,
      company: statementData?.company || selectedCompany,
      transactions: filteredStatementTransactions,
      openingBalance: statementData?.openingBalance ?? statementParty?.openingBalance ?? 0,
      currentBalance: statementData?.currentBalance ?? statementParty?.currentBalance ?? 0,
      siteFilter: statementSiteFilter,
      periodLabel: statementPeriodFilter === 'all' ? 'All Dates' : statementPeriodFilter,
      includeItems: statementDetailedItems,
      includeBillPhotos: statementDetailedItems
    };

    setPdfSharing(true);
    setDirectWaSuccessMsg('');
    try {
      const isConn = waStatus.isConnected || await fetchWhatsAppStatus();
      if (mode !== 'native' && isConn && targetPhone && targetPhone.length >= 10) {
        const res = await api.post('/api/whatsapp/send-statement-pdf', pdfBody);
        if (res?.data?.success) {
          setDirectWaSuccessMsg(`✅ ${statementParty.name} (+91 ${targetPhone.slice(-10)}) को A4 PDF स्टेटमेंट WhatsApp पर भेज दिया गया!`);
          setTimeout(() => setDirectWaSuccessMsg(''), 6000);
          return;
        }
      } else if (mode === 'whatsapp' && isConn && (!targetPhone || targetPhone.length < 10)) {
        alert("⚠️ WhatsApp पर PDF भेजने के लिए कृपया मान्य 10-अंकों का मोबाइल नंबर दर्ज करें या 'अन्य नंबर चुनें' चुनें!");
        return;
      }

      const blobRes = await api.post('/api/whatsapp/statement-pdf', pdfBody, { responseType: 'blob' });
      const pdfBlob = blobRes instanceof Blob ? blobRes : new Blob([blobRes?.data || blobRes], { type: 'application/pdf' });
      const safeName = String(statementParty?.name || 'Statement').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'Statement';
      const fileName = `${safeName}_Statement_${new Date().toISOString().slice(0, 10)}.pdf`;
      const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });

      if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [pdfFile] })) {
        await navigator.share({
          files: [pdfFile],
          title: `खाता विवरण (A4 PDF) - ${statementParty.name}`,
          text
        });
        setDirectWaSuccessMsg('✅ A4 Statement PDF शेयर किया गया!');
        setTimeout(() => setDirectWaSuccessMsg(''), 4000);
        return;
      }

      const blobUrl = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
      setDirectWaSuccessMsg(`📥 ${fileName} डाउनलोड हो गया — अब आप इसे WhatsApp या किसी भी ऐप में अटैच करके भेज सकते हैं!`);
      setTimeout(() => setDirectWaSuccessMsg(''), 6000);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      if (err.response?.data?.isQrRequired) {
        await fetchWhatsAppStatus();
        handleOpenWhatsAppModal();
      } else {
        alert("A4 PDF शेयर करने में त्रुटि: " + (err.response?.data?.message || err.message));
      }
    } finally {
      setPdfSharing(false);
    }
  };

  const handleQuickShareA4Pdf = async (actionMode = 'auto') => {
    if (!quickShareParty) return;
    const cleanP = String(quickSharePhone || '').replace(/[^0-9]/g, '');
    const stData = quickShareParty.statementData || {};
    const txs = Array.isArray(stData.transactions) ? stData.transactions : [];
    const pdfBody = {
      toMobile: cleanP,
      channel: waStatus.activeConnectedChannel || 'recovery',
      caption: quickShareMessageText,
      recipientName: quickShareParty?.name || 'ग्राहक',
      party: quickShareParty,
      company: stData?.company || selectedCompany,
      transactions: txs,
      openingBalance: stData?.openingBalance ?? quickShareParty?.openingBalance ?? 0,
      currentBalance: stData?.currentBalance ?? quickShareParty?.currentBalance ?? quickShareParty?.balance ?? 0,
      includeItems: true,
      includeBillPhotos: true
    };

    setPdfSharing(true);
    if (actionMode !== 'download') {
      setQuickShareToast('⏳ A4 Statement PDF तैयार होकर भेजा जा रहा है...');
    }
    try {
      const isConn = waStatus.isConnected || await fetchWhatsAppStatus();
      if (actionMode !== 'download' && isConn && cleanP.length >= 10) {
        const res = await api.post('/api/whatsapp/send-statement-pdf', pdfBody);
        if (res?.data?.success) {
          setShowQuickSharePhoneModal(false);
          setQuickShareToast(`✅ ${quickShareParty.name} (+91 ${cleanP.slice(-10)}) को A4 PDF स्टेटमेंट WhatsApp पर भेज दिया गया!`);
          setTimeout(() => setQuickShareToast(''), 5000);
          setQuickShareParty(null);
          return;
        }
      }

      const blobRes = await api.post('/api/whatsapp/statement-pdf', pdfBody, { responseType: 'blob' });
      const pdfBlob = blobRes instanceof Blob ? blobRes : new Blob([blobRes?.data || blobRes], { type: 'application/pdf' });
      const safeName = String(quickShareParty?.name || 'Statement').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'Statement';
      const fileName = `${safeName}_Statement_${new Date().toISOString().slice(0, 10)}.pdf`;
      const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });

      if (actionMode !== 'download' && typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [pdfFile] })) {
        await navigator.share({
          files: [pdfFile],
          title: `खाता विवरण (A4 PDF) - ${quickShareParty.name}`,
          text: quickShareMessageText
        });
        setShowQuickSharePhoneModal(false);
        setQuickShareToast('✅ A4 Statement PDF शेयर किया गया!');
        setTimeout(() => setQuickShareToast(''), 4000);
        setQuickShareParty(null);
        return;
      }

      const blobUrl = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
      setQuickShareToast(`📥 ${fileName} डाउनलोड हो गया — अब आप इसे WhatsApp पर अटैच करके भेज सकते हैं!`);
      setTimeout(() => setQuickShareToast(''), 6000);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      if (err.response?.data?.isQrRequired) {
        await fetchWhatsAppStatus();
        handleOpenWhatsAppModal();
      } else {
        alert('A4 PDF शेयर करने में त्रुटि: ' + (err.response?.data?.message || err.message));
        setQuickShareToast('');
      }
    } finally {
      setPdfSharing(false);
    }
  };

  // Statement & Image Modal State
  const [statementParty, setStatementParty] = useState(null);
  const [statementData, setStatementData] = useState(null);
  const [statementLoading, setStatementLoading] = useState(false);
  const [showStatementModal, setShowStatementModal] = useState(false);
  const [openedShareFromList, setOpenedShareFromList] = useState(false);
  const [previewImage, setPreviewImage] = useState(null); // URL for full-res bill photo preview modal
  const [previewPhotosList, setPreviewPhotosList] = useState([]);
  const [previewPhotoIndex, setPreviewPhotoIndex] = useState(0);
  const [previewTxDetails, setPreviewTxDetails] = useState(null);
  const [uploadingTxId, setUploadingTxId] = useState(null);

  const handleOpenPhotoPreview = (tx, initialIndex = 0) => {
    const list = (tx.billImageUrls && tx.billImageUrls.length > 0)
      ? tx.billImageUrls
      : (tx.billImageUrl ? [tx.billImageUrl] : []);
    if (list.length === 0) return;
    setPreviewPhotosList(list);
    setPreviewPhotoIndex(initialIndex);
    setPreviewTxDetails(tx);
  };

  const handleDownloadAllPhotos = (photos, billNo) => {
    if (!photos || photos.length === 0) return;
    photos.forEach((url, idx) => {
      setTimeout(() => {
        const safe = getWebSafeImageUrl(url);
        const a = document.createElement("a");
        a.href = safe;
        a.download = `Bill_${billNo || "slip"}_page_${idx + 1}.jpg`;
        a.target = "_blank";
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          try { document.body.removeChild(a); } catch (e) {}
        }, 300);
      }, idx * 400);
    });
  };

  const renderPhotoModal = () => {
    const list = previewPhotosList.length > 0 ? previewPhotosList : (previewImage ? [previewImage] : []);
    if (list.length === 0) return null;
    const activePhoto = list[previewPhotoIndex] || list[0];
    const safeActive = getWebSafeImageUrl(activePhoto);

    return (
      <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex justify-center items-center z-50 p-3 sm:p-4 animate-in fade-in">
        <div className="bg-slate-900 rounded-3xl max-w-2xl w-full p-4 flex flex-col gap-3 shadow-2xl border border-slate-700 max-h-[92vh]">
          {/* Header */}
          <div className="flex justify-between items-center text-white pb-2 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold flex items-center gap-2">
                <ImageIcon size={18} className="text-indigo-400" />
                <span>मूल बिल / रसीद की फोटो (Bill Document)</span>
              </span>
              {list.length > 1 && (
                <span className="bg-indigo-600/30 border border-indigo-400 text-indigo-300 text-[11px] font-bold px-2 py-0.5 rounded-full">
                  फोटो {previewPhotoIndex + 1} / {list.length}
                </span>
              )}
            </div>
            <button
              onClick={() => {
                setPreviewImage(null);
                setPreviewPhotosList([]);
                setPreviewPhotoIndex(0);
                setPreviewTxDetails(null);
              }}
              className="p-1 rounded-lg bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>

          {/* Main Photo / PDF Document with Carousel Arrows */}
          <div className="relative max-h-[62vh] overflow-hidden flex justify-center items-center bg-black/60 rounded-2xl p-2 border border-slate-800">
            {isPdfUrl(safeActive) ? (
              <div className="w-full py-8 flex flex-col items-center justify-center gap-3 bg-slate-800 rounded-xl text-center p-4">
                <FileText size={48} className="text-red-400" />
                <div>
                  <div className="text-white font-bold text-sm">PDF दस्तावेज संलग्न है</div>
                  <div className="text-slate-400 text-xs">इस दस्तावेज को देखने या डाउनलोड करने के लिए नीचे क्लिक करें</div>
                </div>
                <a
                  href={safeActive}
                  target="_blank"
                  rel="noreferrer"
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold text-xs flex items-center gap-2 shadow-lg transition"
                >
                  <FileText size={15} />
                  <span>PDF खोलें / डाउनलोड करें</span>
                </a>
              </div>
            ) : (
              <img
                src={safeActive}
                alt="Original Bill"
                className="max-h-[58vh] w-auto rounded-xl object-contain shadow-lg"
              />
            )}

            {list.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => setPreviewPhotoIndex(prev => (prev > 0 ? prev - 1 : list.length - 1))}
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/70 hover:bg-black/90 text-white flex items-center justify-center cursor-pointer shadow-lg transition"
                  title="पिछली फोटो"
                >
                  <ChevronLeft size={20} />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewPhotoIndex(prev => (prev < list.length - 1 ? prev + 1 : 0))}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/70 hover:bg-black/90 text-white flex items-center justify-center cursor-pointer shadow-lg transition"
                  title="अगली फोटो"
                >
                  <ChevronRight size={20} />
                </button>
              </>
            )}
          </div>

          {/* Filmstrip for multiple photos */}
          {list.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto py-1 px-1 justify-center max-w-full">
              {list.map((url, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setPreviewPhotoIndex(i)}
                  className={`relative rounded-lg overflow-hidden border-2 transition shrink-0 cursor-pointer ${
                    i === previewPhotoIndex
                      ? "border-indigo-500 scale-105 shadow-md"
                      : "border-slate-700 opacity-60 hover:opacity-100"
                  }`}
                >
                  <img
                    src={getWebSafeImageUrl(url)}
                    alt={`Thumb ${i + 1}`}
                    className="w-11 h-11 object-cover"
                  />
                  <span className="absolute bottom-0 inset-x-0 bg-black/70 text-[9px] text-white font-bold text-center">
                    #{i + 1}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Actions: Close, Single Download, Bulk Download */}
          <div className="flex flex-wrap justify-between items-center gap-2 pt-2 border-t border-slate-800">
            <button
              onClick={() => {
                setPreviewImage(null);
                setPreviewPhotosList([]);
                setPreviewPhotoIndex(0);
                setPreviewTxDetails(null);
              }}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-xl cursor-pointer transition"
            >
              बंद करें
            </button>

            <div className="flex items-center gap-2">
              <a
                href={safeActive}
                download={`bill_photo_page_${previewPhotoIndex + 1}.jpg`}
                target="_blank"
                rel="noreferrer"
                className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer transition border border-slate-700"
              >
                <Download size={13} />
                <span>यह फोटो (#{previewPhotoIndex + 1})</span>
              </a>

              {list.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleDownloadAllPhotos(list, previewTxDetails?.billNumber || previewTxDetails?.refNo)}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-md transition cursor-pointer"
                >
                  <DownloadCloud size={14} />
                  <span>⬇️ सभी {list.length} फोटो एक साथ डाउनलोड करें</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const handleCloseShareModal = () => {
    setShowShareModal(false);
    if (openedShareFromList) {
      setStatementParty(null);
      setOpenedShareFromList(false);
    }
  };

  // Statement Filters State (Site, Financial Year & Custom Dates)
  const [statementSiteFilter, setStatementSiteFilter] = useState('all');
  const [statementPeriodFilter, setStatementPeriodFilter] = useState('all'); // 'all', 'FY2425', 'FY2526', 'FY2627', 'custom'
  const [statementStartDate, setStatementStartDate] = useState('');
  const [statementEndDate, setStatementEndDate] = useState('');
  const [statementSearch, setStatementSearch] = useState('');
  const [statementSortOrder, setStatementSortOrder] = useState('asc'); // 'asc' (पारंपरिक खाता बही क्रम: पुराना ऊपर) | 'desc' (नया ऊपर)

  // Transaction Edit inside Statement
  const [editingTx, setEditingTx] = useState(null);
  const [editingTxDate, setEditingTxDate] = useState('');
  const [editingTxAmount, setEditingTxAmount] = useState('');
  const [editingTxType, setEditingTxType] = useState('received');
  const [editingTxDetails, setEditingTxDetails] = useState('');
  const [editingTxSite, setEditingTxSite] = useState('');
  const [editingTxBookCode, setEditingTxBookCode] = useState(''); // e.g. "87/37"
  const [savingTx, setSavingTx] = useState(false);

  // 🛒 Add Missing Bill Modal State (Directly inside Statement)
  const [showAddBillModal, setShowAddBillModal] = useState(false);
  const [addBillDate, setAddBillDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [addBillNumber, setAddBillNumber] = useState('');
  const [addBillBookCode, setAddBillBookCode] = useState(''); // e.g. "87/37"
  const [addBillAmount, setAddBillAmount] = useState('');
  const [addBillPaymentMode, setAddBillPaymentMode] = useState('UDHAR');
  const [addBillItemsSummary, setAddBillItemsSummary] = useState('');
  const [addBillSite, setAddBillSite] = useState('');
  const [addBillImage, setAddBillImage] = useState(null);
  const [addBillImagePreview, setAddBillImagePreview] = useState('');
  const [savingNewBill, setSavingNewBill] = useState(false);

  const [villageFilter, setVillageFilter] = useState('all');
  const [partySortOrder, setPartySortOrder] = useState('newest'); // 'newest' | 'oldest' | 'highest_bal' | 'lowest_bal' | 'name_asc'
  const [partyDatePreset, setPartyDatePreset] = useState('all'); // 'all' | 'today' | '7d' | 'month' | 'custom'
  const [partyDateStart, setPartyDateStart] = useState('');
  const [partyDateEnd, setPartyDateEnd] = useState('');
  const [showCitySummaryHub, setShowCitySummaryHub] = useState(false);
  const [partyViewMode, setPartyViewMode] = useState('flat'); // 'flat' | 'village_grouped'
  const [groupedListMode, setGroupedListMode] = useState('balance'); // 'balance' | 'detailed'
  const [showGroupedDetails, setShowGroupedDetails] = useState(true);
  const [statementDetailedItems, setStatementDetailedItems] = useState(true);

  const [formData, setFormData] = useState({
    name: '',
    mobileNumber: '',
    alternatePhone: '',
    village: '',
    address: '',
    partyType: 'customer',
    contactCategory: 'customer',
    profession: '',
    dailyWageRate: '',
    priceLevel: 'retail',
    openingBalance: '',
    openingBalanceDate: '',
    creditLimit: ''
  });

  // Edit Party State
  const [editingParty, setEditingParty] = useState(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [updatingParty, setUpdatingParty] = useState(false);
  const [editFormData, setEditFormData] = useState({
    name: '',
    mobileNumber: '',
    alternatePhone: '',
    village: '',
    address: '',
    partyType: 'customer',
    contactCategory: 'customer',
    profession: '',
    dailyWageRate: '',
    priceLevel: 'retail',
    creditLimit: '',
    openingBalance: '',
    openingBalanceDate: '',
    balanceDir: 'positive'
  });

  // Statement Share Modal State
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareCustomPhone, setShareCustomPhone] = useState('');
  const [shareFormat, setShareFormat] = useState('detailed'); // 'detailed' | 'summary'
  const [shareRecipientType, setShareRecipientType] = useState('party'); // 'party' | 'custom'
  const [shareCustomText, setShareCustomText] = useState('');
  const [copiedShareText, setCopiedShareText] = useState(false);
  const [statementShareOptions, setStatementShareOptions] = useState({
    includeGps: true,
    includeUpi: true,
    includeBills: true,
    includeAddress: true,
    includeCallingPhone: true,
    includeOnlineLink: true,
    includeOverdueWarning: true
  });

  const toggleStatementShareOption = (key) => {
    const updated = { ...statementShareOptions, [key]: !statementShareOptions[key] };
    setStatementShareOptions(updated);
    if (statementParty) {
      const newText = generateStatementShareText(shareFormat, statementParty, filteredStatementTransactions, updated);
      setShareCustomText(newText);
    }
  };

  // Payment / Installment Entry Modal State
  const [paymentParty, setPaymentParty] = useState(null);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentType, setPaymentType] = useState('paid'); // 'paid' (मैंने दिए) or 'received' (मुझे मिले)
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [paymentMode, setPaymentMode] = useState('CASH'); // CASH, UPI, BANK
  const [paymentNotes, setPaymentNotes] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentFollowUpDate, setPaymentFollowUpDate] = useState('');
  const [paymentPromisedAmount, setPaymentPromisedAmount] = useState('');
  const [tradeCategoryFilter, setTradeCategoryFilter] = useState('all');

  // Bulk Import Excel Modal State
  const [showBulkImportModal, setShowBulkImportModal] = useState(false);
  const [showTradeTaggerModal, setShowTradeTaggerModal] = useState(false);
  const [showAiCallCommandModal, setShowAiCallCommandModal] = useState(false);
  const [showVyaparStampModal, setShowVyaparStampModal] = useState(false);
  const [bulkPartiesList, setBulkPartiesList] = useState([]);
  const [bulkImportLoading, setBulkImportLoading] = useState(false);
  const [bulkImportFileName, setBulkImportFileName] = useState('');
  const [bulkStats, setBulkStats] = useState({ total: 0, customers: 0, suppliers: 0, toCollectTotal: 0, toPayTotal: 0 });
  const bulkFileRef = useRef(null);

  // 1. Download Pre-formatted Sample Excel Template
  const handleDownloadPartyTemplate = () => {
    const sampleData = [
      {
        "PartyName": "राजेश किराना स्टोर (उदा. देनदार ग्राहक)",
        "PartyType": "customer",
        "OpeningBalance": 15000,
        "BalanceType": "RECEIVE",
        "MobileNumber": "9876543210",
        "Address": "गांधी चौक, रायपुर",
        "CreditLimit": 50000,
        "GSTIN": "22AAAAA0000A1Z5"
      },
      {
        "PartyName": "वर्मा हार्डवेयर (उदा. देनदार ग्राहक)",
        "PartyType": "customer",
        "OpeningBalance": 8500,
        "BalanceType": "RECEIVE",
        "MobileNumber": "9823456789",
        "Address": "मेन रोड, बिलासपुर",
        "CreditLimit": 30000,
        "GSTIN": ""
      },
      {
        "PartyName": "अंबुजा सीमेंट एजेंसी (उदा. लेनदार सप्लायर)",
        "PartyType": "supplier",
        "OpeningBalance": 45000,
        "BalanceType": "PAY",
        "MobileNumber": "9811122233",
        "Address": "ट्रांसपोर्ट नगर, रायपुर",
        "CreditLimit": 100000,
        "GSTIN": "22BBBBB1111B1Z2"
      },
      {
        "PartyName": "टाटा स्टील डिस्ट्रीब्यूटर (उदा. लेनदार सप्लायर)",
        "PartyType": "supplier",
        "OpeningBalance": 92000,
        "BalanceType": "PAY",
        "MobileNumber": "9899988877",
        "Address": "इंडस्ट्रियल एस्टेट",
        "CreditLimit": 200000,
        "GSTIN": ""
      }
    ];

    const ws = XLSX.utils.json_to_sheet(sampleData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Parties_Import_Format");
    XLSX.writeFile(wb, `VyaparBook_Parties_Import_Template.xlsx`);
  };

  // 2. Parse Uploaded Excel (.xlsx, .xls, .csv)
  const handlePartyFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setBulkImportFileName(file.name);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const rawJson = XLSX.utils.sheet_to_json(ws, { defval: "" });

        if (!rawJson || rawJson.length === 0) {
          alert("चयनित फ़ाइल खाली है! कृपया डेटा वाली फ़ाइल अपलोड करें।");
          return;
        }

        let customersCount = 0;
        let suppliersCount = 0;
        let collectTotal = 0;
        let payTotal = 0;

        const parsedRows = rawJson.map((row, index) => {
          const name = (row["PartyName"] || row["partyName"] || row["Name"] || row["पार्टी का नाम"] || row["Party Name"] || Object.values(row)[0] || "").toString().trim();
          const rawType = (row["PartyType"] || row["partyType"] || row["Type"] || row["खाता प्रकार"] || "customer").toString().toLowerCase();
          const isSupplier = rawType.includes("sup") || rawType.includes("लेनदार") || rawType.includes("vendor");
          const partyType = isSupplier ? "supplier" : "customer";

          const mobile = (row["MobileNumber"] || row["mobileNumber"] || row["Phone"] || row["Mobile"] || row["मोबाइल नंबर"] || "").toString().trim();
          const address = (row["Address"] || row["address"] || row["पता"] || "Local").toString().trim();
          const gstin = (row["GSTIN"] || row["gstin"] || row["GST"] || "").toString().trim();
          const creditLimit = parseFloat(row["CreditLimit"] || row["creditLimit"] || row["क्रेडिट लिमिट"] || 0) || 0;

          const rawBal = parseFloat(row["OpeningBalance"] || row["openingBalance"] || row["Balance"] || row["शुरुआती बैलेंस"] || 0) || 0;
          const rawBalType = (row["BalanceType"] || row["balanceType"] || row["बैलेंस प्रकार"] || "").toString().toUpperCase();

          let balanceType = "RECEIVE";
          if (rawBalType.includes("PAY") || rawBalType.includes("देने")) {
            balanceType = "PAY";
          } else if (rawBalType.includes("REC") || rawBalType.includes("लेने")) {
            balanceType = "RECEIVE";
          } else {
            balanceType = isSupplier ? "PAY" : "RECEIVE";
          }

          const currentBal = balanceType === "PAY" ? -Math.abs(rawBal) : Math.abs(rawBal);

          if (balanceType === "PAY") {
            suppliersCount++;
            payTotal += Math.abs(rawBal);
          } else {
            customersCount++;
            collectTotal += Math.abs(rawBal);
          }

          return {
            id: index + 1,
            name,
            partyType,
            openingBalance: Math.abs(rawBal),
            balanceType,
            currentBalance: currentBal,
            balance: currentBal,
            mobileNumber: mobile,
            address,
            creditLimit,
            gstin
          };
        }).filter(r => r.name);

        setBulkPartiesList(parsedRows);
        setBulkStats({
          total: parsedRows.length,
          customers: customersCount,
          suppliers: suppliersCount,
          toCollectTotal: collectTotal,
          toPayTotal: payTotal
        });
      } catch (err) {
        console.error("Failed to parse parties excel:", err);
        alert("Excel फ़ाइल पढ़ने में त्रुटि: " + err.message);
      }
    };

    reader.readAsBinaryString(file);
  };

  // 3. Confirm and Save All Bulk Parties
  const handleConfirmBulkImport = async () => {
    if (bulkPartiesList.length === 0) {
      alert("कोई पार्टी अपलोड करने के लिए नहीं है!");
      return;
    }
    setBulkImportLoading(true);
    try {
      const res = await api.post("/api/party/bulk-create", { parties: bulkPartiesList });
      const data = res.data;
      alert(`🎉 बधाई हो!\n${data.message || `कुल ${data.count || bulkPartiesList.length} पार्टियां सफलतापूर्वक जुड़ गईं!`}`);
      setShowBulkImportModal(false);
      setBulkPartiesList([]);
      setBulkImportFileName('');
      fetchParties();
    } catch (err) {
      console.error("Bulk party import error:", err);
      try {
        let savedCount = 0;
        for (const p of bulkPartiesList) {
          await api.post("/api/party", {
            ...p,
            mobileNumber: p.mobileNumber || `99${Math.floor(10000000 + Math.random() * 90000000)}`
          }).catch(() => null);
          savedCount++;
        }
        alert(`✅ कुल ${savedCount} पार्टियां सफलतापूर्वक जुड़ गईं!`);
        setShowBulkImportModal(false);
        setBulkPartiesList([]);
        fetchParties();
      } catch (fallbackErr) {
        alert("पार्टी सेव करने में त्रुटि: " + (err.response?.data?.error || err.message));
      }
    } finally {
      setBulkImportLoading(false);
    }
  };

  const isNetworkRequestError = (err) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    if (!err) return false;
    if (err.isNetworkFailure || err.isOfflineError) return true;
    if (!err.response && !err.status) return true;
    const code = String(err.code || '').toUpperCase();
    if (code === 'ERR_NETWORK' || code === 'ECONNABORTED' || code === 'ETIMEDOUT') return true;
    const msg = String(err.message || err.error || '').toLowerCase();
    return msg.includes('network error') || msg.includes('failed to fetch') || msg.includes('timeout') || msg.includes('err_internet_disconnected');
  };

  const fetchParties = async (isSilent = false) => {
    try {
      const currentCoId = String(localStorage.getItem("companyId") || "").trim();
      const localCachedParties = storageManager.getParties(currentCoId);
      if (localCachedParties && localCachedParties.length > 0) {
        setParties(localCachedParties);
        if (!isSilent) setLoading(false);
      } else if (!isSilent) {
        setLoading(true);
      }

      // Local-First seed: डेस्कटॉप ऐप के लिए लोकल SQLite से तुरंत डेटा दिखाएं (ऑनलाइन होने पर सर्वर से भी सिंक जारी रहेगा)
      let hasSqliteSeed = false;
      if (window.electron && window.electron.db) {
        try {
          const localParties = await window.electron.db.getCustomers();
          if (localParties && localParties.length > 0 && (!localCachedParties || localCachedParties.length === 0)) {
            setParties(localParties.map(p => ({
              ...p,
              id: p.uuid || p.id || p._id,
              _id: p.uuid || p.id || p._id,
              name: p.name || 'Unknown',
              currentBalance: Number(p.balance ?? p.currentBalance ?? 0),
              balance: Number(p.balance ?? p.currentBalance ?? 0),
              partyType: p.party_type || p.partyType || p.type || 'customer',
              mobileNumber: p.phone || p.mobileNumber || '',
              phone: p.phone || p.mobileNumber || '',
              alternatePhone: p.alternate_phone || p.alternatePhone || '',
              village: p.village || p.city || '',
              city: p.city || p.village || ''
            })));
            if (!isSilent) setLoading(false);
            hasSqliteSeed = true;
          }
        } catch (dbErr) {
          console.warn("Electron SQLite fetch error:", dbErr);
        }
      }

      if (typeof navigator === 'undefined' || navigator.onLine !== false || !hasSqliteSeed) {
        const res = await api.get('/api/party').catch(() => api.get('/api/parties'));
        if (res && res.offline === true) {
          throw Object.assign(new Error('Offline fallback payload'), { isOfflineError: true, isNetworkFailure: true });
        }
        const rawList = res?.data?.parties || res?.parties || (Array.isArray(res) ? res : []);
        const currentCoId = String(localStorage.getItem("companyId") || "").trim();
        const sanitized = rawList.map(p => {
          const isSupplier = (p.partyType || p.type) === 'supplier';
          let bal = Number(p.currentBalance ?? p.balance ?? 0);
          const op = Math.abs(Number(p.openingBalance || 0));
          // DO NOT revert if bal === 0 (settled / paid off) or if explicitly an advance balance
          if (isSupplier && op > 0 && String(p.balanceType || "").toLowerCase() !== "advance" && bal > 0 && Math.abs(bal) === op) {
            bal = -op;
          }
          return {
            ...p,
            id: p._id || p.id,
            _id: p._id || p.id,
            currentBalance: bal,
            balance: bal
          };
        });

        // Merge local parties & offline payments from storageManager
        let merged = sanitized;
        if (currentCoId) {
          try {
            merged = storageManager.mergeParties(currentCoId, sanitized);
          } catch (e) {
            console.warn("Local party merge note:", e.message);
          }
        }
        setParties(merged);

        // Keep Desktop SQLite synchronized with authoritative server parties & purge deleted rows
        if (window.electron && Array.isArray(merged) && merged.length > 0) {
          setTimeout(async () => {
            if (window.electron.db?.syncCustomers) {
              try { await window.electron.db.syncCustomers(merged); } catch (e) {}
            } else if (window.electron.db?.addCustomer) {
              for (const p of merged) {
                try { await window.electron.db.addCustomer(p); } catch (e) {}
              }
            }
          }, 200);
        }
      }
    } catch (error) {
      console.error("Error fetching parties", error);
      const currentCoId = String(localStorage.getItem("companyId") || "").trim();
      const fallbackCached = currentCoId ? storageManager.getParties(currentCoId) : [];
      if (fallbackCached && fallbackCached.length > 0) {
        setParties(fallbackCached);
      } else if (!window.electron && !isSilent && (!parties || parties.length === 0)) {
        setParties([]);
      }
    } finally {
      if (!isSilent) setLoading(false);
    }
  };

  useEffect(() => { 
    fetchParties(); 

    // ⚡ Auto-sync when switching back to tab/window or every 15 seconds (SILENT background sync: no screen blinking)
    const handleFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchParties(true);
      }
    };
    const handleOnlineSync = () => {
      try {
        Promise.resolve(syncQueue.processQueue()).finally(() => fetchParties(true));
      } catch (e) {
        fetchParties(true);
      }
    };
    const handleSyncComplete = () => {
      fetchParties(true);
    };
    if (typeof document !== 'undefined') {
      document.addEventListener("visibilitychange", handleFocus);
    }
    window.addEventListener("focus", handleFocus);
    window.addEventListener("online", handleOnlineSync);
    window.addEventListener("vb-sync-complete", handleSyncComplete);

    const interval = setInterval(() => {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        fetchParties(true);
      }
    }, 15000);

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener("visibilitychange", handleFocus);
      }
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("online", handleOnlineSync);
      window.removeEventListener("vb-sync-complete", handleSyncComplete);
      clearInterval(interval);
    };
  }, []);

  // Add Party Submit
  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const trimmedName = formData.name.trim();
      const trimmedVillage = (formData.village || '').trim();
      const trimmedAddr = formData.address.trim() || trimmedVillage || "Local";

      // Duplicate Check: Same name, address & village
      const normName = trimmedName.toLowerCase();
      const normAddr = trimmedAddr.toLowerCase();
      const normVil = trimmedVillage.toLowerCase();
      const isDuplicate = parties.some(p => {
        const existingName = (p.name || "").trim().toLowerCase();
        const existingAddr = (p.address || "Local").trim().toLowerCase();
        const existingVil = (p.village || p.city || "").trim().toLowerCase();
        return existingName === normName && existingAddr === normAddr && (!normVil || !existingVil || existingVil === normVil);
      });

      if (isDuplicate) {
        showNonBlockingToast(`⚠️ इस नाम ("${trimmedName}") और पते ("${trimmedAddr}") से पहले से एक पार्टी मौजूद है! कृपया अलग नाम या पता दर्ज करें।`, 5500);
        return;
      }

      const isSupplier = formData.partyType === "supplier";
      const rawBal = parseFloat(formData.openingBalance) || 0;
      const signedBal = isSupplier ? -Math.abs(rawBal) : Math.abs(rawBal);

      const payload = {
        ...formData,
        name: trimmedName,
        mobileNumber: formData.mobileNumber.trim(),
        alternatePhone: formData.alternatePhone ? formData.alternatePhone.trim() : '',
        village: trimmedVillage,
        city: trimmedVillage,
        address: trimmedAddr,
        partyType: formData.partyType,
        contactCategory: formData.contactCategory || 'customer',
        profession: (formData.profession || '').trim(),
        dailyWageRate: parseFloat(formData.dailyWageRate) || 0,
        openingBalance: Math.abs(rawBal),
        openingBalanceDate: formData.openingBalanceDate || undefined,
        date: formData.openingBalanceDate || undefined,
        currentBalance: signedBal,
        balanceType: isSupplier ? "PAY" : "RECEIVE",
        creditLimit: parseFloat(formData.creditLimit) || 0
      };

      // Desktop: लोकल SQLite में तुरंत सेव करें (Offline Guarantee + गांव सहित)
      if (window.electron && window.electron.db) {
        await window.electron.db.addCustomer({
          name: payload.name,
          gstin: '',
          phone: payload.mobileNumber,
          alternatePhone: payload.alternatePhone,
          email: '',
          village: payload.village,
          city: payload.city,
          address: payload.address,
          balance: payload.currentBalance,
          partyType: payload.partyType
        });
      }

      const currentCoId = String(localStorage.getItem("companyId") || "").trim();
      let savedOffline = false;
      try {
        const res = await api.post('/api/party', payload);
        const createdParty = res?.data?.party || res?.party || res?.data || res;
        if (currentCoId && createdParty && (createdParty._id || createdParty.id)) {
          try {
            storageManager.saveParty(currentCoId, { ...payload, ...createdParty, isSynced: true, isOfflineCreated: false });
          } catch (e) {}
        }
        showNonBlockingToast(`✅ पार्टी '${payload.name}' सफलतापूर्वक जुड़ गई!`, 3500);
      } catch (apiErr) {
        if (isNetworkRequestError(apiErr)) {
          savedOffline = true;
          const localTempId = `pty_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const localOfflineParty = {
            ...payload,
            _id: localTempId,
            id: localTempId,
            isOfflineCreated: true,
            isSynced: false,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          if (currentCoId) {
            try { storageManager.saveParty(currentCoId, localOfflineParty); } catch (e) {}
          }
          setParties(prev => [localOfflineParty, ...prev]);
          await syncQueue.enqueue({
            method: "POST",
            url: "/api/party",
            data: payload,
            entity: "party",
            entityId: localTempId,
            forceQueue: true
          });
          showNonBlockingToast(`📡 इंटरनेट नहीं है — '${payload.name}' (${payload.village || payload.address}) लोकल सेव हो गई है, नेट आते ही सिंक होगी!`, 5500);
        } else {
          throw apiErr;
        }
      }

      setShowModal(false);
      setFormData({ name: '', mobileNumber: '', alternatePhone: '', village: '', address: '', partyType: 'customer', contactCategory: 'customer', profession: '', dailyWageRate: '', priceLevel: 'retail', openingBalance: '', openingBalanceDate: '', creditLimit: '' });
      // Keep user's active filter tab so view is never disrupted, and ensure newly added party is visible:
      if (signedBal > 0) {
        if (filterType !== 'to_collect' && filterType !== 'customer' && filterType !== 'all') {
          setFilterType('to_collect');
        }
      } else if (signedBal < 0) {
        if (filterType !== 'to_pay' && filterType !== 'supplier' && filterType !== 'all') {
          setFilterType('to_pay');
        }
      } else {
        // Zero balance party: if user is on 'to_collect' or 'to_pay', switch to party type so it is immediately visible!
        if (filterType === 'to_collect' || filterType === 'to_pay') {
          setFilterType(formData.partyType === 'supplier' ? 'supplier' : 'customer');
        }
      }
      if (!savedOffline) {
        fetchParties();
      }
    } catch (error) {
      const errMsg = error?.response?.data?.error || error?.response?.data?.message || error?.error || error?.message || (typeof error === "string" ? error : "अज्ञात त्रुटि");
      if (String(errMsg).includes("पहले से सक्रिय") || String(errMsg).includes("पहले से मौजूद")) {
        showNonBlockingToast(`ℹ️ ${errMsg} — यह खाता पहले ही सुरक्षित है।`, 5000);
        setShowModal(false);
        fetchParties();
      } else {
        showNonBlockingToast('❌ पार्टी जोड़ने में त्रुटि: ' + errMsg, 5500);
      }
    }
  };

  // Open Edit Party
  const handleOpenEdit = (party) => {
    setEditingParty(party);
    const isSupplier = (party.partyType === "supplier" || party.type === "supplier");
    const rawOpening = Math.abs(Number(party.openingBalance || 0));
    const curBal = Number(party.currentBalance ?? party.balance ?? 0);
    const defaultDir = (party.balanceType === "PAY" || curBal < 0 || isSupplier) ? "negative" : "positive";

    setEditFormData({
      name: party.name || '',
      mobileNumber: party.mobileNumber || party.phone || '',
      alternatePhone: party.alternatePhone || party.alternate_phone || '',
      village: party.village || party.city || (party.address && party.address.trim().toLowerCase() !== 'local' ? party.address : ''),
      address: party.address || '',
      partyType: party.partyType || party.type || 'customer',
      contactCategory: party.contactCategory || 'customer',
      profession: party.profession || '',
      dailyWageRate: party.dailyWageRate ? String(party.dailyWageRate) : '',
      priceLevel: party.priceLevel || 'retail',
      creditLimit: party.creditLimit || '',
      openingBalance: rawOpening > 0 ? String(rawOpening) : '',
      openingBalanceDate: (() => {
        const rawD = party.openingBalanceDate || party.asOfDate || party.openingDate || (rawOpening > 0 ? party.createdAt : null);
        if (!rawD) return '';
        const dt = new Date(rawD);
        if (isNaN(dt.getTime())) return '';
        return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      })(),
      balanceDir: defaultDir
    });
    setShowEditModal(true);
  };

  // Submit Edit Party
  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editingParty || updatingParty) return;
    setUpdatingParty(true);
    try {
      const pId = editingParty._id || editingParty.id;
      const trimmedName = editFormData.name.trim();
      const trimmedVillage = (editFormData.village || '').trim();
      const trimmedAddr = editFormData.address.trim() || trimmedVillage || "Local";

      // Duplicate Check
      const normName = trimmedName.toLowerCase();
      const normAddr = trimmedAddr.toLowerCase();
      const normVil = trimmedVillage.toLowerCase();
      const isDuplicate = parties.some(p => {
        const id = p._id || p.id;
        if (String(id) === String(pId)) return false;
        const existingName = (p.name || "").trim().toLowerCase();
        const existingAddr = (p.address || "Local").trim().toLowerCase();
        const existingVil = (p.village || p.city || "").trim().toLowerCase();
        return existingName === normName && existingAddr === normAddr && (!normVil || !existingVil || existingVil === normVil);
      });

      if (isDuplicate) {
        showNonBlockingToast(`⚠️ इस नाम ("${trimmedName}") और पते ("${trimmedAddr}") से पहले से एक पार्टी मौजूद है! कृपया अलग नाम या पता दर्ज करें।`, 5500);
        setUpdatingParty(false);
        return;
      }

      const isSupplier = editFormData.partyType === "supplier";
      const rawBal = parseFloat(editFormData.openingBalance) || 0;
      const balanceDir = editFormData.balanceDir || (isSupplier ? "negative" : "positive");
      const signedOpening = balanceDir === "negative" ? -Math.abs(rawBal) : Math.abs(rawBal);

      const oldOpeningRaw = Math.abs(Number(editingParty.openingBalance || 0));
      const oldSupplier = (editingParty.partyType === "supplier" || editingParty.type === "supplier");
      const oldOpeningSigned = (editingParty.balanceType === "PAY" || oldSupplier) ? -oldOpeningRaw : oldOpeningRaw;

      const curBal = Number(editingParty.currentBalance ?? editingParty.balance ?? 0);
      const newCurrentBal = curBal - oldOpeningSigned + signedOpening;

      const payload = {
        name: trimmedName,
        mobileNumber: editFormData.mobileNumber.trim(),
        alternatePhone: editFormData.alternatePhone ? editFormData.alternatePhone.trim() : '',
        village: trimmedVillage,
        city: trimmedVillage,
        address: trimmedAddr,
        partyType: editFormData.partyType,
        contactCategory: editFormData.contactCategory || 'customer',
        profession: (editFormData.profession || '').trim(),
        dailyWageRate: parseFloat(editFormData.dailyWageRate) || 0,
        priceLevel: editFormData.priceLevel,
        creditLimit: parseFloat(editFormData.creditLimit) || 0,
        openingBalance: Math.abs(rawBal),
        openingBalanceDate: editFormData.openingBalanceDate || undefined,
        date: editFormData.openingBalanceDate || undefined,
        balanceDir: balanceDir,
        balanceType: signedOpening < 0 ? "PAY" : "RECEIVE",
        currentBalance: newCurrentBal
      };

      const oldOpDateRaw = editingParty.openingBalanceDate || editingParty.asOfDate || editingParty.openingDate;
      const oldOpYmd = oldOpDateRaw && !isNaN(new Date(oldOpDateRaw).getTime())
        ? `${new Date(oldOpDateRaw).getFullYear()}-${String(new Date(oldOpDateRaw).getMonth() + 1).padStart(2, '0')}-${String(new Date(oldOpDateRaw).getDate()).padStart(2, '0')}`
        : '';

      const openingChanged = Math.abs(rawBal) !== oldOpeningRaw || (editFormData.openingBalanceDate && editFormData.openingBalanceDate !== oldOpYmd);

      try {
        await api.put(`/api/party/${pId}`, payload).catch((err) => {
          if (isNetworkRequestError(err)) throw err;
          return api.put(`/api/parties/${pId}`, payload);
        });
      } catch (editErr) {
        if (isNetworkRequestError(editErr)) {
          const currentCoId = String(localStorage.getItem("companyId") || "").trim();
          const updatedLocal = {
            ...editingParty,
            ...payload,
            _id: pId,
            id: pId,
            currentBalance: newCurrentBal,
            balance: newCurrentBal,
            isSynced: false,
            updatedAt: new Date().toISOString()
          };
          if (currentCoId) {
            try { storageManager.saveParty(currentCoId, updatedLocal); } catch (e) {}
            try {
              const cachedStmt = storageManager.getPartyStatement(currentCoId, pId);
              if (cachedStmt) {
                storageManager.savePartyStatement(currentCoId, pId, {
                  ...cachedStmt,
                  openingBalance: payload.openingBalance,
                  closingBalance: newCurrentBal,
                  party: { ...(cachedStmt.party || {}), ...updatedLocal }
                });
              }
            } catch (e) {}
          }
          if (window.electron && window.electron.db && typeof window.electron.db.addCustomer === 'function') {
            try {
              await window.electron.db.addCustomer({
                id: pId,
                name: payload.name,
                gstin: '',
                phone: payload.mobileNumber,
                alternatePhone: payload.alternatePhone,
                email: '',
                village: payload.village,
                city: payload.city,
                address: payload.address,
                balance: payload.currentBalance,
                partyType: payload.partyType
              });
            } catch (e) {}
          }
          setParties(prev => prev.map(p => ((p._id || p.id) === pId ? updatedLocal : p)));
          await syncQueue.enqueue({
            method: 'PUT',
            url: `/api/party/${pId}`,
            data: payload,
            entity: 'party',
            entityId: pId,
            forceQueue: true
          });
          if (openingChanged) {
            await syncQueue.enqueue({
              method: 'POST',
              url: `/api/party/${pId}/opening-balance`,
              data: {
                amount: Math.abs(rawBal),
                direction: balanceDir,
                date: editFormData.openingBalanceDate || oldOpYmd || undefined,
                notes: "Updated from Edit Party"
              },
              entity: 'party_opening',
              entityId: pId,
              forceQueue: true
            });
          }
          showNonBlockingToast(`📡 इंटरनेट नहीं है — '${payload.name}' के बदलाव लोकल सेव हो गए हैं, नेट आते ही सिंक होंगे!`, 5000);
          setShowEditModal(false);
          setEditingParty(null);
          if (statementParty && ((statementParty._id || statementParty.id) === pId)) {
            handleOpenStatement(updatedLocal);
          }
          return;
        }
        throw editErr;
      }

      if (openingChanged) {
        await api.post(`/api/party/${pId}/opening-balance`, {
          amount: Math.abs(rawBal),
          direction: balanceDir,
          date: editFormData.openingBalanceDate || oldOpYmd || undefined,
          notes: "Updated from Edit Party"
        }).catch(() => {});
      }

      if (window.electron && window.electron.db && typeof window.electron.db.addCustomer === 'function') {
        try {
          await window.electron.db.addCustomer({
            id: pId,
            name: payload.name,
            gstin: '',
            phone: payload.mobileNumber,
            alternatePhone: payload.alternatePhone,
            email: '',
            village: payload.village,
            city: payload.city,
            address: payload.address,
            balance: payload.currentBalance,
            partyType: payload.partyType
          });
        } catch (e) {}
      }

      showNonBlockingToast(`✅ पार्टी '${payload.name}' सफलतापूर्वक अपडेट हो गई!`, 3500);
      setShowEditModal(false);
      setEditingParty(null);
      fetchParties();
      if (statementParty && ((statementParty._id || statementParty.id) === pId)) {
        handleOpenStatement({ ...statementParty, ...payload, balance: newCurrentBal, currentBalance: newCurrentBal });
      }
    } catch (error) {
      const errMsg = error?.response?.data?.error || error?.response?.data?.message || error?.error || error?.message || (typeof error === "string" ? error : "अज्ञात त्रुटि");
      alert('Error updating party: ' + errMsg);
    } finally {
      setUpdatingParty(false);
    }
  };

  // Delete Party
  const handleDeleteParty = async (party) => {
    const pId = party._id || party.id;
    if (!pId) return;
    if (!window.confirm(`क्या आप वाकई पार्टी '${party.name}' को हटाना चाहते हैं?`)) return;
    try {
      await api.delete(`/api/party/${pId}`).catch((err) => {
        if (isNetworkRequestError(err)) throw err;
        return api.delete(`/api/parties/${pId}`);
      });
      try { storageManager.deleteParty(localStorage.getItem('companyId'), party); } catch(e) {}
      setParties(prev => prev.filter(p => (p._id || p.id) !== pId && p.name !== party.name));
      alert(`🗑️ पार्टी '${party.name}' सफलतापूर्वक हटा दी गई!`);
    } catch (error) {
      if (isNetworkRequestError(error)) {
        await syncQueue.enqueue({
          method: 'DELETE',
          url: `/api/party/${pId}`,
          entity: 'party',
          entityId: pId,
          forceQueue: true
        });
      }
      try { storageManager.deleteParty(localStorage.getItem('companyId'), party); } catch(e) {}
      setParties(prev => prev.filter(p => (p._id || p.id) !== pId && p.name !== party.name));
      alert(isNetworkRequestError(error) ? `📡 इंटरनेट नहीं है — पार्टी '${party.name}' लोकल से हटा दी गई है और नेट आते ही सर्वर से भी हट जाएगी।` : `🗑️ पार्टी '${party.name}' हटा दी गई।`);
    }
  };

  // Open Payment / Installment Entry Modal
  const handleOpenPayment = (party, type = 'paid') => {
    setPaymentParty(party);
    setPaymentType(type);
    setPaymentAmount('');
    setPaymentDate(new Date().toISOString().split('T')[0]);
    setPaymentMode('CASH');
    setPaymentNotes('');
    setPaymentFollowUpDate(party.nextFollowUpDate ? String(party.nextFollowUpDate).slice(0, 10) : '');
    setPaymentPromisedAmount(party.promisedAmount ? String(party.promisedAmount) : '');
    setShowPaymentModal(true);
  };

  // Submit Payment / Installment Entry
  const handlePaymentSubmit = async (e) => {
    e.preventDefault();
    if (!paymentParty) return;
    const amt = parseFloat(paymentAmount);
    if (!paymentAmount || isNaN(amt) || amt <= 0) {
      alert("कृपया मान्य राशि (₹) दर्ज करें!");
      return;
    }
    setSavingPayment(true);
    try {
      const partyId = paymentParty._id || paymentParty.id;
      const txDate = paymentDate ? new Date(paymentDate) : new Date();
      const defaultNotes = paymentType === 'paid' ? 'किस्त भुगतान (Payment Given)' : 'किस्त वसूली (Payment Received)';
      const notes = paymentNotes.trim() || defaultNotes;

      const paymentPayload = {
        partyId,
        amount: amt,
        type: paymentType,
        date: txDate.toISOString(),
        paymentMethod: paymentMode,
        notes,
        nextFollowUpDate: paymentType === 'received' && paymentFollowUpDate ? paymentFollowUpDate : undefined,
        promisedAmount: paymentType === 'received' && paymentPromisedAmount ? Number(paymentPromisedAmount) : undefined
      };
      const localTempTxId = `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      let serverTx = null;
      let queuedPaymentOffline = false;
      try {
        const res = await api.post("/api/payment/entry", paymentPayload);
        serverTx = res?.data?.transaction || res?.data;
      } catch (postErr) {
        console.warn("[PartiesPage] api.post payment error:", postErr.message);
        if (isNetworkRequestError(postErr)) {
          queuedPaymentOffline = true;
          await syncQueue.enqueue({
            method: "POST",
            url: "/api/payment/entry",
            data: paymentPayload,
            entity: "payment",
            entityId: localTempTxId,
            forceQueue: true
          });
        } else {
          throw postErr;
        }
      }

      // Update party in local state and persistent storage
      const diff = paymentType === 'paid' ? amt : -amt;
      const currentCoId = String(localStorage.getItem("companyId") || "").trim();
      let updatedParties = [];
      setParties(prev => {
        updatedParties = prev.map(p => {
          const id = p._id || p.id;
          if (id === partyId) {
            const currentBal = Number(p.currentBalance ?? p.balance ?? 0);
            const newBal = currentBal + diff;
            return { 
              ...p, 
              currentBalance: newBal, 
              balance: newBal,
              nextFollowUpDate: paymentType === 'received' && paymentFollowUpDate ? new Date(paymentFollowUpDate) : (newBal <= 0 ? null : p.nextFollowUpDate),
              promisedAmount: paymentType === 'received' && paymentPromisedAmount ? Number(paymentPromisedAmount) : (newBal <= 0 ? 0 : p.promisedAmount),
              callStatus: newBal <= 0 ? 'paid' : (paymentFollowUpDate ? 'promised' : p.callStatus)
            };
          }
          return p;
        });
        if (currentCoId) {
          try { storageManager.saveParties(currentCoId, updatedParties); } catch (e) {}
        }
        return updatedParties;
      });

      // Record local transaction doc for instant offline reconciliation
      const actualTxId = serverTx?._id || serverTx?.id || localTempTxId;
      const newTxDoc = {
        _id: actualTxId,
        id: actualTxId,
        partyId,
        partyName: paymentParty.name || '',
        date: txDate.toISOString(),
        createdAt: txDate.toISOString(),
        details: notes,
        debit: paymentType === 'paid' ? amt : 0,
        credit: paymentType === 'received' ? amt : 0,
        amount: amt,
        type: paymentType === 'paid' ? 'payment' : 'receipt',
        source: 'PartiesPagePayment',
        paymentMethod: paymentMode,
        isSynced: Boolean(serverTx?._id || serverTx?.id),
        isOfflineCreated: queuedPaymentOffline
      };
      try {
        const storedTxs = JSON.parse(localStorage.getItem("vb_local_party_txs") || "[]");
        localStorage.setItem("vb_local_party_txs", JSON.stringify([newTxDoc, ...storedTxs]));
      } catch (e) {}
      if (currentCoId) {
        try {
          const cachedStmt = storageManager.getPartyStatement(currentCoId, partyId);
          if (cachedStmt && Array.isArray(cachedStmt.transactions)) {
            const nextCurBal = Number(paymentParty.currentBalance ?? paymentParty.balance ?? 0) + diff;
            storageManager.savePartyStatement(currentCoId, partyId, {
              ...cachedStmt,
              closingBalance: nextCurBal,
              party: { ...(cachedStmt.party || paymentParty), balance: nextCurBal, currentBalance: nextCurBal },
              transactions: [newTxDoc, ...cachedStmt.transactions]
            });
          }
        } catch (e) {}
      }

      const formattedDate = txDate.toLocaleDateString('hi-IN', { day: 'numeric', month: 'short', year: 'numeric' });
      showNonBlockingToast(
        queuedPaymentOffline
          ? `📡 इंटरनेट नहीं है — ₹${amt.toLocaleString('en-IN')} लोकल सेव हो गया है और नेट आते ही सिंक हो जाएगा!`
          : `✅ ₹${amt.toLocaleString('en-IN')} (${paymentType === 'paid' ? 'मैंने दिए' : 'मुझे मिले'}) ${formattedDate} को दर्ज हुआ!`,
        4500
      );
      setShowPaymentModal(false);
      setPaymentParty(null);
      if (statementParty) {
        handleOpenStatement(statementParty);
      }
    } catch (error) {
      showNonBlockingToast('❌ भुगतान दर्ज करने में त्रुटि: ' + (error.response?.data?.error || error.message), 5500);
    } finally {
      setSavingPayment(false);
    }
  };

  // Clear Party Balance (हिसाब चुकता / ₹0 करना)
  const handleClearBalance = async (party) => {
    if (!party) return;
    const pId = party._id || party.id;
    const pName = party.name || "पार्टी";
    const curBal = Number(party.currentBalance ?? party.balance ?? 0);
    const confirmMsg = `क्या आप '${pName}' का हिसाब-किताब चुकता (Clear Balance) करके ₹0 करना चाहते हैं?\n\nवर्तमान बकाया: ₹${Math.abs(curBal).toLocaleString('en-IN')} ${curBal > 0 ? '(लेने हैं)' : curBal < 0 ? '(देने हैं)' : '(₹0)'}`;
    if (!window.confirm(confirmMsg)) return;

    try {
      await api.post(`/api/party/${pId}/clear-balance`).catch(() => api.post(`/api/parties/${pId}/clear-balance`));

      // 1. Purge local transactions for this party from vb_local_party_txs
      try {
        const storedTxs = JSON.parse(localStorage.getItem("vb_local_party_txs") || "[]");
        if (Array.isArray(storedTxs)) {
          const filtered = storedTxs.filter(t => String(t.partyId?._id || t.partyId?.id || t.partyId || "") !== String(pId));
          localStorage.setItem("vb_local_party_txs", JSON.stringify(filtered));
        }
      } catch (e) {}

      // 2. Update local state & storageManager
      const currentCoId = String(localStorage.getItem("companyId") || "").trim();
      const updated = parties.map(p => ((p._id || p.id) === pId ? { ...p, balance: 0, currentBalance: 0, openingBalance: 0 } : p));
      setParties(updated);
      if (currentCoId) {
        try { storageManager.saveParties(currentCoId, updated); } catch (e) {}
      }

      alert(`✅ '${pName}' का हिसाब चुकता (₹0) कर दिया गया!`);
    } catch (err) {
      alert("हिसाब चुकता करने में त्रुटि: " + (err.response?.data?.error || err.message));
    }
  };

  // Open Full Itemized Ledger Statement
  const handleOpenStatement = async (party) => {
    setStatementParty(party);
    setStatementSiteFilter('all');
    setStatementPeriodFilter('all');
    setStatementStartDate('');
    setStatementEndDate('');
    setStatementSearch('');
    setStatementSortOrder('desc');
    setShowStatementModal(true);

    const pId = party._id || party.id;
    const currentCoId = String(localStorage.getItem("companyId") || "").trim();

    const mergeOfflineLedgerIntoStatement = (baseStmt) => {
      try {
        const localBills = (storageManager.getBills(currentCoId) || []).filter(b => {
          const bpId = b.partyId?._id || b.partyId?.id || b.partyId || b.party;
          return String(bpId) === String(pId) && b.isOfflineCreated === true && b.synced !== true;
        });
        const storedTxs = JSON.parse(localStorage.getItem("vb_local_party_txs") || "[]");
        const unsyncedTxs = (Array.isArray(storedTxs) ? storedTxs : []).filter(t =>
          t && String(t.partyId?._id || t.partyId?.id || t.partyId || "") === String(pId) && t.isSynced !== true
        );
        const existingIds = new Set((baseStmt?.transactions || []).map(x => String(x._id || x.id || '')));
        const extraRows = [
          ...localBills
            .filter(b => !existingIds.has(String(b._id || b.id)))
            .map(b => ({
              _id: b._id || b.id,
              id: b._id || b.id,
              date: b.date || b.createdAt,
              createdAt: b.date || b.createdAt,
              details: `बिल संख्या #${b.billNumber || b.invoiceNumber || 'Offline'}`,
              billNumber: b.billNumber || b.invoiceNumber,
              debit: (party.partyType || party.type) === 'supplier' ? 0 : Number(b.totalAmount || b.grandTotal || b.total || 0),
              credit: (party.partyType || party.type) === 'supplier' ? Number(b.totalAmount || b.grandTotal || b.total || 0) : 0,
              amount: Number(b.totalAmount || b.grandTotal || b.total || 0),
              type: 'sale',
              source: 'Billing',
              paymentMethod: b.paymentMode || b.paymentMethod || 'Cash'
            })),
          ...unsyncedTxs.filter(t => !existingIds.has(String(t._id || t.id)))
        ];
        if (extraRows.length === 0) return baseStmt;
        const mergedTxs = [...extraRows, ...(baseStmt?.transactions || [])];
        const mergedTotalDebit = mergedTxs.reduce((acc, t) => acc + (Number(t.debit) || 0), 0);
        const mergedTotalCredit = mergedTxs.reduce((acc, t) => acc + (Number(t.credit) || 0), 0);
        return {
          ...baseStmt,
          totalDebit: Math.max(Number(baseStmt?.totalDebit || 0), mergedTotalDebit),
          totalCredit: Math.max(Number(baseStmt?.totalCredit || 0), mergedTotalCredit),
          transactions: mergedTxs
        };
      } catch (e) {
        return baseStmt;
      }
    };

    // 1. Check offline cached statement first (always overlay unsynced offline Udhar/Jama entries)
    const cachedStmt = storageManager.getPartyStatement(currentCoId, pId);
    if (cachedStmt) {
      const mergedCached = mergeOfflineLedgerIntoStatement(cachedStmt);
      const cachedTxs = mergedCached?.transactions || [];
      const calcDeb = cachedTxs.reduce((acc, t) => acc + (Number(t.debit) || 0), 0);
      const calcCred = cachedTxs.reduce((acc, t) => acc + (Number(t.credit) || 0), 0);
      setStatementData({
        ...mergedCached,
        totalDebit: Math.max(Number(mergedCached?.totalDebit || 0), calcDeb),
        totalCredit: Math.max(Number(mergedCached?.totalCredit || 0), calcCred),
        openingBalance: Number(mergedCached?.openingBalance ?? party.openingBalance ?? 0)
      });
      setStatementLoading(false);
    } else {
      // 2. Synthesize instant offline statement from local bills and local transactions
      try {
        const localBills = storageManager.getBills(currentCoId) || [];
        const partyBills = localBills.filter(b => {
          const bpId = b.partyId?._id || b.partyId?.id || b.partyId || b.party;
          return String(bpId) === String(pId);
        });

        const storedTxs = JSON.parse(localStorage.getItem("vb_local_party_txs") || "[]");
        const partyTxs = storedTxs.filter(t => String(t.partyId?._id || t.partyId?.id || t.partyId || "") === String(pId));

        const rawOpBal = Math.abs(Number(party.openingBalance || 0));
        const isPartySupplier = (party.partyType || party.type) === 'supplier' || party.balanceType === 'PAY';
        const opRows = rawOpBal > 0 ? [{
          _id: 'open_' + pId,
          id: 'open_' + pId,
          date: party.openingBalanceDate || party.createdAt || new Date().toISOString(),
          createdAt: party.openingBalanceDate || party.createdAt || new Date().toISOString(),
          type: isPartySupplier ? 'purchase' : 'sale',
          refNo: 'OPENING',
          billNumber: 'OPENING-BAL',
          details: isPartySupplier ? 'प्रारंभिक शेष / पुराना बाकी (देने हैं)' : 'प्रारंभिक शेष / पुराना बाकी हिसाब (लेने हैं)',
          debit: isPartySupplier ? 0 : rawOpBal,
          credit: isPartySupplier ? rawOpBal : 0,
          source: 'OpeningBalance'
        }] : [];

        const synthesizedTxs = [
          ...partyBills.map(b => ({
            _id: b._id || b.id,
            id: b._id || b.id,
            date: b.date || b.createdAt,
            createdAt: b.date || b.createdAt,
            details: `बिल संख्या #${b.billNumber || b.invoiceNumber || 'Manual'}`,
            billNumber: b.billNumber || b.invoiceNumber,
            debit: (party.partyType || party.type) === 'supplier' ? 0 : Number(b.totalAmount || b.grandTotal || b.total || 0),
            credit: (party.partyType || party.type) === 'supplier' ? Number(b.totalAmount || b.grandTotal || b.total || 0) : 0,
            amount: Number(b.totalAmount || b.grandTotal || b.total || 0),
            type: 'sale',
            source: 'Billing',
            paymentMethod: b.paymentMode || b.paymentMethod || 'Cash'
          })),
          ...partyTxs,
          ...opRows
        ];

        if (synthesizedTxs.length > 0 || rawOpBal > 0) {
          const synthTotalDebit = synthesizedTxs.reduce((acc, t) => acc + (Number(t.debit) || 0), 0);
          const synthTotalCredit = synthesizedTxs.reduce((acc, t) => acc + (Number(t.credit) || 0), 0);
          const synthesizedData = {
            party: {
              ...party,
              name: party.name,
              openingBalance: party.openingBalance || 0,
              currentBalance: party.currentBalance || party.balance || 0
            },
            openingBalance: party.openingBalance || 0,
            closingBalance: party.currentBalance || party.balance || 0,
            totalDebit: synthTotalDebit,
            totalCredit: synthTotalCredit,
            transactions: synthesizedTxs
          };
          setStatementData(synthesizedData);
          setStatementLoading(false);
        } else {
          setStatementLoading(true);
        }
      } catch (synthErr) {
        setStatementLoading(true);
      }
    }

    try {
      const res = await api.get(`/api/party/${pId}/statement`);
      const data = res?.data || res;
      if (data) {
        const finalStmt = mergeOfflineLedgerIntoStatement(data);
        setStatementData(finalStmt);
        storageManager.savePartyStatement(currentCoId, pId, finalStmt);
      }
    } catch (err) {
      console.warn("Statement online fetch note (offline cache is active):", err.message);
    } finally {
      setStatementLoading(false);
    }
  };

  // Distinct sites available in active party's statement
  const availableSites = useMemo(() => {
    if (!statementData?.transactions) return [];
    const siteMap = new Map();
    statementData.transactions.forEach(t => {
      const s = (t.siteName || '').trim();
      if (s) {
        siteMap.set(s, (siteMap.get(s) || 0) + 1);
      }
    });
    return Array.from(siteMap.entries()).map(([name, count]) => ({ name, count }));
  }, [statementData]);

  // Filtered transactions for active party statement (by Site, FY, Custom Date & Search)
  const filteredStatementTransactions = useMemo(() => {
    let list = statementData?.transactions ? [...statementData.transactions] : [];
    if (list.length === 0 && statementParty) {
      const curBal = Number(statementParty.currentBalance ?? statementParty.balance ?? statementParty.openingBalance ?? 0);
      if (curBal !== 0) {
        const isSupplier = statementParty.partyType === 'supplier' || statementParty.type === 'supplier';
        list = [{
          _id: 'open_' + (statementParty._id || statementParty.id || 'initial'),
          date: statementParty.openingBalanceDate || statementParty.createdAt || new Date().toISOString(),
          type: isSupplier ? 'purchase' : 'sale',
          refNo: 'OPENING',
          billNumber: 'OPENING-BAL',
          details: isSupplier ? 'प्रारंभिक शेष / पुराना बाकी (देने हैं)' : 'प्रारंभिक शेष / पुराना बाकी हिसाब (लेने हैं)',
          debit: isSupplier ? 0 : Math.abs(curBal),
          credit: isSupplier ? Math.abs(curBal) : 0,
          runningBalance: curBal,
          source: 'OpeningBalance'
        }];
      }
    }
    if (list.length === 0) return [];

    // 1. Site filter
    if (statementSiteFilter && statementSiteFilter !== 'all') {
      list = list.filter(t => (t.siteName || '').trim().toLowerCase() === statementSiteFilter.toLowerCase());
    }

    // 2. Financial Year or Date filter
    if (statementPeriodFilter === 'FY2425') {
      const from = new Date('2024-04-01T00:00:00.000Z');
      const to = new Date('2025-03-31T23:59:59.999Z');
      list = list.filter(t => {
        const d = new Date(t.date);
        return d >= from && d <= to;
      });
    } else if (statementPeriodFilter === 'FY2526') {
      const from = new Date('2025-04-01T00:00:00.000Z');
      const to = new Date('2026-03-31T23:59:59.999Z');
      list = list.filter(t => {
        const d = new Date(t.date);
        return d >= from && d <= to;
      });
    } else if (statementPeriodFilter === 'FY2627') {
      const from = new Date('2026-04-01T00:00:00.000Z');
      const to = new Date('2027-03-31T23:59:59.999Z');
      list = list.filter(t => {
        const d = new Date(t.date);
        return d >= from && d <= to;
      });
    } else if (statementPeriodFilter === 'custom') {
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

    // 3. Search filter
    if (statementSearch && statementSearch.trim()) {
      const q = statementSearch.trim().toLowerCase();
      list = list.filter(t => {
        const ref = String(t.refNo || '').toLowerCase();
        const details = String(t.details || '').toLowerCase();
        const site = String(t.siteName || '').toLowerCase();
        const debit = String(t.debit || '');
        const credit = String(t.credit || '');
        return ref.includes(q) || details.includes(q) || site.includes(q) || debit.includes(q) || credit.includes(q);
      });
    }

    return list;
  }, [statementData, statementSiteFilter, statementPeriodFilter, statementStartDate, statementEndDate, statementSearch]);

  const filteredDebit = useMemo(() => {
    return filteredStatementTransactions.reduce((acc, t) => acc + (Number(t.debit) || 0), 0);
  }, [filteredStatementTransactions]);

  const filteredCredit = useMemo(() => {
    return filteredStatementTransactions.reduce((acc, t) => acc + (Number(t.credit) || 0), 0);
  }, [filteredStatementTransactions]);

  const filteredNet = filteredDebit - filteredCredit;

  const statementTotalDebit = useMemo(() => {
    const rawTxs = Array.isArray(statementData?.transactions) ? statementData.transactions : [];
    const sumFromRaw = rawTxs.reduce((acc, t) => acc + (Number(t.debit) || 0), 0);
    if (rawTxs.length > 0) {
      return Math.max(Number(statementData?.totalDebit || 0), sumFromRaw);
    }
    return Math.max(Number(statementData?.totalDebit || 0), filteredDebit);
  }, [statementData, filteredDebit]);

  const statementTotalCredit = useMemo(() => {
    const rawTxs = Array.isArray(statementData?.transactions) ? statementData.transactions : [];
    const sumFromRaw = rawTxs.reduce((acc, t) => acc + (Number(t.credit) || 0), 0);
    if (rawTxs.length > 0) {
      return Math.max(Number(statementData?.totalCredit || 0), sumFromRaw);
    }
    return Math.max(Number(statementData?.totalCredit || 0), filteredCredit);
  }, [statementData, filteredCredit]);

  const statementOpeningBalance = useMemo(() => {
    const direct = Number(statementData?.openingBalance ?? statementData?.party?.openingBalance ?? statementParty?.openingBalance ?? 0);
    if (direct > 0) return direct;
    const allRows = (Array.isArray(statementData?.transactions) && statementData.transactions.length > 0)
      ? statementData.transactions
      : filteredStatementTransactions;
    const openRow = allRows.find(t =>
      t?.source === 'OpeningBalance' ||
      t?.refNo === 'OPENING' ||
      String(t?._id || t?.id || '').startsWith('open_')
    );
    return openRow ? Math.max(Number(openRow.debit || 0), Number(openRow.credit || 0)) : 0;
  }, [statementData, statementParty, filteredStatementTransactions]);

  // ⏳ Comprehensive Aging & Bill Delay Metrics (Supports Customers & Suppliers)
  const agingStats = useMemo(() => {
    let oldestOverdueDays = 0;
    let lastBillDate = null;
    let lastBillOverdueDays = 0;
    let lastBillAmount = 0;

    const isSupplier = statementParty?.partyType === 'supplier' || statementParty?.type === 'supplier';
    const billTxs = filteredStatementTransactions.filter(t => {
      if (!t.date) return false;
      if (isSupplier) {
        return Number(t.credit) > 0 || t.type === 'purchase' || (t.source === 'OpeningBalance' && Number(t.credit) > 0);
      } else {
        return Number(t.debit) > 0 || t.type === 'sale' || (t.source === 'OpeningBalance' && Number(t.debit) > 0);
      }
    });

    if (billTxs.length > 0) {
      const sorted = [...billTxs].sort((a, b) => new Date(a.date) - new Date(b.date));
      const oldest = sorted[0];
      const newest = sorted[sorted.length - 1];
      if (oldest?.date) {
        oldestOverdueDays = Math.max(0, Math.floor((new Date() - new Date(oldest.date)) / (1000 * 60 * 60 * 24)));
      }
      if (newest?.date) {
        lastBillDate = newest.date;
        lastBillAmount = isSupplier ? Number(newest.credit || 0) : Number(newest.debit || 0);
        lastBillOverdueDays = Math.max(0, Math.floor((new Date() - new Date(newest.date)) / (1000 * 60 * 60 * 24)));
      }
    } else if (statementParty?.openingBalanceDate || statementParty?.createdAt) {
      const fallbackDate = statementParty.openingBalanceDate || statementParty.createdAt;
      lastBillDate = fallbackDate;
      lastBillAmount = Math.abs(Number(statementParty.openingBalance || statementParty.currentBalance || 0));
      lastBillOverdueDays = Math.max(0, Math.floor((new Date() - new Date(fallbackDate)) / (1000 * 60 * 60 * 24)));
      oldestOverdueDays = lastBillOverdueDays;
    }
    return { oldestOverdueDays, lastBillDate, lastBillOverdueDays, lastBillAmount };
  }, [filteredStatementTransactions, statementParty]);

  // Display transactions ordered by statementSortOrder ('desc' = latest first, 'asc' = oldest first)
  const displayStatementTransactions = useMemo(() => {
    if (statementSortOrder === 'asc') {
      return [...filteredStatementTransactions].reverse();
    }
    return filteredStatementTransactions;
  }, [filteredStatementTransactions, statementSortOrder]);

  // Open Edit Transaction Dialog
  const handleOpenEditTx = (tx) => {
    setEditingTx(tx);
    const dStr = tx.date ? new Date(tx.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0];
    setEditingTxDate(dStr);
    const amt = Number(tx.debit || 0) > 0 ? Number(tx.debit) : Number(tx.credit || 0);
    setEditingTxAmount(String(amt || ''));
    setEditingTxType(Number(tx.debit || 0) > 0 ? 'paid' : 'received');
    setEditingTxDetails(tx.details || '');
    setEditingTxSite(tx.siteName || '');
    const bCode = tx.bookNo && tx.pageNo ? `${tx.bookNo}/${tx.pageNo}` : (tx.bookNo || tx.pageNo || '');
    setEditingTxBookCode(bCode);
  };

  // Save Edited Transaction
  const handleSaveEditTx = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!editingTx) return;
    const amt = parseFloat(editingTxAmount);
    if (!editingTxAmount || isNaN(amt) || amt <= 0) {
      showNonBlockingToast("⚠️ कृपया मान्य राशि (₹) दर्ज करें!", 4000);
      return;
    }
    setSavingTx(true);
    try {
      const txId = editingTx._id || editingTx.id;
      const currentCoId = String(localStorage.getItem("companyId") || "").trim();

      // 🛡️ Dedicated Handling for Editing Opening Balance row directly in statement
      if (String(txId).startsWith("open_") || editingTx.source === "OpeningBalance" || editingTx.refNo === "OPENING") {
        const pId = statementParty?._id || statementParty?.id || String(txId).replace("open_", "");
        const isSupplier = statementParty?.partyType === "supplier" || statementParty?.type === "supplier";
        const dir = editingTxType === "paid" ? (isSupplier ? "positive" : "negative") : (isSupplier ? "negative" : "positive");
        const oldOpAmt = Math.abs(Number(editingTx.debit || 0) || Number(editingTx.credit || 0) || Number(statementParty?.openingBalance || 0));
        const wasPositive = Number(editingTx.debit || 0) > 0;
        const oldOpSigned = wasPositive ? oldOpAmt : -oldOpAmt;
        const newOpSigned = dir === "positive" ? amt : -amt;
        const curBal = Number(statementParty?.currentBalance ?? statementParty?.balance ?? 0);
        const nextCurBal = curBal - oldOpSigned + newOpSigned;
        const openPayload = {
          amount: amt,
          date: editingTxDate,
          direction: dir,
          notes: editingTxDetails.trim()
        };

        let offlineOpen = false;
        let serverMsg = "✅ पुराना हिसाब व तारीख सफलतापूर्वक सुरक्षित हो गई!";
        try {
          const res = await api.post(`/api/party/${pId}/opening-balance`, openPayload);
          if (res?.data?.message) serverMsg = res.data.message;
        } catch (openErr) {
          if (isNetworkRequestError(openErr)) {
            offlineOpen = true;
            await syncQueue.enqueue({
              method: 'POST',
              url: `/api/party/${pId}/opening-balance`,
              data: openPayload,
              entity: 'party_opening',
              entityId: pId,
              forceQueue: true
            });
          } else {
            throw openErr;
          }
        }

        const updatedParty = statementParty ? {
          ...statementParty,
          openingBalanceDate: editingTxDate,
          openingBalance: amt,
          currentBalance: nextCurBal,
          balance: nextCurBal,
          balanceType: newOpSigned < 0 ? "PAY" : "RECEIVE"
        } : null;
        if (updatedParty && currentCoId) {
          try { storageManager.saveParty(currentCoId, updatedParty); } catch (e) {}
          try {
            const cachedStmt = storageManager.getPartyStatement(currentCoId, pId);
            if (cachedStmt) {
              const updatedTxs = (cachedStmt.transactions || []).map(t => {
                if ((t._id || t.id) === txId || t.source === "OpeningBalance" || t.refNo === "OPENING") {
                  return {
                    ...t,
                    date: editingTxDate,
                    debit: dir === "positive" ? amt : 0,
                    credit: dir === "negative" ? amt : 0,
                    details: editingTxDetails.trim() || t.details
                  };
                }
                return t;
              });
              storageManager.savePartyStatement(currentCoId, pId, {
                ...cachedStmt,
                openingBalance: amt,
                closingBalance: nextCurBal,
                party: updatedParty,
                transactions: updatedTxs
              });
            }
          } catch (e) {}
        }
        setParties(prev => prev.map(p => ((p._id || p.id) === pId ? { ...p, openingBalance: amt, openingBalanceDate: editingTxDate, currentBalance: nextCurBal, balance: nextCurBal } : p)));
        showNonBlockingToast(
          offlineOpen
            ? `📡 इंटरनेट नहीं है — पुराना हिसाब (₹${amt.toLocaleString('en-IN')}) लोकल सेव हो गया है, नेट आते ही सिंक होगा!`
            : serverMsg,
          4500
        );
        setEditingTx(null);
        if (updatedParty) {
          handleOpenStatement(updatedParty);
        }
        if (!offlineOpen) fetchParties();
        return;
      }

      const payload = {
        date: editingTxDate,
        amount: amt,
        type: editingTxType,
        details: editingTxDetails.trim(),
        siteName: editingTxSite.trim(),
        billCode: editingTxBookCode.trim()
      };
      let offlineTxEdit = false;
      let txMsg = "✅ लेनदेन सफलतापूर्वक अपडेट हो गया!";
      const isClientLocalTx = String(txId).startsWith("tx_") || String(txId).startsWith("ptx_") || String(txId).startsWith("temp_");

      try {
        if (isClientLocalTx) {
          const postRes = await api.post("/api/payment/entry", {
            partyId: statementParty?._id || statementParty?.id,
            amount: amt,
            type: editingTxType,
            date: editingTxDate,
            notes: payload.details,
            siteName: payload.siteName
          });
          if (postRes?.data?.message) txMsg = postRes.data.message;
        } else {
          const res = await api.put(`/api/party/transaction/${txId}`, payload);
          if (res?.data?.message) txMsg = res.data.message;
        }
      } catch (txErr) {
        if (isNetworkRequestError(txErr)) {
          offlineTxEdit = true;
          const pId = statementParty?._id || statementParty?.id;
          await syncQueue.enqueue({
            method: isClientLocalTx ? 'POST' : 'PUT',
            url: isClientLocalTx ? '/api/payment/entry' : `/api/party/transaction/${txId}`,
            data: isClientLocalTx
              ? { partyId: pId, amount: amt, type: editingTxType, date: editingTxDate, notes: payload.details, siteName: payload.siteName }
              : payload,
            entity: 'party_tx',
            entityId: txId,
            forceQueue: true
          });
        } else {
          throw txErr;
        }
      }

      // Mirror edited tx locally so offline views update immediately
      const oldSigned = Number(editingTx.debit || 0) - Number(editingTx.credit || 0);
      const newSigned = editingTxType === 'paid' ? amt : -amt;
      const netDelta = newSigned - oldSigned;
      const pId = statementParty?._id || statementParty?.id;
      try {
        const storedTxs = JSON.parse(localStorage.getItem("vb_local_party_txs") || "[]");
        const nextStored = (Array.isArray(storedTxs) ? storedTxs : []).map(t => {
          if ((t._id || t.id) === txId) {
            return {
              ...t,
              date: editingTxDate,
              amount: amt,
              debit: editingTxType === 'paid' ? amt : 0,
              credit: editingTxType === 'received' ? amt : 0,
              type: editingTxType === 'paid' ? 'payment' : 'receipt',
              details: payload.details,
              siteName: payload.siteName,
              isSynced: !offlineTxEdit
            };
          }
          return t;
        });
        localStorage.setItem("vb_local_party_txs", JSON.stringify(nextStored));
      } catch (e) {}
      let nextStatementParty = statementParty;
      if (pId) {
        const nextBal = Number(statementParty?.currentBalance ?? statementParty?.balance ?? 0) + netDelta;
        nextStatementParty = { ...statementParty, currentBalance: nextBal, balance: nextBal };
        if (currentCoId) {
          try { storageManager.saveParty(currentCoId, nextStatementParty); } catch (e) {}
          try {
            const cachedStmt = storageManager.getPartyStatement(currentCoId, pId);
            if (cachedStmt && Array.isArray(cachedStmt.transactions)) {
              const updatedTxs = cachedStmt.transactions.map(t => {
                if ((t._id || t.id) === txId) {
                  return {
                    ...t,
                    date: editingTxDate,
                    amount: amt,
                    debit: editingTxType === 'paid' ? amt : 0,
                    credit: editingTxType === 'received' ? amt : 0,
                    details: payload.details,
                    siteName: payload.siteName
                  };
                }
                return t;
              });
              storageManager.savePartyStatement(currentCoId, pId, {
                ...cachedStmt,
                closingBalance: nextBal,
                party: nextStatementParty,
                transactions: updatedTxs
              });
            }
          } catch (e) {}
        }
        setParties(prev => prev.map(p => ((p._id || p.id) === pId ? { ...p, currentBalance: nextBal, balance: nextBal } : p)));
      }

      showNonBlockingToast(
        offlineTxEdit
          ? `📡 इंटरनेट नहीं है — लेनदेन के बदलाव लोकल सेव हो गए हैं, नेट आते ही सिंक होंगे!`
          : txMsg,
        4500
      );
      setEditingTx(null);
      if (nextStatementParty) {
        handleOpenStatement(nextStatementParty);
      }
      if (!offlineTxEdit) fetchParties();
    } catch (err) {
      showNonBlockingToast("❌ अपडेट में त्रुटि: " + (err.response?.data?.error || err.message), 5500);
    } finally {
      setSavingTx(false);
    }
  };

  // Export Statement to Excel (.xlsx)
  const handleExportStatementExcel = () => {
    if (!statementParty || !filteredStatementTransactions.length) {
      alert("एक्सपोर्ट करने के लिए कोई लेन-देन उपलब्ध नहीं है!");
      return;
    }
    try {
      const pName = statementParty.name || "पार्टी";
      const rows = filteredStatementTransactions.map((tx, idx) => {
        const isReceipt = tx.type === 'receipt' || tx.credit > 0;
        const typeLabel = tx.type === 'sale' ? 'बिक्री बिल' :
                          tx.type === 'purchase' ? 'खरीद बिल' :
                          isReceipt ? 'मुझे मिले (जमा)' : 'मैंने दिए (बिल/किस्त)';
        const dateStr = tx.date ? new Date(tx.date).toLocaleDateString('en-GB') : '-';
        const photoUrl = tx.billImageUrl || (tx.billImageUrls && tx.billImageUrls[0]) || '';
        return {
          "क्र. सं.": idx + 1,
          "दिनांक": dateStr,
          "प्रकार": typeLabel,
          "रेफरेंस / बिल #": tx.refNo || '-',
          "विवरण / नोट्स": tx.details || '-',
          "साइट (Site)": tx.siteName || '-',
          "बिल (डेबिट ₹)": tx.debit || 0,
          "जमा (क्रेडिट ₹)": tx.credit || 0,
          "बैलेंस (₹)": Math.abs(Number(tx.runningBalance || 0)) + (Number(tx.runningBalance || 0) >= 0 ? ' Dr' : ' Cr'),
          "बिल पर्ची / फोटो": photoUrl ? "📷 फोटो खोलें (Click to View)" : "-"
        };
      });

      // Add summary row
      rows.push({
        "क्र. सं.": "",
        "दिनांक": "",
        "प्रकार": "कुल योग (Total)",
        "रेफरेंस / बिल #": "",
        "विवरण / नोट्स": `कुल प्रविष्टियाँ: ${filteredStatementTransactions.length}`,
        "साइट (Site)": "",
        "बिल (डेबिट ₹)": filteredDebit,
        "जमा (क्रेडिट ₹)": filteredCredit,
        "बैलेंस (₹)": Math.abs(filteredNet) + (filteredNet >= 0 ? ' (लेने हैं)' : ' (देने हैं)'),
        "बिल पर्ची / फोटो": ""
      });

      const ws = XLSX.utils.json_to_sheet(rows);

      // Add real clickable Excel hyperlinks for rows with a photo
      filteredStatementTransactions.forEach((tx, i) => {
        const photoUrl = tx.billImageUrl || (tx.billImageUrls && tx.billImageUrls[0]) || '';
        if (photoUrl) {
          const cellRef = XLSX.utils.encode_cell({ c: 9, r: i + 1 });
          if (ws[cellRef]) {
            ws[cellRef].l = { Target: photoUrl, Tooltip: "बिल पर्ची फोटो खोलें" };
          }
        }
      });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "खाता_स्टेटमेंट");
      const safeName = pName.replace(/[^a-zA-Z0-9_\u0900-\u097F]/g, '_');
      XLSX.writeFile(wb, `${safeName}_खाता_स्टेटमेंट.xlsx`);
    } catch (e) {
      alert("Excel एक्सपोर्ट में त्रुटि: " + e.message);
    }
  };

  // Attach Bill Photo / Receipt Image to Transaction (Multi-file & Auto-contrast support)
  const handleAttachImage = async (txId, fileOrFiles) => {
    if (!fileOrFiles) return;
    const files = fileOrFiles instanceof FileList || Array.isArray(fileOrFiles)
      ? Array.from(fileOrFiles)
      : [fileOrFiles];
    if (files.length === 0) return;
    setUploadingTxId(txId);
    try {
      const validFiles = files.slice(0, 5);
      const newUrls = [];
      for (const file of validFiles) {
        // 1. Client-side compress with auto-contrast filtering
        const compressedDataUrl = await compressImageFile(file, 1280, 0.75, true);
        if (!compressedDataUrl) continue;
        
        let finalUrl = compressedDataUrl;
        try {
          const uploadRes = await api.post('/api/upload/bill-image', {
            fileData: compressedDataUrl,
            targetId: txId,
            targetType: String(txId).startsWith("open_") ? "party" : "party_tx"
          });
          if (uploadRes?.data?.imageUrl || uploadRes?.data?.url || uploadRes?.url) {
            finalUrl = uploadRes?.data?.imageUrl || uploadRes?.data?.url || uploadRes?.url;
          }
        } catch (upErr) {
          try {
            const attachRes = await api.post('/api/party/attach-image', { txId, imageUrl: compressedDataUrl });
            if (attachRes?.data?.url || attachRes?.url) {
              finalUrl = attachRes.data?.url || attachRes.url;
            }
          } catch (e2) {}
        }
        newUrls.push(finalUrl);
      }

      alert(`✅ ${validFiles.length} बिल/रसीद फोटो सफलतापूर्वक सुरक्षित हो गईं!`);
      if (statementParty) {
        handleOpenStatement(statementParty);
      }
      fetchParties();
    } catch (e) {
      alert("फोटो सेव विफल: " + e.message);
    } finally {
      setUploadingTxId(null);
    }
  };

  // Delete Transaction from Statement
  const handleDeleteStatementTransaction = async (txId) => {
    if (!window.confirm("क्या आप इस प्रविष्टि (Transaction) को हटाना चाहते हैं? इससे पार्टी का बैलेंस भी स्वतः सही हो जाएगा।")) return;
    try {
      const res = await api.delete(`/api/party/transaction/${txId}`);
      if (res?.data?.success || res?.success) {
        alert(res?.data?.message || res?.message || "लेनदेन हटा दिया गया!");
        if (statementParty) {
          handleOpenStatement(statementParty);
        }
        fetchParties();
      }
    } catch (e) {
      alert("हटाने में विफल: " + (e.response?.data?.error || e.message));
    }
  };

  // 🛒 Open Add Missing Bill Dialog from Statement
  const handleOpenAddBill = (party) => {
    const p = party || statementParty;
    if (!p) return;
    setAddBillDate(new Date().toISOString().split('T')[0]);
    
    // Auto-generate next bill number based on existing statement transactions
    const txs = statementData?.transactions || [];
    const existingNums = txs
      .map(t => String(t.refNo || t.billNumber || ''))
      .filter(n => /^[A-Za-z]+-\d+$/.test(n));

    let nextNum = '';
    if (existingNums.length > 0) {
      const match = existingNums[0].match(/^([A-Za-z]+)-(\d+)$/);
      if (match) {
        const prefix = match[1];
        const maxNum = Math.max(...existingNums.map(n => parseInt(n.split('-')[1]) || 0));
        nextNum = `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;
      }
    }
    if (!nextNum) {
      const cleanInitials = (p.name || 'BILL').replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase() || 'BILL';
      nextNum = `${cleanInitials}-${Date.now().toString().slice(-4)}`;
    }

    setAddBillNumber(nextNum);
    setAddBillAmount('');
    setAddBillBookCode('');
    setAddBillPaymentMode(p.partyType === 'supplier' ? 'CASH' : 'UDHAR');
    setAddBillItemsSummary('');
    setAddBillSite(statementSiteFilter !== 'all' ? statementSiteFilter : '');
    setAddBillImage(null);
    setAddBillImagePreview('');
    setShowAddBillModal(true);
  };

  // 🛒 Save New/Missing Bill to Party Account
  const handleSaveNewBill = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const p = statementParty;
    if (!p) return;
    const amt = parseFloat(addBillAmount);
    if (!addBillAmount || isNaN(amt) || amt <= 0) {
      alert("कृपया मान्य बिल राशि (₹) दर्ज करें!");
      return;
    }
    const bNum = (addBillNumber || `BILL-${Date.now().toString().slice(-4)}`).trim();
    setSavingNewBill(true);

    try {
      const isSupplier = p.partyType === 'supplier' || p.type === 'supplier';
      const isUdhar = addBillPaymentMode === 'UDHAR';
      const pId = p._id || p.id;

      let bNo = '';
      let pNo = '';
      if (addBillBookCode.trim()) {
        const parts = addBillBookCode.trim().split('/');
        bNo = parts[0]?.trim() || '';
        pNo = parts[1]?.trim() || '';
      }

      let uploadedImageUrl = '';
      if (addBillImage) {
        try {
          const compressed = await compressImageFile(addBillImage, 1280, 0.75);
          const upRes = await api.post('/api/upload/bill-image', {
            fileData: compressed,
            targetId: bNum,
            targetType: isSupplier ? 'purchase' : 'bill'
          });
          if (upRes?.data?.imageUrl) uploadedImageUrl = upRes.data.imageUrl;
        } catch (imgErr) {
          console.warn("Bill image upload failed:", imgErr.message);
        }
      }

      if (isSupplier) {
        await api.post('/api/purchase', {
          supplierName: p.name,
          supplier: p.name,
          partyId: pId,
          billNumber: bNum,
          invoiceNo: bNum,
          bookNo: bNo,
          pageNo: pNo,
          date: addBillDate,
          totalAmount: amt,
          total: amt,
          finalAmount: amt,
          amountPaid: isUdhar ? 0 : amt,
          paymentStatus: isUdhar ? 'unpaid' : 'paid',
          paymentMethod: isUdhar ? 'credit' : 'cash',
          siteName: addBillSite.trim(),
          billImageUrl: uploadedImageUrl,
          notes: addBillItemsSummary.trim() || `खरीद बिल #${bNum}`,
          items: [{
            name: addBillItemsSummary.trim() || `खरीद सामान`,
            quantity: 1,
            rate: amt,
            price: amt,
            total: amt
          }]
        });
      } else {
        await api.post('/api/billing', {
          customerName: p.name,
          customer: p.name,
          partyId: pId,
          partyName: p.name,
          customerMobile: p.mobileNumber || '',
          billNumber: bNum,
          bookNo: bNo,
          pageNo: pNo,
          date: addBillDate,
          finalAmount: amt,
          total: amt,
          totalAmount: amt,
          paymentMode: isUdhar ? 'UDHAR' : 'CASH',
          paymentMethod: isUdhar ? 'credit' : 'cash',
          paymentStatus: isUdhar ? 'unpaid' : 'paid',
          siteName: addBillSite.trim(),
          billImageUrl: uploadedImageUrl,
          notes: addBillItemsSummary.trim() || `बिक्री बिल #${bNum}`,
          items: [{
            name: addBillItemsSummary.trim() || `सामान बिक्री`,
            quantity: 1,
            rate: amt,
            price: amt,
            total: amt
          }]
        });
      }

      alert(`✅ बिल #${bNum} (₹${amt.toLocaleString('en-IN')}) सफलतापूर्वक खाते में दर्ज हो गया!`);
      setShowAddBillModal(false);
      handleOpenStatement(p);
      fetchParties();
    } catch (err) {
      alert("बिल जोड़ने में त्रुटि: " + (err.response?.data?.error || err.message));
    } finally {
      setSavingNewBill(false);
    }
  };

  // Statement Share System (Full detailed / summary + send to party or any other custom phone)
  const generateStatementShareText = (format = 'detailed', targetParty = statementParty, txs = filteredStatementTransactions, options = {}, overrideCompany = null) => {
    const {
      includeAddress = true,
      includeGps = true,
      includeCallingPhone = true,
      includeBills = true,
      includeOverdueWarning = true,
      includeUpi = true,
      includeOnlineLink = true,
    } = options;

    if (!targetParty) return '';
    const p = targetParty;
    const isSupplier = (p.partyType === 'supplier' || p.type === 'supplier');
    const bal = Number(p.currentBalance ?? p.balance ?? statementData?.currentBalance ?? 0);
    const balText = isSupplier
      ? (bal < 0 ? `देने हैं: ₹${Math.abs(bal).toLocaleString('en-IN')}` : bal > 0 ? `लेने हैं: ₹${bal.toLocaleString('en-IN')}` : `हिसाब चुकता (₹0)`)
      : (bal > 0 ? `लेने हैं: ₹${bal.toLocaleString('en-IN')}` : bal < 0 ? `देने हैं: ₹${Math.abs(bal).toLocaleString('en-IN')}` : `हिसाब चुकता (₹0)`);

    let periodLabel = 'सभी समय (All Time)';
    if (statementPeriodFilter === 'FY2425') periodLabel = 'FY 2024-25';
    else if (statementPeriodFilter === 'FY2526') periodLabel = 'FY 2025-26';
    else if (statementPeriodFilter === 'FY2627') periodLabel = 'FY 2026-27';
    else if (statementPeriodFilter === 'custom') {
      const fromStr = statementStartDate ? new Date(statementStartDate).toLocaleDateString('hi-IN') : 'शुरुआत';
      const toStr = statementEndDate ? new Date(statementEndDate).toLocaleDateString('hi-IN') : 'आज तक';
      periodLabel = `${fromStr} से ${toStr}`;
    }

    const siteLabel = statementSiteFilter !== 'all' ? statementSiteFilter : 'सभी साइटें';
    const totalDeb = filteredDebit || 0;
    const totalCred = filteredCredit || 0;
    const activeCompany = overrideCompany || statementData?.company || selectedCompany;
    const shopName = activeCompany?.name || "";
    const shopPhone = activeCompany?.whatsappBusinessNumber || activeCompany?.phone || "";
    const callingPhone = activeCompany?.callingContactNumber || "";
    const mapLocationUrl = activeCompany?.mapLocationUrl || "";
    const shopAddress = activeCompany?.address || "";
    const upiId = activeCompany?.upiId ? String(activeCompany.upiId).trim() : "";
    const pId = String(statementData?.party?._id || p?._id || p?.id || "").trim();
    const publicStatementUrl = `https://monorapo-accountingapp-1-web.vercel.app/statement/${pId}`;

    const roleContactsBlock = Array.isArray(activeCompany?.officeContacts) && activeCompany.officeContacts.some((c) => c?.phone?.trim())
      ? formatCompanyContactsWhatsApp(activeCompany)
      : "";

    if (format === 'pdf_attach') {
      let pdfText = `नमस्ते *${p.name}* जी,\n\n`;
      if (shopName) pdfText += `🏢 *${shopName}*\n`;
      if (includeAddress && shopAddress) pdfText += `📍 पता: ${shopAddress}\n`;
      if (roleContactsBlock) {
        pdfText += `${roleContactsBlock}\n`;
      } else if (shopPhone) {
        pdfText += `💬 WhatsApp: *${shopPhone}*\n`;
      }
      pdfText += `━━━━━━━━━━━━━━━━━━━━━\n` +
        `📜 *खाता विवरण (Statement of Account)*\n` +
        `👤 *पार्टी:* ${p.name} (${isSupplier ? 'सप्लायर' : 'ग्राहक'})\n` +
        `⚖️ *शुद्ध बकाया:* *${balText}*\n` +
        `━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `📎 *आपके खाते का आधिकारिक A4 स्टेटमेंट (PDF File) इस संदेश के साथ संलग्न है।* कृपया हिसाब का मिलान कर लें।\n\n`;
      if (includeOnlineLink) {
        pdfText += `🌐 *ऑनलाइन लेजर देखने व दोबारा PDF डाउनलोड करने का लिंक:*\n${publicStatementUrl}\n\n`;
      }
      pdfText += `धन्यवाद! 🙏\n*- ${shopName || 'दुकानदार'}*`;
      return pdfText;
    }

    let text = `नमस्ते *${p.name}* जी,\n\n`;
    if (shopName) text += `🏢 *${shopName}*\n`;
    if (includeAddress && shopAddress) text += `📍 पता: ${shopAddress}\n`;
    if (includeGps && mapLocationUrl) text += `🗺️ दुकान लोकेशन (Google Maps): ${mapLocationUrl}\n`;
    if (roleContactsBlock) {
      text += `${roleContactsBlock}\n`;
    } else {
      if (shopPhone) text += `💬 WhatsApp: *${shopPhone}*\n`;
      if (includeCallingPhone && callingPhone && callingPhone !== shopPhone) text += `📞 कॉल / संपर्क हेतु: *${callingPhone}*\n`;
    }
    text += `━━━━━━━━━━━━━━━━━━━━━\n` +
      `📜 *खाता विवरण (Statement of Account)*\n` +
      `👤 *पार्टी:* ${p.name} (${isSupplier ? 'सप्लायर' : 'ग्राहक'})\n` +
      `📅 *दिनांक:* ${new Date().toLocaleDateString('hi-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })}\n` +
      `⏱️ *अवधि:* ${periodLabel}\n`;

    if (statementSiteFilter !== 'all') {
      text += `🏗️ *साइट:* ${siteLabel}\n`;
    }
    text += `━━━━━━━━━━━━━━━━━━━━━\n` +
      `📊 *खाता सारांश:*\n` +
      `🔴 कुल बिल (डेबिट): *₹${totalDeb.toLocaleString('en-IN')}*\n` +
      `🟢 कुल जमा (क्रेडिट): *₹${totalCred.toLocaleString('en-IN')}*\n` +
      `⚖️ *शुद्ध बकाया:* *${balText}*\n` +
      `━━━━━━━━━━━━━━━━━━━━━\n`;

    let oldestOverdueDays = 0;

    if (format === 'detailed' && includeBills && txs && txs.length > 0) {
      text += `📋 *बिल व लेन-देन विवरण (${Math.min(txs.length, 30)} प्रविष्टियाँ):*\n`;
      const displayTxs = txs.length > 30 ? txs.slice(-30) : txs;
      displayTxs.forEach((t, i) => {
        const dStr = t.date ? new Date(t.date).toLocaleDateString('hi-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '-';
        const deb = Number(t.debit || 0);
        const cred = Number(t.credit || 0);
        const daysAgo = t.date ? Math.max(0, Math.floor((new Date() - new Date(t.date)) / (1000 * 60 * 60 * 24))) : 0;
        if (deb > 0 && daysAgo > oldestOverdueDays) oldestOverdueDays = daysAgo;

        const amtStr = deb > 0 ? `+₹${deb.toLocaleString('en-IN')} (नाम)` : `-₹${cred.toLocaleString('en-IN')} (जमा)`;
        const desc = t.details || t.refNo || (deb > 0 ? 'बिल' : 'भुगतान');
        const sName = (t.siteName || '').trim();
        const siteStr = sName ? ` [🏗️ ${sName}]` : '';
        const agingStr = deb > 0 ? ` (⏳ ${daysAgo} दिन से बकाया)` : ` (✅ जमा)`;

        text += `${i + 1}. [${dStr}] ${desc}${siteStr}: *${amtStr}*${agingStr}\n`;
        if (statementDetailedItems && Array.isArray(t.items) && t.items.length > 0) {
          t.items.slice(0, 12).forEach((it) => {
            const iName = it?.name || it?.itemName || it?.productName || 'आइटम';
            const iQty = Number(it?.quantity ?? it?.qty ?? 1);
            const iUnit = it?.unit || '';
            const iRate = Number(it?.rate ?? it?.price ?? 0);
            const iTotal = Number(it?.total ?? it?.amount ?? (iQty * iRate));
            text += `   • ${iName} (${iQty}${iUnit ? ' ' + iUnit : ''}${iRate > 0 ? ' × ₹' + iRate.toLocaleString('en-IN') : ''})${iTotal > 0 ? ` = ₹${iTotal.toLocaleString('en-IN')}` : ''}\n`;
          });
        }
        const photoCount = (Array.isArray(t.billImageUrls) && t.billImageUrls.length > 0) ? t.billImageUrls.filter(Boolean).length : (t.billImageUrl ? 1 : 0);
        if (statementDetailedItems && photoCount > 0) {
          text += `   📷 _बिल पर्ची/फ़ोटो संलग्न (${photoCount} इमेज — नीचे ऑनलाइन लिंक में देखें)_\n`;
        }
      });
      if (txs.length > 30) {
        text += `\n*(कुल ${txs.length} में से हालिया 30 बिल ऊपर दिए गए हैं)*\n`;
      }
      text += `━━━━━━━━━━━━━━━━━━━━━\n`;
    }

    if (!isSupplier && bal > 0) {
      if (includeOverdueWarning && oldestOverdueDays > 0) {
        text += `⚠️ *विनम्र निवेदन:* आपका बिल पिछले *${oldestOverdueDays} दिनों से बकाया* चल रहा है। कृपया व्यापारिक संबंध बनाए रखने हेतु इसका जल्द से जल्द भुगतान करने का कष्ट करें। 🙏\n\n`;
      }
      if (includeUpi && upiId) {
        text += `📱 *ऑनलाइन भुगतान (Google Pay / PhonePe / Paytm / BHIM):*\n` +
          `UPI ID: *${upiId}*\n` +
          `👉 1-क्लिक भुगतान: upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(shopName || 'Merchant')}&am=${Math.abs(bal)}&cu=INR\n\n`;
      }
    }

    if (includeOnlineLink) {
      text += `🌐 *पूरा लेजर ऑनलाइन देखने, बिल पर्ची व PDF डाउनलोड करने हेतु लिंक:*\n` +
        `${publicStatementUrl}\n\n`;
    }

    text += `कृपया हिसाब का मिलान कर लें। धन्यवाद!\n- ${shopName || 'दुकानदार'}${includeAddress && shopAddress ? `, ${shopAddress}` : ''}`;
    return text;
  };

  const handleOpenShareModal = () => {
    if (!statementParty) return;
    const cleanPhone = resolveValidPartyPhone(statementParty, statementData?.party);
    const hasValidPhone = Boolean(cleanPhone);
    setShareRecipientType(hasValidPhone ? 'party' : 'custom');
    setShareCustomPhone(hasValidPhone ? cleanPhone.slice(-10) : '');
    setCopiedShareText(false);
    fetchWhatsAppStatus();
    setQuickUpiInput(statementData?.company?.upiId || selectedCompany?.upiId || '');
    setQuickGpsInput(statementData?.company?.mapLocationUrl || selectedCompany?.mapLocationUrl || '');
    const initialFormat = waShareMode === 'pdf' ? 'pdf_attach' : shareFormat;
    if (waShareMode === 'pdf') setShareFormat('pdf_attach');
    const initialText = generateStatementShareText(initialFormat, statementParty, filteredStatementTransactions, statementShareOptions);
    setShareCustomText(initialText);
    setShowShareModal(true);
  };

  // ⚡ Quick-save shop UPI or GPS and immediately sync with Company profile in database
  const handleSaveQuickCompanySetting = async (field, val) => {
    const compId = selectedCompany?._id || statementData?.company?._id;
    if (!compId) {
      alert("दुकान प्रोफ़ाइल लोड नहीं है!");
      return;
    }
    setSavingQuickSetting(true);
    try {
      const payload = {
        ...(selectedCompany || statementData?.company || {}),
        [field]: (val || '').trim()
      };
      const res = await api.put(`/api/company/${compId}`, payload);
      const updated = res.data?.company || res.data || payload;
      if (updateCompany) updateCompany(updated);
      if (statementData) {
        setStatementData(prev => ({
          ...prev,
          company: {
            ...(prev?.company || {}),
            [field]: (val || '').trim()
          }
        }));
      }
      const opts = { ...statementShareOptions };
      if (field === 'upiId' && val.trim()) opts.includeUpi = true;
      if (field === 'mapLocationUrl' && val.trim()) opts.includeGps = true;
      setStatementShareOptions(opts);

      const newText = generateStatementShareText(shareFormat, statementParty, filteredStatementTransactions, opts, updated);
      setShareCustomText(newText);
      alert(`✅ ${field === 'upiId' ? 'UPI ID' : 'GPS लोकेशन'} दुकान प्रोफ़ाइल में सुरक्षित हो गई और संदेश में जुड़ गई!`);
    } catch (e) {
      alert("सेव करने में त्रुटि: " + (e.response?.data?.error || e.message));
    } finally {
      setSavingQuickSetting(false);
    }
  };

  const handleExecuteShare = async (channel = 'whatsapp', forceChrome = false) => {
    if (!statementParty) return;
    const text = shareCustomText || generateStatementShareText(shareFormat, statementParty, filteredStatementTransactions);
    const targetPhone = (shareRecipientType === 'party'
      ? resolveValidPartyPhone(statementParty, statementData?.party)
      : String(shareCustomPhone || '').replace(/[^0-9]/g, ''));

    if (channel === 'whatsapp') {
      if (!forceChrome && targetPhone && targetPhone.length >= 10) {
        const isConn = waStatus.isConnected || await fetchWhatsAppStatus();
        if (isConn) {
          if (waShareMode === 'pdf') {
            await handleShareStatementA4Pdf('whatsapp');
          } else {
            await handleSendDirectWhatsApp();
          }
          return;
        }
      }
      openWhatsAppDirectly(targetPhone, text);
      setDirectWaSuccessMsg(`✅ WhatsApp पर हिसाब भेजा जा रहा है...`);
      setTimeout(() => setDirectWaSuccessMsg(''), 4000);
    } else if (channel === 'copy') {
      try {
        navigator.clipboard.writeText(text);
        setCopiedShareText(true);
        setTimeout(() => setCopiedShareText(false), 3000);
      } catch (e) {
        alert("कॉपी करने में समस्या आई, कृपया टेक्स्ट सेलेक्ट करके कॉपी करें।");
      }
    } else if (channel === 'native') {
      if (navigator.share) {
        navigator.share({
          title: `खाता विवरण - ${statementParty.name}`,
          text: text
        }).catch(() => {});
      } else {
        try {
          navigator.clipboard.writeText(text);
          setCopiedShareText(true);
          setTimeout(() => setCopiedShareText(false), 3000);
        } catch (e) {}
      }
    }
  };

  const handleShareSingleTransaction = async (tx) => {
    if (!statementParty || !tx) return;
    const p = statementParty;
    const isDeb = Number(tx.debit || 0) > 0;
    const amt = isDeb ? Number(tx.debit) : Number(tx.credit || 0);
    const dStr = tx.date ? new Date(tx.date).toLocaleDateString('hi-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
    const isSupplier = (p.partyType === 'supplier' || p.type === 'supplier');
    const curBal = Number(p.currentBalance ?? p.balance ?? statementData?.currentBalance ?? 0);
    const comp = statementData?.company || selectedCompany;
    const compName = comp?.name || "";
    const compPhone = comp?.whatsappBusinessNumber || comp?.phone || "";
    const compGps = comp?.mapLocationUrl || "";
    const cleanPhone = resolveValidPartyPhone(p, statementData?.party);

    let text = "";
    if (!isDeb) {
      // 🟢 PAYMENT RECEIVED VOUCHER / RECEIPT
      text = `🧾 *भुगतान पावती (PAYMENT RECEIPT)*\n`;
      if (compName) text += `🏪 *${compName}*\n`;
      text += `━━━━━━━━━━━━━━━━━━━━━\n` +
        `👤 सम्मानित ग्राहक: *${p.name}*\n` +
        `📅 भुगतान दिनांक: *${dStr}*\n` +
        `🏷️ रसीद / रिफरेंस नं.: *${tx.refNo || '-'}*\n`;
      if (tx.details) text += `📝 विवरण: ${tx.details}\n`;
      if (tx.siteName) text += `🏗️ साइट: *${tx.siteName}*\n`;
      text += `💰 *प्राप्त राशि: ₹${amt.toLocaleString('en-IN')}*\n` +
        `✅ स्थिति: *सफलतापूर्वक प्राप्त व खाते में जमा*\n` +
        `━━━━━━━━━━━━━━━━━━━━━\n` +
        `⚖️ खाता शेष बाकी: *₹${Math.abs(curBal).toLocaleString('en-IN')} ${curBal > 0 ? '(लेने हैं)' : curBal < 0 ? '(जमा)' : '(हिसाब चुकता)'}*\n`;
      if (compGps) text += `📍 दुकान लोकेशन: ${compGps}\n`;
      if (compPhone) text += `📞 संपर्क: ${compPhone}\n`;
      text += `━━━━━━━━━━━━━━━━━━━━━\n` +
        `🙏 भुगतान के लिए बहुत-बहुत धन्यवाद! ${compName ? `- ${compName}` : ""}`;
    } else {
      // 🛒 BILL / DEBIT ENTRY
      text = `🧾 *बिल प्रविष्टि (Bill Detail)*\n`;
      if (compName) text += `🏪 *${compName}*\n`;
      text += `━━━━━━━━━━━━━━━━━━━━━\n` +
        `👤 पार्टी: *${p.name}*\n` +
        `📅 दिनांक: *${dStr}*\n` +
        `🏷️ बिल नं.: *${tx.refNo || '-'}*\n`;
      if (tx.bookNo || tx.pageNo) text += `📖 बिल बुक/पेज: *${tx.bookNo && tx.pageNo ? `${tx.bookNo}/${tx.pageNo}` : (tx.bookNo ? `बुक #${tx.bookNo}` : `पेज #${tx.pageNo}`)}*\n`;
      if (tx.details) text += `📝 विवरण: ${tx.details}\n`;
      if (tx.siteName) text += `🏗️ साइट: *${tx.siteName}*\n`;
      text += `💰 बिल रकम: *₹${amt.toLocaleString('en-IN')}*\n` +
        `━━━━━━━━━━━━━━━━━━━━━\n` +
        `⚖️ कुल बकाया: *₹${Math.abs(curBal).toLocaleString('en-IN')} ${curBal >= 0 ? '(लेने हैं)' : '(देने हैं)'}*\n`;
      if (comp?.upiId && curBal > 0) text += `💳 UPI पेमेंट: ${comp.upiId}\n`;
      if (compPhone) text += `📞 संपर्क: ${compPhone}\n`;
      text += `━━━━━━━━━━━━━━━━━━━━━\n` +
        `धन्यवाद! ${compName ? `- ${compName}` : ""}`;
    }

    if (!cleanPhone || cleanPhone.length < 10) {
      setQuickShareParty({ ...p, statementData });
      setQuickSharePhone('');
      setQuickShareMessageText(text);
      setShowQuickSharePhoneModal(true);
      fetchWhatsAppStatus();
      return;
    }

    const isConn = waStatus.isConnected || await fetchWhatsAppStatus();
    if (isConn) {
      try {
        const res = await api.post('/api/whatsapp/send-direct', { 
          toMobile: cleanPhone, 
          messageText: text, 
          channel: waStatus.activeConnectedChannel || 'recovery',
          recipientName: p.name || 'ग्राहक',
          messageType: !isDeb ? 'receipt' : 'recovery'
        });
        if (res?.data?.success) {
          setQuickShareToast(`✅ ${p.name} (+91 ${cleanPhone.slice(-10)}) को WhatsApp पर ${!isDeb ? 'भुगतान पावती (Receipt)' : 'बिल विवरण'} 1-क्लिक बैकग्राउंड में भेज दिया गया!`);
          setTimeout(() => setQuickShareToast(''), 4500);
          return;
        } else {
          alert(`⚠️ WhatsApp संदेश नहीं जा सका: ${res?.data?.message || 'कृपया पुनः प्रयास करें'}`);
          return;
        }
      } catch (e) {
        const errData = e.response?.data;
        if (errData?.isQrRequired) {
          await fetchWhatsAppStatus();
          handleOpenWhatsAppModal();
          return;
        }
        const msg = errData?.message || e.message;
        alert(`⚠️ WhatsApp संदेश नहीं जा सका!\n\nकारण: ${msg}\n\n💡 सलाह: यदि ग्राहक का यह WhatsApp नंबर बंद है या बदल गया है, तो पार्टी विवरण में जाकर नया नंबर दर्ज करें।`);
        return;
      }
    } else {
      if (window.confirm("⚠️ दुकान का ऑटोमैटिक WhatsApp अभी लिंक नहीं है!\n\nसीधे दुकान के नंबर से बिना Chrome खोले भेजने के लिए QR लिंक करें।\n\nक्या आप अभी Chrome / WhatsApp App में यह संदेश खोलना चाहते हैं?")) {
        openWhatsAppDirectly(cleanPhone, text);
      }
      return;
    }
  };

  // Deduplicate parties strictly by normalized key
  const deduplicatedParties = useMemo(() => {
    const map = new Map();
    (parties || []).forEach(p => {
      if (!p || p.isActive === false || p.isDeleted === true) return;
      const key = normalizePartyKey(p);
      if (!map.has(key)) {
        map.set(key, p);
      } else {
        const existing = map.get(key);
        const hasMongoId = p._id && String(p._id).length === 24 && !String(p._id).includes('-');
        map.set(key, hasMongoId ? { ...existing, ...p } : { ...p, ...existing });
      }
    });
    const list = Array.from(map.values());
    // 🛡️ Deterministic, stable sort: recently updated/created active parties first, then alphabetical tie-breaker
    list.sort((a, b) => {
      const timeA = new Date(a.updatedAt || a.updated_at || a.createdAt || a.created_at || a.openingBalanceDate || 0).getTime();
      const timeB = new Date(b.updatedAt || b.updated_at || b.createdAt || b.created_at || b.openingBalanceDate || 0).getTime();
      if (timeB !== timeA) return timeB - timeA;
      return (a.name || '').localeCompare(b.name || '', 'hi', { sensitivity: 'base' });
    });
    return list;
  }, [parties]);

  const toCollectParties = deduplicatedParties.filter(p => Number(p?.currentBalance ?? p?.balance ?? 0) > 0.01);
  const toPayParties = deduplicatedParties.filter(p => Number(p?.currentBalance ?? p?.balance ?? 0) < -0.01);
  const toCollectCount = toCollectParties.length;
  const toPayCount = toPayParties.length;

  const totalToCollect = toCollectParties.reduce((sum, p) => sum + Number(p?.currentBalance ?? p?.balance ?? 0), 0);
  const totalToPay = Math.abs(toPayParties.reduce((sum, p) => sum + Number(p?.currentBalance ?? p?.balance ?? 0), 0));

  const zeroBalanceCount = deduplicatedParties.filter(p => {
    const bal = Number(p?.currentBalance ?? p?.balance ?? 0);
    return Math.abs(bal) <= 0.01;
  }).length;

  const directoryParties = deduplicatedParties.filter(p => {
    const cat = (p?.contactCategory || '').toLowerCase();
    const prof = (p?.profession || '').toLowerCase();
    return ['painter', 'plumber', 'contractor', 'transporter', 'electrician', 'carpenter', 'mason', 'architect', 'b2b', 'other', 'lead'].includes(cat) ||
           Boolean(prof);
  });
  const directoryCount = directoryParties.length;

  const getPartyVillageValue = (p) => getPartyVillageLabel(p, '');
  const uniquePartyVillages = Array.from(new Set(deduplicatedParties.map(getPartyVillageValue).filter(Boolean))).sort((a, b) => a.localeCompare(b));

  const partiesMatchingTypeAndDate = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    return deduplicatedParties.filter(p => {
      if (!matchesPartyDateFilter(p, partyDatePreset, partyDateStart, partyDateEnd)) return false;
      const matchesSearch = !q ||
        String(p?.name || '').toLowerCase().includes(q) ||
        String(p?.mobileNumber || p?.phone || '').includes(q) ||
        String(p?.alternatePhone || p?.alternate_phone || '').includes(q) ||
        String(p?.village || p?.city || '').toLowerCase().includes(q) ||
        String(p?.address || '').toLowerCase().includes(q) ||
        String(p?.profession || '').toLowerCase().includes(q) ||
        String(p?.contactCategory || '').toLowerCase().includes(q);
      if (q) return matchesSearch;

      const pType = (p?.partyType || p?.type || 'customer').toLowerCase();
      const bal = Number(p?.currentBalance ?? p?.balance ?? 0);
      if (filterType === 'to_collect') return bal > 0.01;
      if (filterType === 'to_pay') return bal < -0.01;
      if (filterType === 'zero_balance') return Math.abs(bal) <= 0.01;
      if (filterType === 'customer') return pType === 'customer' || pType === 'both';
      if (filterType === 'supplier') return pType === 'supplier' || pType === 'both';
      if (filterType === 'personal') return pType === 'personal';
      if (filterType === 'directory') {
        const cCat = (p?.contactCategory || '').toLowerCase();
        const prof = (p?.profession || '').toLowerCase();
        const isTrade = ['painter', 'plumber', 'contractor', 'transporter', 'electrician', 'carpenter', 'mason', 'architect', 'b2b', 'other', 'lead'].includes(cCat) || Boolean(prof);
        if (!isTrade) return false;
        if (tradeCategoryFilter !== 'all') return cCat === tradeCategoryFilter || prof.includes(tradeCategoryFilter);
        return true;
      }
      return true;
    });
  }, [deduplicatedParties, partyDatePreset, partyDateStart, partyDateEnd, searchTerm, filterType, tradeCategoryFilter]);

  const citySummaryRows = useMemo(() => buildCityWiseSummary(partiesMatchingTypeAndDate), [partiesMatchingTypeAndDate]);

  // Filtered & Sorted Parties calculation (supports Newer/Oldest switch + Balance Sort + Village Filter)
  const filteredParties = useMemo(() => {
    const vilFiltered = partiesMatchingTypeAndDate.filter(p =>
      villageFilter === 'all' || getPartyVillageValue(p).toLowerCase() === villageFilter.toLowerCase()
    );
    return sortPartiesByMode(vilFiltered, partySortOrder);
  }, [partiesMatchingTypeAndDate, villageFilter, partySortOrder]);

  const villageGroupedParties = useMemo(() => buildVillageGroupedParties(filteredParties), [filteredParties]);

  useEffect(() => {
    const updateWidth = () => {
      if (tableElementRef.current) {
        setTableScrollWidth(tableElementRef.current.scrollWidth || 0);
      }
    };
    updateWidth();
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, [filteredParties.length, loading, statementParty]);

  // Restore Chromium window focus when opening Add/Edit modals in Windows Electron
  useEffect(() => {
    if (!showModal && !showEditModal) return;
    try { window.electron?.refocusWindow?.(); } catch (e) {}
    const t = setTimeout(() => {
      try { window.focus?.(); } catch (e) {}
      const target = showEditModal ? editNameInputRef.current : addNameInputRef.current;
      if (target && typeof target.focus === 'function') {
        target.focus();
      }
    }, 60);
    return () => clearTimeout(t);
  }, [showModal, showEditModal]);

  // Close open modals cleanly on Escape key press
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (editingTx) setEditingTx(null);
      else if (showEditModal) setShowEditModal(false);
      else if (showModal) setShowModal(false);
      else if (showQuickSharePhoneModal) {
        setShowQuickSharePhoneModal(false);
        setQuickShareParty(null);
      } else if (showShareModal) setShowShareModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingTx, showEditModal, showModal, showQuickSharePhoneModal, showShareModal]);

  const isStatementFilterActive = Boolean(statementParty) && (statementSiteFilter !== 'all' || statementPeriodFilter !== 'all' || Boolean(statementStartDate) || Boolean(statementEndDate) || Boolean(statementSearch.trim()));
  const statementOverallBal = Number(statementParty?.currentBalance ?? statementData?.currentBalance ?? 0);
  const statementDisplayedNet = isStatementFilterActive ? filteredNet : statementOverallBal;

  // Unified root return ensures Edit Party, Statement Share Modal, WhatsApp QR, Quick Share & Toast stay mounted inside BOTH views!
  return (
    <>
      {statementParty ? (() => {
        const isFilterActive = isStatementFilterActive;
        const overallBal = statementOverallBal;
        const displayedNet = statementDisplayedNet;
        return (
      <div className="p-3 sm:p-6 bg-slate-100 min-h-screen flex flex-col space-y-4">
        {/* Top Navigation & Action Header */}
        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => { setStatementParty(null); setShowStatementModal(false); }}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl flex items-center gap-2 cursor-pointer transition text-xs sm:text-sm border border-slate-300"
              title="पार्टी सूची पर वापस जाएं"
            >
              <ArrowLeft size={16} /> वापस {filterType === 'to_collect' ? 'लेने हैं' : filterType === 'to_pay' ? 'देने हैं' : filterType === 'personal' ? 'पर्सनल खाता' : 'पार्टी सूची'}
            </button>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-black text-slate-800">{statementParty.name}</h1>
                <span className="text-[10px] sm:text-xs px-2.5 py-0.5 rounded-full font-bold bg-indigo-100 text-indigo-700 capitalize">
                  {statementParty.partyType === 'supplier' ? '🏢 सप्लायर' : statementParty.partyType === 'personal' ? '👤 पर्सनल खाता' : '🛒 ग्राहक'}
                </span>
                {statementParty.priceLevel && (
                  <span className="text-[10px] px-2 py-0.5 rounded-md font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                    रेट: {statementParty.priceLevel}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-3 flex-wrap">
                <span>📞 {statementParty.mobileNumber && statementParty.mobileNumber !== '9999999999' ? statementParty.mobileNumber : 'कोई मोबाइल नंबर नहीं'}</span>
                {statementParty.address && <span>• 📍 {statementParty.address}</span>}
                {statementParty.gstin && <span>• GST: {statementParty.gstin}</span>}
              </p>
            </div>
          </div>

          {/* Quick Action Buttons */}
          <div className="flex items-center gap-2 flex-wrap w-full lg:w-auto justify-end">
            <button
              onClick={() => handleOpenAddBill(statementParty)}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black rounded-xl flex items-center gap-1.5 shadow-md cursor-pointer transition active:scale-95"
              title="इस खाते में छूटा हुआ या नया बिल जोड़ें (Add Missing Bill)"
            >
              <Plus size={14} /> <span>🛒 + नया बिल जोड़ें</span>
            </button>
            <button
              onClick={() => handleOpenPayment(statementParty, 'received')}
              className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow cursor-pointer transition"
              title="ग्राहक या पार्टी से किस्त / पेमेंट प्राप्त दर्ज करें"
            >
              <Plus size={14} /> <span>🟢 मुझे मिले</span>
            </button>
            <button
              onClick={() => handleOpenPayment(statementParty, 'paid')}
              className="px-3 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow cursor-pointer transition"
              title="पार्टी या सप्लायर को भुगतान दर्ज करें"
            >
              <Plus size={14} /> <span>🔴 मैंने दिए</span>
            </button>
            <button
              onClick={handleExportStatementExcel}
              className="px-3 py-2 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow cursor-pointer transition"
              title="संपूर्ण खाता स्टेटमेंट Excel (.xlsx) फ़ाइल में डाउनलोड करें"
            >
              <FileSpreadsheet size={14} /> <span>📥 Excel डाउनलोड</span>
            </button>
            <button
              onClick={handleOpenShareModal}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black rounded-xl flex items-center gap-1.5 shadow-md cursor-pointer transition active:scale-95"
              title="खाता विवरण WhatsApp या अन्य ऐप्स पर भेजें (Share Statement)"
            >
              <Share2 size={14} /> <span>📤 खाता शेयर करें</span>
            </button>
            <button
              onClick={() => downloadOrPrintA4Statement(statementParty, statementData, filteredStatementTransactions, selectedCompany, { includeItems: statementDetailedItems, includeBillPhotos: statementDetailedItems })}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black rounded-xl flex items-center gap-1.5 shadow-md cursor-pointer transition active:scale-95"
              title="A4 साइज में आधिकारिक खाता विवरण PDF डाउनलोड या प्रिंट करें"
            >
              <Download size={14} /> <span>📄 A4 PDF {statementDetailedItems ? '(विस्तृत)' : ''}</span>
            </button>
            <button
              onClick={() => handleOpenEdit(statementParty)}
              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl flex items-center gap-1.5 border border-slate-300 shadow-xs cursor-pointer transition"
              title="पार्टी का नाम, फोन, पता या शुरुआती बैलेंस बदलें"
            >
              <span>✏️ विवरण बदलें</span>
            </button>
            <button
              onClick={() => handleOpenStatement(statementParty)}
              className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl cursor-pointer border border-slate-300 transition"
              title="स्टेटमेंट रिफ्रेश करें"
            >
              <RotateCcw size={15} />
            </button>
          </div>
        </div>

        {/* Financial KPI Summary Cards */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="p-3.5 bg-white rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                शुरूआती बैलेंस (Opening)
                {(statementParty.openingBalanceDate || statementData?.party?.openingBalanceDate) && (
                  <span className="text-[10px] text-indigo-600 font-medium ml-1">
                    ({new Date(statementParty.openingBalanceDate || statementData?.party?.openingBalanceDate).toLocaleDateString('hi-IN')} तक)
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => handleOpenEdit(statementParty)}
                className="text-xs text-indigo-600 hover:text-indigo-800 font-bold flex items-center gap-0.5 cursor-pointer hover:underline"
                title="शुरुआती बैलेंस या पार्टी विवरण संपादित करें"
              >
                ✏️ बदलें
              </button>
            </div>
            <p className="text-lg font-black text-slate-800 mt-1">
              ₹{statementOpeningBalance.toLocaleString('en-IN')}
            </p>
          </div>
          <div className="p-3.5 bg-white rounded-2xl border border-indigo-100 shadow-xs">
            <span className="text-[11px] font-bold text-indigo-600 uppercase tracking-wider block">
              कुल बिल (Total Debit) {isFilterActive && <span className="text-amber-600 font-normal">(फ़िल्टर)</span>}
            </span>
            <p className="text-lg font-black text-indigo-700 mt-1">
              ₹{(isFilterActive ? filteredDebit : statementTotalDebit).toLocaleString('en-IN')}
            </p>
            {isFilterActive && (
              <span className="text-[10px] text-slate-400">कुल योग: ₹{statementTotalDebit.toLocaleString('en-IN')}</span>
            )}
          </div>
          <div className="p-3.5 bg-white rounded-2xl border border-emerald-100 shadow-xs">
            <span className="text-[11px] font-bold text-emerald-600 uppercase tracking-wider block">
              कुल जमा (Total Credit) {isFilterActive && <span className="text-amber-600 font-normal">(फ़िल्टर)</span>}
            </span>
            <p className="text-lg font-black text-emerald-700 mt-1">
              ₹{(isFilterActive ? filteredCredit : statementTotalCredit).toLocaleString('en-IN')}
            </p>
            {isFilterActive && (
              <span className="text-[10px] text-slate-400">कुल योग: ₹{statementTotalCredit.toLocaleString('en-IN')}</span>
            )}
          </div>
          <div className={`p-3.5 bg-white rounded-2xl border shadow-xs ${
            displayedNet > 0 ? 'border-rose-200' : displayedNet < 0 ? 'border-emerald-200' : 'border-slate-200'
          }`}>
            <span className="text-[11px] font-bold uppercase tracking-wider block text-slate-600">
              {isFilterActive ? 'फ़िल्टर अवधि बकाया' : 'मौजूदा शुद्ध बकाया'}
            </span>
            <p className={`text-lg font-black mt-1 ${displayedNet > 0 ? 'text-rose-600' : displayedNet < 0 ? 'text-emerald-700' : 'text-slate-700'}`}>
              ₹{Math.abs(displayedNet).toLocaleString('en-IN')}
              <span className="text-xs font-bold ml-1.5">
                {displayedNet > 0 ? '(लेने हैं / Due)' : displayedNet < 0 ? '(देने हैं / Adv)' : '(हिसाब चुकता)'}
              </span>
            </p>
            {isFilterActive && (
              <span className="text-[10px] text-slate-500 font-medium block mt-0.5">
                समग्र बकाया: ₹{Math.abs(overallBal).toLocaleString('en-IN')} {overallBal >= 0 ? '(लेने हैं)' : '(देने हैं)'}
              </span>
            )}
          </div>
          <div className="p-3.5 bg-white rounded-2xl border border-rose-200 shadow-xs col-span-2 md:col-span-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-rose-700 uppercase tracking-wider block">
                ⏳ बिल देरी व अवधि (Aging / Delay)
              </span>
              {agingStats.lastBillDate && (
                <span className="text-[10px] bg-rose-50 border border-rose-200 text-rose-800 font-bold px-2 py-0.5 rounded-full">
                  {agingStats.lastBillOverdueDays > 0 ? `${agingStats.lastBillOverdueDays} दिन पुराना` : 'आज का बिल'}
                </span>
              )}
            </div>
            <div className="mt-1.5 space-y-1">
              <div className="flex items-baseline justify-between gap-1">
                <div>
                  <p className="text-base font-black text-rose-600">
                    {agingStats.lastBillOverdueDays > 0 
                      ? `${agingStats.lastBillOverdueDays} दिन लेट` 
                      : (agingStats.lastBillDate ? "आज का बिल" : "कोई पेंडिंग बिल नहीं")}
                  </p>
                </div>
                {agingStats.oldestOverdueDays > agingStats.lastBillOverdueDays && (
                  <div className="text-right">
                    <span className="text-[10px] font-bold text-rose-700 block">सबसे पुराना:</span>
                    <span className="text-xs font-black text-rose-800 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">
                      {agingStats.oldestOverdueDays} दिन
                    </span>
                  </div>
                )}
              </div>
              <div className="text-[11px] text-slate-700 font-medium pt-1 border-t border-slate-100 flex items-center justify-between flex-wrap gap-1">
                <span>
                  📅 <b>आखिरी बिल तारीख:</b> {agingStats.lastBillDate 
                    ? new Date(agingStats.lastBillDate).toLocaleDateString('hi-IN', { day: 'numeric', month: 'short', year: 'numeric' }) 
                    : (statementParty?.openingBalanceDate ? new Date(statementParty.openingBalanceDate).toLocaleDateString('hi-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'उपलब्ध नहीं')}
                </span>
                {agingStats.lastBillAmount > 0 && (
                  <span className="font-bold text-slate-800">
                    (₹{agingStats.lastBillAmount.toLocaleString('en-IN')})
                  </span>
                )}
              </div>
            </div>
            <span className="text-[10px] text-slate-400 block mt-1">
              {statementParty.partyType === 'supplier' ? 'सप्लायर भुगतान देय' : 'ग्राहक से वसूली लंबित'}
            </span>
          </div>
        </div>

        {/* ⏳ PROMINENT BILL DELAY / AGING ALERT BANNER */}
        {displayedNet > 0 && agingStats.lastBillOverdueDays > 0 && (
          <div className="bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200/80 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs shadow-xs">
            <div className="flex items-center gap-3">
              <span className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-900 flex items-center justify-center font-black text-base shrink-0 border border-amber-400/30">
                ⏳
              </span>
              <div>
                <span className="font-black text-amber-950 block text-xs">
                  बिल भुगतान देरी विवरण (Bill Overdue & Delay Alert):
                </span>
                <span className="text-amber-900 text-[11px]">
                  ग्राहक का पिछला बिल <strong>{agingStats.lastBillOverdueDays} दिन पुराना</strong> है ({agingStats.lastBillDate ? new Date(agingStats.lastBillDate).toLocaleDateString('hi-IN') : ''} • ₹{agingStats.lastBillAmount.toLocaleString('en-IN')})
                  {agingStats.oldestOverdueDays > agingStats.lastBillOverdueDays && (
                    <> एवं सबसे पुराना बकाया बिल <strong>{agingStats.oldestOverdueDays} दिन से पेंडिंग</strong> है।</>
                  )}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className={`px-3 py-1 rounded-xl font-black text-[11px] shadow-xs ${
                agingStats.lastBillOverdueDays > 30 ? 'bg-rose-100 text-rose-800 border border-rose-300' :
                agingStats.lastBillOverdueDays > 7 ? 'bg-amber-200 text-amber-900 border border-amber-300' :
                'bg-emerald-100 text-emerald-800 border border-emerald-300'
              }`}>
                {agingStats.lastBillOverdueDays > 30 ? '🔴 30+ दिन अति-विलंबित' : agingStats.lastBillOverdueDays > 7 ? '🟡 विलंबित (Overdue)' : '🟢 सामान्य'}
              </span>
            </div>
          </div>
        )}

        {/* Filter and Search Controls Bar */}
        <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Search Input */}
            <div className="relative min-w-[220px]">
              <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="बिल #, विवरण, साइट, राशि खोजें..."
                value={statementSearch}
                onChange={(e) => setStatementSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 border border-slate-200 rounded-xl text-xs outline-none focus:border-indigo-500"
              />
            </div>

            {/* Site Filter */}
            <div className="flex items-center gap-1.5 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
              <MapPin size={13} className="text-indigo-600 shrink-0" />
              <span className="font-bold text-slate-600 text-[11px]">साइट:</span>
              <select
                value={statementSiteFilter}
                onChange={(e) => setStatementSiteFilter(e.target.value)}
                className="bg-transparent font-bold text-indigo-700 outline-none cursor-pointer text-xs"
              >
                <option value="all">सभी साइटें ({statementData?.transactions?.length || 0})</option>
                {availableSites.map(s => (
                  <option key={s.name} value={s.name}>
                    {s.name} ({s.count})
                  </option>
                ))}
              </select>
            </div>

            {/* Period Filter */}
            <div className="flex items-center gap-1.5 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
              <Calendar size={13} className="text-indigo-600 shrink-0" />
              <span className="font-bold text-slate-600 text-[11px]">अवधि:</span>
              <select
                value={statementPeriodFilter}
                onChange={(e) => setStatementPeriodFilter(e.target.value)}
                className="bg-transparent font-bold text-indigo-700 outline-none cursor-pointer text-xs"
              >
                <option value="all">सभी समय (All Time)</option>
                <option value="FY2425">FY 2024-25 (01/04/24 - 31/03/25)</option>
                <option value="FY2526">FY 2025-26 (01/04/25 - 31/03/26)</option>
                <option value="FY2627">FY 2026-27 (01/04/26 - 31/03/27)</option>
                <option value="custom">📅 कस्टम तारीख चुनें (Custom Date)</option>
              </select>
            </div>

            {/* Custom Date Pickers */}
            {statementPeriodFilter === 'custom' && (
              <div className="flex items-center gap-1.5 bg-slate-50 px-2.5 py-1 rounded-xl border border-slate-200">
                <input
                  type="date"
                  value={statementStartDate}
                  onChange={(e) => setStatementStartDate(e.target.value)}
                  className="border border-slate-200 rounded px-1.5 py-0.5 text-xs text-slate-700 outline-none bg-white"
                />
                <span className="text-slate-400 font-bold text-[11px]">से</span>
                <input
                  type="date"
                  value={statementEndDate}
                  onChange={(e) => setStatementEndDate(e.target.value)}
                  className="border border-slate-200 rounded px-1.5 py-0.5 text-xs text-slate-700 outline-none bg-white"
                />
              </div>
            )}

            {/* Reset Filters */}
            {isFilterActive && (
              <button
                onClick={() => {
                  setStatementSiteFilter('all');
                  setStatementPeriodFilter('all');
                  setStatementStartDate('');
                  setStatementEndDate('');
                  setStatementSearch('');
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl font-bold cursor-pointer transition text-[11px]"
                title="फ़िल्टर हटाएं"
              >
                <RotateCcw size={12} /> रीसेट फ़िल्टर
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto flex-wrap">
            <div className="inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setStatementDetailedItems(true)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition ${
                  statementDetailedItems ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
                title="हर बिल के अंदर के सारे Items व बिल फ़ोटो स्टेटमेंट और PDF में दिखाएं"
              >
                📋 विस्तृत (Items + फ़ोटो)
              </button>
              <button
                type="button"
                onClick={() => setStatementDetailedItems(false)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition ${
                  !statementDetailedItems ? 'bg-slate-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                📄 संक्षिप्त
              </button>
            </div>
            <div className="text-[11px] font-bold text-slate-500">
              प्रदर्शित प्रविष्टियाँ: <span className="text-indigo-700 font-black text-xs">{filteredStatementTransactions.length}</span> / {statementData?.transactions?.length || 0}
            </div>
          </div>
        </div>

        {/* 📊 Dedicated Full-Width Scrollable Ledger Table */}
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden flex-1 flex flex-col">
          <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-320px)] min-h-[400px]">
            {statementLoading ? (
              <div className="py-24 text-center text-slate-400 font-bold text-base flex flex-col items-center justify-center gap-2">
                <RotateCcw size={24} className="animate-spin text-indigo-600" />
                <span>लेजर स्टेटमेंट लोड हो रहा है...</span>
              </div>
            ) : filteredStatementTransactions.length === 0 ? (
              <div className="py-24 text-center text-slate-400 font-medium text-sm flex flex-col items-center justify-center gap-3">
                <FileText size={36} className="text-slate-300" />
                <span>चयनित फ़िल्टर के अनुसार कोई प्रविष्टि नहीं मिली।</span>
                <div className="flex items-center gap-2 mt-2 flex-wrap justify-center">
                  <button
                    onClick={() => { setStatementParty(null); setShowStatementModal(false); }}
                    className="px-4 py-2 bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold rounded-xl shadow cursor-pointer transition flex items-center gap-1.5"
                    title="पार्टी सूची पर वापस जाएं"
                  >
                    <ArrowLeft size={14} /> ← वापस पार्टी सूची (Back to Parties)
                  </button>
                  <button
                    onClick={() => handleOpenAddBill(statementParty)}
                    className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black rounded-xl shadow cursor-pointer transition flex items-center gap-1.5"
                  >
                    <Plus size={14} /> 🛒 छूटा हुआ बिल जोड़ें
                  </button>
                  <button
                    onClick={() => handleOpenPayment(statementParty, 'received')}
                    className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow cursor-pointer transition flex items-center gap-1.5"
                  >
                    <Plus size={14} /> 🟢 पेमेंट दर्ज करें
                  </button>
                </div>
              </div>
            ) : (
              <table className="w-full text-xs text-left border-collapse table-auto">
                <thead className="bg-slate-100 text-slate-700 font-black uppercase text-[11px] border-b border-slate-200 sticky top-0 z-10 shadow-xs">
                  <tr>
                    <th className="px-2.5 py-3 text-center w-10 shrink-0">#</th>
                    <th 
                      className="px-3 py-3 whitespace-nowrap cursor-pointer hover:bg-slate-200 transition select-none group/sort"
                      onClick={() => setStatementSortOrder(prev => prev === 'desc' ? 'asc' : 'desc')}
                      title="क्रम बदलें: नया ऊपर या पुराना ऊपर"
                    >
                      <div className="flex items-center gap-1.5">
                        <span>दिनांक (Date)</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 font-extrabold group-hover/sort:bg-indigo-600 group-hover/sort:text-white transition">
                          {statementSortOrder === 'desc' ? '🔽 नया ऊपर' : '🔼 पुराना ऊपर'}
                        </span>
                      </div>
                    </th>
                    <th className="px-2.5 py-3 whitespace-nowrap">प्रकार</th>
                    <th className="px-2.5 py-3 whitespace-nowrap">रेफरेंस / बिल #</th>
                    <th className="px-2.5 py-3 whitespace-nowrap">अवधि / देरी</th>
                    <th className="px-3 py-3 max-w-[180px] lg:max-w-[260px] truncate" title="विवरण व टिप्पणी">विवरण (Details)</th>
                    <th className="px-2.5 py-3 text-center whitespace-nowrap">साइट</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">बिल (Debit ₹)</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">जमा (Credit ₹)</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">बाकी (Balance ₹)</th>
                    <th className="px-2.5 py-3 text-center whitespace-nowrap">बिल फोटो</th>
                    <th className="px-2.5 py-3 text-center whitespace-nowrap">कार्रवाई</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {displayStatementTransactions.map((tx, idx) => {
                    const isSale = tx.type === 'sale';
                    const isPurchase = tx.type === 'purchase';
                    const hasBothSides = Number(tx.debit || 0) > 0 && Number(tx.credit || 0) > 0;
                    const isReceipt = !hasBothSides && (tx.type === 'receipt' || Number(tx.credit || 0) > 0);
                    const formattedDate = tx.date ? new Date(tx.date).toLocaleDateString('hi-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
                    const siteStr = (tx.siteName || '').trim();

                    return (
                      <tr key={tx._id || idx} className="hover:bg-indigo-50/40 transition group">
                        <td className="px-2.5 py-2.5 text-center text-slate-400 font-mono text-[11px]">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-slate-800">{formattedDate}</span>
                            <button
                              onClick={() => handleOpenEditTx(tx)}
                              className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-indigo-600 rounded transition cursor-pointer"
                              title="तारीख या विवरण बदलें (Edit Date/Details)"
                            >
                              <Edit size={12} />
                            </button>
                          </div>
                        </td>
                        <td className="px-2.5 py-2.5 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            hasBothSides ? 'bg-amber-100 text-amber-900 border border-amber-300' :
                            isSale ? 'bg-indigo-100 text-indigo-700' :
                            isPurchase ? 'bg-amber-100 text-amber-800' :
                            isReceipt ? 'bg-emerald-100 text-emerald-800' :
                            'bg-rose-100 text-rose-800'
                          }`}>
                            {hasBothSides ? '⚠️ दोनों (Edit करें)' : isSale ? '🛒 बिक्री' : isPurchase ? '🏢 खरीद' : isReceipt ? '🟢 मिले' : '🔴 दिए'}
                          </span>
                        </td>
                        <td className="px-2.5 py-2.5 font-bold text-slate-800 whitespace-nowrap">
                          <div className="font-mono text-xs">{tx.refNo || '-'}</div>
                          {(tx.bookNo || tx.pageNo) ? (
                            <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-black text-amber-900 bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded shadow-2xs font-mono">
                              📖 {tx.bookNo && tx.pageNo ? `${tx.bookNo}/${tx.pageNo}` : (tx.bookNo ? `बुक #${tx.bookNo}` : `पेज #${tx.pageNo}`)}
                            </div>
                          ) : (
                            <button
                              onClick={() => handleOpenEditTx(tx)}
                              className="text-[10px] text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded mt-0.5 inline-block cursor-pointer transition font-sans font-bold"
                              title="इस बिल में बुक/पेज कोड डालें (जैसे 87/37)"
                            >
                              + कोड (87/37)
                            </button>
                          )}
                        </td>
                        <td className="px-2.5 py-2.5 whitespace-nowrap">
                          {(() => {
                            if (!tx.date) return <span className="text-slate-400">-</span>;
                            const daysAgo = Math.max(0, Math.floor((new Date() - new Date(tx.date)) / (1000 * 60 * 60 * 24)));
                            const isDebit = Number(tx.debit) > 0;
                            const isCredit = Number(tx.credit) > 0;
                            const isLatestBill = isDebit && tx.date === agingStats.lastBillDate;
                            if (isDebit) {
                              return (
                                <div className="flex flex-col items-start gap-0.5">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-black inline-flex items-center gap-1 ${
                                    daysAgo > 30 ? 'bg-rose-100 text-rose-800 border border-rose-300 shadow-xs' :
                                    daysAgo > 7 ? 'bg-amber-100 text-amber-800 border border-amber-300' :
                                    'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  }`}>
                                    <span>⏳ {daysAgo} दिन देरी</span>
                                  </span>
                                  {isLatestBill && (
                                    <span className="text-[9px] font-black text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.2 rounded-md">
                                      ★ पिछला बिल
                                    </span>
                                  )}
                                </div>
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
                        <td className="px-3 py-2.5 text-slate-600 max-w-[200px] lg:max-w-[300px]" title={tx.details || ''}>
                          <div className="font-medium break-words">{tx.details || '-'}</div>
                          {(tx.bookNo || tx.pageNo) && (
                            <div className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded">
                              📖 बुक #{tx.bookNo || '-'}{tx.pageNo ? `, पेज #${tx.pageNo}` : ''}
                            </div>
                          )}
                          {statementDetailedItems && Array.isArray(tx.items) && tx.items.length > 0 && (
                            <div className="mt-1 p-1.5 bg-slate-50 border-l-2 border-indigo-500 rounded text-[10px] space-y-0.5">
                              {tx.items.map((it, iIdx) => {
                                const iName = it?.name || it?.itemName || it?.productName || `आइटम #${iIdx + 1}`;
                                const iQty = Number(it?.quantity ?? it?.qty ?? 1);
                                const iUnit = it?.unit || '';
                                const iRate = Number(it?.rate ?? it?.price ?? 0);
                                const iTotal = Number(it?.total ?? it?.amount ?? (iQty * iRate));
                                return (
                                  <div key={iIdx} className="flex justify-between gap-2 text-slate-700">
                                    <span className="truncate">• <b>{iName}</b> ({iQty}{iUnit ? ' ' + iUnit : ''}{iRate > 0 ? ` × ₹${iRate.toLocaleString('en-IN')}` : ''})</span>
                                    {iTotal > 0 && <span className="font-bold shrink-0">₹{iTotal.toLocaleString('en-IN')}</span>}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                          {siteStr ? (
                            <span className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${
                              siteStr === 'COMPLEX' ? 'bg-purple-100 text-purple-700 border border-purple-200' :
                              siteStr === 'PWD' ? 'bg-amber-100 text-amber-800 border border-amber-200' :
                              siteStr === 'PAINT' ? 'bg-blue-100 text-blue-700 border border-blue-200' :
                              siteStr === 'S' ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' :
                              'bg-slate-100 text-slate-700 border border-slate-200'
                            }`}>
                              🏗️ {siteStr}
                            </span>
                          ) : (
                            <button
                              onClick={() => handleOpenEditTx(tx)}
                              className="text-slate-400 hover:text-indigo-600 text-[10px] underline cursor-pointer"
                              title="साइट नाम जोड़ें"
                            >
                              + साइट
                            </button>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-black text-rose-600 whitespace-nowrap text-sm">
                          {tx.debit > 0 ? `₹${tx.debit.toLocaleString('en-IN')}` : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-black text-emerald-700 whitespace-nowrap text-sm">
                          {tx.credit > 0 ? `₹${tx.credit.toLocaleString('en-IN')}` : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-black text-slate-900 whitespace-nowrap text-sm">
                          ₹{Math.abs(Number(tx.runningBalance || 0)).toLocaleString('en-IN')}
                          <span className="text-[10px] font-bold ml-1 text-slate-400">
                            {Number(tx.runningBalance || 0) >= 0 ? 'Dr' : 'Cr'}
                          </span>
                        </td>
                        <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1">
                            {(() => {
                              if (uploadingTxId === tx._id) {
                                return (
                                  <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-1 rounded-lg border border-indigo-200 animate-pulse">
                                    <RotateCcw size={11} className="animate-spin" />
                                    <span>अपलोड...</span>
                                  </div>
                                );
                              }

                              const pList = (tx.billImageUrls && tx.billImageUrls.length > 0)
                                ? tx.billImageUrls
                                : (tx.billImageUrl ? [tx.billImageUrl] : []);

                              if (pList.length === 0) {
                                return (
                                  <div className="flex items-center justify-center gap-1">
                                    {/* 📸 Direct Camera Button (Mobile Viewfinder) */}
                                    <label
                                      className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 px-2 py-1 rounded-lg border border-emerald-300 cursor-pointer transition shadow-xs"
                                      title="सीधे कैमरे से फोटो खींचें (कैमरा खुल जाएगा, फ़ोन में सेव करने की ज़रूरत नहीं)"
                                    >
                                      <Camera size={12} className="text-emerald-600" />
                                      <span>कैमरा</span>
                                      <input
                                        type="file"
                                        accept="image/*"
                                        capture="environment"
                                        className="hidden"
                                        onChange={(e) => {
                                          if (e.target.files && e.target.files.length > 0) handleAttachImage(tx._id, e.target.files);
                                          e.target.value = '';
                                        }}
                                      />
                                    </label>
                                    {/* 📁 Gallery / Document Pick Button */}
                                    <label
                                      className="inline-flex items-center gap-0.5 text-[10px] font-bold text-slate-600 bg-slate-50 hover:bg-slate-100 px-1.5 py-1 rounded-lg border border-slate-300 cursor-pointer transition"
                                      title="गैलरी या PDF फ़ाइल से चुनें"
                                    >
                                      <UploadCloud size={11} className="text-slate-500" />
                                      <input
                                        type="file"
                                        accept="image/*,application/pdf"
                                        className="hidden"
                                        onChange={(e) => {
                                          if (e.target.files && e.target.files.length > 0) handleAttachImage(tx._id, e.target.files);
                                          e.target.value = '';
                                        }}
                                      />
                                    </label>
                                  </div>
                                );
                              }

                              const safeImg = getWebSafeImageUrl(pList[0]);
                              return (
                                <div className="flex items-center gap-1.5">
                                  <div
                                    className="relative cursor-pointer group"
                                    onClick={() => handleOpenPhotoPreview(tx, 0)}
                                  >
                                    {isPdfUrl(safeImg) ? (
                                      <div className="w-8 h-8 rounded-lg bg-red-50 border border-red-200 flex flex-col items-center justify-center text-red-600 font-bold group-hover:scale-110 shadow-xs transition" title="PDF दस्तावेज देखें">
                                        <FileText size={14} />
                                        <span className="text-[7px] font-black uppercase">PDF</span>
                                      </div>
                                    ) : (
                                      <img
                                        src={safeImg}
                                        alt="Bill"
                                        className="w-8 h-8 rounded-lg object-cover border border-indigo-200 group-hover:scale-110 shadow-xs transition"
                                        title="बिल फोटो बड़ी देखें"
                                      />
                                    )}
                                    {pList.length > 1 && (
                                      <span className="absolute -bottom-1 -right-1 bg-indigo-600 text-white font-black text-[9px] px-1 rounded-full shadow-xs">
                                        +{pList.length - 1}
                                      </span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenPhotoPreview(tx, 0)}
                                    className="p-1 text-indigo-600 hover:bg-indigo-50 rounded cursor-pointer text-xs font-bold flex items-center gap-0.5"
                                    title="बड़ा देखें"
                                  >
                                    <Eye size={13} />
                                    {pList.length > 1 && <span>{pList.length}</span>}
                                  </button>
                                  {/* + 📸 Add more photos directly with camera */}
                                  <label
                                    className="p-1 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg border border-emerald-300 cursor-pointer transition"
                                    title="कैमरे से और फोटो जोड़ें (+ Direct Camera Snap)"
                                  >
                                    <Camera size={12} />
                                    <input
                                      type="file"
                                      accept="image/*"
                                      capture="environment"
                                      className="hidden"
                                      onChange={(e) => {
                                        if (e.target.files && e.target.files.length > 0) handleAttachImage(tx._id, e.target.files);
                                        e.target.value = '';
                                      }}
                                    />
                                  </label>
                                </div>
                              );
                            })()}
                          </div>
                        </td>
                        <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              onClick={() => handleShareSingleTransaction(tx)}
                              className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg transition cursor-pointer"
                              title="यह बिल / लेन-देन WhatsApp पर भेजें"
                            >
                              <Share2 size={13} />
                            </button>
                            <button
                              onClick={() => handleOpenEditTx(tx)}
                              className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg transition cursor-pointer"
                              title="तारीख, राशि, प्रकार, साइट या विवरण संपादित करें (Edit)"
                            >
                              <Edit size={13} />
                            </button>
                            <button
                              onClick={() => handleDeleteStatementTransaction(tx._id || tx.id)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                              title="यह प्रविष्टि हटाएं (Delete Transaction)"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Statement Page Footer */}
          <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-between items-center text-xs text-slate-600">
            <span>
              दिखाई गई प्रविष्टियाँ: <strong className="text-slate-800">{filteredStatementTransactions.length}</strong> / कुल: <strong>{(statementData?.transactions || []).length}</strong>
            </span>
            <div className="flex items-center gap-3">
              <span className="font-semibold">
                कुल बिल: <span className="text-rose-600 font-black">₹{filteredDebit.toLocaleString('en-IN')}</span> | कुल जमा: <span className="text-emerald-700 font-black">₹{filteredCredit.toLocaleString('en-IN')}</span>
              </span>
            </div>
          </div>
        </div>

        {/* 🛒 ADD MISSING BILL MODAL DIRECTLY IN STATEMENT */}
        {showAddBillModal && statementParty && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex justify-center items-center z-50 p-4 animate-in fade-in">
            <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto">
              <div className="flex justify-between items-center pb-3 border-b">
                <div>
                  <h3 className="text-lg font-black text-gray-800 flex items-center gap-2">
                    🛒 खाता बिल जोड़ें (Add Missing Bill)
                  </h3>
                  <p className="text-xs text-gray-500">
                    पार्टी: <strong className="text-indigo-700">{statementParty.name}</strong> ({statementParty.partyType === 'supplier' ? '🏢 सप्लायर' : '🛒 ग्राहक'})
                  </p>
                </div>
                <button onClick={() => setShowAddBillModal(false)} className="text-gray-400 hover:text-gray-600 p-1 rounded-lg cursor-pointer">
                  <X size={20} />
                </button>
              </div>

              <form onSubmit={handleSaveNewBill} className="space-y-3.5 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">📅 बिल दिनांक (Date) *</label>
                    <input
                      type="date"
                      required
                      value={addBillDate}
                      onChange={(e) => setAddBillDate(e.target.value)}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">🏷️ बिल / पर्ची नंबर *</label>
                    <input
                      type="text"
                      required
                      placeholder="उदा. RA-017, BILL-102"
                      value={addBillNumber}
                      onChange={(e) => setAddBillNumber(e.target.value)}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold font-mono focus:ring-2 focus:ring-indigo-500 outline-none uppercase"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">📖 बिल बुक व पेज कोड (उदा. 87/37)</label>
                  <input
                    type="text"
                    placeholder="उदा. 87/37 (बुक 87, पेज 37)"
                    value={addBillBookCode}
                    onChange={(e) => setAddBillBookCode(e.target.value)}
                    className="w-full border border-amber-300 bg-amber-50/50 rounded-xl px-3 py-2 text-xs font-bold font-mono focus:ring-2 focus:ring-amber-500 outline-none"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">
                    💡 भौतिक बिल बुक हेतु यहाँ <b>87/37</b> दर्ज करें (बुक #87, पेज #37)।
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">💰 कुल बिल राशि (₹) *</label>
                    <input
                      type="number"
                      step="any"
                      required
                      placeholder="उदा. 1095"
                      value={addBillAmount}
                      onChange={(e) => setAddBillAmount(e.target.value)}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2.5 text-sm font-black text-indigo-700 focus:ring-2 focus:ring-indigo-500 outline-none"
                      autoFocus
                    />
                  </div>
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">भुगतान प्रकार</label>
                    <select
                      value={addBillPaymentMode}
                      onChange={(e) => setAddBillPaymentMode(e.target.value)}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2.5 text-xs font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-none"
                    >
                      <option value="UDHAR">🔴 उधार बिल (बकाया खाते में जुड़ेगा)</option>
                      <option value="CASH">🟢 नकद बिल (Cash / Paid)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">🏗️ साइट का नाम (Site Name - वैकल्पिक)</label>
                  <input
                    type="text"
                    placeholder="उदा. COMPLEX, PWD, PAINT, S"
                    value={addBillSite}
                    onChange={(e) => setAddBillSite(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-indigo-500 outline-none uppercase"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">📦 सामान का विवरण या नोट्स</label>
                  <input
                    type="text"
                    placeholder="उदा. 5 बैग सीमेंट, 2 बंडल तार, हार्डवेयर सामान..."
                    value={addBillItemsSummary}
                    onChange={(e) => setAddBillItemsSummary(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>

                {/* Optional Bill Photo Attachment */}
                <div>
                  <label className="block text-slate-700 font-bold mb-1">📷 बिल / पर्ची फोटो या 📄 PDF (वैकल्पिक)</label>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-indigo-50 text-slate-600 hover:text-indigo-600 rounded-xl border border-dashed border-slate-300 cursor-pointer transition text-xs font-bold">
                      <UploadCloud size={14} />
                      <span>{addBillImage ? 'दस्तावेज बदलें' : '+ फोटो / PDF जोड़ें'}</span>
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files[0];
                          if (file) {
                            setAddBillImage(file);
                            setAddBillImagePreview(URL.createObjectURL(file));
                          }
                        }}
                      />
                    </label>
                    {addBillImagePreview && (
                      <div className="flex items-center gap-2">
                        <img src={addBillImagePreview} alt="Preview" className="w-10 h-10 object-cover rounded-lg border border-slate-200" />
                        <button
                          type="button"
                          onClick={() => { setAddBillImage(null); setAddBillImagePreview(''); }}
                          className="text-rose-500 hover:text-rose-700 p-1"
                          title="फोटो हटाएं"
                        >
                          <X size={15} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t">
                  <button
                    type="button"
                    onClick={() => setShowAddBillModal(false)}
                    className="px-4 py-2 border rounded-xl text-slate-600 hover:bg-slate-50 text-xs font-bold cursor-pointer"
                  >
                    रद्द करें
                  </button>
                  <button
                    type="submit"
                    disabled={savingNewBill}
                    className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-md cursor-pointer disabled:opacity-50 transition flex items-center gap-1.5"
                  >
                    {savingNewBill ? 'सेव हो रहा है...' : '✓ बिल सेव करें'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ✏️ EDIT TRANSACTION MODAL (Date, Site, Amount, Notes) */}
        {editingTx && (
          <div
            onClick={(e) => { if (e.target === e.currentTarget) setEditingTx(null); }}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex justify-center items-center z-[120] p-3 sm:p-4 animate-in fade-in"
          >
            <div className="bg-white rounded-2xl max-w-md w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200">
              <div className="flex justify-between items-center px-5 py-3.5 border-b border-slate-200 bg-white shrink-0">
                <h3 className="font-black text-slate-800 text-sm flex items-center gap-2">
                  <Edit size={16} className="text-indigo-600" /> लेन-देन संपादित करें (Edit Entry)
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingTx(null)}
                  className="text-slate-600 hover:text-rose-700 bg-slate-100 hover:bg-rose-100 border border-slate-200 p-1.5 rounded-xl cursor-pointer transition"
                  title="बंद करें (Close)"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="overflow-y-auto flex-1 px-5 py-4 space-y-3">
              {Number(editingTx.debit || 0) > 0 && Number(editingTx.credit || 0) > 0 && (
                <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-xl text-[11px] font-bold text-amber-900">
                  ⚠️ इस प्रविष्टि में दोनों &quot;दिया&quot; (₹{Number(editingTx.debit).toLocaleString('en-IN')}) और &quot;मिला&quot; (₹{Number(editingTx.credit).toLocaleString('en-IN')}) जुड़ गए हैं। नीचे सही राशि व प्रकार चुनकर सेव करें — दूसरी साइड अपने आप हट जाएगी!
                </div>
              )}

              <form onSubmit={handleSaveEditTx} className="space-y-3 text-xs">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">📅 दिनांक (Transaction Date)</label>
                  <input
                    type="date"
                    required
                    value={editingTxDate}
                    onChange={(e) => setEditingTxDate(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">🏗️ साइट का नाम (Site Name)</label>
                  <input
                    type="text"
                    placeholder="उदा. COMPLEX, PWD, PAINT, SITE-A"
                    value={editingTxSite}
                    onChange={(e) => setEditingTxSite(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-indigo-500 outline-none uppercase"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">💰 राशि (Amount ₹)</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={editingTxAmount}
                    onChange={(e) => setEditingTxAmount(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">प्रकार (Transaction Type)</label>
                  <select
                    value={editingTxType}
                    onChange={(e) => setEditingTxType(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold outline-none"
                  >
                    <option value="received">🟢 मुझे मिले (Payment Received / Credit)</option>
                    <option value="paid">🔴 मैंने दिए (Payment Given / Debit)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">📖 बिल बुक व पेज कोड (उदा. 87/37)</label>
                  <input
                    type="text"
                    placeholder="उदा. 87/37 (बुक 87, पेज 37)"
                    value={editingTxBookCode}
                    onChange={(e) => setEditingTxBookCode(e.target.value)}
                    className="w-full border border-amber-300 bg-amber-50/50 rounded-xl px-3 py-2 text-xs font-bold font-mono focus:ring-2 focus:ring-amber-500 outline-none"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">
                    💡 भौतिक बिल बुक संदर्भ हेतु यहाँ <b>87/37</b> दर्ज करें।
                  </span>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">विवरण / नोट्स (Remarks)</label>
                  <input
                    type="text"
                    placeholder="विवरण या नोट्स दर्ज करें..."
                    value={editingTxDetails}
                    onChange={(e) => setEditingTxDetails(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t">
                  <button
                    type="button"
                    onClick={() => setEditingTx(null)}
                    className="px-4 py-2 border rounded-xl text-slate-600 hover:bg-slate-50 font-bold cursor-pointer"
                  >
                    रद्द करें
                  </button>
                  <button
                    type="submit"
                    disabled={savingTx}
                    className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold cursor-pointer shadow transition"
                  >
                    {savingTx ? 'सेव हो रहा है...' : 'सुरक्षित करें (Save Changes)'}
                  </button>
                </div>
              </form>
              </div>
            </div>
          </div>
        )}

        {/* 💳 Payment Modal directly available in Statement page */}
        {showPaymentModal && paymentParty && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex justify-center items-center z-50 p-4 animate-in fade-in">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200">
              <div className="flex justify-between items-center pb-3 border-b">
                <div>
                  <h3 className="text-lg font-black text-gray-800">
                    {paymentType === 'paid' ? '🔴 मैंने दिए (Payment Given)' : '🟢 मुझे मिले (Payment Received)'}
                  </h3>
                  <p className="text-xs text-gray-500">पार्टी: <strong className="text-gray-800">{paymentParty.name}</strong></p>
                </div>
                <button onClick={() => setShowPaymentModal(false)} className="text-gray-400 hover:text-gray-600 p-1 rounded-lg">
                  <X size={20} />
                </button>
              </div>

              <form onSubmit={handlePaymentSubmit} className="space-y-4 mt-4">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">भुगतान प्रकार</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPaymentType('received')}
                      className={`py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
                        paymentType === 'received' ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm' : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
                      }`}
                    >
                      🟢 मुझे मिले
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentType('paid')}
                      className={`py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
                        paymentType === 'paid' ? 'bg-rose-600 text-white border-rose-600 shadow-sm' : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
                      }`}
                    >
                      🔴 मैंने दिए
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">राशि (₹) *</label>
                  <input 
                    type="number" 
                    step="any"
                    required 
                    placeholder="उदा. 5000" 
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm font-bold text-gray-800 focus:ring-2 focus:ring-indigo-500 outline-none" 
                    value={paymentAmount} 
                    onChange={e => setPaymentAmount(e.target.value)} 
                    autoFocus
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">दिनांक (Date)</label>
                    <input 
                      type="date" 
                      required 
                      className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-indigo-500 outline-none" 
                      value={paymentDate} 
                      onChange={e => setPaymentDate(e.target.value)} 
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">भुगतान माध्यम</label>
                    <select 
                      className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-indigo-500 outline-none font-bold text-gray-700" 
                      value={paymentMode} 
                      onChange={e => setPaymentMode(e.target.value)}
                    >
                      <option value="CASH">💵 नकद (CASH)</option>
                      <option value="UPI">📱 ऑनलाइन (UPI)</option>
                      <option value="BANK">🏦 बैंक (BANK / NEFT)</option>
                      <option value="CHEQUE">📜 चेक (CHEQUE)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">विवरण / नोट्स (वैकल्पिक)</label>
                  <input 
                    type="text" 
                    placeholder="उदा. किस्त भुगतान, साईट कॉम्प्लेक्स पेमेंट..." 
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none" 
                    value={paymentNotes} 
                    onChange={e => setPaymentNotes(e.target.value)} 
                  />
                </div>

                {/* 📞 Next Promise / Follow-up Date (AI Calling Sync) */}
                {paymentType === 'received' && (
                  <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-2xl space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                        <Clock size={14} className="text-amber-700" />
                        <span>बाकी के लिए वादा की गई तारीख (Promise Date)</span>
                      </label>
                      <span className="text-[10px] bg-amber-200/70 text-amber-900 font-extrabold px-1.5 py-0.5 rounded">
                        AI Calling Pause
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => {
                          const d = new Date();
                          d.setDate(d.getDate() + 7);
                          setPaymentFollowUpDate(d.toISOString().split('T')[0]);
                        }}
                        className="py-1 bg-white border border-amber-300 rounded-lg text-amber-900 hover:bg-amber-100 transition cursor-pointer"
                      >
                        +7 दिन
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const d = new Date();
                          d.setDate(d.getDate() + 15);
                          setPaymentFollowUpDate(d.toISOString().split('T')[0]);
                        }}
                        className="py-1 bg-white border border-amber-300 rounded-lg text-amber-900 hover:bg-amber-100 transition cursor-pointer"
                      >
                        +15 दिन
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const d = new Date();
                          d.setDate(d.getDate() + 30);
                          setPaymentFollowUpDate(d.toISOString().split('T')[0]);
                        }}
                        className="py-1 bg-white border border-amber-300 rounded-lg text-amber-900 hover:bg-amber-100 transition cursor-pointer"
                      >
                        +30 दिन
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentFollowUpDate('')}
                        className="py-1 bg-white border border-slate-300 rounded-lg text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                      >
                        हटाएं ✕
                      </button>
                    </div>
                    <input 
                      type="date" 
                      className="w-full border border-amber-300 bg-white rounded-xl px-3 py-1.5 text-xs font-bold text-amber-950 focus:ring-2 focus:ring-amber-500 outline-none" 
                      value={paymentFollowUpDate} 
                      onChange={e => setPaymentFollowUpDate(e.target.value)} 
                    />
                    <p className="text-[10px] text-amber-800">
                      💡 ग्राहक द्वारा मांगी गई तारीख दर्ज करें। इस तारीख तक AI एजेंट ग्राहक को कॉल नहीं करेगा।
                    </p>
                  </div>
                )}

                <div className="flex justify-end gap-2 mt-6 pt-2 border-t">
                  <button type="button" onClick={() => setShowPaymentModal(false)} className="px-4 py-2 border rounded-xl text-gray-600 hover:bg-gray-50 text-xs font-bold cursor-pointer">
                    रद्द करें
                  </button>
                  <button 
                    type="submit" 
                    disabled={savingPayment}
                    className={`px-5 py-2 text-white rounded-xl font-bold text-xs cursor-pointer shadow transition ${
                      paymentType === 'paid' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'
                    }`}
                  >
                    {savingPayment ? 'सेव हो रहा है...' : 'सुरक्षित करें (Save Payment)'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        </div>
      );
    })() : (
    <div className="p-6 bg-gray-50 min-h-screen">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-black text-gray-800">खाता बही व पार्टियां (Parties & Ledger)</h1>
            <p className="text-gray-500 text-sm">ग्राहकों, सप्लायरों व पर्सनल खातों की किस्त, उधारी व लेन-देन का संपूर्ण हिसाब</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button 
              onClick={() => setShowTradeTaggerModal(true)} 
              className="bg-amber-600 hover:bg-amber-700 text-white px-3.5 py-2.5 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer shadow-md transition text-xs sm:text-sm"
              title="Phonebook ya Parties se 1-Tap Plumber/Painter/Mistri tag karein"
            >
              <Phone size={17} /> 📱 1-Tap Mistri/Contact Tagger
            </button>
            <button 
              onClick={() => setShowAiCallCommandModal(true)} 
              className="bg-purple-600 hover:bg-purple-700 text-white px-3.5 py-2.5 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer shadow-md transition text-xs sm:text-sm"
              title="Chat ya Bolkar Plumbers/Painters ya Random Number par AI Call lagayein"
            >
              <Bot size={17} /> 🤖 AI Call / Random Number
            </button>
            <button 
              onClick={() => setShowVyaparStampModal(true)} 
              className="bg-orange-600 hover:bg-orange-700 text-white px-3.5 py-2.5 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer shadow-md transition text-xs sm:text-sm"
              title="VyaparBook Stamp Card Scheme, Customer Cards & Custom WhatsApp Message"
            >
              <CreditCard size={17} /> ⭐ Stamp Cards
            </button>
            <button 
              onClick={() => setShowBulkImportModal(true)} 
              className="bg-teal-600 hover:bg-teal-700 text-white px-3.5 py-2.5 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer shadow-md transition text-xs sm:text-sm"
              title="Excel से देनदार व लेनदार पार्टियां एक साथ बल्क में जोड़ें"
            >
              <FileSpreadsheet size={17} /> 📥 Excel से बल्क पार्टी जोड़ें
            </button>
            <button 
              onClick={() => setShowCreditLimitHub(true)} 
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2.5 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer shadow-md transition text-xs sm:text-sm"
            >
              <CreditCard size={17} /> 💳 क्रेडिट लिमिट हब
            </button>
            <button
              onClick={handleOpenWhatsAppModal}
              className={`px-3.5 py-2.5 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer shadow-md transition text-xs sm:text-sm ${
                waStatus.isConnected 
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100'
                  : 'bg-green-600 hover:bg-green-700 text-white'
              }`}
              title={waStatus.isConnected ? `ऑटोमैटिक WhatsApp कनेक्टेड है (${waStatus.userPhone})` : "QR कोड स्कैन करके WhatsApp लिंक करें"}
            >
              <MessageSquare size={17} />
              <span>{waStatus.isConnected ? `📲 WhatsApp (${waStatus.userPhone ? waStatus.userPhone.slice(-4) : 'सक्रिय'})` : '📲 WhatsApp QR लिंक'}</span>
            </button>
            <button
              onClick={() => navigate('/voice-assistant?mode=party_ledger')}
              className="bg-sky-600 hover:bg-sky-700 text-white px-3.5 py-2.5 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer shadow-md transition text-xs sm:text-sm"
              title="बोलकर नई पार्टी बनाएं व तारीख-वार बिल जोड़ें"
            >
              <Mic size={17} /> 🎤 बोलकर पार्टी व बिल
            </button>
            <button onClick={() => setShowModal(true)} className="bg-[#4338CA] hover:bg-indigo-700 text-white px-4 py-2.5 rounded-xl font-bold flex items-center gap-2 cursor-pointer shadow-md transition text-xs sm:text-sm">
              <Plus size={18} /> + नया खाता जोड़ें
            </button>
          </div>
        </div>

        {/* Search and Filters */}
        <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row gap-2 max-w-2xl w-full">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-3 text-gray-400" size={18} />
              <input 
                type="text" 
                placeholder="नाम, मोबाइल, गाँव या पता से खोजें..." 
                className="w-full pl-10 pr-4 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-indigo-500 text-sm" 
                value={searchTerm} 
                onChange={e => setSearchTerm(e.target.value)} 
              />
            </div>
            {uniquePartyVillages.length > 0 && (
              <select
                value={villageFilter}
                onChange={e => setVillageFilter(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 text-xs font-bold text-slate-700 focus:outline-none focus:border-indigo-500 shrink-0"
              >
                <option value="all">🏘️ सभी गाँव / पता ({uniquePartyVillages.length})</option>
                {uniquePartyVillages.map(v => (
                  <option key={v} value={v}>🏘️ {v}</option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
            {[
              { id: 'all', label: `सभी (${deduplicatedParties.length})` },
              { id: 'to_collect', label: `🟢 लेने हैं (${toCollectCount} पार्टियां • ₹${totalToCollect.toLocaleString('en-IN')})` },
              { id: 'to_pay', label: `🔴 देने हैं (${toPayCount} पार्टियां • ₹${totalToPay.toLocaleString('en-IN')})` },
              { id: 'zero_balance', label: `⚪ ₹0 बैलेंस / चुकता (${zeroBalanceCount})` },
              { id: 'customer', label: '🛒 ग्राहक' },
              { id: 'supplier', label: '🏢 सप्लायर' },
              { id: 'directory', label: `📇 संपर्क डायरी (${directoryCount})` },
              { id: 'personal', label: '👤 पर्सनल खाता' }
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setFilterType(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                  filterType === tab.id
                    ? tab.id === 'to_collect' ? 'bg-emerald-600 text-white shadow-sm'
                    : tab.id === 'to_pay' ? 'bg-rose-600 text-white shadow-sm'
                    : tab.id === 'zero_balance' ? 'bg-slate-700 text-white shadow-sm'
                    : tab.id === 'directory' ? 'bg-indigo-700 text-white shadow-sm'
                    : tab.id === 'personal' ? 'bg-amber-600 text-white shadow-sm'
                    : 'bg-[#4338CA] text-white shadow-sm'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Newer/Oldest Switch, Custom Date Filter, City Summary & Detailed/Only-Balance Exports */}
        <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-gray-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Newer <-> Oldest Switch + Sort */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-black text-slate-500">क्रम:</span>
              <div className="inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setPartySortOrder('newest')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition ${
                    partySortOrder === 'newest' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  🆕 नया पहले (Newer)
                </button>
                <button
                  type="button"
                  onClick={() => setPartySortOrder('oldest')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition ${
                    partySortOrder === 'oldest' ? 'bg-amber-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  🕰️ सबसे पुराना पहले (Oldest)
                </button>
              </div>
              <select
                value={partySortOrder}
                onChange={e => setPartySortOrder(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-xl bg-slate-50 text-[11px] font-bold text-slate-700 outline-none cursor-pointer"
              >
                <option value="newest">🕒 लेटेस्ट पहले (Newer)</option>
                <option value="oldest">⏳ सबसे पुराना पहले (Oldest)</option>
                <option value="highest_bal">💰 सबसे ज्यादा बाकी ₹ पहले</option>
                <option value="lowest_bal">🪙 सबसे कम बाकी ₹ पहले</option>
                <option value="name_asc">🔤 नाम A–Z</option>
              </select>
            </div>

            {/* Party List Date Range Filter */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-black text-slate-500 flex items-center gap-1"><Calendar size={12} className="text-indigo-600" /> तारीख:</span>
              {[
                { id: 'all', label: 'सभी' },
                { id: 'today', label: 'आज' },
                { id: '7d', label: '7 दिन' },
                { id: 'month', label: 'इस माह' },
                { id: 'custom', label: '📅 कस्टम' }
              ].map(dp => (
                <button
                  key={dp.id}
                  type="button"
                  onClick={() => setPartyDatePreset(dp.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                    partyDatePreset === dp.id
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {dp.label}
                </button>
              ))}
              {partyDatePreset === 'custom' && (
                <div className="flex items-center gap-1 bg-indigo-50 px-2 py-1 rounded-xl border border-indigo-200">
                  <input
                    type="date"
                    value={partyDateStart}
                    onChange={e => setPartyDateStart(e.target.value)}
                    className="border border-slate-200 rounded px-1.5 py-0.5 text-[11px] bg-white text-slate-700 outline-none"
                  />
                  <span className="text-[10px] font-bold text-slate-500">से</span>
                  <input
                    type="date"
                    value={partyDateEnd}
                    onChange={e => setPartyDateEnd(e.target.value)}
                    className="border border-slate-200 rounded px-1.5 py-0.5 text-[11px] bg-white text-slate-700 outline-none"
                  />
                </div>
              )}
              {(partyDatePreset !== 'all' || villageFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => { setPartyDatePreset('all'); setPartyDateStart(''); setPartyDateEnd(''); setVillageFilter('all'); }}
                  className="px-2 py-1 rounded-lg text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 cursor-pointer"
                >
                  रीसेट ✕
                </button>
              )}
            </div>
          </div>

          {/* City/Village Summary Strip + Detailed vs Only-Balance Export Buttons */}
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setPartyViewMode('flat')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition ${
                    partyViewMode === 'flat' ? 'bg-slate-800 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  📋 सामान्य लिस्ट
                </button>
                <button
                  type="button"
                  onClick={() => setPartyViewMode('village_grouped')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition ${
                    partyViewMode === 'village_grouped' ? 'bg-indigo-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="हर गाँव के नीचे उसकी सारी पार्टियां, बकाया व कितना पुराना है — प्रिंट व शेयर सहित"
                >
                  🏘️ गाँव-वार ग्रुप ({villageGroupedParties.length})
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowCitySummaryHub(prev => !prev)}
                className={`px-3 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition flex items-center gap-1.5 border ${
                  showCitySummaryHub
                    ? 'bg-indigo-700 text-white border-indigo-700 shadow-xs'
                    : 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'
                }`}
              >
                <MapPin size={13} />
                <span>🏘️ गाँव / शहर-वार हिसाब ({citySummaryRows.length} क्षेत्र • {filteredParties.length} पार्टियां)</span>
              </button>
              {citySummaryRows.slice(0, 5).map(c => {
                const isSelected = villageFilter.toLowerCase() === c.village.toLowerCase();
                return (
                  <button
                    key={c.village}
                    type="button"
                    onClick={() => setVillageFilter(isSelected ? 'all' : c.village)}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold cursor-pointer transition border ${
                      isSelected
                        ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                    title={`${c.village}: ${c.totalParties} पार्टियां | ${c.minDaysOld}–${c.maxDaysOld} दिन पुराना | लेने हैं ₹${c.totalToCollect.toLocaleString('en-IN')}`}
                  >
                    🏘️ {c.village} ({c.totalParties}) • ₹{Math.round(c.totalToCollect).toLocaleString('en-IN')}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => exportPartiesListExcelOrPrint({
                  parties: filteredParties,
                  mode: 'detailed',
                  villageLabel: villageFilter === 'all' ? 'सभी गाँव / शहर' : villageFilter,
                  dateLabel: partyDatePreset === 'custom' ? `${partyDateStart || 'शुरुआत'} से ${partyDateEnd || 'आज'}` : partyDatePreset,
                  sortLabel: partySortOrder,
                  shopName: selectedCompany?.name || 'गणेश हार्डवेयर',
                  action: 'excel'
                })}
                className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer flex items-center gap-1 shadow-2xs"
                title="सभी जानकारी + गाँव-वार सारांश Excel डाउनलोड करें"
              >
                <FileSpreadsheet size={13} /> 📋 Detailed Excel
              </button>
              <button
                type="button"
                onClick={() => exportPartiesListExcelOrPrint({
                  parties: filteredParties,
                  mode: 'balance',
                  villageLabel: villageFilter === 'all' ? 'सभी गाँव / शहर' : villageFilter,
                  dateLabel: partyDatePreset === 'custom' ? `${partyDateStart || 'शुरुआत'} से ${partyDateEnd || 'आज'}` : partyDatePreset,
                  sortLabel: partySortOrder,
                  shopName: selectedCompany?.name || 'गणेश हार्डवेयर',
                  action: 'excel'
                })}
                className="px-2.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-bold cursor-pointer flex items-center gap-1 shadow-2xs"
                title="केवल नाम, गाँव, दिन और बकाया राशि Excel डाउनलोड करें"
              >
                <Download size={13} /> 💰 Only Balance Excel
              </button>
              <button
                type="button"
                onClick={() => exportPartiesListExcelOrPrint({
                  parties: filteredParties,
                  mode: 'balance',
                  villageLabel: villageFilter === 'all' ? 'सभी गाँव / शहर' : villageFilter,
                  dateLabel: partyDatePreset === 'custom' ? `${partyDateStart || 'शुरुआत'} से ${partyDateEnd || 'आज'}` : partyDatePreset,
                  sortLabel: partySortOrder,
                  shopName: selectedCompany?.name || 'गणेश हार्डवेयर',
                  action: 'print'
                })}
                className="px-2.5 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer flex items-center gap-1 shadow-2xs"
                title="केवल बैलेंस लिस्ट + शहर सारांश प्रिंट / PDF"
              >
                <Printer size={13} /> 🖨️ Print / PDF
              </button>
            </div>
          </div>

          {/* Expandable City / Village-Wise Detailed Breakdown Panel */}
          {showCitySummaryHub && (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 overflow-x-auto">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-black text-slate-800">
                  📊 शहर / गाँव-वार संख्या, पुराना-नया बकाया व कुल हिसाब (क्लिक करके फ़िल्टर करें)
                </h3>
                <button type="button" onClick={() => setShowCitySummaryHub(false)} className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer">बंद करें ✕</button>
              </div>
              <table className="w-full text-xs bg-white rounded-xl overflow-hidden border border-slate-200">
                <thead className="bg-slate-100 text-slate-700 font-bold">
                  <tr>
                    <th className="px-3 py-2 text-left">गाँव / शहर</th>
                    <th className="px-3 py-2 text-center">कुल पार्टियां</th>
                    <th className="px-3 py-2 text-center">दिन रेंज (नया–पुराना)</th>
                    <th className="px-3 py-2 text-right">नया बाकी (≤30 दिन)</th>
                    <th className="px-3 py-2 text-right">पुराना बाकी (&gt;30 दिन)</th>
                    <th className="px-3 py-2 text-right">कुल लेने हैं ₹</th>
                    <th className="px-3 py-2 text-right">कुल देने हैं ₹</th>
                    <th className="px-3 py-2 text-center">एक्शन</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {citySummaryRows.map(c => (
                    <tr key={c.village} className={villageFilter.toLowerCase() === c.village.toLowerCase() ? 'bg-indigo-50/70' : 'hover:bg-slate-50'}>
                      <td className="px-3 py-2 font-black text-slate-800">🏘️ {c.village}</td>
                      <td className="px-3 py-2 text-center font-bold">{c.totalParties} <span className="text-[10px] text-slate-500">({c.dueParties} लेने)</span></td>
                      <td className="px-3 py-2 text-center font-bold text-amber-700">{c.minDaysOld} से {c.maxDaysOld} दिन</td>
                      <td className="px-3 py-2 text-right font-bold text-indigo-700">₹{Math.round(c.newBalance30d).toLocaleString('en-IN')}</td>
                      <td className="px-3 py-2 text-right font-bold text-amber-700">₹{Math.round(c.oldBalanceOver30d).toLocaleString('en-IN')}</td>
                      <td className="px-3 py-2 text-right font-black text-emerald-700">₹{Math.round(c.totalToCollect).toLocaleString('en-IN')}</td>
                      <td className="px-3 py-2 text-right font-bold text-rose-600">₹{Math.round(c.totalToPay).toLocaleString('en-IN')}</td>
                      <td className="px-3 py-2 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => setVillageFilter(villageFilter.toLowerCase() === c.village.toLowerCase() ? 'all' : c.village)}
                            className="px-2 py-1 rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100 font-bold text-[10px] cursor-pointer"
                          >
                            {villageFilter.toLowerCase() === c.village.toLowerCase() ? 'सभी दिखाएं' : 'लिस्ट देखें'}
                          </button>
                          <button
                            type="button"
                            onClick={() => exportPartiesListExcelOrPrint({
                              parties: partiesMatchingTypeAndDate.filter(p => getPartyVillageLabel(p, 'अन्य / शहर दर्ज नहीं').toLowerCase() === c.village.toLowerCase()),
                              mode: 'balance',
                              title: `${c.village} बकाया सूची`,
                              villageLabel: c.village,
                              dateLabel: partyDatePreset,
                              sortLabel: partySortOrder,
                              shopName: selectedCompany?.name || 'गणेश हार्डवेयर',
                              action: 'excel'
                            })}
                            className="px-2 py-1 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-bold text-[10px] cursor-pointer"
                          >
                            Excel
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 📇 Trade Category Sub-Filters when in Directory View */}
        {filterType === 'directory' && (
          <div className="bg-indigo-50/60 p-2.5 rounded-2xl border border-indigo-100 flex items-center gap-1.5 overflow-x-auto">
            <span className="text-xs font-extrabold text-indigo-950 px-2 shrink-0">🗂️ श्रेणी:</span>
            {[
              { id: 'all', label: `सभी व्यवसाय (${directoryCount})` },
              { id: 'painter', label: '🎨 पेंटर (Painter)' },
              { id: 'plumber', label: '🔧 प्लंबर (Plumber)' },
              { id: 'contractor', label: '🏗️ ठेकेदार / बिल्डर' },
              { id: 'transporter', label: '🚚 ट्रांसपोर्टर' },
              { id: 'electrician', label: '⚡ इलेक्ट्रीशियन' },
              { id: 'carpenter', label: '🪵 बढ़ई (Carpenter)' },
              { id: 'b2b', label: '🏢 B2B फर्म' }
            ].map(t => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTradeCategoryFilter(t.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                  tradeCategoryFilter === t.id
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-white text-indigo-900 border border-indigo-200 hover:bg-indigo-100/50'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        {/* Table of Parties (Compact 5 Columns + Top Synced Slider + Sticky Share/AI Call Action Column) */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
          {/* Top Synced Control Bar & Horizontal Slider (no need to scroll to bottom!) */}
          <div className="px-4 py-2 bg-slate-50 border-b border-gray-200 flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-slate-600 shrink-0">
              कुल {filteredParties.length} पार्टियां
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => slideTableBy(-260)}
                className="px-2 py-1 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg font-bold text-[11px] text-slate-600 cursor-pointer flex items-center gap-0.5 shadow-2xs"
                title="तालिका बाएं खिसकाएं"
              >
                <ChevronLeft size={13} /> बाएं
              </button>
              <button
                type="button"
                onClick={() => slideTableBy(260)}
                className="px-2 py-1 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg font-bold text-[11px] text-slate-600 cursor-pointer flex items-center gap-0.5 shadow-2xs"
                title="तालिका दाएं खिसकाएं"
              >
                दाएं <ChevronRight size={13} />
              </button>
            </div>
          </div>

          {/* Synced Top Horizontal Scrollbar */}
          <div
            ref={topTableScrollRef}
            onScroll={() => syncTableHorizontalScroll('top')}
            className="overflow-x-auto overflow-y-hidden border-b border-gray-100 bg-slate-50/70"
            style={{ height: '14px' }}
          >
            <div style={{ width: `${Math.max(tableScrollWidth, 100)}px`, height: '1px' }} />
          </div>

          <div
            ref={mainTableScrollRef}
            onScroll={() => syncTableHorizontalScroll('main')}
            className="overflow-auto max-h-[70vh]"
          >
            {partyViewMode === 'village_grouped' ? (
              <div className="p-4 space-y-4">
                {/* Village-Grouped Controls Bar: Only-Balance vs Detailed, Inline Details, Print & WhatsApp Share */}
                <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex bg-white p-0.5 rounded-xl border border-indigo-200">
                      <button
                        type="button"
                        onClick={() => setGroupedListMode('balance')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer ${
                          groupedListMode === 'balance' ? 'bg-teal-700 text-white' : 'text-slate-600'
                        }`}
                      >
                        💰 केवल नाम व बैलेंस
                      </button>
                      <button
                        type="button"
                        onClick={() => setGroupedListMode('detailed')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer ${
                          groupedListMode === 'detailed' ? 'bg-indigo-700 text-white' : 'text-slate-600'
                        }`}
                      >
                        📋 पूरा Detailed
                      </button>
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-950 bg-white px-2.5 py-1.5 rounded-xl border border-indigo-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showGroupedDetails}
                        onChange={(e) => setShowGroupedDetails(e.target.checked)}
                        className="accent-indigo-600"
                      />
                      <span>📝 Details / पता / नोट्स भी दिखाएं</span>
                    </label>
                    <span className="text-xs font-bold text-slate-700">
                      {villageFilter === 'all' ? `सभी ${villageGroupedParties.length} गाँव (${filteredParties.length} पार्टियां)` : `चयनित गाँव: ${villageFilter} (${filteredParties.length} पार्टियां)`}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => exportVillageGroupedHtmlOrWhatsApp({
                        groups: villageGroupedParties,
                        mode: groupedListMode,
                        showDetailsInline: showGroupedDetails,
                        scopeLabel: villageFilter === 'all' ? 'सभी गाँव / शहर' : villageFilter,
                        shopName: selectedCompany?.name || 'गणेश हार्डवेयर',
                        action: 'print'
                      })}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
                    >
                      <Printer size={13} /> {villageFilter === 'all' ? 'सभी गाँव Print / PDF' : `${villageFilter} Print / PDF`}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const msg = exportVillageGroupedHtmlOrWhatsApp({
                          groups: villageGroupedParties,
                          mode: groupedListMode,
                          showDetailsInline: showGroupedDetails,
                          scopeLabel: villageFilter === 'all' ? 'सभी गाँव / शहर' : villageFilter,
                          shopName: selectedCompany?.name || 'गणेश हार्डवेयर',
                          action: 'whatsapp'
                        });
                        openWhatsAppDirectly('', msg);
                        showNonBlockingToast('📲 गाँव-वार लिस्ट WhatsApp व क्लिपबोर्ड पर तैयार है!');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-[#25D366] hover:bg-green-600 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
                    >
                      <Share2 size={13} /> WhatsApp Share
                    </button>
                  </div>
                </div>

                {villageGroupedParties.length === 0 ? (
                  <div className="text-center py-10 text-gray-400">कोई पार्टी नहीं मिली।</div>
                ) : (
                  villageGroupedParties.map((grp) => (
                    <div key={grp.village} className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                      <div className="bg-gradient-to-r from-indigo-50 to-slate-50 px-4 py-3 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-black text-sm text-indigo-950">🏘️ {grp.village}</span>
                          <span className="px-2 py-0.5 bg-indigo-100 text-indigo-800 rounded-full text-xs font-extrabold">
                            {grp.totalParties} पार्टियां
                          </span>
                          <span className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded-full text-[11px] font-bold">
                            ⏳ {grp.minDaysOld}–{grp.maxDaysOld} दिन पुराना
                          </span>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-xl">
                            कुल लेने हैं: ₹{Math.round(grp.totalToCollect).toLocaleString('en-IN')}
                          </span>
                          {grp.totalToPay > 0 && (
                            <span className="text-xs font-black text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-xl">
                              देने हैं: ₹{Math.round(grp.totalToPay).toLocaleString('en-IN')}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => exportVillageGroupedHtmlOrWhatsApp({
                              groups: [grp],
                              mode: groupedListMode,
                              showDetailsInline: showGroupedDetails,
                              scopeLabel: grp.village,
                              shopName: selectedCompany?.name || 'गणेश हार्डवेयर',
                              action: 'print'
                            })}
                            className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-[11px] font-bold cursor-pointer flex items-center gap-1"
                          >
                            <Printer size={12} /> Print
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const msg = exportVillageGroupedHtmlOrWhatsApp({
                                groups: [grp],
                                mode: groupedListMode,
                                showDetailsInline: showGroupedDetails,
                                scopeLabel: grp.village,
                                shopName: selectedCompany?.name || 'गणेश हार्डवेयर',
                                action: 'whatsapp'
                              });
                              openWhatsAppDirectly('', msg);
                              showNonBlockingToast(`📲 ${grp.village} की लिस्ट WhatsApp के लिए तैयार है!`);
                            }}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold cursor-pointer flex items-center gap-1"
                          >
                            <Share2 size={12} /> Share
                          </button>
                        </div>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {grp.parties.map((p, idx) => {
                          const pId = p._id || p.id;
                          const bal = getPartyNetBalance(p);
                          const isSupplier = (p.partyType || p.type) === 'supplier';
                          const daysOld = bal !== 0 ? getPartyDaysOld(p) : 0;
                          const phone = p.mobileNumber || p.phone || '';
                          const addr = p.address && String(p.address).trim().toLowerCase() !== 'local' && p.address !== grp.village ? p.address : '';
                          const showDet = groupedListMode === 'detailed' || showGroupedDetails;
                          return (
                            <div
                              key={pId || idx}
                              onClick={() => handleOpenStatement(p)}
                              className="px-4 py-2.5 hover:bg-indigo-50/40 cursor-pointer flex items-center justify-between gap-3 transition"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs font-mono text-slate-400 w-6">{idx + 1}.</span>
                                  <span className="font-extrabold text-sm text-slate-900">{p.name}</span>
                                  {bal !== 0 && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                      ⏳ {daysOld > 0 ? `${daysOld} दिन पुराना` : 'आज का'}
                                    </span>
                                  )}
                                </div>
                                {showDet && (
                                  <div className="text-[11px] text-slate-500 pl-8 flex items-center gap-3 flex-wrap mt-0.5">
                                    {phone && <span>📞 {phone}</span>}
                                    {addr && <span>📍 {addr}</span>}
                                    {p.notes && <span>📝 {p.notes}</span>}
                                    {p.openingBalanceDate && <span>📅 प्रारंभ: {new Date(p.openingBalanceDate).toLocaleDateString('hi-IN')}</span>}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <div className="text-right">
                                  <div className={`font-black text-sm ${bal > 0 ? 'text-emerald-700' : bal < 0 ? 'text-rose-600' : 'text-slate-500'}`}>
                                    {bal < 0 ? `- ₹${Math.abs(bal).toLocaleString('en-IN')}` : `₹${bal.toLocaleString('en-IN')}`}
                                  </div>
                                  <span className="text-[10px] font-bold text-slate-500">
                                    {bal > 0 ? (isSupplier ? 'एडवांस' : 'लेने हैं') : bal < 0 ? (isSupplier ? 'देने हैं' : 'अग्रिम') : 'चुकता'}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); handleOpenStatement(p); }}
                                  className="px-2 py-1 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-lg text-[11px] font-bold cursor-pointer"
                                >
                                  लेजर
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
            <table ref={tableElementRef} className="w-full text-left text-sm text-gray-600">
              <thead className="bg-gray-100 text-gray-700 uppercase font-semibold text-xs border-b sticky top-0 z-20 shadow-2xs">
                <tr>
                  <th className="px-4 py-3">पार्टी व श्रेणी (Party)</th>
                  <th className="px-3 py-3">मोबाइल व पता</th>
                  <th className="px-3 py-3">बाकी हिसाब (Balance)</th>
                  <th className="px-3 py-3 text-center">लेजर / किस्त</th>
                  <th className="px-3 py-3 text-right sticky right-0 z-30 bg-gray-100 shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.08)]">
                    कार्रवाई (शेयर / AI कॉल)
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan="5" className="text-center py-10 text-gray-500">लोड हो रहा है...</td></tr>
                ) : filteredParties.length === 0 ? (
                  <tr><td colSpan="5" className="text-center py-10 text-gray-400">कोई पार्टी नहीं मिली।</td></tr>
                ) : (
                  filteredParties.map(p => {
                    const pId = p._id || p.id;
                    const bal = Number(p.currentBalance ?? p.balance ?? 0);
                    const isPersonal = (p.partyType || p.type) === 'personal';
                    const isSupplier = (p.partyType || p.type) === 'supplier';
                    const cleanPhone = p.mobileNumber || p.phone || '';

                    return (
                      <tr key={pId} className="group border-b hover:bg-gray-50/90 transition">
                        {/* 1. Party Name + Inline Category & Rate Badges */}
                        <td className="px-4 py-3 font-bold text-gray-900 min-w-[200px]">
                          <button
                            type="button"
                            onClick={() => handleOpenStatement(p)}
                            className="flex items-center gap-1.5 text-left hover:text-indigo-700 transition cursor-pointer"
                            title="पूरा लेजर स्टेटमेंट खोलें"
                          >
                            <User size={15} className={`shrink-0 ${isPersonal ? 'text-amber-500' : isSupplier ? 'text-purple-600' : 'text-indigo-600'}`}/>
                            <span className="font-extrabold text-sm">{p.name}</span>
                          </button>
                          <div className="flex items-center gap-1 flex-wrap mt-1">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              isPersonal ? 'bg-amber-100 text-amber-800 border border-amber-300' :
                              isSupplier ? 'bg-purple-100 text-purple-700' :
                              'bg-blue-100 text-blue-700'
                            }`}>
                              {isPersonal ? '👤 पर्सनल' : isSupplier ? '🏢 सप्लायर' : '🛒 ग्राहक'}
                            </span>
                            {!isPersonal && (
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                p.priceLevel === 'wholesale' ? 'bg-blue-50 text-blue-700 border border-blue-200' : p.priceLevel === 'special' ? 'bg-purple-50 text-purple-700 border border-purple-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              }`}>
                                {p.priceLevel === 'wholesale' ? 'Rate B' : p.priceLevel === 'special' ? 'Rate C' : 'Rate A'}
                              </span>
                            )}
                            {p.contactCategory && p.contactCategory !== 'customer' && (
                              <span className="text-[10px] bg-indigo-50 text-indigo-800 px-1.5 py-0.5 rounded font-bold border border-indigo-200">
                                {p.contactCategory === 'painter' ? '🎨 पेंटर' :
                                 p.contactCategory === 'plumber' ? '🔧 प्लंबर' :
                                 p.contactCategory === 'contractor' ? '🏗️ ठेकेदार' :
                                 p.contactCategory === 'transporter' ? '🚚 ट्रांसपोर्टर' :
                                 p.contactCategory === 'electrician' ? '⚡ इलेक्ट्रीशियन' :
                                 p.contactCategory === 'carpenter' ? '🪵 बढ़ई' :
                                 p.contactCategory === 'b2b' ? '🏢 B2B' : p.contactCategory}
                              </span>
                            )}
                            {p.profession && (
                              <span className="text-[10px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-medium">
                                {p.profession}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 2. Clean Mobile & Address (No duplicate WhatsApp or broken tel: call link) */}
                        <td className="px-3 py-3 text-gray-700 min-w-[155px]">
                          <div className="flex items-center gap-1.5 font-semibold text-xs">
                            <Phone size={12} className="text-gray-400 shrink-0" />
                            <span className="font-mono">{cleanPhone || '-'}</span>
                          </div>
                          {(() => {
                            const effVillage = getPartyVillageValue(p);
                            return (
                              <>
                                {effVillage && (
                                  <div className="text-[11px] font-bold text-indigo-700 mt-0.5 truncate max-w-[180px]" title={effVillage}>🏘️ {effVillage}</div>
                                )}
                                {p.address && p.address.trim().toLowerCase() !== 'local' && p.address !== effVillage && (
                                  <div className="text-[11px] text-gray-500 mt-0.5 truncate max-w-[180px]" title={p.address}>📍 {p.address}</div>
                                )}
                              </>
                            );
                          })()}
                        </td>

                        {/* 3. Balance & Promise / Due Age */}
                        <td className="px-3 py-3 min-w-[140px]">
                          <div className={`font-black text-sm ${bal > 0 ? 'text-emerald-600' : bal < 0 ? (isSupplier ? 'text-rose-600' : 'text-teal-600') : 'text-gray-500'}`}>
                            {bal > 0 ? `+ ₹${bal.toLocaleString('en-IN')}` : bal < 0 ? `- ₹${Math.abs(bal).toLocaleString('en-IN')}` : '₹ 0'}
                          </div>
                          <span className={`text-[10px] font-bold block ${bal > 0 ? 'text-emerald-700' : bal < 0 ? (isSupplier ? 'text-rose-700' : 'text-teal-700') : 'text-gray-400'}`}>
                            {bal > 0 ? (isSupplier ? '🟢 एडवांस दिया' : '🟢 लेने हैं') : bal < 0 ? (isSupplier ? '🔴 देने हैं' : '🔵 एडवांस जमा') : '⚪ हिसाब चुकता'}
                          </span>
                          {bal > 0 && !isSupplier && p.nextFollowUpDate && new Date(p.nextFollowUpDate) > new Date() && (
                            <span className="inline-flex items-center gap-1 text-[10px] bg-amber-100 text-amber-900 font-extrabold px-1.5 py-0.5 rounded-md mt-0.5 border border-amber-300">
                              ⏰ वादा: {new Date(p.nextFollowUpDate).toLocaleDateString('hi-IN', { day: 'numeric', month: 'short' })}
                            </span>
                          )}
                          {bal !== 0 && (p.updatedAt || p.openingBalanceDate || p.createdAt) && (() => {
                            const actDate = p.openingBalanceDate || p.updatedAt || p.createdAt;
                            const daysOld = getPartyDaysOld(p);
                            return (
                              <span className="text-[10px] text-slate-500 block mt-0.5 font-medium">
                                ⏳ {daysOld > 0 ? `${daysOld} दिन पुराना` : 'आज का हिसाब'} ({new Date(actDate).toLocaleDateString('hi-IN', { day: 'numeric', month: 'short' })})
                              </span>
                            );
                          })()}
                        </td>

                        {/* 4. Compact Ledger & Installment Actions */}
                        <td className="px-3 py-3 text-center">
                          <div className="flex flex-wrap items-center justify-center gap-1 max-w-[205px] mx-auto">
                            <button
                              onClick={() => handleOpenStatement(p)}
                              className="px-2 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-[11px] font-bold cursor-pointer transition flex items-center gap-1"
                              title="पार्टी का संपूर्ण लेजर स्टेटमेंट देखें"
                            >
                              <FileText size={11} /> लेजर
                            </button>
                            <button
                              onClick={() => handleOpenPayment(p, 'paid')}
                              className="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold cursor-pointer transition"
                              title="मैंने दिए (किस्त भुगतान)"
                            >
                              🔴 दिए
                            </button>
                            <button
                              onClick={() => handleOpenPayment(p, 'received')}
                              className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold cursor-pointer transition"
                              title="मुझे मिले (किस्त वसूली)"
                            >
                              🟢 मिले
                            </button>
                            {bal !== 0 && (
                              <button
                                onClick={() => handleClearBalance(p)}
                                className="px-2 py-1 bg-gray-50 hover:bg-emerald-50 text-gray-600 hover:text-emerald-700 border border-gray-200 hover:border-emerald-300 rounded-lg text-[11px] font-bold cursor-pointer transition"
                                title="हिसाब-किताब चुकता (₹0) करें"
                              >
                                ⚪ चुकता
                              </button>
                            )}
                          </div>
                        </td>

                        {/* 5. Sticky Right Action Column: Single WhatsApp Share + AI Call + Edit + Delete */}
                        <td className="px-3 py-3 text-right sticky right-0 z-10 bg-white group-hover:bg-gray-50 shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.08)]">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDirectShareParty(p);
                              }}
                              className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-600 text-emerald-800 hover:text-white border border-emerald-300 rounded-lg text-xs font-bold cursor-pointer transition flex items-center gap-1 shadow-2xs active:scale-95 group/wa"
                              title={waStatus.isConnected ? `⚡ सीधे बैकग्राउंड WhatsApp (${waStatus.userPhone}) से भेजें` : "इस पार्टी का हिसाब WhatsApp पर शेयर करें"}
                            >
                              <Share2 size={13} className="text-emerald-600 group-hover/wa:text-white transition" />
                              <span>शेयर</span>
                            </button>

                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenAiCallModal(p);
                              }}
                              className={`px-2 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition flex items-center gap-1 border shadow-2xs active:scale-95 ${
                                p.callStatus === 'called' || p.callStatus === 'promised'
                                  ? 'bg-purple-100 text-purple-900 border-purple-300 hover:bg-purple-200'
                                  : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-600 hover:text-white'
                              }`}
                              title="🤖 AI कॉल स्क्रिप्ट सुनें व फॉलो-अप रिमाइंडर लॉग करें"
                            >
                              <Bot size={13} />
                              <span>AI कॉल</span>
                            </button>

                            <button
                              onClick={() => handleOpenEdit(p)}
                              className="p-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 rounded-lg text-xs font-bold cursor-pointer transition"
                              title="पार्टी विवरण संपादित करें"
                            >
                              <Edit size={13} />
                            </button>
                            <button
                              onClick={() => handleDeleteParty(p)}
                              className="p-1.5 bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 rounded-lg text-xs font-bold cursor-pointer transition"
                              title="पार्टी हटाएं"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            )}
          </div>
        </div>
      </div>
    </div>
    )}

        {/* ADD PARTY MODAL */}
        {showModal && (
          <div
            onClick={(e) => { if (e.target === e.currentTarget) setShowModal(false); }}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex justify-center items-center z-[120] p-3 sm:p-4 animate-in fade-in"
          >
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
              <div className="flex justify-between items-center border-b border-slate-200 px-5 py-3.5 bg-white shrink-0">
                <h2 className="text-base sm:text-lg font-black text-gray-900">+ नया खाता जोड़ें (Add Party)</h2>
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="text-slate-600 hover:text-rose-700 bg-slate-100 hover:bg-rose-100 border border-slate-200 p-1.5 rounded-xl cursor-pointer transition"
                  title="बंद करें (Close)"
                >
                  <X size={18} />
                </button>
              </div>
              <form onSubmit={handleSubmit} className="overflow-y-auto flex-1 px-5 py-4 space-y-3.5">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">पार्टी का नाम *</label>
                  <input ref={addNameInputRef} required type="text" placeholder="नाम दर्ज करें" className="w-full border rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 font-bold" value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">मोबाइल नंबर (Primary Phone)</label>
                    <input type="text" maxLength="10" placeholder="10-अंक मुख्य मोबाइल (वैकल्पिक)" className="w-full border rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500" value={formData.mobileNumber} onChange={e => setFormData({...formData, mobileNumber: e.target.value})} />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">दूसरा मोबाइल (वैकल्पिक / Alt Phone)</label>
                    <input type="text" maxLength="10" placeholder="अन्य या व्हाट्सएप नंबर" className="w-full border rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500" value={formData.alternatePhone || ''} onChange={e => setFormData({...formData, alternatePhone: e.target.value})} />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">खाता प्रकार</label>
                  <select className="w-full border rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 font-medium" value={formData.partyType} onChange={e => setFormData({...formData, partyType: e.target.value})}>
                    <option value="customer">🛒 Customer (ग्राहक)</option>
                    <option value="supplier">🏢 Supplier (सप्लायर)</option>
                    <option value="both">Both (ग्राहक व सप्लायर)</option>
                    <option value="personal">👤 Personal (पर्सनल खाता)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">व्यापार श्रेणी / पेशा (Profession / Trade)</label>
                  <select 
                    className="w-full border rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 font-medium" 
                    value={formData.contactCategory || 'customer'} 
                    onChange={e => setFormData({...formData, contactCategory: e.target.value})}
                  >
                    <option value="customer">🛒 सामान्य ग्राहक (Retail Customer)</option>
                    <option value="painter">🎨 पेंटर (Painter)</option>
                    <option value="plumber">🔧 प्लंबर (Plumber)</option>
                    <option value="contractor">🏗️ ठेकेदार / बिल्डर (Contractor)</option>
                    <option value="transporter">🚚 ट्रांसपोर्टर / गाड़ी वाला (Transporter)</option>
                    <option value="electrician">⚡ इलेक्ट्रीशियन (Electrician)</option>
                    <option value="carpenter">🪵 बढ़ई / कारपेंटर (Carpenter)</option>
                    <option value="supplier">🏢 सप्लायर / थोक व्यापारी (Supplier)</option>
                    <option value="b2b">🏢 B2B फर्म / व्यापारी</option>
                    <option value="other">👤 अन्य संपर्क (Other Tradesman)</option>
                  </select>
                </div>

                {formData.contactCategory && formData.contactCategory !== 'customer' && (
                  <div className="grid grid-cols-2 gap-3 bg-indigo-50/50 p-2.5 rounded-xl border border-indigo-100">
                    <div>
                      <label className="block text-xs font-bold text-indigo-950 mb-1">विशेषज्ञता / काम</label>
                      <input 
                        type="text" 
                        placeholder="उदा. पुट्टी पेंटर, पाइप" 
                        className="w-full border bg-white rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-indigo-500" 
                        value={formData.profession || ''} 
                        onChange={e => setFormData({...formData, profession: e.target.value})} 
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-indigo-950 mb-1">दैनिक मजदूरी ₹</label>
                      <input 
                        type="number" 
                        placeholder="उदा. 700" 
                        className="w-full border bg-white rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-indigo-500" 
                        value={formData.dailyWageRate || ''} 
                        onChange={e => setFormData({...formData, dailyWageRate: e.target.value})} 
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">🏘️ गाँव / शहर (Village / Town)</label>
                    <input type="text" placeholder="उदा. रामपुर, बिलासपुर" className="w-full border rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500" value={formData.village || ''} onChange={e => setFormData({...formData, village: e.target.value})} />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">📍 पूरा पता / गली / वार्ड (Address)</label>
                    <input type="text" placeholder="मकान नं., मोहल्ला या मार्केट" className="w-full border rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500" value={formData.address} onChange={e => setFormData({...formData, address: e.target.value})} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">
                      शुरुआती बाकी (Opening Bal){" "}
                      <span className={formData.partyType === "supplier" ? "text-rose-600 font-extrabold" : "text-emerald-600 font-extrabold"}>
                        {formData.partyType === "supplier" ? "🔴 (देने हैं)" : "🟢 (लेने हैं)"}
                      </span>
                    </label>
                    <input type="number" placeholder="₹ 0.00" className="w-full border rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500" value={formData.openingBalance} onChange={e => setFormData({...formData, openingBalance: e.target.value})} />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">
                      📅 बकाया तारीख (वैकल्पिक)
                    </label>
                    <input type="date" title="पुराना हिसाब किस तारीख तक का है (वैकल्पिक)" className="w-full border rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500" value={formData.openingBalanceDate || ''} onChange={e => setFormData({...formData, openingBalanceDate: e.target.value})} />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">क्रेडिट लिमिट (Credit Limit)</label>
                  <input type="number" placeholder="₹ 0.00" className="w-full border rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500" value={formData.creditLimit} onChange={e => setFormData({...formData, creditLimit: e.target.value})} />
                </div>
                <div className="flex justify-end gap-2 mt-6 pt-2 border-t">
                  <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 border rounded-xl text-gray-600 hover:bg-gray-50 text-xs font-bold cursor-pointer">रद्द करें</button>
                  <button type="submit" className="px-4 py-2 bg-[#4338CA] text-white rounded-xl hover:bg-indigo-700 font-bold text-xs cursor-pointer shadow">सहेजें (Save)</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* EDIT PARTY MODAL */}
        {showEditModal && (
          <div
            onClick={(e) => { if (e.target === e.currentTarget) setShowEditModal(false); }}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex justify-center items-center z-[120] p-3 sm:p-4 animate-in fade-in"
          >
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
              <div className="flex justify-between items-center border-b border-slate-200 px-5 py-3.5 bg-white shrink-0">
                <h2 className="text-base sm:text-lg font-black text-gray-900">✏️ पार्टी विवरण संपादित करें (Edit Party)</h2>
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="text-slate-600 hover:text-rose-700 bg-slate-100 hover:bg-rose-100 border border-slate-200 p-1.5 rounded-xl cursor-pointer transition"
                  title="बंद करें (Close)"
                >
                  <X size={18} />
                </button>
              </div>
              <form onSubmit={handleEditSubmit} className="overflow-y-auto flex-1 px-5 py-4 space-y-3.5">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">पार्टी का नाम *</label>
                  <input ref={editNameInputRef} required type="text" className="w-full border rounded-xl px-3 py-2 text-sm font-bold" value={editFormData.name} onChange={e => setEditFormData({...editFormData, name: e.target.value})} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">मोबाइल नंबर (Primary Phone)</label>
                    <input type="text" maxLength="10" placeholder="मुख्य मोबाइल नंबर" className="w-full border rounded-xl px-3 py-2 text-sm" value={editFormData.mobileNumber} onChange={e => setEditFormData({...editFormData, mobileNumber: e.target.value})} />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">दूसरा मोबाइल (वैकल्पिक / Alt Phone)</label>
                    <input type="text" maxLength="10" placeholder="अन्य या व्हाट्सएप नंबर" className="w-full border rounded-xl px-3 py-2 text-sm" value={editFormData.alternatePhone || ''} onChange={e => setEditFormData({...editFormData, alternatePhone: e.target.value})} />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">खाता प्रकार</label>
                  <select className="w-full border rounded-xl px-3 py-2 text-sm font-medium" value={editFormData.partyType} onChange={e => {
                    const nextType = e.target.value;
                    setEditFormData(prev => ({
                      ...prev,
                      partyType: nextType,
                      balanceDir: nextType === 'supplier' ? 'negative' : 'positive'
                    }));
                  }}>
                    <option value="customer">🛒 Customer (ग्राहक)</option>
                    <option value="supplier">🏢 Supplier (सप्लायर)</option>
                    <option value="both">Both (ग्राहक व सप्लायर)</option>
                    <option value="personal">👤 Personal (पर्सनल)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">व्यापार श्रेणी / पेशा (Profession / Trade)</label>
                  <select 
                    className="w-full border rounded-xl px-3 py-2 text-sm font-medium" 
                    value={editFormData.contactCategory || 'customer'} 
                    onChange={e => setEditFormData({...editFormData, contactCategory: e.target.value})}
                  >
                    <option value="customer">🛒 सामान्य ग्राहक (Retail Customer)</option>
                    <option value="painter">🎨 पेंटर (Painter)</option>
                    <option value="plumber">🔧 प्लंबर (Plumber)</option>
                    <option value="contractor">🏗️ ठेकेदार / बिल्डर (Contractor)</option>
                    <option value="transporter">🚚 ट्रांसपोर्टर / गाड़ी वाला (Transporter)</option>
                    <option value="electrician">⚡ इलेक्ट्रीशियन (Electrician)</option>
                    <option value="carpenter">🪵 बढ़ई / कारपेंटर (Carpenter)</option>
                    <option value="supplier">🏢 सप्लायर / थोक व्यापारी (Supplier)</option>
                    <option value="b2b">🏢 B2B फर्म / व्यापारी</option>
                    <option value="other">👤 अन्य संपर्क (Other Tradesman)</option>
                  </select>
                </div>

                {editFormData.contactCategory && editFormData.contactCategory !== 'customer' && (
                  <div className="grid grid-cols-2 gap-3 bg-indigo-50/50 p-2.5 rounded-xl border border-indigo-100">
                    <div>
                      <label className="block text-xs font-bold text-indigo-950 mb-1">विशेषज्ञता / काम</label>
                      <input 
                        type="text" 
                        placeholder="उदा. पुट्टी पेंटर, पाइप" 
                        className="w-full border bg-white rounded-xl px-3 py-2 text-xs" 
                        value={editFormData.profession || ''} 
                        onChange={e => setEditFormData({...editFormData, profession: e.target.value})} 
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-indigo-950 mb-1">दैनिक मजदूरी ₹</label>
                      <input 
                        type="number" 
                        placeholder="उदा. 700" 
                        className="w-full border bg-white rounded-xl px-3 py-2 text-xs" 
                        value={editFormData.dailyWageRate || ''} 
                        onChange={e => setEditFormData({...editFormData, dailyWageRate: e.target.value})} 
                      />
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">🏘️ गाँव / शहर (Village / Town)</label>
                    <input type="text" placeholder="उदा. रामपुर, बिलासपुर" className="w-full border rounded-xl px-3 py-2 text-sm" value={editFormData.village || ''} onChange={e => setEditFormData({...editFormData, village: e.target.value})} />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">📍 पूरा पता / गली / वार्ड (Address)</label>
                    <input type="text" className="w-full border rounded-xl px-3 py-2 text-sm" value={editFormData.address} onChange={e => setEditFormData({...editFormData, address: e.target.value})} />
                  </div>
                </div>

                {/* Opening Balance with direction */}
                <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-gray-700">
                      शुरुआती बाकी (Opening Balance)
                    </label>
                    <div className="flex gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setEditFormData({ ...editFormData, balanceDir: 'positive' })}
                        className={`px-2.5 py-1 text-[11px] font-extrabold rounded-md cursor-pointer transition ${
                          editFormData.balanceDir === 'positive'
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        🟢 लेने हैं (To Collect)
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditFormData({ ...editFormData, balanceDir: 'negative' })}
                        className={`px-2.5 py-1 text-[11px] font-extrabold rounded-md cursor-pointer transition ${
                          editFormData.balanceDir === 'negative'
                            ? 'bg-rose-600 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        🔴 देने हैं (To Pay)
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-slate-500 block mb-1">बकाया राशि (₹)</label>
                      <input
                        type="number"
                        placeholder="₹ 0.00 (शुरुआती बाकी दर्ज करें)"
                        className="w-full bg-white border rounded-xl px-3 py-2 text-sm font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500"
                        value={editFormData.openingBalance}
                        onChange={e => setEditFormData({ ...editFormData, openingBalance: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-500 block mb-1">📅 बकाया तारीख (वैकल्पिक)</label>
                      <input
                        type="date"
                        title="पुराना हिसाब किस तारीख तक का है (वैकल्पिक)"
                        className="w-full bg-white border rounded-xl px-3 py-2 text-sm font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500"
                        value={editFormData.openingBalanceDate || ''}
                        onChange={e => setEditFormData({ ...editFormData, openingBalanceDate: e.target.value })}
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-500 leading-relaxed">
                    💡 यदि पार्टी का पुराना बकाया किस तारीख तक का है यह दर्ज करना चाहें, तो तारीख चुनें (वैकल्पिक)।
                  </p>
                </div>

                <div className="flex justify-end gap-2 mt-6 pt-2 border-t">
                  <button type="button" onClick={() => setShowEditModal(false)} className="px-4 py-2 border rounded-xl text-gray-600 hover:bg-gray-50 text-xs font-bold cursor-pointer">रद्द करें</button>
                  <button type="submit" disabled={updatingParty} className="px-4 py-2 bg-blue-600 text-white rounded-xl hover:bg-blue-700 font-bold text-xs cursor-pointer shadow disabled:opacity-50">
                    {updatingParty ? "अपडेट हो रहा है..." : "अपडेट करें (Update)"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* PAYMENT / INSTALLMENT ENTRY MODAL */}
        {!statementParty && showPaymentModal && paymentParty && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex justify-center items-center z-50 p-4 animate-in fade-in">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
              <div className="flex justify-between items-center border-b pb-3">
                <div>
                  <h2 className="text-base font-black text-gray-900">
                    💰 किस्त / भुगतान प्रविष्टि ({paymentParty.name})
                  </h2>
                  <p className="text-xs text-slate-500">
                    मौजूदा बाकी: <strong>{Number(paymentParty.currentBalance ?? paymentParty.balance ?? 0) >= 0 ? `+ ₹${Number(paymentParty.currentBalance ?? paymentParty.balance ?? 0).toLocaleString('en-IN')} (लेने हैं)` : `- ₹${Math.abs(Number(paymentParty.currentBalance ?? paymentParty.balance ?? 0)).toLocaleString('en-IN')} (देने हैं)`}</strong>
                  </p>
                </div>
                <button onClick={() => setShowPaymentModal(false)} className="text-gray-400 hover:text-gray-600 cursor-pointer">
                  <X size={20} />
                </button>
              </div>

              <form onSubmit={handlePaymentSubmit} className="space-y-3.5">
                {/* Type toggle */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">लेन-देन प्रकार (Type)</label>
                  <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setPaymentType('paid')}
                      className={`py-2 text-xs font-extrabold rounded-lg transition cursor-pointer ${
                        paymentType === 'paid' ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      🔴 मैंने दिए (You Gave / किस्त)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentType('received')}
                      className={`py-2 text-xs font-extrabold rounded-lg transition cursor-pointer ${
                        paymentType === 'received' ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      🟢 मुझे मिले (You Got / किस्त)
                    </button>
                  </div>
                </div>

                {/* Amount */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">राशि (Amount ₹) *</label>
                  <input 
                    required 
                    type="number" 
                    placeholder="₹ 0.00 *" 
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm font-black focus:ring-2 focus:ring-indigo-500 outline-none" 
                    value={paymentAmount} 
                    onChange={e => setPaymentAmount(e.target.value)} 
                    autoFocus
                  />
                </div>

                {/* Date Input */}
                <div>
                  <label className="text-xs font-bold text-gray-700 mb-1 flex items-center gap-1.5">
                    <Calendar size={14} className="text-indigo-600" />
                    <span>तारीख (Payment Date) *</span>
                  </label>
                  <input 
                    required 
                    type="date" 
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm font-bold focus:ring-2 focus:ring-indigo-500 outline-none" 
                    value={paymentDate} 
                    onChange={e => setPaymentDate(e.target.value)} 
                  />
                </div>

                {/* Payment Mode */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">भुगतान माध्यम (Payment Mode)</label>
                  <div className="grid grid-cols-3 gap-2 bg-slate-100 p-1 rounded-xl">
                    {[
                      { id: 'CASH', label: '💵 नकद (Cash)' },
                      { id: 'UPI', label: '📱 ऑनलाइन (UPI)' },
                      { id: 'BANK', label: '🏛️ बैंक (Bank)' }
                    ].map(m => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPaymentMode(m.id)}
                        className={`py-1.5 text-xs font-bold rounded-lg transition cursor-pointer ${
                          paymentMode === m.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Description Notes */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">विवरण / नोट (Description)</label>
                  <input 
                    type="text" 
                    placeholder="उदा. किस्त 1, चेक नंबर, सामान का भुगतान" 
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none" 
                    value={paymentNotes} 
                    onChange={e => setPaymentNotes(e.target.value)} 
                  />
                </div>

                {/* 📞 Next Promise / Follow-up Date (AI Calling Sync) */}
                {paymentType === 'received' && (
                  <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-2xl space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                        <Clock size={14} className="text-amber-700" />
                        <span>बाकी के लिए वादा की गई तारीख (Promise Date)</span>
                      </label>
                      <span className="text-[10px] bg-amber-200/70 text-amber-900 font-extrabold px-1.5 py-0.5 rounded">
                        AI Calling Pause
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => {
                          const d = new Date();
                          d.setDate(d.getDate() + 7);
                          setPaymentFollowUpDate(d.toISOString().split('T')[0]);
                        }}
                        className="py-1 bg-white border border-amber-300 rounded-lg text-amber-900 hover:bg-amber-100 transition cursor-pointer"
                      >
                        +7 दिन
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const d = new Date();
                          d.setDate(d.getDate() + 15);
                          setPaymentFollowUpDate(d.toISOString().split('T')[0]);
                        }}
                        className="py-1 bg-white border border-amber-300 rounded-lg text-amber-900 hover:bg-amber-100 transition cursor-pointer"
                      >
                        +15 दिन
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const d = new Date();
                          d.setDate(d.getDate() + 30);
                          setPaymentFollowUpDate(d.toISOString().split('T')[0]);
                        }}
                        className="py-1 bg-white border border-amber-300 rounded-lg text-amber-900 hover:bg-amber-100 transition cursor-pointer"
                      >
                        +30 दिन
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentFollowUpDate('')}
                        className="py-1 bg-white border border-slate-300 rounded-lg text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                      >
                        हटाएं ✕
                      </button>
                    </div>
                    <input 
                      type="date" 
                      className="w-full border border-amber-300 bg-white rounded-xl px-3 py-1.5 text-xs font-bold text-amber-950 focus:ring-2 focus:ring-amber-500 outline-none" 
                      value={paymentFollowUpDate} 
                      onChange={e => setPaymentFollowUpDate(e.target.value)} 
                    />
                    <p className="text-[10px] text-amber-800">
                      💡 ग्राहक द्वारा मांगी गई तारीख दर्ज करें। इस तारीख तक AI एजेंट ग्राहक को कॉल नहीं करेगा।
                    </p>
                  </div>
                )}

                <div className="flex justify-end gap-2 mt-6 pt-2 border-t">
                  <button type="button" onClick={() => setShowPaymentModal(false)} className="px-4 py-2 border rounded-xl text-gray-600 hover:bg-gray-50 text-xs font-bold cursor-pointer">
                    रद्द करें
                  </button>
                  <button 
                    type="submit" 
                    disabled={savingPayment}
                    className={`px-5 py-2 text-white rounded-xl font-bold text-xs cursor-pointer shadow transition ${
                      paymentType === 'paid' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'
                    }`}
                  >
                    {savingPayment ? 'सेव हो रहा है...' : 'सुरक्षित करें (Save Payment)'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* 💳 Dedicated Credit Limit & Mandate Hub Modal */}
        <CreditLimitHubModal
          isOpen={showCreditLimitHub}
          onClose={() => setShowCreditLimitHub(false)}
          onPartyUpdated={fetchParties}
        />



        {/* 🖼️ HIGH-RES BILL IMAGE PREVIEW MODAL */}
        {renderPhotoModal()}
        {/* 📥 BULK IMPORT PARTIES MODAL (EXCEL / CSV) */}
        {showBulkImportModal && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-xs flex justify-center items-center z-50 p-3 sm:p-5 animate-in fade-in">
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200">
              {/* Header */}
              <div className="p-4 sm:p-5 bg-gradient-to-r from-teal-900 via-emerald-950 to-slate-900 text-white flex justify-between items-center">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-teal-500/30 rounded-xl text-teal-300">
                    <FileSpreadsheet size={22} />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-black">Excel से बल्क पार्टियां जोड़ें (Bulk Import Parties)</h2>
                    <p className="text-xs text-teal-200">देनदार (ग्राहक - जिनसे लेना है) व लेनदार (सप्लायर - जिन्हें देना है) एक साथ अपलोड करें</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowBulkImportModal(false)}
                  className="p-1.5 text-white/70 hover:text-white rounded-xl hover:bg-white/10 cursor-pointer transition"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Action Banner: Download Template & Upload */}
              <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-700">चरण 1:</span>
                  <button
                    onClick={handleDownloadPartyTemplate}
                    className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                  >
                    <Download size={15} />
                    <span>📥 सैंपल Excel फ़ॉर्मेट डाउनलोड करें</span>
                  </button>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <span className="font-bold text-slate-700">चरण 2:</span>
                  <label className="flex-1 sm:flex-none px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl font-bold flex items-center justify-center gap-1.5 shadow transition cursor-pointer">
                    <Upload size={15} />
                    <span>{bulkImportFileName ? "दूसरी फ़ाइल चुनें" : "📂 Excel फ़ाइल अपलोड करें"}</span>
                    <input
                      ref={bulkFileRef}
                      type="file"
                      accept=".xlsx, .xls, .csv"
                      onChange={handlePartyFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {/* Body Content */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {bulkPartiesList.length === 0 ? (
                  <div className="py-12 px-4 text-center border-2 border-dashed border-slate-200 rounded-2xl space-y-3 bg-white">
                    <div className="w-14 h-14 mx-auto rounded-2xl bg-teal-50 text-teal-600 flex items-center justify-center">
                      <FileSpreadsheet size={28} />
                    </div>
                    <div>
                      <h4 className="font-black text-sm text-slate-800">अभी कोई फ़ाइल अपलोड नहीं की गई है</h4>
                      <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                        ऊपर दिए गए <b>'सैंपल Excel फ़ॉर्मेट डाउनलोड करें'</b> बटन पर क्लिक करें, उसमें अपनी पार्टियों के नाम, देनदार (Customer) या लेनदार (Supplier), और बैलेंस भरें, फिर यहाँ अपलोड करें।
                      </p>
                    </div>

                    <div className="bg-slate-50 max-w-xl mx-auto p-3.5 rounded-xl border border-slate-200 text-left space-y-1 text-slate-600 text-[11px]">
                      <span className="font-bold text-slate-800 block">💡 कॉलम निर्देश (Column Guide):</span>
                      <p>• <b>PartyName</b>: पार्टी का नाम (उदा. राजेश ट्रेडर्स)</p>
                      <p>• <b>PartyType</b>: <code className="bg-white px-1 py-0.5 rounded border text-indigo-700 font-bold">customer</code> (ग्राहक) या <code className="bg-white px-1 py-0.5 rounded border text-purple-700 font-bold">supplier</code> (सप्लायर)</p>
                      <p>• <b>BalanceType</b>: <code className="bg-white px-1 py-0.5 rounded border text-emerald-700 font-bold">RECEIVE</code> (लेने हैं) या <code className="bg-white px-1 py-0.5 rounded border text-rose-700 font-bold">PAY</code> (देने हैं)</p>
                      <p>• <b>OpeningBalance</b>: अब तक का बकाया हिसाब (₹)</p>
                      <p>• <b>MobileNumber, Address, CreditLimit, GSTIN</b>: संपर्क व टैक्स विवरण</p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Summary Stats Cards */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                        <span className="text-[10px] text-slate-500 font-bold block">कुल पार्टियां (Total)</span>
                        <p className="text-base font-black text-slate-800 mt-0.5">{bulkStats.total}</p>
                      </div>
                      <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200">
                        <span className="text-[10px] text-emerald-700 font-bold block">🟢 देनदार (ग्राहक - लेने हैं)</span>
                        <p className="text-base font-black text-emerald-800 mt-0.5">
                          {bulkStats.customers} पार्टियां <span className="text-xs font-semibold block sm:inline">({bulkStats.toCollectTotal.toLocaleString('en-IN')})</span>
                        </p>
                      </div>
                      <div className="p-3 bg-rose-50 rounded-xl border border-rose-200">
                        <span className="text-[10px] text-rose-700 font-bold block">🔴 लेनदार (सप्लायर - देने हैं)</span>
                        <p className="text-base font-black text-rose-800 mt-0.5">
                          {bulkStats.suppliers} पार्टियां <span className="text-xs font-semibold block sm:inline">({bulkStats.toPayTotal.toLocaleString('en-IN')})</span>
                        </p>
                      </div>
                      <div className="p-3 bg-teal-50 rounded-xl border border-teal-200">
                        <span className="text-[10px] text-teal-700 font-bold block">अपलोड की गई फ़ाइल</span>
                        <p className="text-xs font-black text-teal-900 mt-0.5 truncate">{bulkImportFileName}</p>
                      </div>
                    </div>

                    {/* Preview Table */}
                    <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
                      <div className="p-2.5 bg-slate-100 border-b border-slate-200 text-xs font-bold text-slate-700 flex justify-between items-center">
                        <span>डेटा प्रीव्यू (Data Preview - पहली {bulkPartiesList.length} पार्टियां)</span>
                        <span className="text-[10px] text-slate-500">कृपया डेटा जांचें, फिर नीचे सेव बटन दबाएं</span>
                      </div>
                      <div className="max-h-72 overflow-y-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-slate-50 text-slate-600 font-bold uppercase text-[10px] border-b sticky top-0">
                            <tr>
                              <th className="px-3 py-2">#</th>
                              <th className="px-3 py-2">पार्टी का नाम</th>
                              <th className="px-3 py-2">प्रकार</th>
                              <th className="px-3 py-2">मोबाइल</th>
                              <th className="px-3 py-2">पता</th>
                              <th className="px-3 py-2 text-right">ओपनिंग बैलेंस</th>
                              <th className="px-3 py-2">हिसाब (Balance Type)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {bulkPartiesList.map((p, idx) => (
                              <tr key={idx} className="hover:bg-slate-50/80">
                                <td className="px-3 py-2 text-slate-400">{idx + 1}</td>
                                <td className="px-3 py-2 font-bold text-slate-900">{p.name}</td>
                                <td className="px-3 py-2">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    p.partyType === 'supplier' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'
                                  }`}>
                                    {p.partyType === 'supplier' ? '🏢 सप्लायर' : '🛒 ग्राहक'}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-slate-600">{p.mobileNumber || '-'}</td>
                                <td className="px-3 py-2 text-slate-600 max-w-xs truncate">{p.address || 'Local'}</td>
                                <td className="px-3 py-2 text-right font-black text-slate-800">
                                  ₹{p.openingBalance.toLocaleString('en-IN')}
                                </td>
                                <td className="px-3 py-2">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                                    p.balanceType === 'PAY' ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-800'
                                  }`}>
                                    {p.balanceType === 'PAY' ? '🔴 देने हैं (To Pay)' : '🟢 लेने हैं (To Receive)'}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="p-4 bg-white border-t border-slate-200 flex justify-between items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowBulkImportModal(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 text-xs font-bold cursor-pointer"
                >
                  रद्द करें (Cancel)
                </button>

                {bulkPartiesList.length > 0 && (
                  <button
                    type="button"
                    disabled={bulkImportLoading}
                    onClick={handleConfirmBulkImport}
                    className="px-6 py-2.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl font-black text-xs shadow-md transition cursor-pointer flex items-center gap-2"
                  >
                    {bulkImportLoading ? <RefreshCw size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                    <span>{bulkImportLoading ? "पार्टियां सेव हो रही हैं..." : `🚀 सभी ${bulkPartiesList.length} पार्टियां सॉफ्टवेयर में सेव करें`}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 📤 DEDICATED STATEMENT SHARE MODAL */}
        {showShareModal && statementParty && (
          <div
            onClick={(e) => { if (e.target === e.currentTarget) setShowShareModal(false); }}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex justify-center items-center z-[90] p-4 animate-in fade-in"
          >
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg p-6 space-y-4 max-h-[92vh] flex flex-col overflow-hidden">
              <div className="flex justify-between items-center border-b pb-3 shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold text-lg shadow-2xs">
                    📤
                  </div>
                  <div>
                    <h2 className="text-base font-black text-slate-900">
                      खाता विवरण शेयर करें (Share Statement)
                    </h2>
                    <p className="text-xs text-slate-500 font-bold">
                      {statementParty.name} • {displayedNet >= 0 ? `बकाया लेना: ₹${Math.abs(displayedNet).toLocaleString('en-IN')}` : `बकाया देना: ₹${Math.abs(displayedNet).toLocaleString('en-IN')}`}
                    </p>
                  </div>
                </div>
                <button
                  onClick={handleCloseShareModal}
                  className="text-slate-400 hover:text-slate-600 cursor-pointer p-1 rounded-xl hover:bg-slate-100"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="space-y-3.5 overflow-y-auto flex-1 pr-1">
                {/* 🟢 Live WhatsApp Engine Connection & Identity Banner */}
                <div className={`p-3 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
                  waStatus.isConnected ? 'bg-emerald-50/90 border-emerald-300' : 'bg-amber-50/90 border-amber-300'
                }`}>
                  <div className="flex items-center gap-2.5">
                    <span className={`w-3 h-3 rounded-full shrink-0 ${waStatus.isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'}`} />
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-black text-slate-900 text-xs">
                          {waStatus.isConnected ? `⚡ बैकग्राउंड ऑटो-सेंड सक्रिय (+${waStatus.userPhone || 'लिंक्ड'})` : '⚠️ बैकग्राउंड इंजन डिस्कनेक्ट है'}
                        </span>
                        {waStatus.isConnected && (
                          <span className="bg-emerald-200 text-emerald-900 text-[10px] font-black px-2 py-0.5 rounded-full">
                            बिना WhatsApp खोले जाएगा
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        {waStatus.isConnected
                          ? `💡 संदेश इसी नंबर से सीधे बैकग्राउंड में जाएगा। लैपटॉप/Chrome का कोई असर नहीं पड़ेगा (कोई Enter नहीं दबाना)।`
                          : '💡 QR कोड स्कैन करके लिंक करें ताकि बिना WhatsApp खोले 1-क्लिक में ऑटो-सेंड हो सके।'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleOpenWhatsAppModal}
                    className="shrink-0 px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-bold text-xs rounded-xl transition cursor-pointer shadow-2xs"
                    title="नया QR कोड स्कैन करें या नंबर बदलें"
                  >
                    {waStatus.isConnected ? '🔄 नंबर बदलें' : '📲 QR लिंक करें'}
                  </button>
                </div>

                {/* ⚙️ 2 BUTTONS: QUICK UPI & GPS PROFILE SYNC TOOL */}
                <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black text-indigo-950 flex items-center gap-1.5">
                      <span>⚙️ दुकान विवरण (यहाँ से डालें - प्रोफाइल में ऑटो-सेव होगा):</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowQuickSettings(!showQuickSettings)}
                      className="text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                    >
                      {showQuickSettings ? 'छुपाएं ▲' : '+ सेटिंग्स खोलें / बदलें ▼'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <div className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border flex items-center gap-1.5 ${
                      (statementData?.company?.upiId || selectedCompany?.upiId)
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : 'bg-rose-50 text-rose-700 border-rose-300'
                    }`}>
                      <span>💳 UPI ID:</span>
                      <strong className="font-mono">
                        {statementData?.company?.upiId || selectedCompany?.upiId || 'सेट नहीं है'}
                      </strong>
                    </div>

                    <div className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border flex items-center gap-1.5 ${
                      (statementData?.company?.mapLocationUrl || selectedCompany?.mapLocationUrl)
                        ? 'bg-blue-50 text-blue-800 border-blue-300'
                        : 'bg-amber-50 text-amber-800 border-amber-300'
                    }`}>
                      <span>📍 दुकान GPS:</span>
                      <strong>
                        {(statementData?.company?.mapLocationUrl || selectedCompany?.mapLocationUrl) ? 'सेट है' : 'सेट नहीं है'}
                      </strong>
                    </div>
                  </div>

                  {showQuickSettings && (
                    <div className="pt-2 border-t border-indigo-200 space-y-2.5 animate-in fade-in">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-bold text-indigo-950 mb-0.5">
                            💳 UPI ID (1-क्लिक पेमेंट लिंक हेतु)
                          </label>
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              placeholder="उदा. 9828228943@okbizaxis"
                              value={quickUpiInput}
                              onChange={(e) => setQuickUpiInput(e.target.value)}
                              className="w-full bg-white border border-indigo-300 rounded-xl px-2.5 py-1 text-xs outline-none focus:border-indigo-600 font-mono"
                            />
                            <button
                              type="button"
                              disabled={savingQuickSetting || !quickUpiInput.trim()}
                              onClick={() => handleSaveQuickCompanySetting('upiId', quickUpiInput)}
                              className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shrink-0 cursor-pointer disabled:opacity-50"
                            >
                              {savingQuickSetting ? '...' : 'सेव'}
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-indigo-950 mb-0.5">
                            📍 दुकान GPS मैप लिंक (Google Maps)
                          </label>
                          <div className="flex items-center gap-1">
                            <input
                              type="url"
                              placeholder="https://maps.app.goo.gl/..."
                              value={quickGpsInput}
                              onChange={(e) => setQuickGpsInput(e.target.value)}
                              className="w-full bg-white border border-indigo-300 rounded-xl px-2.5 py-1 text-xs outline-none focus:border-indigo-600 font-mono"
                            />
                            <button
                              type="button"
                              disabled={savingQuickSetting || !quickGpsInput.trim()}
                              onClick={() => handleSaveQuickCompanySetting('mapLocationUrl', quickGpsInput)}
                              className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shrink-0 cursor-pointer disabled:opacity-50"
                            >
                              {savingQuickSetting ? '...' : 'सेव'}
                            </button>
                          </div>
                        </div>
                      </div>
                      <p className="text-[10px] text-slate-500">
                        💡 यहाँ सेव करते ही दुकान की प्रोफाइल में हमेशा के लिए अपडेट हो जाएगा और WhatsApp संदेश में लिंक जुड़ जाएगा।
                      </p>
                    </div>
                  )}
                </div>

                {/* 1. Recipient Choice */}
                <div className="space-y-2">
                  <label className="text-xs font-black text-slate-700 uppercase tracking-wider block">
                    किसे भेजना है? (Recipient)
                  </label>
                  <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-2xl">
                    <button
                      type="button"
                      onClick={() => setShareRecipientType('party')}
                      className={`py-2 text-xs font-extrabold rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5 ${
                        shareRecipientType === 'party'
                          ? 'bg-white text-emerald-800 shadow-xs border border-emerald-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <span>👤 पार्टी का नंबर</span>
                      {resolveValidPartyPhone(statementParty, statementData?.party) && (
                        <span className="text-[10px] text-slate-400 font-mono">({resolveValidPartyPhone(statementParty, statementData?.party).slice(-10)})</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShareRecipientType('custom')}
                      className={`py-2 text-xs font-extrabold rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5 ${
                        shareRecipientType === 'custom'
                          ? 'bg-white text-indigo-800 shadow-xs border border-indigo-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <span>📱 अन्य कोई नंबर</span>
                    </button>
                  </div>

                  {shareRecipientType === 'custom' && (
                    <div className="animate-in fade-in pt-1">
                      <div className="flex items-center gap-2 border border-indigo-200 bg-indigo-50/40 rounded-xl px-3 py-2">
                        <span className="text-xs font-bold text-indigo-700">+91</span>
                        <input
                          type="tel"
                          maxLength="10"
                          placeholder="10 अंकों का मोबाइल नंबर दर्ज करें"
                          value={shareCustomPhone}
                          onChange={(e) => setShareCustomPhone(e.target.value.replace(/[^0-9]/g, ''))}
                          className="bg-transparent text-xs font-bold text-slate-900 outline-none w-full"
                          autoFocus
                        />
                      </div>
                      <p className="text-[10px] text-slate-500 mt-1">
                        💡 मुनीम, एकाउंटेंट, पार्टनर या ड्राइवर किसी को भी यहाँ से सीधे भेज सकते हैं।
                      </p>
                    </div>
                  )}

                  {shareRecipientType === 'party' && !resolveValidPartyPhone(statementParty, statementData?.party) && (
                    <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 font-medium flex items-center justify-between gap-2 animate-in fade-in">
                      <span>⚠️ इस पार्टी का कोई मोबाइल नंबर दर्ज नहीं है।</span>
                      <button
                        type="button"
                        onClick={() => {
                          setShowShareModal(false);
                          handleOpenEdit(statementParty);
                        }}
                        className="text-indigo-600 font-bold hover:underline shrink-0 text-xs cursor-pointer"
                      >
                        + नंबर जोड़ें
                      </button>
                    </div>
                  )}
                </div>

                {/* 2. Format Selection */}
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-slate-700 uppercase tracking-wider block">
                    विवरण प्रकार (Statement Format)
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-slate-100 p-1.5 rounded-2xl">
                    <button
                      type="button"
                      onClick={() => {
                        setShareFormat('detailed');
                        setShareCustomText(generateStatementShareText('detailed', statementParty, filteredStatementTransactions, statementShareOptions));
                      }}
                      className={`py-2 px-2 text-xs font-extrabold rounded-xl transition cursor-pointer text-center ${
                        shareFormat === 'detailed'
                          ? 'bg-white text-indigo-800 shadow-xs border border-indigo-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      📋 विस्तृत (बिल + लिंक)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShareFormat('summary');
                        setShareCustomText(generateStatementShareText('summary', statementParty, filteredStatementTransactions, statementShareOptions));
                      }}
                      className={`py-2 px-2 text-xs font-extrabold rounded-xl transition cursor-pointer text-center ${
                        shareFormat === 'summary'
                          ? 'bg-white text-indigo-800 shadow-xs border border-indigo-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      📊 केवल सारांश (कुल बकाया)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShareFormat('pdf_attach');
                        setShareCustomText(generateStatementShareText('pdf_attach', statementParty, filteredStatementTransactions, statementShareOptions));
                      }}
                      className={`py-2 px-2 text-xs font-extrabold rounded-xl transition cursor-pointer text-center ${
                        shareFormat === 'pdf_attach'
                          ? 'bg-white text-indigo-800 shadow-xs border border-indigo-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      📎 सीधे PDF अटैच संदेश
                    </button>
                  </div>
                </div>

                {/* Sticky Preference Mode + Direct A4 PDF Card inside Share Modal */}
                <div className="p-3 bg-indigo-50/90 border border-indigo-200 rounded-2xl space-y-2.5 shadow-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="text-xs">
                      <span className="font-black text-indigo-950 flex items-center gap-1">⚡ भेजने का डिफ़ॉल्ट तरीका (Send Mode)</span>
                      <span className="text-[10px] text-indigo-700 font-bold block">एक बार चुनें — जब तक बदलेंगे नहीं, हर बार यही चलेगा!</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadOrPrintA4Statement(statementParty, statementData, filteredStatementTransactions, selectedCompany)}
                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-[11px] rounded-xl shadow-xs flex items-center gap-1.5 shrink-0 transition active:scale-95 cursor-pointer self-start sm:self-auto"
                      title="A4 साइज में आधिकारिक खाता विवरण डाउनलोड / प्रिंट करें"
                    >
                      <Download size={13} />
                      <span>📥 A4 डाउनलोड / प्रिंट</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2 bg-white/80 p-1 rounded-xl border border-indigo-200">
                    <button
                      type="button"
                      onClick={() => {
                        updateWaShareMode('text');
                        if (shareFormat === 'pdf_attach') {
                          setShareFormat('detailed');
                          setShareCustomText(generateStatementShareText('detailed', statementParty, filteredStatementTransactions, statementShareOptions));
                        }
                      }}
                      className={`py-2 px-2.5 rounded-lg text-xs font-black transition cursor-pointer flex items-center justify-center gap-1.5 ${
                        waShareMode === 'text'
                          ? 'bg-slate-900 text-white shadow-sm'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-indigo-50'
                      }`}
                    >
                      <span>📝 केवल टेक्स्ट संदेश</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateWaShareMode('pdf');
                        setShareFormat('pdf_attach');
                        setShareCustomText(generateStatementShareText('pdf_attach', statementParty, filteredStatementTransactions, statementShareOptions));
                      }}
                      className={`py-2 px-2.5 rounded-lg text-xs font-black transition cursor-pointer flex items-center justify-center gap-1.5 ${
                        waShareMode === 'pdf'
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-emerald-50'
                      }`}
                    >
                      <span>📄 A4 PDF पेज + संदेश</span>
                    </button>
                  </div>
                </div>

                {/* Tick / Untick Options for Statement Share */}
                <div className="space-y-1.5 bg-slate-50 p-2.5 rounded-2xl border border-slate-200">
                  <span className="text-[11px] font-black text-slate-700 block">
                    ⚙️ संदेश में क्या-क्या शामिल करें? (Tick / Untick):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {statementData?.company?.mapLocationUrl && (
                      <button
                        type="button"
                        onClick={() => toggleStatementShareOption('includeGps')}
                        className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                          statementShareOptions.includeGps
                            ? 'bg-blue-50 text-blue-800 border-blue-300 shadow-2xs'
                            : 'bg-white text-slate-400 border-slate-200 line-through'
                        }`}
                      >
                        <span>{statementShareOptions.includeGps ? '☑️' : '⬜'} 📍 GPS मैप लिंक</span>
                      </button>
                    )}

                    {statementData?.company?.upiId && (
                      <button
                        type="button"
                        onClick={() => toggleStatementShareOption('includeUpi')}
                        className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                          statementShareOptions.includeUpi
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300 shadow-2xs'
                            : 'bg-white text-slate-400 border-slate-200 line-through'
                        }`}
                      >
                        <span>{statementShareOptions.includeUpi ? '☑️' : '⬜'} 💳 UPI पेमेंट लिंक</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleStatementShareOption('includeBills')}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                        statementShareOptions.includeBills
                          ? 'bg-indigo-50 text-indigo-800 border-indigo-300 shadow-2xs'
                          : 'bg-white text-slate-400 border-slate-200 line-through'
                      }`}
                    >
                      <span>{statementShareOptions.includeBills ? '☑️' : '⬜'} 📜 बिल विवरण</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleStatementShareOption('includeOnlineLink')}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                        statementShareOptions.includeOnlineLink
                          ? 'bg-purple-50 text-purple-800 border-purple-300 shadow-2xs'
                          : 'bg-white text-slate-400 border-slate-200 line-through'
                      }`}
                    >
                      <span>{statementShareOptions.includeOnlineLink ? '☑️' : '⬜'} 🌐 लेजर व A4 PDF लिंक</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleStatementShareOption('includeAddress')}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                        statementShareOptions.includeAddress
                          ? 'bg-slate-800 text-white border-slate-700 shadow-2xs'
                          : 'bg-white text-slate-400 border-slate-200 line-through'
                      }`}
                    >
                      <span>{statementShareOptions.includeAddress ? '☑️' : '⬜'} 🏠 दुकान पता</span>
                    </button>

                    {statementData?.company?.callingContactNumber && (
                      <button
                        type="button"
                        onClick={() => toggleStatementShareOption('includeCallingPhone')}
                        className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                          statementShareOptions.includeCallingPhone
                            ? 'bg-amber-50 text-amber-900 border-amber-300 shadow-2xs'
                            : 'bg-white text-slate-400 border-slate-200 line-through'
                        }`}
                      >
                        <span>{statementShareOptions.includeCallingPhone ? '☑️' : '⬜'} 📞 कॉल नंबर</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleStatementShareOption('includeOverdueWarning')}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                        statementShareOptions.includeOverdueWarning
                          ? 'bg-rose-50 text-rose-800 border-rose-300 shadow-2xs'
                          : 'bg-white text-slate-400 border-slate-200 line-through'
                      }`}
                    >
                      <span>{statementShareOptions.includeOverdueWarning ? '☑️' : '⬜'} ⚠️ बकाया चेतावनी</span>
                    </button>
                  </div>
                </div>

                {/* 3. Live Editable Message Preview */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                    <span>📝 संदेश विवरण (भेजने से पहले एडिट कर सकते हैं):</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShareCustomText(generateStatementShareText(shareFormat, statementParty, filteredStatementTransactions, statementShareOptions))}
                        className="text-indigo-600 hover:text-indigo-800 cursor-pointer font-bold text-[10px] hover:underline"
                        title="मूल स्वतः-जनरेटेड रूप में रीसेट करें"
                      >
                        🔄 रीसेट
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExecuteShare('copy')}
                        className="text-indigo-600 hover:text-indigo-800 cursor-pointer flex items-center gap-1 font-bold"
                      >
                        {copiedShareText ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                        <span>{copiedShareText ? 'कॉपी हो गया!' : 'टेक्स्ट कॉपी करें'}</span>
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={6}
                    value={shareCustomText}
                    onChange={(e) => setShareCustomText(e.target.value)}
                    className="w-full p-3 bg-slate-900 text-slate-100 rounded-2xl text-[11px] font-mono leading-relaxed max-h-48 overflow-y-auto border border-slate-800 outline-none focus:ring-2 focus:ring-emerald-500 resize-none select-all"
                    placeholder="WhatsApp संदेश..."
                  />
                </div>

                {/* WhatsApp Connection Status Indicator */}
                <div className={`p-3 rounded-2xl border text-xs flex items-center justify-between gap-2 ${
                  waStatus.isConnected ? 'bg-emerald-50/70 border-emerald-200' : 'bg-slate-50 border-slate-200'
                }`}>
                  <div className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${waStatus.isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'}`} />
                    <div>
                      <span className="font-extrabold text-slate-800">
                        {waStatus.isConnected ? `ऑटोमैटिक WhatsApp लिंक्ड है (${waStatus.userPhone || 'सक्रिय'})` : 'ऑटोमैटिक WhatsApp लिंक्ड नहीं है'}
                      </span>
                      <p className="text-[10px] text-slate-500 mt-0.5">
                        {waStatus.isConnected ? 'मैसेज सीधे बैकग्राउंड में चला जाएगा' : 'QR कोड स्कैन करके बैकग्राउंड सेंडिंग चालू कर सकते हैं'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleOpenWhatsAppModal}
                    className="shrink-0 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] rounded-xl transition cursor-pointer shadow-xs"
                  >
                    {waStatus.isConnected ? 'कनेक्शन बदलें' : '📲 QR स्कैन करें'}
                  </button>
                </div>

                {directWaSuccessMsg && (
                  <div className="p-3 bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-bold rounded-2xl animate-in fade-in flex items-center gap-2">
                    <CheckCircle2 size={16} className="text-emerald-700 shrink-0" />
                    <span>{directWaSuccessMsg}</span>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleExecuteShare('copy')}
                    className="px-3 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-xl transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
                    title="पूरा स्टेटमेंट टेक्स्ट कॉपी करें"
                  >
                    {copiedShareText ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                    <span>{copiedShareText ? 'कॉपी हुआ!' : 'कॉपी करें'}</span>
                  </button>

                  {typeof navigator !== 'undefined' && navigator.share && (
                    <button
                      type="button"
                      onClick={() => handleExecuteShare('native')}
                      className="px-3 py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs rounded-xl transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
                      title="फोन के अन्य ऐप्स पर शेयर करें"
                    >
                      <Share2 size={14} />
                      <span>अन्य ऐप</span>
                    </button>
                  )}
                </div>

                {/* 1. PRIMARY HERO BUTTON: Respects saved waShareMode ('pdf' vs 'text')! */}
                {waStatus.isConnected ? (
                  <button
                    type="button"
                    onClick={() => waShareMode === 'pdf' ? handleShareStatementA4Pdf('whatsapp') : handleSendDirectWhatsApp()}
                    disabled={directWaSending || pdfSharing}
                    className="flex-1 py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs sm:text-sm rounded-xl transition cursor-pointer flex items-center justify-center gap-2 shadow-lg active:scale-95 disabled:opacity-60"
                    title="सीधे सर्वर से 1-क्लिक में चुने गए मोड (A4 PDF / टेक्स्ट) में भेजें"
                  >
                    <MessageSquare size={16} />
                    <span>
                      {(directWaSending || pdfSharing)
                        ? 'भेजा जा रहा है...'
                        : waShareMode === 'pdf'
                        ? `📄⚡ 1-क्लिक A4 PDF भेजें (+${waStatus.userPhone || 'सक्रिय'})`
                        : `📝⚡ 1-क्लिक टेक्स्ट भेजें (+${waStatus.userPhone || 'सक्रिय'})`}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => waShareMode === 'pdf' ? handleShareStatementA4Pdf('auto') : handleExecuteShare('whatsapp')}
                    disabled={pdfSharing}
                    className="flex-1 py-3 px-4 bg-[#25D366] hover:bg-green-600 text-white font-black text-xs sm:text-sm rounded-xl transition cursor-pointer flex items-center justify-center gap-2 shadow-lg active:scale-95 disabled:opacity-60"
                    title="WhatsApp / अन्य ऐप पर भेजें"
                  >
                    <MessageSquare size={16} />
                    <span>
                      {pdfSharing
                        ? 'PDF तैयार हो रहा...'
                        : waShareMode === 'pdf'
                        ? '📄 A4 PDF शेयर करें'
                        : '🟢 WhatsApp पर खोलें (टेक्स्ट)'}
                    </span>
                  </button>
                )}

                {/* 2. QUICK ALTERNATE FORMAT BUTTON (Opposite of saved mode) */}
                <button
                  type="button"
                  disabled={directWaSending || pdfSharing}
                  onClick={() => {
                    if (waShareMode === 'pdf') {
                      waStatus.isConnected ? handleSendDirectWhatsApp() : handleExecuteShare('whatsapp');
                    } else {
                      handleShareStatementA4Pdf('auto');
                    }
                  }}
                  className="py-2.5 px-3 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 font-extrabold text-xs rounded-xl transition cursor-pointer flex items-center justify-center gap-1 border border-indigo-200 disabled:opacity-60"
                  title={waShareMode === 'pdf' ? 'केवल टेक्स्ट भेजें' : 'सीधे A4 Statement PDF भेजें'}
                >
                  <span>{waShareMode === 'pdf' ? '📝 टेक्स्ट' : '📄 A4 PDF'}</span>
                </button>

                {/* 3. CHROME / QR SCAN BUTTON */}
                {waStatus.isConnected ? (
                  <button
                    type="button"
                    onClick={() => handleExecuteShare('whatsapp', true)}
                    className="py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5 border border-slate-300"
                    title="यदि आप अपने Chrome ब्राउज़र के WhatsApp Web से भेजना चाहें"
                  >
                    <span>🌐 Chrome</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleOpenWhatsAppModal}
                    className="py-2.5 px-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold text-xs rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5 border border-emerald-200"
                    title="बिना WhatsApp खोले 1-क्लिक सेंड चालू करने हेतु QR स्कैन करें"
                  >
                    <span>📲 QR</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 📲 WHATSAPP BACKGROUND QR ENGINE MODAL */}
        {showWhatsAppQrModal && (
          <div className="fixed inset-0 z-[140] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
            <div className="bg-white rounded-3xl max-w-sm w-full p-5 space-y-4 shadow-2xl">
              <div className="flex justify-between items-center border-b border-slate-100 pb-2">
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-black">
                    <MessageSquare size={20} />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-sm text-[#0F172A]">ऑटोमैटिक WhatsApp इंजन</h3>
                    <p className="text-[10px] text-slate-500 font-bold">QR स्कैन करके बैकग्राउंड सेंडिंग चालू करें</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowWhatsAppQrModal(false)}
                  className="text-slate-400 hover:text-slate-600 cursor-pointer p-1 rounded-lg hover:bg-slate-100"
                >
                  <X size={18} />
                </button>
              </div>

              {waStatus.isConnected ? (
                <div className="text-center py-3 space-y-3">
                  {waJustConnectedMsg && (
                    <div className="p-2.5 bg-emerald-100 border border-emerald-300 text-emerald-900 rounded-xl text-xs font-black">
                      {waJustConnectedMsg}
                    </div>
                  )}
                  <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto shadow-inner">
                    <CheckCircle2 size={36} />
                  </div>
                  <div>
                    <h4 className="font-extrabold text-emerald-800 text-base">WhatsApp सफलतापूर्वक कनेक्टेड है!</h4>
                    <p className="text-xs text-slate-600 mt-0.5">
                      लिंक मोबाइल: <span className="font-bold text-slate-900">{waStatus.userPhone}</span>
                    </p>
                  </div>

                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 text-[11px] text-emerald-900 text-left leading-relaxed">
                    🚀 <b>बैकग्राउंड सेंडिंग एक्टिव है!</b><br />
                    अब जब भी आप पार्टी का हिसाब शेयर करेंगे, मैसेज सीधे ग्राहक के नंबर पर बैकग्राउंड में चला जाएगा। आपको बार-बार WhatsApp ऐप खोलकर Enter नहीं दबाना पड़ेगा।
                  </div>

                  <button
                    type="button"
                    onClick={handleDisconnectWhatsApp}
                    disabled={loadingWaAction}
                    className="w-full py-2.5 rounded-2xl border border-rose-300 text-rose-600 hover:bg-rose-50 text-xs font-bold transition cursor-pointer"
                  >
                    {loadingWaAction ? "डिस्कनेक्ट हो रहा है..." : "डिस्कनेक्ट करें (Disconnect)"}
                  </button>
                </div>
              ) : (
                <div className="text-center space-y-3">
                  {waStatus.qrDataUrl ? (
                    <div>
                      <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-2xl inline-block shadow-inner mb-2">
                        <img
                          src={waStatus.qrDataUrl}
                          alt="WhatsApp QR Code"
                          className="w-52 h-52 mx-auto rounded-xl object-contain"
                        />
                      </div>
                      <div className="text-left bg-slate-50 p-3 rounded-2xl border border-slate-100 text-[11px] text-slate-700 space-y-1">
                        <p className="font-extrabold text-slate-900">📲 कैसे कनेक्ट करें:</p>
                        <p>1. फोन में अपना <b>WhatsApp</b> खोलें</p>
                        <p>2. ऊपर 3 डॉट्स (⋮) या Settings ➔ <b>Linked Devices</b> दबाएं</p>
                        <p>3. <b>Link a Device</b> दबाकर कैमरे को सीधे इस QR कोड पर रखें</p>
                        <p className="text-amber-800 bg-amber-50 p-1.5 rounded-lg border border-amber-200 font-bold mt-1">
                          💡 यदि फोन में "Try again" दिखे, तो नीचे <b>"🔄 नया QR कोड बनाएं"</b> दबाएं और तुरंत फ्रेश कोड स्कैन करें।
                        </p>
                      </div>
                      <div className="flex items-center justify-center gap-1.5 text-[11px] text-emerald-600 font-bold mt-2">
                        <span className="w-2 h-2 bg-emerald-500 rounded-full animate-ping" />
                        {waStatus.status === 'INITIALIZING' ? '⏳ लॉगिन हो रहा है... फ़ोन चालू रखें' : 'स्कैन होने की प्रतीक्षा कर रहा है...'}
                      </div>
                    </div>
                  ) : waStatus.status === 'PAIRING' ? (
                    <div className="py-8 px-4 space-y-2.5 bg-emerald-50 border border-emerald-200 rounded-2xl">
                      <div className="w-10 h-10 border-3 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto" />
                      <p className="text-xs font-extrabold text-emerald-900">✅ QR स्कैन हो गया! लॉगिन लिंक हो रहा है...</p>
                      <p className="text-[11px] text-emerald-700">कृपया 5-10 सेकंड प्रतीक्षा करें और फोन का WhatsApp खुला रखें।</p>
                    </div>
                  ) : waStatus.status === 'FAILED' || waStatus.error ? (
                    <div className="py-5 px-3 space-y-2.5 bg-amber-50 border border-amber-200 rounded-2xl">
                      <p className="text-xs font-extrabold text-amber-900">⚠️ {waStatus.error || 'QR कोड बनने में समस्या आई'}</p>
                      <p className="text-[11px] text-amber-800">
                        आप नीचे "🔄 नया QR कोड बनाएं" दबा सकते हैं या सीधे "WhatsApp में भेजें" बटन का उपयोग कर सकते हैं।
                      </p>
                    </div>
                  ) : (
                    <div className="py-8 space-y-2">
                      <div className="w-10 h-10 border-3 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto" />
                      <p className="text-xs font-bold text-slate-700">QR कोड लोड हो रहा है...</p>
                      <p className="text-[11px] text-slate-400">कृपया 4-5 सेकंड प्रतीक्षा करें</p>
                    </div>
                  )}

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleStartWhatsAppSession(true)}
                      disabled={loadingWaAction}
                      className="flex-1 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer"
                    >
                      {loadingWaAction ? "नया कोड बन रहा है..." : "🔄 नया QR कोड बनाएं"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowWhatsAppQrModal(false)}
                      className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold transition cursor-pointer"
                    >
                      बंद करें
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 🔔 QUICK SHARE TOAST NOTIFICATION */}
        {quickShareToast && (
          <div className="fixed bottom-6 right-6 z-[220] pointer-events-none max-w-md bg-slate-900 text-white px-4 py-3 rounded-2xl shadow-2xl text-xs font-bold flex items-center gap-2 border border-slate-700 animate-in fade-in slide-in-from-bottom-2">
            <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
            <span>{quickShareToast}</span>
          </div>
        )}

        {/* 📱 WHATSAPP SHARE & EDIT MESSAGE MODAL */}
        {showQuickSharePhoneModal && quickShareParty && (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setShowQuickSharePhoneModal(false);
                setQuickShareParty(null);
              }
            }}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex justify-center items-center z-[110] p-4 animate-in fade-in"
          >
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg p-5 border border-slate-200 space-y-3.5 max-h-[92vh] flex flex-col overflow-hidden">
              <div className="flex justify-between items-center border-b pb-2 shrink-0">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">
                    <MessageSquare size={17} />
                  </div>
                  <div>
                    <h3 className="font-black text-slate-900 text-sm">
                      WhatsApp शेयर व संदेश समीक्षा
                    </h3>
                    <p className="text-[11px] font-bold text-slate-500">
                      {quickShareParty.name}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setShowQuickSharePhoneModal(false);
                    setQuickShareParty(null);
                  }}
                  className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer rounded-lg hover:bg-slate-100"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="flex items-center justify-between bg-emerald-50 px-3.5 py-2.5 rounded-2xl border border-emerald-200 text-xs shrink-0">
                <span className="text-[11px] font-bold text-emerald-950">कुल हिसाब बकाया:</span>
                <span className="text-sm font-black text-emerald-800">
                  {Number(quickShareParty.balance || quickShareParty.currentBalance || 0) > 0
                    ? `₹${Number(quickShareParty.balance || quickShareParty.currentBalance || 0).toLocaleString('en-IN')} (लेने हैं)`
                    : Number(quickShareParty.balance || quickShareParty.currentBalance || 0) < 0
                    ? `₹${Math.abs(Number(quickShareParty.balance || quickShareParty.currentBalance || 0)).toLocaleString('en-IN')} (देने हैं)`
                    : '₹0.00 (हिसाब चुकता)'}
                </span>
              </div>

              <div className="shrink-0">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  WhatsApp मोबाइल नंबर (जिस पर मैसेज भेजना है):
                </label>
                <div className="flex items-center gap-1.5 border border-slate-300 rounded-xl px-3 py-2 bg-white focus-within:ring-2 focus-within:ring-emerald-500">
                  <span className="text-xs font-bold text-slate-500">+91</span>
                  <input
                    type="tel"
                    maxLength={10}
                    placeholder="10-अंकीय मोबाइल नंबर"
                    value={quickSharePhone}
                    onChange={(e) => setQuickSharePhone(e.target.value.replace(/[^0-9]/g, ''))}
                    className="w-full text-sm font-mono font-bold text-slate-800 focus:outline-none"
                  />
                </div>
              </div>

              {/* Tick / Untick Options for Quick Share */}
              <div className="space-y-1 bg-slate-50 p-2.5 rounded-2xl border border-slate-200 shrink-0">
                <span className="text-[11px] font-black text-slate-700 block">
                  ⚙️ संदेश में क्या-क्या शामिल करें? (Tick / Untick):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {quickShareParty?.statementData?.company?.mapLocationUrl && (
                    <button
                      type="button"
                      onClick={() => toggleQuickShareOption('includeGps')}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                        quickShareOptions.includeGps
                          ? 'bg-blue-50 text-blue-800 border-blue-300 shadow-2xs'
                          : 'bg-white text-slate-400 border-slate-200 line-through'
                      }`}
                    >
                      <span>{quickShareOptions.includeGps ? '☑️' : '⬜'} 📍 GPS मैप लिंक</span>
                    </button>
                  )}

                  {quickShareParty?.statementData?.company?.upiId && (
                    <button
                      type="button"
                      onClick={() => toggleQuickShareOption('includeUpi')}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                        quickShareOptions.includeUpi
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300 shadow-2xs'
                          : 'bg-white text-slate-400 border-slate-200 line-through'
                      }`}
                    >
                      <span>{quickShareOptions.includeUpi ? '☑️' : '⬜'} 💳 UPI पेमेंट लिंक</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleQuickShareOption('includeBills')}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                      quickShareOptions.includeBills
                        ? 'bg-indigo-50 text-indigo-800 border-indigo-300 shadow-2xs'
                        : 'bg-white text-slate-400 border-slate-200 line-through'
                    }`}
                  >
                    <span>{quickShareOptions.includeBills ? '☑️' : '⬜'} 📜 बिल विवरण</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleQuickShareOption('includeOnlineLink')}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                      quickShareOptions.includeOnlineLink
                        ? 'bg-purple-50 text-purple-800 border-purple-300 shadow-2xs'
                        : 'bg-white text-slate-400 border-slate-200 line-through'
                    }`}
                  >
                    <span>{quickShareOptions.includeOnlineLink ? '☑️' : '⬜'} 🌐 लेजर लिंक</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleQuickShareOption('includeAddress')}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                      quickShareOptions.includeAddress
                        ? 'bg-slate-800 text-white border-slate-700 shadow-2xs'
                        : 'bg-white text-slate-400 border-slate-200 line-through'
                    }`}
                  >
                    <span>{quickShareOptions.includeAddress ? '☑️' : '⬜'} 🏠 दुकान पता</span>
                  </button>

                  {quickShareParty?.statementData?.company?.callingContactNumber && (
                    <button
                      type="button"
                      onClick={() => toggleQuickShareOption('includeCallingPhone')}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                        quickShareOptions.includeCallingPhone
                          ? 'bg-amber-50 text-amber-900 border-amber-300 shadow-2xs'
                          : 'bg-white text-slate-400 border-slate-200 line-through'
                      }`}
                    >
                      <span>{quickShareOptions.includeCallingPhone ? '☑️' : '⬜'} 📞 कॉल नंबर</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleQuickShareOption('includeOverdueWarning')}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                      quickShareOptions.includeOverdueWarning
                        ? 'bg-rose-50 text-rose-800 border-rose-300 shadow-2xs'
                        : 'bg-white text-slate-400 border-slate-200 line-through'
                    }`}
                  >
                    <span>{quickShareOptions.includeOverdueWarning ? '☑️' : '⬜'} ⚠️ बकाया चेतावनी</span>
                  </button>
                </div>
              </div>

              {/* Editable Textarea */}
              <div className="flex-1 flex flex-col min-h-0 space-y-1">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                  <span>📝 संदेश विवरण (भेजने से पहले एडिट कर सकते हैं):</span>
                  <button
                    type="button"
                    onClick={() => {
                      const text = generatePartyDetailedWhatsAppText(quickShareParty, quickShareParty?.statementData, quickShareOptions);
                      setQuickShareMessageText(text);
                    }}
                    className="text-indigo-600 hover:text-indigo-800 text-[10px] cursor-pointer font-bold hover:underline"
                    title="मूल संदेश में रीसेट करें"
                  >
                    🔄 मूल रीसेट
                  </button>
                </div>
                <textarea
                  rows={6}
                  value={quickShareMessageText}
                  onChange={(e) => setQuickShareMessageText(e.target.value)}
                  className="w-full p-2.5 bg-slate-900 text-slate-100 rounded-2xl text-[11px] font-mono leading-relaxed max-h-48 overflow-y-auto border border-slate-800 outline-none focus:ring-2 focus:ring-emerald-500 resize-none flex-1 select-all"
                  placeholder="WhatsApp संदेश..."
                />
              </div>

              {/* Saved Send Mode Selector (Text vs A4 PDF Page) */}
              <div className="p-2.5 bg-indigo-50/90 border border-indigo-200 rounded-2xl space-y-2 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black text-indigo-950">
                    ⚡ क्या भेजना है? <span className="font-bold text-indigo-700">(एक बार चुनें — यही डिफ़ॉल्ट रहेगा)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => downloadOrPrintA4Statement(quickShareParty, quickShareParty?.statementData, quickShareParty?.statementData?.transactions || [], selectedCompany)}
                    className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-black rounded-lg flex items-center gap-1 cursor-pointer shrink-0 shadow-xs"
                    title="A4 साइज में स्टेटमेंट डाउनलोड / प्रिंट करें"
                  >
                    <Download size={11} />
                    <span>📥 A4 डाउनलोड</span>
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5 bg-white p-1 rounded-xl border border-indigo-200">
                  <button
                    type="button"
                    onClick={() => updateWaShareMode('text')}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-black transition cursor-pointer ${
                      waShareMode === 'text'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    📝 केवल टेक्स्ट संदेश
                  </button>
                  <button
                    type="button"
                    onClick={() => updateWaShareMode('pdf')}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-black transition cursor-pointer ${
                      waShareMode === 'pdf'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-emerald-50'
                    }`}
                  >
                    📄 A4 PDF पेज + संदेश
                  </button>
                </div>
              </div>

              {/* Status info */}
              <div className="text-[10px] text-slate-500 flex flex-wrap items-center justify-between gap-1 px-1 shrink-0">
                <span>
                  {waStatus.isConnected
                    ? (waStatus.isDedicated
                        ? `🟢 वसूली WhatsApp कनेक्टेड (+91 ${waStatus.userPhone})`
                        : `🔄 बिलिंग WhatsApp बैकअप सक्रिय (+91 ${waStatus.userPhone})`)
                    : '⚪ WhatsApp QR लिंक नहीं है (सीधे WhatsApp से भेजा जाएगा)'}
                </span>
                <a
                  href="/company"
                  className="text-emerald-700 font-bold hover:underline cursor-pointer"
                  title="सभी 3 WhatsApp नंबर बिज़नेस प्रोफाइल से प्रबंधित करें"
                >
                  ⚙️ बिज़नेस प्रोफाइल से नंबर बदलें
                </a>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(quickShareMessageText);
                    setQuickShareToast("📋 हिसाब टेक्स्ट कॉपी हो गया!");
                    setTimeout(() => setQuickShareToast(''), 3000);
                  }}
                  className="px-2.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl flex items-center gap-1 cursor-pointer"
                  title="टेक्स्ट कॉपी करें"
                >
                  <Copy size={13} />
                  <span>कॉपी</span>
                </button>

                {waStatus.isConnected ? (
                  <>
                    <button
                      type="button"
                      disabled={pdfSharing || !quickSharePhone || quickSharePhone.length < 10}
                      onClick={async () => {
                        if (waShareMode === 'pdf') {
                          await handleQuickShareA4Pdf('auto');
                          return;
                        }
                        setQuickShareToast(`⚡ बैकग्राउंड WhatsApp से भेजा जा रहा है...`);
                        try {
                          const res = await api.post('/api/whatsapp/send-direct', {
                            toMobile: quickSharePhone,
                            messageText: quickShareMessageText,
                            channel: waStatus.activeConnectedChannel || 'recovery',
                            recipientName: quickShareParty?.name || 'ग्राहक',
                            messageType: 'recovery'
                          });
                          if (res?.data?.success) {
                            setShowQuickSharePhoneModal(false);
                            setQuickShareToast(`✅ WhatsApp (${quickSharePhone}) पर हिसाब बैकग्राउंड में भेज दिया गया!`);
                            setTimeout(() => setQuickShareToast(''), 4000);
                            setQuickShareParty(null);
                            return;
                          }
                        } catch (err) {
                          console.warn("Background WA error:", err);
                          const errData = err.response?.data;
                          if (errData?.isQrRequired) {
                            await fetchWhatsAppStatus();
                            handleOpenWhatsAppModal();
                            return;
                          }
                          const reasonMsg = errData?.message || err.message;
                          alert(`⚠️ WhatsApp संदेश नहीं जा सका!\n\nकारण: ${reasonMsg}\n\n💡 सलाह: यदि ग्राहक का WhatsApp नंबर बदल चुका है या बंद है, तो नंबर जांचें या नीचे 'Chrome में खोलें' दबाकर भेजें।`);
                          setQuickShareToast(`⚠️ सेंड विफल: ${reasonMsg}`);
                          setTimeout(() => setQuickShareToast(''), 6000);
                        }
                      }}
                      className="flex-1 py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-md disabled:opacity-50 active:scale-95 cursor-pointer"
                      title="बिना WhatsApp चैट खोले चुने गए मोड (A4 PDF / टेक्स्ट) में सीधे भेजें"
                    >
                      <Send size={14} />
                      <span>
                        {pdfSharing
                          ? 'PDF भेजा जा रहा...'
                          : waShareMode === 'pdf'
                          ? `📄⚡ 1-क्लिक A4 PDF भेजें (+${waStatus.userPhone})`
                          : `📝⚡ 1-क्लिक टेक्स्ट भेजें (+${waStatus.userPhone})`}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={pdfSharing || !quickSharePhone || quickSharePhone.length < 10}
                      onClick={async () => {
                        if (waShareMode === 'pdf') {
                          setQuickShareToast(`⚡ बैकग्राउंड WhatsApp से भेजा जा रहा है...`);
                          try {
                            const res = await api.post('/api/whatsapp/send-direct', {
                              toMobile: quickSharePhone,
                              messageText: quickShareMessageText,
                              channel: waStatus.activeConnectedChannel || 'recovery',
                              recipientName: quickShareParty?.name || 'ग्राहक',
                              messageType: 'recovery'
                            });
                            if (res?.data?.success) {
                              setShowQuickSharePhoneModal(false);
                              setQuickShareToast(`✅ WhatsApp (${quickSharePhone}) पर टेक्स्ट बैकग्राउंड में भेज दिया गया!`);
                              setTimeout(() => setQuickShareToast(''), 4000);
                              setQuickShareParty(null);
                              return;
                            }
                          } catch (err) {
                            alert(`⚠️ WhatsApp संदेश नहीं जा सका!\n\nकारण: ${err.response?.data?.message || err.message}`);
                            setQuickShareToast('');
                          }
                        } else {
                          await handleQuickShareA4Pdf('auto');
                        }
                      }}
                      className="py-2.5 px-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 font-extrabold text-xs rounded-xl border border-indigo-200 transition cursor-pointer disabled:opacity-50"
                      title={waShareMode === 'pdf' ? 'केवल टेक्स्ट संदेश भेजें' : 'सीधे A4 Statement PDF भेजें'}
                    >
                      <span>{waShareMode === 'pdf' ? '📝 टेक्स्ट' : '📄 PDF'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={!quickSharePhone || quickSharePhone.length < 10}
                      onClick={() => {
                        if (window.confirm("⚠️ ध्यान दें: Chrome ब्राउज़र में जो भी WhatsApp खुला होगा, उससे संदेश जाएगा। क्या आप Chrome में खोलना चाहते हैं?")) {
                          openWhatsAppDirectly(quickSharePhone, quickShareMessageText);
                          setShowQuickSharePhoneModal(false);
                          setQuickShareToast(`✅ WhatsApp (${quickSharePhone}) पर भेजा जा रहा है!`);
                          setTimeout(() => setQuickShareToast(''), 4000);
                          setQuickShareParty(null);
                        }
                      }}
                      className="py-2.5 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl border border-slate-300 transition cursor-pointer"
                      title="Chrome के WhatsApp Web से भेजने का वैकल्पिक तरीका"
                    >
                      <span>🌐 Chrome</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={pdfSharing}
                      onClick={async () => {
                        if (waShareMode === 'pdf') {
                          await handleQuickShareA4Pdf('auto');
                          return;
                        }
                        const cleanP = String(quickSharePhone || '').replace(/\D/g, '');
                        if (cleanP.length >= 10) {
                          const isConn = await fetchWhatsAppStatus();
                          if (isConn) {
                            setQuickShareToast(`⚡ बैकग्राउंड WhatsApp से भेजा जा रहा है...`);
                            try {
                              const res = await api.post('/api/whatsapp/send-direct', {
                                toMobile: cleanP,
                                messageText: quickShareMessageText,
                                channel: waStatus.activeConnectedChannel || 'recovery',
                                recipientName: quickShareParty?.name || 'ग्राहक',
                                messageType: 'recovery'
                              });
                              if (res?.data?.success) {
                                setShowQuickSharePhoneModal(false);
                                setQuickShareToast(`✅ WhatsApp (${cleanP.slice(-10)}) पर हिसाब बैकग्राउंड में भेज दिया गया!`);
                                setTimeout(() => setQuickShareToast(''), 4000);
                                setQuickShareParty(null);
                                return;
                              }
                            } catch (err) {
                              if (!err.response?.data?.isQrRequired) {
                                alert(`⚠️ WhatsApp संदेश नहीं जा सका!\n\nकारण: ${err.response?.data?.message || err.message}`);
                                return;
                              }
                            }
                          }
                        }
                        openWhatsAppDirectly(quickSharePhone, quickShareMessageText);
                        setShowQuickSharePhoneModal(false);
                        setQuickShareToast(`✅ WhatsApp (${quickSharePhone || 'App/Web'}) पर भेजा जा रहा है!`);
                        setTimeout(() => setQuickShareToast(''), 4000);
                        setQuickShareParty(null);
                      }}
                      className="flex-1 py-2.5 px-3 bg-[#25D366] hover:bg-green-600 text-white font-black text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-md active:scale-95 cursor-pointer disabled:opacity-50"
                      title="सीधे WhatsApp / शेयर करें"
                    >
                      <Send size={14} />
                      <span>{pdfSharing ? 'PDF तैयार हो रहा...' : waShareMode === 'pdf' ? '📄 A4 PDF भेजें' : '🟢 WhatsApp पर भेजें'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={pdfSharing}
                      onClick={() => {
                        if (waShareMode === 'pdf') {
                          openWhatsAppDirectly(quickSharePhone, quickShareMessageText);
                          setShowQuickSharePhoneModal(false);
                          setQuickShareParty(null);
                        } else {
                          handleQuickShareA4Pdf('auto');
                        }
                      }}
                      className="py-2.5 px-2.5 bg-indigo-50 border border-indigo-200 text-indigo-800 hover:bg-indigo-100 font-bold text-xs rounded-xl transition cursor-pointer disabled:opacity-50"
                      title={waShareMode === 'pdf' ? 'केवल टेक्स्ट संदेश भेजें' : 'A4 PDF डाउनलोड / शेयर करें'}
                    >
                      <span>{waShareMode === 'pdf' ? '📝 टेक्स्ट' : '📄 PDF'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowQuickSharePhoneModal(false);
                        handleOpenWhatsAppModal();
                      }}
                      className="py-2.5 px-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 font-bold text-xs rounded-xl transition cursor-pointer flex items-center gap-1"
                      title="ऑटोमैटिक बैकग्राउंड सेंडिंग चालू करने हेतु QR स्कैन करें"
                    >
                      <QrCode size={14} />
                      <span>QR</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 🤖 PARTY AI CALL & FOLLOW-UP REMINDER MODAL */}
        {showAiCallModal && aiCallParty && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in">
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden border border-indigo-200">
              <div className="p-4 bg-gradient-to-r from-indigo-600 to-purple-600 text-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Bot size={20} />
                  <div>
                    <h3 className="font-black text-sm">🤖 AI फॉलो-अप कॉल व रिमाइंडर</h3>
                    <p className="text-[11px] text-indigo-100">
                      {aiCallParty.name} • {aiCallParty.mobileNumber || aiCallParty.phone || 'मोबाइल नहीं'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    try { window.speechSynthesis?.cancel(); } catch (e) {}
                    setShowAiCallModal(false);
                  }}
                  className="text-white/80 hover:text-white cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="p-5 space-y-3.5 text-xs">
                <div className="p-3 bg-indigo-50 border border-indigo-100 rounded-2xl space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-indigo-900">🎙️ AI वॉइस स्क्रिप्ट:</span>
                    <button
                      type="button"
                      onClick={() => handleSpeakAiScript(aiCallScript)}
                      className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <Volume2 size={12} /> 🔊 सुनें
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={aiCallScript}
                    onChange={(e) => setAiCallScript(e.target.value)}
                    className="w-full p-2.5 bg-white border border-indigo-200 rounded-xl text-xs text-slate-800 font-medium outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">कॉल स्थिति:</label>
                    <select
                      value={aiCallStatusInput}
                      onChange={(e) => setAiCallStatusInput(e.target.value)}
                      className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold outline-none focus:border-indigo-500"
                    >
                      <option value="called">📞 बात हुई (Called)</option>
                      <option value="promised">🤝 वादा तारीख मिली</option>
                      <option value="did_not_pick">📵 फोन नहीं उठाया</option>
                      <option value="busy">⏳ व्यस्त / बाद में कॉल</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">⏰ अगली वादा तारीख:</label>
                    <input
                      type="date"
                      value={aiCallPromiseDate}
                      onChange={(e) => setAiCallPromiseDate(e.target.value)}
                      className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">📝 फॉलो-अप नोट्स:</label>
                  <input
                    type="text"
                    value={aiCallNotes}
                    onChange={(e) => setAiCallNotes(e.target.value)}
                    placeholder="ग्राहक का जवाब या टिप्पणी लिखें..."
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    disabled={savingAiCall}
                    onClick={handleTriggerPartyAiCall}
                    className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs rounded-xl shadow-md flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Bot size={14} />
                    <span>{savingAiCall ? 'सेव हो रहा है...' : '🤖 AI कॉल लॉग सेव करें'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAiCallModal(false);
                      handleDirectShareParty(aiCallParty);
                    }}
                    className="py-2.5 px-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-xs rounded-xl flex items-center gap-1 cursor-pointer"
                  >
                    <Share2 size={13} /> शेयर
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      <TradeContactTaggerModal
        isOpen={showTradeTaggerModal}
        onClose={() => setShowTradeTaggerModal(false)}
        onSaved={() => fetchParties()}
        existingParties={parties}
      />

      <AiCallCommandModal
        isOpen={showAiCallCommandModal}
        onClose={() => setShowAiCallCommandModal(false)}
      />

      <VyaparStampManagerModal
        isOpen={showVyaparStampModal}
        onClose={() => setShowVyaparStampModal(false)}
      />
    </>
  );
}

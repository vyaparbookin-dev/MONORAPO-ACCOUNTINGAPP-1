import React, { useState, useEffect } from "react";
import { Plus, Search, Download, Edit, Trash2, DollarSign, Calendar, Tag, PieChart, Users, Home, Building2, CheckCircle2, UserCheck, Sparkles } from "lucide-react";
import api from "../../services/api";
import { storageManager } from "../../services/storageManager";
import { deduplicateExpenses } from "../../utils/deduplicateExpenses";
import { isPersonalGharKharchExpense, toExpenseLocalDateKey, syncQueue } from "@repo/shared";
import WealthTrackerExportModal from "../../components/wealth_tracker/WealthTrackerExportModal";

export const isFamilyGharKharch = isPersonalGharKharchExpense;

const toLocalDateStr = (val = new Date()) => toExpenseLocalDateKey(val);

const ExpensesPage = () => {
  const [expenses, setExpenses] = useState(() => {
    try {
      const coId = localStorage.getItem("companyId") || localStorage.getItem("selectedCompany") || "default";
      return storageManager.getExpenses(coId);
    } catch (e) {}
    return [];
  });
  const [filteredExpenses, setFilteredExpenses] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [staffList, setStaffList] = useState([]);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [memberFilter, setMemberFilter] = useState("all");
  const [activeTypeTab, setActiveTypeTab] = useState("all"); // 'all', 'operating' (Business), 'drawings' (Ghar Kharch)
  const [period, setPeriod] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [showWealthTrackerModal, setShowWealthTrackerModal] = useState(false);
  
  const [editingId, setEditingId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState({
    title: "",
    amount: "",
    category: "other",
    expenseType: "operating", // 'operating' or 'drawings'
    transactionFlow: "given", // 'given' or 'received'
    notes: "",
    familyMember: "",
    staffId: "",
    description: "",
    paymentMethod: "cash",
    date: toLocalDateStr(),
  });

  const handlePeriodChange = (p) => {
    setPeriod(p);
    const now = new Date();
    if (p === "today") {
      const t = toLocalDateStr(now);
      setStartDate(t);
      setEndDate(t);
    } else if (p === "week") {
      const startOfWeek = new Date(now);
      const day = now.getDay();
      const diff = now.getDate() - day + (day === 0 ? -6 : 1);
      startOfWeek.setDate(diff);
      setStartDate(toLocalDateStr(startOfWeek));
      setEndDate(toLocalDateStr(now));
    } else if (p === "month") {
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      setStartDate(toLocalDateStr(startOfMonth));
      setEndDate(toLocalDateStr(now));
    } else if (p === "quarter") {
      const curQ = Math.floor(now.getMonth() / 3);
      const startOfQ = new Date(now.getFullYear(), curQ * 3, 1);
      setStartDate(toLocalDateStr(startOfQ));
      setEndDate(toLocalDateStr(now));
    } else if (p === "half_year") {
      const startMonth = now.getMonth() < 6 ? 0 : 6;
      const startOfHalf = new Date(now.getFullYear(), startMonth, 1);
      setStartDate(toLocalDateStr(startOfHalf));
      setEndDate(toLocalDateStr(now));
    } else if (p === "last_month") {
      const startOfLast = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const endOfLast = new Date(now.getFullYear(), now.getMonth(), 0);
      setStartDate(toLocalDateStr(startOfLast));
      setEndDate(toLocalDateStr(endOfLast));
    } else if (p === "year") {
      const startOfYear = new Date(now.getFullYear(), 0, 1);
      setStartDate(toLocalDateStr(startOfYear));
      setEndDate(toLocalDateStr(now));
    } else if (p === "all") {
      setStartDate("");
      setEndDate("");
    }
  };

  useEffect(() => {
    fetchExpenses();
    fetchStaff();
  }, []);

  const fetchStaff = async () => {
    try {
      const res = await api.get("/api/staff").catch(() => api.get("/staff"));
      const list = Array.isArray(res?.staff) ? res.staff : (Array.isArray(res?.data?.staff) ? res.data.staff : (Array.isArray(res?.data) ? res.data : []));
      setStaffList(list);
    } catch (err) {
      console.warn("Could not load staff list:", err);
    }
  };

  useEffect(() => {
    filterExpenses();
  }, [expenses, searchTerm, categoryFilter, memberFilter, activeTypeTab, period, startDate, endDate]);

  const fetchExpenses = async () => {
    const coId = localStorage.getItem("companyId") || "default";
    let cachedList = storageManager.getExpenses(coId) || [];
    if (cachedList.length === 0) {
      await storageManager.hydrateCompanyFromIdb(coId).catch(() => {});
      cachedList = storageManager.getExpenses(coId) || [];
    }
    if (cachedList.length > 0) {
      setExpenses(cachedList);
      setLoading(false);
    } else if (typeof navigator === "undefined" || navigator.onLine !== false) {
      setLoading(true);
    }

    try {
      let serverList = [];
      let isLiveServer = false;
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        const response = await api.get("/api/expenses?limit=all").catch(() => null);
        const extracted = response?.recentExpenses || response?.expenses || response?.data?.recentExpenses || response?.data?.expenses || (Array.isArray(response?.data) ? response.data : (Array.isArray(response) ? response : null));
        isLiveServer = Boolean(response && !response._isOfflineCached && Array.isArray(extracted));
        if (isLiveServer) {
          serverList = extracted;
        }
      }

      const combined = storageManager.mergeExpenses(coId, serverList, [], { isLiveServer });
      setExpenses(combined);
    } catch (err) {
      console.error("Failed to fetch expenses:", err);
    } finally {
      setLoading(false);
    }
  };

  const filterExpenses = () => {
    let filtered = Array.isArray(expenses) ? [...expenses] : [];
    
    // Filter by Tab (All, Business, Ghar Kharch)
    if (activeTypeTab === "operating") {
      filtered = filtered.filter(exp => !isFamilyGharKharch(exp));
    } else if (activeTypeTab === "drawings") {
      filtered = filtered.filter(exp => isFamilyGharKharch(exp));
    }

    // Filter by Date Range
    if (startDate && endDate) {
      filtered = filtered.filter(exp => {
        if (!exp.date) return true;
        const d = toLocalDateStr(exp.date);
        return d >= startDate && d <= endDate;
      });
    }

    if (searchTerm) {
      const q = String(searchTerm || '').toLowerCase();
      filtered = filtered.filter((exp) =>
        String(exp.title || '').toLowerCase().includes(q) ||
        String(exp.description || '').toLowerCase().includes(q) ||
        String(exp.familyMember || '').toLowerCase().includes(q) ||
        String(exp.category || '').toLowerCase().includes(q)
      );
    }

    if (categoryFilter !== "all") {
      filtered = filtered.filter((exp) => exp.category === categoryFilter);
    }

    if (memberFilter !== "all" && activeTypeTab === "drawings") {
      filtered = filtered.filter((exp) => String(exp.familyMember || '').toLowerCase() === String(memberFilter || '').toLowerCase());
    }

    setFilteredExpenses(filtered);
  };

  const handleEdit = (expense) => {
    const editId = expense._id || expense.id;
    setEditingId(editId);
    const isDrawings = expense.expenseType === "drawings" || isFamilyGharKharch(expense);
    setFormData({
      title: expense.title || "",
      amount: expense.amount || "",
      category: expense.category || (isDrawings ? "राशन/किराना" : "other"),
      expenseType: isDrawings ? "drawings" : "operating",
      transactionFlow: expense.transactionFlow || "given",
      notes: expense.notes || expense.description || "",
      familyMember: expense.familyMember || (isDrawings ? "Self" : ""),
      staffId: expense.staffId || "",
      description: expense.description || "",
      paymentMethod: expense.paymentMethod || "cash",
      date: toLocalDateStr(expense.date || new Date()),
    });
    setShowForm(true);
  };

  const resetForm = () => {
    setEditingId(null);
    setFormData({
      title: "",
      amount: "",
      category: "other",
      expenseType: activeTypeTab === "drawings" ? "drawings" : "operating",
      transactionFlow: "given",
      notes: "",
      familyMember: "",
      staffId: "",
      description: "",
      paymentMethod: "cash",
      date: toLocalDateStr(),
    });
    setShowForm(false);
  };

  const handleAddExpense = async (e) => {
    e.preventDefault();
    if (!formData.amount || Number(formData.amount) <= 0) {
      alert("कृपया सही खर्च राशि दर्ज करें!");
      return;
    }

    try {
      const normalizedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(formData.date || '').trim())
        ? new Date(`${String(formData.date).trim()}T12:00:00+05:30`).toISOString()
        : (formData.date || new Date().toISOString());

      const payload = {
        ...formData,
        date: normalizedDate,
        amount: Number(formData.amount),
        familyMember: formData.expenseType === 'operating' ? '' : (formData.familyMember || 'Self'),
        staffId: (formData.expenseType === 'operating' && (formData.staffId || formData.category === 'स्टाफ सैलरी' || formData.category === 'Salary')) ? (formData.staffId || undefined) : undefined
      };

      if (editingId) {
        const coId = localStorage.getItem("companyId") || "default";
        const existingItem = (Array.isArray(expenses) ? expenses : []).find(
          x => String(x?._id || x?.id || "") === String(editingId)
        );
        const isTempId = String(editingId).startsWith("exp_") || String(editingId).startsWith("temp_") || String(editingId).startsWith("mock_");
        const stableOfflineId = String(existingItem?.offlineLocalId || (isTempId ? editingId : "")).trim();
        const apiPayload = {
          ...payload,
          ...(stableOfflineId ? { offlineLocalId: stableOfflineId } : {})
        };
        const updatedExpenseObj = {
          _id: editingId,
          id: editingId,
          ...(stableOfflineId ? { offlineLocalId: stableOfflineId } : {}),
          ...payload,
          hasLocalEdits: true,
          synced: false,
          updatedAt: new Date().toISOString()
        };

        // 1. Optimistically persist via storageManager (IDB + scoped LS) — 0ms instant UI
        const nextList = storageManager.addOrUpdateLocalExpense(coId, updatedExpenseObj, editingId);
        setExpenses(nextList);

        const targetEditId = editingId;
        resetForm();
        alert("✅ खर्च सफलतापूर्वक अपडेट हो गया!");

        // 2. Sync update to backend in background (queue on offline/network error)
        (async () => {
          try {
            let savedExp = null;
            let offlineEdit = typeof navigator !== "undefined" && navigator.onLine === false;
            if (!offlineEdit) {
              try {
                const putRes = await api.put(`/api/expenses/${targetEditId}`, apiPayload).catch(() => api.put(`/api/expense/${targetEditId}`, apiPayload));
                savedExp = putRes?.expense || putRes?.data?.expense;
              } catch (putErr) {
                offlineEdit = true;
              }
            }
            if (savedExp && !storageManager._isExpenseDeleted({ _id: targetEditId, id: targetEditId, offlineLocalId: stableOfflineId })) {
              const syncedList = storageManager.addOrUpdateLocalExpense(
                coId,
                { ...savedExp, offlineLocalId: stableOfflineId, isOfflineCreated: false, hasLocalEdits: false, synced: true },
                targetEditId
              );
              setExpenses(syncedList);
            } else if (offlineEdit) {
              await syncQueue.enqueue({
                type: "UPDATE_EXPENSE",
                entity: "expense",
                entityId: targetEditId,
                localId: targetEditId,
                method: "PUT",
                url: `/api/expenses/${targetEditId}`,
                payload: apiPayload,
                data: apiPayload,
                forceQueue: true
              });
            }
          } catch (bgErr) {
            console.warn("Background expense update note:", bgErr?.message || bgErr);
          }
        })();
        return;
      } else {
        const coId = localStorage.getItem("companyId") || "default";
        const tempId = `exp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const localExp = {
          _id: tempId,
          id: tempId,
          offlineLocalId: tempId,
          ...payload,
          isOfflineCreated: true,
          synced: false,
          createdAt: new Date().toISOString()
        };

        // 1. Optimistically persist immediately — 0ms instant UI
        const cleanImmediate = storageManager.addOrUpdateLocalExpense(coId, localExp, tempId);
        setExpenses(cleanImmediate);

        resetForm();
        if (payload.expenseType === 'drawings') {
          alert(`🏡 ${payload.familyMember || 'घर'} का खर्च ₹${payload.amount} तुरंत दर्ज हो गया!`);
        } else if (payload.staffId) {
          const stObj = staffList.find(s => s._id === payload.staffId);
          alert(`👥 स्टाफ ${stObj ? stObj.name : ''} को एडवांस ₹${payload.amount} तुरंत दर्ज हुआ!`);
        } else {
          alert(`🏢 दुकान खर्च ₹${payload.amount} तुरंत दर्ज हो गया! ✅`);
        }

        // 2. Sync create to backend in background (queue on offline/network error)
        (async () => {
          try {
            let serverExp = null;
            let queuedOffline = typeof navigator !== "undefined" && navigator.onLine === false;
            if (!queuedOffline) {
              try {
                const createRes = await api.post("/api/expenses", { ...payload, offlineLocalId: tempId });
                serverExp = createRes?.expense || createRes?.data?.expense;
              } catch (postErr) {
                queuedOffline = true;
                console.warn("Backend expense save failed, queuing offline:", postErr.message);
              }
            }

            if (serverExp && (serverExp._id || serverExp.id)) {
              const srvId = serverExp._id || serverExp.id;
              if (storageManager._isExpenseDeleted({ _id: srvId, id: srvId, offlineLocalId: tempId })) {
                storageManager._markDeletedIds([srvId, tempId]);
                await api.delete(`/api/expenses/${srvId}`).catch(() => {});
              } else {
                const syncedList = storageManager.addOrUpdateLocalExpense(
                  coId,
                  { ...serverExp, offlineLocalId: tempId, isOfflineCreated: false, hasLocalEdits: false, synced: true },
                  tempId
                );
                setExpenses(syncedList);
              }
            } else if (queuedOffline) {
              await syncQueue.enqueue({
                type: "CREATE_EXPENSE",
                entity: "expense",
                entityId: tempId,
                localId: tempId,
                method: "POST",
                url: "/api/expenses",
                payload,
                data: payload,
                forceQueue: true
              });
            }
          } catch (bgErr) {
            console.warn("Background expense create note:", bgErr?.message || bgErr);
          }
        })();
        return;
      }
      resetForm();
    } catch (err) {
      console.error("Error saving expense:", err);
      alert("खर्च सेव करने में त्रुटि आई: " + (err?.message || err?.error || err?.response?.data?.message || "Unknown error"));
    }
  };

  const handleDelete = async (id) => {
    if (!id) return;
    if (window.confirm("⚠️ क्या आप इस खर्च को हटाना चाहते हैं?")) {
      try {
        const coId = localStorage.getItem("companyId") || "default";
        const targetItem = (Array.isArray(expenses) ? expenses : []).find(
          k => (k._id || k.id) === id || k.id === id || k._id === id || k.offlineLocalId === id
        );
        const { remaining, cancelledQueuedCreate } = storageManager.deleteExpense(coId, id, targetItem);
        setExpenses(remaining);

        const serverDeleteId = (targetItem && (targetItem._id || targetItem.id)) ? (targetItem._id || targetItem.id) : id;
        const isLocalOnlyId = String(serverDeleteId || "").startsWith("exp_") || String(serverDeleteId || "").startsWith("temp_") || String(serverDeleteId || "").startsWith("mock_");
        if (!cancelledQueuedCreate) {
          const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
          let needQueueDelete = isOffline && !isLocalOnlyId;
          if (!isOffline) {
            try {
              await api.delete(`/api/expenses/${serverDeleteId}`).catch(() => api.delete(`/api/expense/${serverDeleteId}`));
            } catch (delErr) {
              const st = Number(delErr?.status || delErr?.response?.status || 0);
              if (!isLocalOnlyId && (!st || st >= 500 || delErr?.isNetworkFailure || delErr?.isOfflineError)) {
                needQueueDelete = true;
              }
            }
          }
          if (needQueueDelete) {
            await syncQueue.enqueue({
              type: "DELETE_EXPENSE",
              entity: "expense",
              entityId: serverDeleteId,
              method: "DELETE",
              url: `/api/expenses/${serverDeleteId}`,
              forceQueue: true
            });
          }
        }
        fetchExpenses();
      } catch (err) {
        console.error("Error deleting expense:", err);
      }
    }
  };

  const handleToggleExpenseType = async (exp) => {
    const isCurrentlyDrawings = exp.expenseType === 'drawings';
    const newType = isCurrentlyDrawings ? 'operating' : 'drawings';
    const newTypeName = isCurrentlyDrawings ? '🏢 दुकान खर्च (Business Expense)' : '🏡 घर खर्च (Drawings)';
    const confirmMsg = `क्या आप "${exp.title || 'खर्च'}" (₹${Number(exp.amount || 0).toLocaleString('en-IN')}) को ${newTypeName} में बदलना चाहते हैं?`;
    if (!window.confirm(confirmMsg)) return;

    try {
      const coId = localStorage.getItem("companyId") || "default";
      const expId = exp._id || exp.id;
      const isTempExp = String(expId).startsWith("exp_") || String(expId).startsWith("temp_") || String(expId).startsWith("mock_");
      const stableOfflineId = String(exp.offlineLocalId || (isTempExp ? expId : "")).trim();
      const apiPayload = {
        title: exp.title,
        amount: Number(exp.amount || 0),
        category: exp.category,
        expenseType: newType,
        transactionFlow: exp.transactionFlow || "given",
        familyMember: newType === 'operating' ? '' : (exp.familyMember || 'Self'),
        description: exp.description || '',
        notes: exp.notes || exp.description || '',
        paymentMethod: exp.paymentMethod || 'cash',
        date: exp.date,
        ...(exp.staffId ? { staffId: exp.staffId } : {}),
        ...(stableOfflineId ? { offlineLocalId: stableOfflineId } : {})
      };
      const localRecord = {
        ...exp,
        ...apiPayload,
        hasLocalEdits: true,
        synced: false,
        updatedAt: new Date().toISOString()
      };
      const nextList = storageManager.addOrUpdateLocalExpense(coId, localRecord, expId);
      setExpenses(nextList);

      let savedExp = null;
      let offlineToggle = typeof navigator !== "undefined" && navigator.onLine === false;
      if (!offlineToggle) {
        try {
          const putRes = await api.put(`/api/expenses/${expId}`, apiPayload).catch(() => api.put(`/api/expense/${expId}`, apiPayload));
          savedExp = putRes?.expense || putRes?.data?.expense;
        } catch (err) {
          offlineToggle = true;
        }
      }
      if (savedExp && (savedExp._id || savedExp.id)) {
        const syncedList = storageManager.addOrUpdateLocalExpense(
          coId,
          { ...savedExp, offlineLocalId: stableOfflineId, isOfflineCreated: false, hasLocalEdits: false, synced: true },
          expId
        );
        setExpenses(syncedList);
      } else if (offlineToggle) {
        await syncQueue.enqueue({
          type: "UPDATE_EXPENSE",
          entity: "expense",
          entityId: expId,
          localId: expId,
          method: "PUT",
          url: `/api/expenses/${expId}`,
          payload: apiPayload,
          data: apiPayload,
          forceQueue: true
        });
      }
      alert(`सफलतापूर्वक ${newTypeName} में बदल दिया गया! ✅`);
    } catch (err) {
      alert("खर्च बदलने में त्रुटि: " + err.message);
    }
  };

  const businessCategories = ["स्टाफ सैलरी", "दुकान किराया", "बिजली बिल", "चाय/नाश्ता", "सामान व पैकिंग", "भाड़ा व ट्रांसपोर्ट", "मरम्मत व मेंटेनेंस", "rent", "utilities", "supplies", "salary", "other"];
  const gharKharchCategories = ["राशन/किराना", "स्कूल/कॉलेज फीस", "दवाई/अस्पताल", "बिजली/पानी/गैस", "कपड़े/शॉपिंग", "निजी जेब खर्च", "पेट्रोल/वाहन", "अन्य घरेलू खर्च"];

  const totalExpenses = filteredExpenses
    .filter(e => e.transactionFlow !== "received")
    .reduce((sum, exp) => sum + (Number(exp.amount) || 0), 0);
  const totalBusinessExpenses = filteredExpenses
    .filter(e => !isFamilyGharKharch(e) && e.transactionFlow !== "received")
    .reduce((sum, exp) => sum + (Number(exp.amount) || 0), 0);
  
  let totalGharKharchGiven = 0;
  let totalGharKharchReceived = 0;
  const familyMembersMap = {};

  filteredExpenses
    .filter(e => isFamilyGharKharch(e))
    .forEach(e => {
      const mem = e.familyMember?.trim() || "Self";
      const amt = Number(e.amount) || 0;
      const flow = e.transactionFlow === 'received' ? 'received' : 'given';

      if (!familyMembersMap[mem]) {
        familyMembersMap[mem] = { totalGiven: 0, totalReceived: 0, netBalance: 0 };
      }

      if (flow === 'received') {
        totalGharKharchReceived += amt;
        familyMembersMap[mem].totalReceived += amt;
      } else {
        totalGharKharchGiven += amt;
        familyMembersMap[mem].totalGiven += amt;
      }
      familyMembersMap[mem].netBalance = familyMembersMap[mem].totalGiven - familyMembersMap[mem].totalReceived;
    });

  const uniqueFamilyMembers = Object.keys(familyMembersMap);
  const totalGharKharch = totalGharKharchGiven;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            💰 खर्च प्रबंधन (Expenses & Ghar Kharch)
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            दुकान का बिजनेस खर्च, स्टाफ सैलरी/एडवांस और घर खर्च (Papa, Mummy, Self) आसानी से मैनेज करें
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => {
              setFormData({ ...formData, expenseType: "operating", category: "स्टाफ सैलरी", staffId: (staffList[0]?._id || ""), title: (staffList[0] ? `स्टाफ एडवांस - ${staffList[0].name}` : "स्टाफ एडवांस / वेतन"), familyMember: "" });
              setShowForm(true);
            }}
            className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition shadow-sm cursor-pointer"
          >
            <Users size={16} /> 👥 + स्टाफ एडवांस / पेमेंट
          </button>
          <button
            onClick={() => {
              setFormData({ ...formData, expenseType: "operating", category: "other", staffId: "", title: "", familyMember: "" });
              setShowForm(true);
            }}
            className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition shadow-sm cursor-pointer"
          >
            <Building2 size={16} /> 🏢 + दुकान खर्च दर्ज करें
          </button>
          <button
            onClick={() => {
              setFormData({ ...formData, expenseType: "drawings", familyMember: "Self", staffId: "", title: "" });
              setShowForm(true);
            }}
            className="flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition shadow-sm cursor-pointer"
          >
            <Home size={16} /> 🏡 + घर खर्च दर्ज करें
          </button>
          <button
            onClick={() => setShowWealthTrackerModal(true)}
            className="flex items-center gap-1.5 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition shadow-sm cursor-pointer"
            title="Export / Share for Wealth Tracker"
          >
            <Sparkles size={16} /> 📊 Wealth Tracker Export
          </button>
        </div>
      </div>

      {/* Main Mode Tabs */}
      <div className="flex bg-slate-100 p-1.5 rounded-2xl gap-2 text-xs font-extrabold max-w-xl">
        <button
          onClick={() => { setActiveTypeTab("all"); setMemberFilter("all"); }}
          className={`flex-1 py-2 rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5 ${activeTypeTab === "all" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}
        >
          <span>📊 सभी खर्च (All)</span>
        </button>
        <button
          onClick={() => { setActiveTypeTab("operating"); setMemberFilter("all"); }}
          className={`flex-1 py-2 rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5 ${activeTypeTab === "operating" ? "bg-white text-indigo-700 shadow-sm" : "text-slate-500"}`}
        >
          <span>🏢 दुकान खर्च (Business)</span>
        </button>
        <button
          onClick={() => { setActiveTypeTab("drawings"); setMemberFilter("all"); }}
          className={`flex-1 py-2 rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5 ${activeTypeTab === "drawings" ? "bg-white text-amber-700 shadow-sm" : "text-slate-500"}`}
        >
          <span>🏡 घर खर्च (Ghar Kharch)</span>
        </button>
      </div>

      {/* Period Filter Bar */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-500 mr-1">अवधि (Period):</span>
        {[
          { id: "all", label: "📊 सभी (All)" },
          { id: "today", label: "📅 आज (Today)" },
          { id: "week", label: "📆 इस हफ्ते (Week)" },
          { id: "month", label: "🗓️ इस महीने (Month)" },
          { id: "last_month", label: "⏮️ पिछला महीना" },
          { id: "quarter", label: "🕒 3 माह (Quarter)" },
          { id: "half_year", label: "🌗 6 माह (छमाही)" },
          { id: "year", label: "📈 सालाना (Year)" },
          { id: "custom", label: "⚙️ कस्टम" },
        ].map((p) => (
          <button
            key={p.id}
            onClick={() => handlePeriodChange(p.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              period === p.id
                ? "bg-slate-900 text-white shadow-sm"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            {p.label}
          </button>
        ))}

        {period === "custom" && (
          <div className="flex items-center gap-2 bg-slate-50 px-2.5 py-1 rounded-xl border border-slate-200">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-2 py-0.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
            />
            <span className="text-xs text-slate-400 font-bold">से</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-2 py-0.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
            />
          </div>
        )}

        <span className="text-xs text-slate-400 font-medium ml-auto">
          {startDate && endDate ? (
            <>अवधि: <strong className="text-slate-700">{startDate}</strong> से <strong className="text-slate-700">{endDate}</strong></>
          ) : (
            <strong className="text-indigo-600 font-bold">📊 सभी उपलब्ध खर्च (All Time)</strong>
          )}
        </span>
      </div>

      {/* Quick Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
          <span className="text-xs font-bold text-slate-500 block">कुल सिलेक्टेड खर्च</span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">₹{totalExpenses.toLocaleString('en-IN')}</span>
          <span className="text-[11px] text-slate-400">{filteredExpenses.length} खर्च प्रविष्टियां</span>
        </div>

        <div className="bg-gradient-to-br from-indigo-50 to-blue-50 p-5 rounded-2xl border border-indigo-100 shadow-sm">
          <span className="text-xs font-bold text-indigo-700 block">🏢 कुल दुकान खर्च (Business)</span>
          <span className="text-2xl font-black text-indigo-950 mt-1 block">₹{totalBusinessExpenses.toLocaleString('en-IN')}</span>
          <span className="text-[11px] text-indigo-500">किराया, सैलरी, बिजली व मेंटेनेंस</span>
        </div>

        <div className="bg-gradient-to-br from-amber-50 to-orange-50 p-5 rounded-2xl border border-amber-100 shadow-sm">
          <span className="text-xs font-bold text-amber-800 block">🏡 कुल घर खर्च (Family Drawings)</span>
          <span className="text-2xl font-black text-amber-950 mt-1 block">₹{totalGharKharch.toLocaleString('en-IN')}</span>
          <span className="text-[11px] text-amber-600">{uniqueFamilyMembers.length} फैमिली मेंबर्स के खाते</span>
        </div>
      </div>

      {/* Family Member Breakdown Bar (Shown ONLY when specifically viewing Ghar Kharch) */}
      {activeTypeTab === "drawings" && uniqueFamilyMembers.length > 0 && (
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
          <div className="flex justify-between items-center">
            <h3 className="font-extrabold text-xs text-slate-800 flex items-center gap-1.5">
              <Users size={16} className="text-amber-600" /> 👥 फैमिली मेंबर-वाइज घर खर्च (Family Ledger)
            </h3>
            <span className="text-[11px] text-slate-400">सदस्य पर क्लिक करके फिल्टर करें</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
            {uniqueFamilyMembers.map(mem => {
              const memData = familyMembersMap[mem] || { totalGiven: 0, totalReceived: 0, netBalance: 0 };
              const memAmt = memData.totalGiven || 0;
              const memPct = totalGharKharch > 0 ? +((memAmt / totalGharKharch) * 100).toFixed(0) : 0;
              return (
                <button
                  key={mem}
                  onClick={() => setMemberFilter(memberFilter === mem ? "all" : mem)}
                  className={`p-3 rounded-xl border text-left transition cursor-pointer ${String(memberFilter || '').toLowerCase() === String(mem || '').toLowerCase() ? 'bg-amber-600 text-white border-amber-600 shadow-sm' : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'}`}
                >
                  <span className="text-xs font-bold block truncate">👤 {mem}</span>
                  <span className="text-sm font-black mt-0.5 block">₹{memAmt.toLocaleString('en-IN')}</span>
                  <span className="text-[10px] opacity-75 block">
                    {memPct}% खर्च
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4">
        <div className="flex gap-3 flex-wrap items-center">
          <div className="flex-1 min-w-[200px] relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              placeholder="खर्च का नाम, विवरण या स्टाफ का नाम खोजें..."
              className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-indigo-600"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          <select
            className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold bg-white text-slate-700 outline-none"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">📂 सभी श्रेणियां (Categories)</option>
            {businessCategories.map(c => <option key={c} value={c}>🏢 {c}</option>)}
            {gharKharchCategories.map(c => <option key={c} value={c}>🏡 {c}</option>)}
          </select>
        </div>
      </div>

      {/* ADD / EDIT EXPENSE MODAL */}
      {showForm && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-fadeIn">
          <div className="bg-white rounded-3xl w-full max-w-lg p-6 shadow-2xl border border-slate-100 max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                {editingId ? "✏️ खर्च अपडेट करें" : formData.expenseType === "drawings" ? "🏡 नया घर खर्च दर्ज करें" : "🏢 नया दुकान खर्च / स्टाफ पेमेंट"}
              </h3>
              <button onClick={resetForm} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                ✕
              </button>
            </div>

            {/* Top Mode Selector inside Form */}
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl text-xs font-bold">
              <button
                type="button"
                onClick={() => setFormData(prev => ({ ...prev, expenseType: "operating", familyMember: "" }))}
                className={`py-2 rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 ${formData.expenseType === "operating" ? "bg-white text-indigo-700 shadow-xs font-extrabold" : "text-slate-500"}`}
              >
                <Building2 size={14} /> 🏢 दुकान खर्च (Business)
              </button>
              <button
                type="button"
                onClick={() => setFormData(prev => ({ ...prev, expenseType: "drawings", familyMember: prev.familyMember || "Self", staffId: "" }))}
                className={`py-2 rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 ${formData.expenseType === "drawings" ? "bg-white text-amber-700 shadow-xs font-extrabold" : "text-slate-500"}`}
              >
                <Home size={14} /> 🏡 घर खर्च (Drawings)
              </button>
            </div>

            <form onSubmit={handleAddExpense} className="space-y-4 text-xs font-semibold">
              {/* If Ghar Kharch: Choose Family Member */}
              {formData.expenseType === "drawings" && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl space-y-2">
                  <label className="font-bold text-amber-900 block">फैमिली मेंबर चुनें (किसे पैसा दिया?):</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {["Self", "Papa", "Mummy", "Bhai", "Wife", "Kids"].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setFormData({ ...formData, familyMember: m })}
                        className={`p-2 rounded-xl border text-center transition cursor-pointer ${formData.familyMember === m ? 'bg-amber-600 text-white border-amber-600 shadow-sm font-bold' : 'bg-white border-amber-200 text-amber-900'}`}
                      >
                        {m === "Self" ? "👨‍💼 खुद (Self)" : m === "Papa" ? "👴 Papa (पिताजी)" : m === "Mummy" ? "👵 Mummy (माताजी)" : m === "Bhai" ? "👦 Bhai (भाई)" : m === "Wife" ? "👩 Wife (पत्नी)" : "👶 बच्चे (Kids)"}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* If Operating / Business: PROMINENT STAFF SELECTOR DROPDOWN */}
              {formData.expenseType === "operating" && (
                <div className="p-3.5 bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 rounded-2xl space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-extrabold text-xs text-emerald-950 flex items-center gap-1.5">
                      <UserCheck size={16} className="text-emerald-700" />
                      👥 क्या यह किसी कर्मचारी/स्टाफ का पेमेंट या एडवांस है?
                    </label>
                    <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full border border-emerald-200">
                      ⚡ पगार बुक 2-Way Sync
                    </span>
                  </div>

                  <select
                    value={formData.staffId || ""}
                    onChange={(e) => {
                      const sId = e.target.value;
                      const selectedSt = staffList.find(s => s._id === sId);
                      if (selectedSt) {
                        setFormData(prev => ({
                          ...prev,
                          staffId: sId,
                          category: "स्टाफ सैलरी",
                          title: prev.title.includes('स्टाफ') || !prev.title ? `स्टाफ एडवांस - ${selectedSt.name}` : prev.title
                        }));
                      } else {
                        setFormData(prev => ({
                          ...prev,
                          staffId: "",
                          category: prev.category === "स्टाफ सैलरी" ? "other" : prev.category
                        }));
                      }
                    }}
                    className="w-full px-3.5 py-2.5 bg-white border border-emerald-300 rounded-xl text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500 shadow-xs"
                  >
                    <option value="">-- सामान्य दुकान खर्च (कोई स्टाफ नहीं / Normal Expense) --</option>
                    {staffList.map((st) => (
                      <option key={st._id} value={st._id}>
                        👤 {st.name} ({st.position || st.role || 'Staff'}) {st.mobileNumber ? `- 📱 ${st.mobileNumber}` : ''} - {st.wageType === 'daily' ? `₹${st.dailyRate || st.wageAmount}/दिन` : `₹${st.monthlySalary || st.salary}/माह`}
                      </option>
                    ))}
                  </select>

                  {formData.staffId ? (
                    <p className="text-[11px] text-emerald-800 font-bold flex items-center gap-1 pt-0.5">
                      ✅ यह राशि दुकान खर्च में दर्ज होगी और <b>{staffList.find(s => s._id === formData.staffId)?.name}</b> के PagarBook खाते में एडवांस के रूप में स्वतः एडजस्ट हो जाएगी।
                    </p>
                  ) : (
                    <p className="text-[10px] text-slate-500 font-medium">
                      💡 यदि किसी कर्मचारी को बीच में एडवांस या वेतन दिया है, तो ऊपर से उनका नाम चुनें ताकि PagarBook में खुद दर्ज हो जाए।
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">खर्च राशि (₹) *</label>
                  <input
                    type="number"
                    placeholder="₹ 500"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-black text-slate-900 outline-none focus:border-indigo-600"
                    value={formData.amount}
                    onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                    required
                  />
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">श्रेणी (Category)</label>
                  <select
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl font-bold text-slate-800 outline-none"
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                  >
                    {formData.category && !(formData.expenseType === "drawings" ? gharKharchCategories : businessCategories).includes(formData.category) && (
                      <option value={formData.category}>{formData.category}</option>
                    )}
                    {(formData.expenseType === "drawings" ? gharKharchCategories : businessCategories).map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">खर्च का नाम / विवरण (Title) *</label>
                <input
                  type="text"
                  placeholder={formData.expenseType === "drawings" ? "उदा. महीने का राशन, पापा की दवाई..." : "उदा. दुकान का बिजली बिल, चाय-नाश्ता, स्टाफ एडवांस..."}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl font-bold text-slate-900 outline-none"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">तारीख (Date)</label>
                  <input
                    type="date"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl outline-none font-medium"
                    value={formData.date}
                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                  />
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">भुगतान माध्यम</label>
                  <select
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl font-bold text-slate-800 outline-none"
                    value={formData.paymentMethod}
                    onChange={(e) => setFormData({ ...formData, paymentMethod: e.target.value })}
                  >
                    <option value="cash">💵 नकद (Cash)</option>
                    <option value="upi">📲 UPI / QR</option>
                    <option value="bank">🏦 बैंक ट्रांसफर / चेक</option>
                  </select>
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={resetForm}
                  className="flex-1 py-2.5 bg-slate-100 text-slate-700 font-bold rounded-xl cursor-pointer"
                >
                  रद्द करें
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl shadow cursor-pointer"
                >
                  {editingId ? "✅ अपडेट करें" : "💾 खर्च सेव करें"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Expenses Table */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-extrabold uppercase">
            <tr>
              <th className="p-3.5">तारीख</th>
              <th className="p-3.5">खर्च का विवरण (Title)</th>
              <th className="p-3.5">प्रकार</th>
              <th className="p-3.5">फैमिली / स्टाफ</th>
              <th className="p-3.5">श्रेणी</th>
              <th className="p-3.5">माध्यम</th>
              <th className="p-3.5 text-right">राशि (₹)</th>
              <th className="p-3.5 text-center">एक्शन</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan="8" className="p-8 text-center text-slate-400 font-bold">लोड हो रहा है...</td></tr>
            ) : filteredExpenses.length === 0 ? (
              <tr><td colSpan="8" className="p-8 text-center text-slate-400 font-bold">कोई खर्च नहीं मिला</td></tr>
            ) : (
              filteredExpenses.map((exp) => {
                const expId = exp._id || exp.id;
                const isDrawings = isFamilyGharKharch(exp);
                const st = exp.staffId ? staffList.find(s => s._id === exp.staffId) : null;

                return (
                  <tr key={expId} className="hover:bg-slate-50/80 transition">
                    <td className="p-3.5 text-slate-500 font-medium">
                      {exp.date ? new Date(exp.date).toLocaleDateString("en-IN") : "-"}
                    </td>
                    <td className="p-3.5 font-extrabold text-slate-900">
                      <div>{exp.title}</div>
                      {st && <span className="text-[10px] text-emerald-600 font-bold block">👤 स्टाफ: {st.name}</span>}
                    </td>
                    <td className="p-3.5">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${isDrawings ? 'bg-amber-100 text-amber-800' : 'bg-indigo-100 text-indigo-800'}`}>
                        {isDrawings ? '🏡 घर खर्च' : '🏢 दुकान खर्च'}
                      </span>
                    </td>
                    <td className="p-3.5 font-bold text-slate-700">
                      {isDrawings ? (exp.familyMember ? `👤 ${exp.familyMember}` : "-") : (st ? `👥 ${st.name}` : "-")}
                    </td>
                    <td className="p-3.5 text-slate-600">{exp.category || "General"}</td>
                    <td className="p-3.5 uppercase text-slate-500 text-[10px] font-bold">{exp.paymentMethod || "cash"}</td>
                    <td className="p-3.5 text-right font-black text-slate-900 text-sm">
                      ₹{Number(exp.amount || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="p-3.5 text-center">
                      <div className="flex justify-center items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => handleToggleExpenseType(exp)}
                          className={`px-2 py-1 text-[10px] font-bold rounded-lg border flex items-center gap-1 cursor-pointer transition shadow-2xs ${
                            isDrawings
                              ? 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200'
                              : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
                          }`}
                          title={isDrawings ? "दुकान खर्च में बदलें" : "घर खर्च में बदलें"}
                        >
                          {isDrawings ? (
                            <>
                              <Building2 size={12} />
                              <span>दुकान खर्च</span>
                            </>
                          ) : (
                            <>
                              <Home size={12} />
                              <span>घर खर्च</span>
                            </>
                          )}
                        </button>
                        <button 
                          type="button" 
                          onClick={() => handleEdit(exp)} 
                          className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg cursor-pointer transition" 
                          title="एडिट करें"
                        >
                          <Edit size={15} />
                        </button>
                        <button 
                          type="button" 
                          onClick={() => handleDelete(expId)} 
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer transition" 
                          title="हटाएं"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* 📊 Wealth Tracker Export Modal */}
      <WealthTrackerExportModal
        isOpen={showWealthTrackerModal}
        onClose={() => setShowWealthTrackerModal(false)}
        expenses={expenses}
        companyName="VyaparBook"
        defaultType={activeTypeTab}
      />
    </div>
  );
};

export default ExpensesPage;

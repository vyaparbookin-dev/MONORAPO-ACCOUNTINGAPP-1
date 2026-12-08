import React, { useState, useEffect } from "react";
import { Plus, Edit, Trash2, Search, ChevronDown, Settings, Users, Shield, Globe, Database, Scale, MessageCircle } from "lucide-react";
import api from "../../services/api";
import { useNavigate } from "react-router-dom";
import ImportHistoryManager from "../../components/ImportHistoryManager";

export default function SettingsPage() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState("parties");
  const [parties, setParties] = useState([]);
  const [units, setUnits] = useState([]);
  const [categories, setCategories] = useState([]);
  const [subCategories, setSubCategories] = useState([]);
  const [brands, setBrands] = useState([]);
  const [mastersSummary, setMastersSummary] = useState({
    totalProducts: 0,
    categories: [],
    subCategories: [],
    brands: [],
    unassignedCounts: { noCategory: 0, noSubCategory: 0, noBrand: 0 }
  });
  const [loading, setLoading] = useState(false);

  // Form states
  const [showPartyForm, setShowPartyForm] = useState(false);
  const [showCategoryForm, setShowCategoryForm] = useState(false);
  const [showSubCategoryForm, setShowSubCategoryForm] = useState(false);
  const [showBrandForm, setShowBrandForm] = useState(false);

  const [editingPartyId, setEditingPartyId] = useState(null);
  const [editingCategoryId, setEditingCategoryId] = useState(null);
  const [editingSubCategoryId, setEditingSubCategoryId] = useState(null);
  const [editingBrandId, setEditingBrandId] = useState(null);

  const [partyForm, setPartyForm] = useState({
    name: "",
    partyType: "both",
    mobileNumber: "",
    address: "",
    gstNumber: "",
    contactPerson: "",
  });

  const [categoryForm, setCategoryForm] = useState({
    name: "",
    description: "",
  });

  const [subCategoryForm, setSubCategoryForm] = useState({
    name: "",
    description: "",
  });

  const [brandForm, setBrandForm] = useState({
    name: "",
    description: "",
  });

  useEffect(() => {
    if (activeTab === "parties") loadParties();
    if (activeTab === "categories") { loadCategories(); loadMastersSummary(); }
    if (activeTab === "subCategories") { loadSubCategories(); loadMastersSummary(); }
    if (activeTab === "brands") { loadBrands(); loadMastersSummary(); }
  }, [activeTab]);

  const loadMastersSummary = async () => {
    try {
      const response = await api.get("/api/inventory/masters-summary");
      const data = response?.data?.success ? response.data : response;
      if (data?.success) {
        setMastersSummary({
          totalProducts: Number(data.totalProducts || 0),
          categories: Array.isArray(data.categories) ? data.categories : [],
          subCategories: Array.isArray(data.subCategories) ? data.subCategories : [],
          brands: Array.isArray(data.brands) ? data.brands : [],
          unassignedCounts: data.unassignedCounts || { noCategory: 0, noSubCategory: 0, noBrand: 0 }
        });
      }
    } catch (err) {
      console.error("Error loading masters summary:", err);
    }
  };

  const loadParties = async () => {
    try {
      setLoading(true);
      const response = await api.get("/api/party");
      const data = response?.data?.parties || response?.parties || response?.data;
      setParties(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Error loading parties:", err);
    } finally {
      setLoading(false);
    }
  };

  const loadCategories = async () => {
    try {
      setLoading(true);
      const response = await api.get("/api/category");
      const data = response?.data?.categories || response?.categories || response?.data;
      setCategories(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Error loading categories:", err);
    } finally {
      setLoading(false);
    }
  };

  const loadSubCategories = async () => {
    try {
      setLoading(true);
      const response = await api.get("/api/subcategory");
      const data = response?.data?.subCategories || response?.subCategories || response?.data;
      setSubCategories(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Error loading sub-categories:", err);
    } finally {
      setLoading(false);
    }
  };

  const loadBrands = async () => {
    try {
      setLoading(true);
      const response = await api.get("/api/brand");
      const data = response?.data?.brands || response?.brands || response?.data;
      setBrands(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Error loading brands:", err);
    } finally {
      setLoading(false);
    }
  };

  const handleAddParty = async (e) => {
    e.preventDefault();
    try {
      if (editingPartyId) {
        await api.put(`/api/party/${editingPartyId}`, partyForm);
        alert("Party updated successfully!");
      } else {
        await api.post("/api/party", partyForm);
        alert("Party added successfully!");
      }
      setPartyForm({
        name: "",
        partyType: "both",
        mobileNumber: "",
        address: "",
        gstNumber: "",
        contactPerson: "",
      });
      setEditingPartyId(null);
      setShowPartyForm(false);
      loadParties();
    } catch (err) {
      alert(err.error || err.response?.data?.message || "Error saving party");
    }
  };

  const handleEditParty = (party) => {
    setPartyForm({
      name: party.name || "",
      partyType: party.partyType || "both",
      mobileNumber: party.mobileNumber || "",
      address: party.address || "",
      gstNumber: party.gstNumber || "",
      contactPerson: party.contactPerson || "",
    });
    setEditingPartyId(party._id);
    setShowPartyForm(true);
  };

  const handleAddCategory = async (e) => {
    e.preventDefault();
    try {
      if (editingCategoryId) {
        await api.put(`/api/category/${editingCategoryId}`, categoryForm);
        alert("Category updated successfully!");
      } else {
        await api.post("/api/category", categoryForm);
        alert("Category added successfully!");
      }
      setCategoryForm({ name: "", description: "" });
      setEditingCategoryId(null);
      setShowCategoryForm(false);
      loadCategories();
      loadMastersSummary();
    } catch (err) {
      alert(err.error || err.response?.data?.message || "Error saving category");
    }
  };

  const handleEditCategory = (cat) => {
    setCategoryForm({ name: cat.name || "", description: cat.description || "" });
    setEditingCategoryId(cat._id);
    setShowCategoryForm(true);
  };

  const handleAddSubCategory = async (e) => {
    e.preventDefault();
    try {
      if (editingSubCategoryId) {
        await api.put(`/api/subcategory/${editingSubCategoryId}`, subCategoryForm);
        alert("Sub-Category updated successfully!");
      } else {
        await api.post("/api/subcategory", subCategoryForm);
        alert("Sub-Category added successfully!");
      }
      setSubCategoryForm({ name: "", description: "" });
      setEditingSubCategoryId(null);
      setShowSubCategoryForm(false);
      loadSubCategories();
      loadMastersSummary();
    } catch (err) {
      alert(err.error || err.response?.data?.message || "Error adding sub-category");
    }
  };

  const handleEditSubCategory = (sub) => {
    setSubCategoryForm({ name: sub.name || "", description: sub.description || "" });
    setEditingSubCategoryId(sub._id);
    setShowSubCategoryForm(true);
  };

  const handleAddBrand = async (e) => {
    e.preventDefault();
    try {
      if (editingBrandId) {
        await api.put(`/api/brand/${editingBrandId}`, brandForm);
        alert("Brand updated successfully!");
      } else {
        await api.post("/api/brand", brandForm);
        alert("Brand added successfully!");
      }
      setBrandForm({ name: "", description: "" });
      setEditingBrandId(null);
      setShowBrandForm(false);
      loadBrands();
      loadMastersSummary();
    } catch (err) {
      alert(err.error || err.response?.data?.message || "Error adding brand");
    }
  };

  const handleEditBrand = (brand) => {
    setBrandForm({ name: brand.name || "", description: brand.description || "" });
    setEditingBrandId(brand._id);
    setShowBrandForm(true);
  };

  const handleDeleteParty = async (id) => {
    if (window.confirm("Delete this party?")) {
      try {
        await api.delete(`/api/party/${id}`);
        loadParties();
      } catch (err) {
        alert("Error deleting party");
      }
    }
  };

  const handleDeleteCategory = async (item) => {
    const id = typeof item === "string" ? item : item?._id;
    const count = Number(item?.productCount || 0);
    const name = item?.name || "";
    const msg = count > 0
      ? `'${name}' से ${count} आइटम जुड़े हैं! हटाने पर उन सभी आइटम्स की श्रेणी 'General' हो जाएगी। क्या आप आगे बढ़ना चाहते हैं?`
      : `'${name || "यह श्रेणी"}' (0 आइटम) को हटाएं?`;
    if (!window.confirm(msg)) return;
    try {
      if (count > 0 || !id) {
        await api.post("/api/inventory/masters-cleanup", { field: "category", action: "clear", oldName: name, masterId: id || undefined });
      } else {
        await api.delete(`/api/category/${id}`);
      }
      loadCategories();
      loadMastersSummary();
    } catch (err) {
      alert("Error deleting category");
    }
  };

  const handleDeleteSubCategory = async (item) => {
    const id = typeof item === "string" ? item : item?._id;
    const count = Number(item?.productCount || 0);
    const name = item?.name || "";
    const msg = count > 0
      ? `'${name}' से ${count} आइटम जुड़े हैं! हटाने पर उन आइटम्स से यह सब-कैटेगरी हट जाएगी। क्या आप आगे बढ़ना चाहते हैं?`
      : `'${name || "यह सब-कैटेगरी"}' (0 आइटम) को हटाएं?`;
    if (!window.confirm(msg)) return;
    try {
      if (count > 0 || !id) {
        await api.post("/api/inventory/masters-cleanup", { field: "subCategory", action: "clear", oldName: name, masterId: id || undefined });
      } else {
        await api.delete(`/api/subcategory/${id}`);
      }
      loadSubCategories();
      loadMastersSummary();
    } catch (err) {
      alert("Error deleting sub-category");
    }
  };

  const handleDeleteBrand = async (item) => {
    const id = typeof item === "string" ? item : item?._id;
    const count = Number(item?.productCount || 0);
    const name = item?.name || "";
    const msg = count > 0
      ? `'${name}' ब्रांड से ${count} आइटम जुड़े हैं! हटाने पर उन आइटम्स से यह ब्रांड नाम हट जाएगा। क्या आप आगे बढ़ना चाहते हैं?`
      : `'${name || "यह ब्रांड"}' (0 आइटम) को हटाएं?`;
    if (!window.confirm(msg)) return;
    try {
      if (count > 0 || !id) {
        await api.post("/api/inventory/masters-cleanup", { field: "brand", action: "clear", oldName: name, masterId: id || undefined });
      } else {
        await api.delete(`/api/brand/${id}`);
      }
      loadBrands();
      loadMastersSummary();
    } catch (err) {
      alert("Error deleting brand");
    }
  };

  const handleRenameMasterAcrossProducts = async (field, item) => {
    const newName = window.prompt(`'${item.name}' का नया नाम लिखें (यह जुड़े हुए सभी ${item.productCount} आइटम्स पर भी बदल जाएगा):`, item.name);
    if (!newName || !newName.trim() || newName.trim() === item.name) return;
    try {
      const res = await api.post("/api/inventory/masters-cleanup", {
        field,
        action: "rename",
        oldName: item.name,
        newName: newName.trim(),
        masterId: item._id || undefined
      });
      alert(res?.data?.message || "✅ नाम सफलतापूर्वक बदल दिया गया!");
      loadCategories();
      loadSubCategories();
      loadBrands();
      loadMastersSummary();
    } catch (err) {
      alert("नाम बदलने में समस्या आई: " + (err?.response?.data?.message || err.message));
    }
  };

  const handleDeleteAllUnused = async (field, rows) => {
    const unusedIds = (rows || []).filter((r) => Number(r.productCount || 0) === 0 && r._id && !String(r._id).startsWith("prod_")).map((r) => r._id);
    if (unusedIds.length === 0) {
      alert("कोई खाली (0 आइटम वाली) एंट्री नहीं मिली।");
      return;
    }
    if (!window.confirm(`क्या आप ${unusedIds.length} फालतू/खाली (0 आइटम) एंट्री को हमेशा के लिए हटाना चाहते हैं?`)) return;
    try {
      const res = await api.post("/api/inventory/masters-cleanup", { field, action: "delete_unused", masterIds: unusedIds });
      alert(res?.data?.message || "✅ खाली एंट्री हटा दी गईं!");
      loadCategories();
      loadSubCategories();
      loadBrands();
      loadMastersSummary();
    } catch (err) {
      alert("हटाने में समस्या आई: " + (err?.response?.data?.message || err.message));
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold text-gray-900">Settings</h1>
        <p className="text-gray-600 mt-1">Manage application settings and master data</p>
      </div>

      {/* Quick Links */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-7 gap-4">
        <button onClick={() => navigate("/settings/profile")} className="p-4 bg-gradient-to-br from-blue-50 to-indigo-100 border border-blue-200 rounded-xl shadow-sm hover:shadow-md transition flex flex-col items-center gap-2 text-center group">
          <div className="p-2.5 bg-blue-600 rounded-full text-white shadow-sm group-hover:scale-110 transition"><Users size={22} /></div>
          <span className="font-bold text-blue-900 text-sm">👤 Profile & Password</span>
        </button>
        <button onClick={() => navigate("/settings/app")} className="p-4 bg-white border rounded-xl shadow-sm hover:shadow-md transition flex flex-col items-center gap-2 text-center">
          <div className="p-2 bg-blue-50 rounded-full text-blue-600"><Settings size={24} /></div>
          <span className="font-medium text-gray-700 text-sm">App Settings</span>
        </button>
        <button onClick={() => navigate("/settings/staff")} className="p-4 bg-white border rounded-xl shadow-sm hover:shadow-md transition flex flex-col items-center gap-2 text-center">
          <div className="p-2 bg-green-50 rounded-full text-green-600"><Users size={24} /></div>
          <span className="font-medium text-gray-700">Staff Management</span>
        </button>
        <button onClick={() => navigate("/settings/web")} className="p-4 bg-white border rounded-xl shadow-sm hover:shadow-md transition flex flex-col items-center gap-2 text-center">
          <div className="p-2 bg-purple-50 rounded-full text-purple-600"><Globe size={24} /></div>
          <span className="font-medium text-gray-700">Web Preferences</span>
        </button>
        <button onClick={() => navigate("/settings/backup")} className="p-4 bg-white border rounded-xl shadow-sm hover:shadow-md transition flex flex-col items-center gap-2 text-center">
          <div className="p-2 bg-orange-50 rounded-full text-orange-600"><Database size={24} /></div>
          <span className="font-medium text-gray-700">Backup & Restore</span>
        </button>
        <button onClick={() => navigate("/inventory/masters")} className="p-4 bg-white border rounded-xl shadow-sm hover:shadow-md transition flex flex-col items-center gap-2 text-center">
          <div className="p-2 bg-indigo-50 rounded-full text-indigo-600"><Scale size={24} /></div>
          <span className="font-medium text-gray-700">Unit Settings</span>
        </button>
        <button onClick={() => navigate("/settings/whatsapp")} className="p-4 bg-white border rounded-xl shadow-sm hover:shadow-md transition flex flex-col items-center gap-2 text-center">
          <div className="p-2 bg-green-50 rounded-full text-green-600"><MessageCircle size={24} /></div>
          <span className="font-medium text-gray-700">WhatsApp API</span>
        </button>
      </div>

      <div className="border-t pt-6">
        <h2 className="text-xl font-bold text-gray-900 mb-4">Master Data</h2>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-gray-200 overflow-x-auto">
        {[
          { id: "parties", label: "Parties" },
          { id: "categories", label: "Categories" },
          { id: "subCategories", label: "Sub-Categories" },
        { id: "brands", label: "Brands / Companies" },
        { id: "imports", label: "Import History" }
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2 font-medium border-b-2 transition whitespace-nowrap ${
              activeTab === tab.id
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-gray-600 hover:text-gray-900"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* PARTIES TAB */}
      {activeTab === "parties" && (
        <div className="space-y-4">
          <button
            onClick={() => {
              setPartyForm({ name: "", partyType: "both", mobileNumber: "", address: "", gstNumber: "", contactPerson: "" });
              setEditingPartyId(null);
              setShowPartyForm(!showPartyForm);
            }}
            className="flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700"
          >
            <Plus size={20} />
            Add Party
          </button>

          {showPartyForm && (
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
              <h2 className="text-xl font-bold mb-4">{editingPartyId ? "Edit Party" : "Add New Party"}</h2>
              <form onSubmit={handleAddParty} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <input
                    type="text"
                    placeholder="Party Name *"
                    value={partyForm.name}
                    onChange={(e) => setPartyForm({ ...partyForm, name: e.target.value })}
                    className="px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    required
                  />
                  <select
                    value={partyForm.partyType}
                    onChange={(e) => setPartyForm({ ...partyForm, partyType: e.target.value })}
                    className="px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="both">Both (Supplier & Customer)</option>
                    <option value="supplier">Supplier</option>
                    <option value="customer">Customer</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Mobile Number (Optional)"
                    value={partyForm.mobileNumber}
                    onChange={(e) => setPartyForm({ ...partyForm, mobileNumber: e.target.value })}
                    className="px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <input
                    type="text"
                    placeholder="GST Number"
                    value={partyForm.gstNumber}
                    onChange={(e) => setPartyForm({ ...partyForm, gstNumber: e.target.value })}
                    className="px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <input
                    type="text"
                    placeholder="Contact Person"
                    value={partyForm.contactPerson}
                    onChange={(e) => setPartyForm({ ...partyForm, contactPerson: e.target.value })}
                    className="px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <textarea
                  placeholder="Address *"
                  value={partyForm.address}
                  onChange={(e) => setPartyForm({ ...partyForm, address: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  rows="2"
                  required
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    {editingPartyId ? "Update Party" : "Add Party"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowPartyForm(false);
                      setEditingPartyId(null);
                    }}
                    className="px-6 py-2 border border-gray-300 rounded-lg hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="bg-gray-50 border-b">
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Name</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Mobile</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">GST</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Type</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-600 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody>
                {parties.length > 0 ? (
                  parties.map((party) => (
                    <tr key={party._id} className="border-b hover:bg-gray-50">
                      <td className="px-6 py-3 font-medium">{party.name}</td>
                      <td className="px-6 py-3">{party.mobileNumber}</td>
                      <td className="px-6 py-3">{party.gstNumber || "-"}</td>
                      <td className="px-6 py-3 text-sm">
                        <span className="bg-blue-100 text-blue-800 px-2 py-1 rounded">
                          {party.partyType}
                        </span>
                      </td>
                      <td className="px-6 py-3 text-center flex justify-center gap-2">
                        <button onClick={() => handleEditParty(party)} className="p-2 text-blue-600 hover:bg-blue-50 rounded">
                          <Edit size={18} />
                        </button>
                        <button
                          onClick={() => handleDeleteParty(party._id)}
                          className="p-2 text-red-600 hover:bg-red-50 rounded"
                        >
                          <Trash2 size={18} />
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="5" className="px-6 py-8 text-center text-gray-500">
                      No parties added yet
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CATEGORIES TAB */}
      {activeTab === "categories" && (() => {
        const displayCategories = mastersSummary.categories.length > 0 ? mastersSummary.categories : categories.map((c) => ({ ...c, productCount: 0, totalStock: 0 }));
        const unusedCount = displayCategories.filter((c) => Number(c.productCount || 0) === 0 && c._id).length;
        return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-blue-50/70 border border-blue-200 p-4 rounded-xl">
            <div className="text-xs sm:text-sm text-slate-700 space-y-0.5">
              <p className="font-bold text-slate-900">कुल श्रेणियां: {displayCategories.length} • कुल सामान: {mastersSummary.totalProducts}</p>
              <p className="text-slate-600">किसी भी श्रेणी के आइटम्स देखने या Bulk में बदलने के लिए उसके आइटम काउंट पर क्लिक करें।</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {mastersSummary.unassignedCounts?.noCategory > 0 && (
                <button
                  onClick={() => navigate("/inventory?category=__EMPTY__")}
                  className="px-3 py-2 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-lg text-xs font-bold border border-amber-300"
                >
                  ⚠️ बिना श्रेणी ({mastersSummary.unassignedCounts.noCategory}) देखें
                </button>
              )}
              {unusedCount > 0 && (
                <button
                  onClick={() => handleDeleteAllUnused("category", displayCategories)}
                  className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-xs font-bold border border-rose-200"
                >
                  🗑️ {unusedCount} खाली (0 आइटम) हटाएं
                </button>
              )}
              <button
                onClick={() => {
                  setCategoryForm({ name: "", description: "" });
                  setEditingCategoryId(null);
                  setShowCategoryForm(!showCategoryForm);
                }}
                className="flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 text-xs sm:text-sm font-bold"
              >
                <Plus size={18} />
                Add Category
              </button>
            </div>
          </div>

          {showCategoryForm && (
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
              <h2 className="text-xl font-bold mb-4">{editingCategoryId ? "Edit Category" : "Add New Category"}</h2>
              <form onSubmit={handleAddCategory} className="space-y-4">
                <input
                  type="text"
                  placeholder="Category Name *"
                  value={categoryForm.name}
                  onChange={(e) => setCategoryForm({ ...categoryForm, name: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  required
                />
                <textarea
                  placeholder="Description"
                  value={categoryForm.description}
                  onChange={(e) => setCategoryForm({ ...categoryForm, description: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  rows="2"
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                  >
                    {editingCategoryId ? "Update Category" : "Add Category"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCategoryForm(false);
                      setEditingCategoryId(null);
                    }}
                    className="px-6 py-2 border border-gray-300 rounded-lg hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="bg-gray-50 border-b">
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Category Name</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Linked Items (क्लिक करें)</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Description</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-600 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody>
                {displayCategories.length > 0 ? (
                  displayCategories.map((category) => (
                    <tr key={category._id || category.name} className="border-b hover:bg-gray-50">
                      <td className="px-6 py-3 font-medium">
                        <span>{category.name}</span>
                        {category.isProductOnly && <span className="ml-2 text-[10px] bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-full font-bold">प्रोडक्ट से</span>}
                      </td>
                      <td className="px-6 py-3">
                        {Number(category.productCount || 0) > 0 ? (
                          <button
                            onClick={() => navigate(`/inventory?category=${encodeURIComponent(category.name)}`)}
                            className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-full text-xs font-bold cursor-pointer transition"
                            title="इस श्रेणी के सभी आइटम देखें व Bulk Edit करें"
                          >
                            📦 {category.productCount} आइटम्स (स्टॉक: {Number(category.totalStock || 0).toLocaleString('en-IN')}) →
                          </button>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-1 bg-gray-100 text-gray-500 rounded-full text-xs font-semibold">
                            ⚠️ 0 आइटम्स (खाली)
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-3 text-sm text-gray-600">{category.description || "-"}</td>
                      <td className="px-6 py-3 text-center flex justify-center gap-2">
                        <button
                          onClick={() => handleRenameMasterAcrossProducts("category", category)}
                          className="p-2 text-blue-600 hover:bg-blue-50 rounded"
                          title="नाम बदलें (सभी जुड़े आइटम्स सहित)"
                        >
                          <Edit size={18} />
                        </button>
                        <button
                          onClick={() => handleDeleteCategory(category)}
                          className="p-2 text-red-600 hover:bg-red-50 rounded"
                          title="हटाएं"
                        >
                          <Trash2 size={18} />
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="4" className="px-6 py-8 text-center text-gray-500">
                      No categories added yet
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        );
      })()}

      {/* SUB-CATEGORIES TAB */}
      {activeTab === "subCategories" && (() => {
        const displaySubCategories = mastersSummary.subCategories.length > 0 ? mastersSummary.subCategories : subCategories.map((s) => ({ ...s, productCount: 0, totalStock: 0 }));
        const unusedCount = displaySubCategories.filter((s) => Number(s.productCount || 0) === 0 && s._id).length;
        return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-indigo-50/70 border border-indigo-200 p-4 rounded-xl">
            <div className="text-xs sm:text-sm text-slate-700 space-y-0.5">
              <p className="font-bold text-slate-900">कुल सब-कैटेगरी (ग्रुप): {displaySubCategories.length} • कुल सामान: {mastersSummary.totalProducts}</p>
              <p className="text-slate-600">बिना ग्रुप वाले आइटम्स चुनकर एक साथ Bulk में Sub-Category असाइन करने के लिए पीले बटन पर क्लिक करें।</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {mastersSummary.unassignedCounts?.noSubCategory > 0 && (
                <button
                  onClick={() => navigate("/inventory?subCategory=__EMPTY__")}
                  className="px-3 py-2 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-lg text-xs font-bold border border-amber-300"
                >
                  ⚠️ बिना सब-कैटेगरी ({mastersSummary.unassignedCounts.noSubCategory}) देखें / जोड़ें
                </button>
              )}
              {unusedCount > 0 && (
                <button
                  onClick={() => handleDeleteAllUnused("subCategory", displaySubCategories)}
                  className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-xs font-bold border border-rose-200"
                >
                  🗑️ {unusedCount} खाली (0 आइटम) हटाएं
                </button>
              )}
              <button
                onClick={() => {
                  setSubCategoryForm({ name: "", description: "" });
                  setEditingSubCategoryId(null);
                  setShowSubCategoryForm(!showSubCategoryForm);
                }}
                className="flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 text-xs sm:text-sm font-bold"
              >
                <Plus size={18} /> Add Sub-Category
              </button>
            </div>
          </div>

          {showSubCategoryForm && (
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
              <h2 className="text-xl font-bold mb-4">{editingSubCategoryId ? "Edit Sub-Category" : "Add New Sub-Category"}</h2>
              <form onSubmit={handleAddSubCategory} className="space-y-4">
                <input
                  type="text"
                  placeholder="Sub-Category Name *"
                  value={subCategoryForm.name}
                  onChange={(e) => setSubCategoryForm({ ...subCategoryForm, name: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  required
                />
                <textarea
                  placeholder="Description"
                  value={subCategoryForm.description}
                  onChange={(e) => setSubCategoryForm({ ...subCategoryForm, description: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  rows="2"
                />
                <div className="flex gap-2">
                  <button type="submit" className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700">{editingSubCategoryId ? "Update Sub-Category" : "Add Sub-Category"}</button>
                  <button type="button" onClick={() => {
                    setShowSubCategoryForm(false);
                    setEditingSubCategoryId(null);
                  }} className="px-6 py-2 border border-gray-300 rounded-lg hover:bg-gray-50">Cancel</button>
                </div>
              </form>
            </div>
          )}

          <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="bg-gray-50 border-b">
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Sub-Category Name</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Linked Items (क्लिक करें)</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Description</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-600 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody>
                {displaySubCategories.length > 0 ? (
                  displaySubCategories.map((sub) => (
                    <tr key={sub._id || sub.name} className="border-b hover:bg-gray-50">
                      <td className="px-6 py-3 font-medium">
                        <span>{sub.name}</span>
                        {sub.isProductOnly && <span className="ml-2 text-[10px] bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-full font-bold">प्रोडक्ट से</span>}
                      </td>
                      <td className="px-6 py-3">
                        {Number(sub.productCount || 0) > 0 ? (
                          <button
                            onClick={() => navigate(`/inventory?subCategory=${encodeURIComponent(sub.name)}`)}
                            className="inline-flex items-center gap-1.5 px-3 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-full text-xs font-bold cursor-pointer transition"
                            title="इस ग्रुप के सभी आइटम देखें व Bulk Edit करें"
                          >
                            📦 {sub.productCount} आइटम्स (स्टॉक: {Number(sub.totalStock || 0).toLocaleString('en-IN')}) →
                          </button>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-1 bg-gray-100 text-gray-500 rounded-full text-xs font-semibold">
                            ⚠️ 0 आइटम्स (खाली)
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-3 text-sm text-gray-600">{sub.description || "-"}</td>
                      <td className="px-6 py-3 text-center flex justify-center gap-2">
                        <button onClick={() => handleRenameMasterAcrossProducts("subCategory", sub)} className="p-2 text-blue-600 hover:bg-blue-50 rounded" title="नाम बदलें">
                          <Edit size={18} />
                        </button>
                        <button onClick={() => handleDeleteSubCategory(sub)} className="p-2 text-red-600 hover:bg-red-50 rounded" title="हटाएं">
                          <Trash2 size={18} />
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr><td colSpan="4" className="px-6 py-8 text-center text-gray-500">No sub-categories added yet</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        );
      })()}

      {/* BRANDS TAB */}
      {activeTab === "brands" && (() => {
        const displayBrands = mastersSummary.brands.length > 0 ? mastersSummary.brands : brands.map((b) => ({ ...b, productCount: 0, totalStock: 0 }));
        const unusedCount = displayBrands.filter((b) => Number(b.productCount || 0) === 0 && b._id).length;
        return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-amber-50/70 border border-amber-200 p-4 rounded-xl">
            <div className="text-xs sm:text-sm text-slate-700 space-y-0.5">
              <p className="font-bold text-slate-900">कुल ब्रांड्स: {displayBrands.length} • कुल सामान: {mastersSummary.totalProducts}</p>
              <p className="text-slate-600">हर ब्रांड के आइटम्स की संख्या देखें, क्लिक करके सीधे उन आइटम्स को Bulk में एडिट करें, या 0 आइटम वाले खाली ब्रांड हटाएं।</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {mastersSummary.unassignedCounts?.noBrand > 0 && (
                <button
                  onClick={() => navigate("/inventory?brand=__EMPTY__")}
                  className="px-3 py-2 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-lg text-xs font-bold border border-amber-300"
                >
                  ⚠️ बिना ब्रांड ({mastersSummary.unassignedCounts.noBrand}) देखें / असाइन करें
                </button>
              )}
              {unusedCount > 0 && (
                <button
                  onClick={() => handleDeleteAllUnused("brand", displayBrands)}
                  className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-xs font-bold border border-rose-200"
                >
                  🗑️ {unusedCount} खाली (0 आइटम) हटाएं
                </button>
              )}
              <button
                onClick={() => {
                  setBrandForm({ name: "", description: "" });
                  setEditingBrandId(null);
                  setShowBrandForm(!showBrandForm);
                }}
                className="flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 text-xs sm:text-sm font-bold"
              >
                <Plus size={18} /> Add Brand
              </button>
            </div>
          </div>

          {showBrandForm && (
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
              <h2 className="text-xl font-bold mb-4">{editingBrandId ? "Edit Brand" : "Add New Brand / Company"}</h2>
              <form onSubmit={handleAddBrand} className="space-y-4">
                <input
                  type="text"
                  placeholder="Brand Name (e.g., Berger, Plasto) *"
                  value={brandForm.name}
                  onChange={(e) => setBrandForm({ ...brandForm, name: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  required
                />
                <textarea
                  placeholder="Description"
                  value={brandForm.description}
                  onChange={(e) => setBrandForm({ ...brandForm, description: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  rows="2"
                />
                <div className="flex gap-2">
                  <button type="submit" className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700">{editingBrandId ? "Update Brand" : "Add Brand"}</button>
                  <button type="button" onClick={() => {
                    setShowBrandForm(false);
                    setEditingBrandId(null);
                  }} className="px-6 py-2 border border-gray-300 rounded-lg hover:bg-gray-50">Cancel</button>
                </div>
              </form>
            </div>
          )}

          <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="bg-gray-50 border-b">
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Brand Name</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Linked Items (क्लिक करें)</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Description</th>
                  <th className="px-6 py-3 text-center text-xs font-semibold text-gray-600 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody>
                {displayBrands.length > 0 ? (
                  displayBrands.map((brand) => (
                    <tr key={brand._id || brand.name} className="border-b hover:bg-gray-50">
                      <td className="px-6 py-3 font-medium">
                        <span>{brand.name}</span>
                        {brand.isProductOnly && <span className="ml-2 text-[10px] bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-full font-bold">प्रोडक्ट से</span>}
                      </td>
                      <td className="px-6 py-3">
                        {Number(brand.productCount || 0) > 0 ? (
                          <button
                            onClick={() => navigate(`/inventory?brand=${encodeURIComponent(brand.name)}`)}
                            className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-full text-xs font-bold cursor-pointer transition"
                            title="इस ब्रांड के सभी आइटम देखें व Bulk Edit करें"
                          >
                            🏷️ {brand.productCount} आइटम्स (स्टॉक: {Number(brand.totalStock || 0).toLocaleString('en-IN')}) →
                          </button>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-1 bg-gray-100 text-gray-500 rounded-full text-xs font-semibold">
                            ⚠️ 0 आइटम्स (खाली)
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-3 text-sm text-gray-600">{brand.description || "-"}</td>
                      <td className="px-6 py-3 text-center flex justify-center gap-2">
                        <button onClick={() => handleRenameMasterAcrossProducts("brand", brand)} className="p-2 text-blue-600 hover:bg-blue-50 rounded" title="नाम बदलें (सभी जुड़े आइटम्स सहित)">
                          <Edit size={18} />
                        </button>
                        <button onClick={() => handleDeleteBrand(brand)} className="p-2 text-red-600 hover:bg-red-50 rounded" title="हटाएं">
                          <Trash2 size={18} />
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr><td colSpan="4" className="px-6 py-8 text-center text-gray-500">No brands added yet</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        );
      })()}

      {/* IMPORTS TAB */}
      {activeTab === "imports" && (
        <div className="space-y-4">
          <ImportHistoryManager />
        </div>
      )}

    </div>
  );
}

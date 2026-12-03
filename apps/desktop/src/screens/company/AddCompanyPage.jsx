import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../../services/api";
import { useCompany } from "../../contexts/CompanyContext";
import { BUSINESS_MODULE_OPTIONS } from "../../utils/businessMode";
import { Building2, CheckCircle2, ArrowRight, ShieldCheck, Landmark, Sparkles } from "lucide-react";

export default function AddCompanyPage({ onAdded }) {
  const navigate = useNavigate();
  const { companies = [], addCompany, selectCompany, refetchCompanies } = useCompany();
  const [activeStep, setActiveStep] = useState(1); // 1 = Essential Details (30s), 2 = Optional Tax & Bank
  const [loading, setLoading] = useState(false);
  const [inheritFromId, setInheritFromId] = useState("");

  const [form, setForm] = useState({
    name: "",
    legalName: "",
    logo: "",
    email: "",
    phone: "",
    address: "",
    gstNumber: "",
    gstType: "regular",
    website: "",
    panNumber: "",
    businessType: ["retail"],
    ownershipType: "Proprietorship",
    industryType: "multi-industry",
    modulesEnabled: [],
    businessDescription: "",
    bankName: "",
    accountName: "",
    accountNumber: "",
    ifscCode: "",
    upiId: "",
    customQrCode: "",
    caName: "",
    caPhone: ""
  });

  const handleChange = (e) =>
    setForm({ ...form, [e.target.name]: e.target.value });

  const handleInheritFirm = (chosenId) => {
    setInheritFromId(chosenId);
    if (!chosenId) return;
    const parent = (companies || []).find((c) => String(c._id || c.id) === String(chosenId));
    if (!parent) return;
    setForm((prev) => ({
      ...prev,
      legalName: parent.legalName || parent.name || prev.legalName,
      gstNumber: parent.gstNumber || prev.gstNumber,
      gstType: parent.gstType || prev.gstType,
      panNumber: parent.panNumber || prev.panNumber,
      bankName: parent.bankName || prev.bankName,
      accountName: parent.accountName || prev.accountName,
      accountNumber: parent.accountNumber || prev.accountNumber,
      ifscCode: parent.ifscCode || prev.ifscCode,
      upiId: parent.upiId || prev.upiId,
      caName: parent.caName || prev.caName,
      caPhone: parent.caPhone || prev.caPhone,
      address: prev.address || parent.address || "",
      phone: prev.phone || parent.phone || "",
    }));
  };

  const handleLogoUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1024 * 1024) {
      return alert("लोगो इमेज 1MB से छोटी होनी चाहिए।");
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      setForm((prev) => ({ ...prev, logo: reader.result || "" }));
    };
    reader.readAsDataURL(file);
  };

  const handleBusinessTypeChange = (type) => {
    setForm((prev) => {
      const currentTypes = Array.isArray(prev.businessType) ? prev.businessType : [];
      if (currentTypes.includes(type)) {
        return { ...prev, businessType: currentTypes.filter((t) => t !== type) };
      } else {
        return { ...prev, businessType: [...currentTypes, type] };
      }
    });
  };

  const handleModuleToggle = (moduleId) => {
    setForm((prev) => {
      const current = Array.isArray(prev.modulesEnabled) ? prev.modulesEnabled : [];
      const updated = current.includes(moduleId)
        ? current.filter((item) => item !== moduleId)
        : [...current, moduleId];

      return {
        ...prev,
        modulesEnabled: updated,
        industryType: updated.length > 0 ? updated.join(", ") : "multi-industry"
      };
    });
  };

  const handleSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!form.name.trim()) return alert("कृपया दुकान या ब्रांड का नाम दर्ज करें!");

    setLoading(true);
    try {
      const userStr = localStorage.getItem("user");
      let userObj = null;
      try { userObj = JSON.parse(userStr); } catch (err) {}

      const cleanMods = Array.isArray(form.modulesEnabled) ? form.modulesEnabled : [];
      // Clean, bulletproof payload
      const payload = {
        ...form,
        name: form.name.trim(),
        legalName: (form.legalName || "").trim(),
        logo: form.logo || "",
        gstType: (form.gstType || "regular").toLowerCase(),
        user: userObj?._id || userObj?.id || undefined,
        modulesEnabled: cleanMods,
        industryType: cleanMods.length > 0 ? cleanMods.join(", ") : form.industryType,
        enableGst: Boolean(form.gstNumber?.trim())
      };

      const res = await api.post("/api/company", payload);
      const newCompany = res.company || res.data || res;
      
      alert("🎉 कंपनी सफलतापूर्वक बन गई है!");
      onAdded && onAdded();
      
      if (newCompany?._id) {
        localStorage.setItem("companyId", newCompany._id);
        localStorage.setItem("selectedCompany", newCompany._id);
        localStorage.setItem("companyName", newCompany.name);
        try {
          if (addCompany) {
            addCompany(newCompany, true);
          } else {
            selectCompany && selectCompany(newCompany);
          }
        } catch (e) {}
        try { refetchCompanies && refetchCompanies(); } catch (e) {}
      }
      navigate("/dashboard");
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.message || err.response?.data?.error || "कंपनी बनाने में त्रुटि हुई!");
    } finally {
      setLoading(false);
    }
  };

  const industriesList = [
    { id: "restaurant", label: "🍽️ Restaurant & Cafe" },
    { id: "banquet", label: "🏰 Banquet & Catering" },
    { id: "gamezone", label: "🎮 Gamezone & FEC Hub" },
    { id: "supermarket", label: "🛒 Supermarket & Grocery" },
    { id: "electronics", label: "📱 Mobile & Electronics" },
    { id: "garments", label: "👗 Garments & Fashion" },
    { id: "hardware", label: "📐 Hardware & Sanitary" },
    { id: "wholesale", label: "📦 Wholesale & Distribution" }
  ];

  return (
    <div className="bg-white shadow-xl rounded-2xl p-6 md:p-8 max-w-3xl mx-auto mt-6 border border-slate-200">
      {/* Header */}
      <div className="border-b border-slate-200 pb-4 mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-md">
            <Building2 size={24} />
          </div>
          <div>
            <h2 className="text-xl md:text-2xl font-black text-slate-900">नई कंपनी या दुकान जोड़ें</h2>
            <p className="text-xs text-slate-500 font-medium">
              30 सेकंड में आसान ऑनबोर्डिंग • बैंक व CA डिटेल्स बाद में भी भर सकते हैं
            </p>
          </div>
        </div>

        {/* Step Indicator */}
        <div className="flex items-center gap-1.5 text-xs font-black">
          <button
            type="button"
            onClick={() => setActiveStep(1)}
            className={`px-3 py-1.5 rounded-lg transition ${activeStep === 1 ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600"}`}
          >
            Step 1: बुनियादी जानकारी
          </button>
          <button
            type="button"
            onClick={() => setActiveStep(2)}
            className={`px-3 py-1.5 rounded-lg transition ${activeStep === 2 ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600"}`}
          >
            Step 2: टैक्स व बैंक (Optional)
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* STEP 1: ESSENTIAL DETAILS (30 Seconds Fast Onboarding) */}
        {activeStep === 1 && (
          <div className="space-y-6 animate-in fade-in duration-200">
            {companies.filter((c) => !c.isDemo).length > 0 && (
              <div className="p-3.5 bg-indigo-50/80 border border-indigo-200 rounded-xl">
                <label className="block text-xs font-black text-indigo-900 mb-1.5">
                  🏢 क्या यह किसी मौजूदा फर्म का नया ब्रांड / यूनिट है? (Optional - Legal/GST/Bank कॉपी करें)
                </label>
                <select
                  value={inheritFromId}
                  onChange={(e) => handleInheritFirm(e.target.value)}
                  className="w-full p-2.5 border border-indigo-200 rounded-xl text-xs font-bold text-slate-800 bg-white"
                >
                  <option value="">-- नई स्वतंत्र कंपनी / फर्म बनाएं --</option>
                  {companies.filter((c) => !c.isDemo).map((c) => (
                    <option key={c._id || c.id} value={c._id || c.id}>
                      {c.legalName || c.name} {c.gstNumber ? `(GST: ${c.gstNumber})` : ""}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-indigo-700 mt-1">
                  जैसे फर्म का नाम Shri Ganesh Ventures और नया ब्रांड Bee Verse — चुनने पर GSTIN, PAN और बैंक विवरण अपने आप भर जाएंगे।
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-black text-slate-900 uppercase tracking-wide mb-1.5">
                  दुकान / ब्रांड का नाम (Brand / Trade Name) <span className="text-red-500">*</span>
                </label>
                <input
                  name="name"
                  placeholder="e.g. Bee Verse / Royal Restro"
                  value={form.name}
                  onChange={handleChange}
                  className="border-2 border-slate-300 focus:border-blue-500 p-3 rounded-xl w-full text-sm font-bold text-slate-800 outline-none transition"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-black text-slate-900 uppercase tracking-wide mb-1.5">
                  कानूनी / रजिस्टर्ड GST फर्म का नाम (Legal Firm Name)
                </label>
                <input
                  name="legalName"
                  placeholder="e.g. Shri Ganesh Ventures (यदि ब्रांड नाम से अलग हो)"
                  value={form.legalName}
                  onChange={handleChange}
                  className="border border-slate-300 focus:border-indigo-500 p-3 rounded-xl w-full text-sm font-bold text-slate-800 outline-none transition"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 p-3 bg-slate-50 border border-slate-200 rounded-xl">
              {form.logo ? (
                <img src={form.logo} alt="Brand Logo" className="w-14 h-14 rounded-xl object-cover border border-slate-300 bg-white" />
              ) : (
                <div className="w-14 h-14 rounded-xl border border-dashed border-slate-300 bg-white flex items-center justify-center text-xs font-bold text-slate-400">
                  Logo
                </div>
              )}
              <div className="flex-1 min-w-[200px]">
                <label className="block text-xs font-black text-slate-800 mb-1">
                  ब्रांड / कंपनी लोगो (Logo for Bills & Statements)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleLogoUpload}
                    className="text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
                  />
                  {form.logo && (
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, logo: "" }))}
                      className="text-xs font-bold text-red-600 hover:underline"
                    >
                      हटाएं
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-black text-slate-900 uppercase tracking-wide mb-1.5">
                  मोबाइल नंबर (व्हाट्सएप) <span className="text-red-500">*</span>
                </label>
                <input
                  name="phone"
                  placeholder="e.g. 9876543210"
                  value={form.phone}
                  onChange={handleChange}
                  className="border border-slate-300 p-2.5 rounded-xl w-full text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-black text-slate-900 uppercase tracking-wide mb-1.5">
                  ईमेल एड्रेस
                </label>
                <input
                  name="email"
                  placeholder="e.g. business@gmail.com"
                  type="email"
                  value={form.email}
                  onChange={handleChange}
                  className="border border-slate-300 p-2.5 rounded-xl w-full text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {/* Business Type Dropdown */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-black text-slate-900 uppercase tracking-wide mb-1.5">
                  मुख्य बिज़नेस का प्रकार (Business Category)
                </label>
                <select
                  value={(Array.isArray(form.businessType) && form.businessType[0]) || "retail"}
                  onChange={(e) => {
                    const val = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      businessType: [val],
                      modulesEnabled: prev.modulesEnabled?.length > 0 ? prev.modulesEnabled : [val],
                      industryType: (prev.modulesEnabled?.length > 0 ? prev.modulesEnabled : [val]).join(", "),
                    }));
                  }}
                  className="border border-slate-300 p-2.5 rounded-xl w-full text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500 bg-white text-slate-800"
                >
                  {industriesList.map((ind) => (
                    <option key={ind.id} value={ind.id}>
                      {ind.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-black text-slate-900 uppercase tracking-wide mb-1.5">
                  बिज़नेस मॉड्यूल चुनें (Dropdown)
                </label>
                <select
                  value={(form.modulesEnabled && form.modulesEnabled[0]) || ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) {
                      setForm((prev) => ({ ...prev, modulesEnabled: [], industryType: "multi-industry" }));
                      return;
                    }
                    setForm((prev) => {
                      const extras = (prev.modulesEnabled || []).slice(1).filter((m) => m !== val);
                      const next = [val, ...extras];
                      return { ...prev, modulesEnabled: next, industryType: next.join(", ") };
                    });
                  }}
                  className="border border-slate-300 p-2.5 rounded-xl w-full text-xs font-bold outline-none focus:ring-2 focus:ring-indigo-500 bg-white text-slate-800"
                >
                  <option value="">-- मॉड्यूल चुनें --</option>
                  {BUSINESS_MODULE_OPTIONS.map((module) => (
                    <option key={module.id} value={module.id}>
                      {module.label}
                    </option>
                  ))}
                </select>
                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                  <select
                    value=""
                    onChange={(e) => {
                      if (e.target.value) handleModuleToggle(e.target.value);
                    }}
                    className="border border-slate-200 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-700 bg-slate-50"
                  >
                    <option value="">+ अतिरिक्त मॉड्यूल जोड़ें (Combo Business)</option>
                    {BUSINESS_MODULE_OPTIONS.filter((m) => !(form.modulesEnabled || []).includes(m.id)).map((module) => (
                      <option key={module.id} value={module.id}>
                        {module.label}
                      </option>
                    ))}
                  </select>
                  {(form.modulesEnabled || []).slice(1).map((modId) => {
                    const mInfo = BUSINESS_MODULE_OPTIONS.find((m) => m.id === modId);
                    return (
                      <span
                        key={modId}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold"
                      >
                        <span>{mInfo?.label || modId}</span>
                        <button type="button" onClick={() => handleModuleToggle(modId)} className="text-indigo-500 hover:text-rose-600 font-black">
                          ×
                        </button>
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-black text-slate-900 uppercase tracking-wide mb-1.5">
                दुकान / गोदाम का पता
              </label>
              <textarea
                name="address"
                placeholder="e.g. Shop No. 12, Main Market, Raipur (CG)"
                value={form.address}
                onChange={handleChange}
                className="border border-slate-300 p-2.5 rounded-xl w-full text-xs font-medium outline-none focus:ring-2 focus:ring-blue-500"
                rows="2"
              />
            </div>

            {/* Buttons */}
            <div className="flex justify-between items-center pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setActiveStep(2)}
                className="text-xs font-bold text-slate-500 hover:text-blue-600 flex items-center gap-1"
              >
                टैक्स व बैंक डिटेल्स जोड़ें (Optional) →
              </button>

              <button
                type="submit"
                disabled={loading}
                className="px-6 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-black text-xs rounded-xl shadow-lg flex items-center gap-2 transition"
              >
                {loading ? "कंपनी बनाई जा रही है..." : "कंपनी बनाएँ और शुरू करें →"}
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: OPTIONAL TAX & BANK DETAILS */}
        {activeStep === 2 && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-800 flex items-center gap-2">
              <Sparkles size={16} className="text-blue-600 shrink-0" />
              <span>यह सभी डिटेल्स वैकल्पिक (Optional) हैं। आप इन्हें कभी भी ऐप सेटिंग्स से बदल सकते हैं।</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">GSTIN Number</label>
                <input
                  name="gstNumber"
                  placeholder="e.g. 22AAAAA0000A1Z5"
                  value={form.gstNumber}
                  onChange={handleChange}
                  className="border border-slate-300 p-2.5 rounded-xl w-full text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">PAN Number</label>
                <input
                  name="panNumber"
                  placeholder="e.g. ABCDE1234F"
                  value={form.panNumber}
                  onChange={handleChange}
                  className="border border-slate-300 p-2.5 rounded-xl w-full text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">बैंक का नाम</label>
                <input
                  name="bankName"
                  placeholder="e.g. HDFC Bank"
                  value={form.bankName}
                  onChange={handleChange}
                  className="border border-slate-300 p-2.5 rounded-xl w-full text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">खाता नंबर (Account No.)</label>
                <input
                  name="accountNumber"
                  placeholder="e.g. 50200012345678"
                  value={form.accountNumber}
                  onChange={handleChange}
                  className="border border-slate-300 p-2.5 rounded-xl w-full text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">IFSC Code</label>
                <input
                  name="ifscCode"
                  placeholder="e.g. HDFC0001234"
                  value={form.ifscCode}
                  onChange={handleChange}
                  className="border border-slate-300 p-2.5 rounded-xl w-full text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">UPI ID (QR Payment)</label>
                <input
                  name="upiId"
                  placeholder="e.g. mybusiness@upi"
                  value={form.upiId}
                  onChange={handleChange}
                  className="border border-slate-300 p-2.5 rounded-xl w-full text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {/* Navigation Buttons */}
            <div className="flex justify-between items-center pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setActiveStep(1)}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition"
              >
                ← Step 1 पर वापस जाएँ
              </button>

              <button
                type="submit"
                disabled={loading}
                className="px-6 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-black text-xs rounded-xl shadow-lg flex items-center gap-2 transition"
              >
                {loading ? "कंपनी बनाई जा रही है..." : "सहेजें और डैशबोर्ड खोलें →"}
              </button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

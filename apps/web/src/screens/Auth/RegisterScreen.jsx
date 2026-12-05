import React, { useState, useEffect } from "react";
import { useNavigate, Link } from "react-router-dom";
import { Eye, EyeOff, Smartphone, Mail, Building2, Lock, User } from "lucide-react";
import api from "../../services/api";
import { persistAuthSession } from "@repo/shared";

export default function RegisterScreen() {
  const [step, setStep] = useState(1); // 1: Register, 2: OTP
  const [userId, setUserId] = useState(null);
  const [otp, setOtp] = useState("");
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    phone: "",
    businessName: "",
    legalName: "",
    industryType: "general",
    modulesEnabled: ["general"],
  });

  const REGISTER_MODULE_OPTIONS = [
    { id: "general", label: "🏪 सामान्य व्यापार" },
    { id: "hardware", label: "🔧 हार्डवेयर व इलेक्ट्रिकल्स" },
    { id: "gamezone", label: "🎮 गेमज़ोन / VR" },
    { id: "restaurant", label: "🍽️ रेस्टोरेंट / कैफे" },
    { id: "supermarket", label: "🛒 किराना / मार्ट" },
    { id: "electronics", label: "📱 मोबाइल / इलेक्ट्रॉनिक्स" },
    { id: "garments", label: "👗 कपड़ा / गारमेंट्स" },
    { id: "banquet", label: "🏰 बैंक्वेट / होटल" },
    { id: "pharma", label: "💊 मेडिकल / फार्मा" },
    { id: "service", label: "💇‍♀️ सैलून / सर्विस" },
  ];

  const toggleRegisterModule = (modId) => {
    setForm((prev) => {
      const current = Array.isArray(prev.modulesEnabled) ? prev.modulesEnabled : [];
      let next = current.includes(modId)
        ? current.filter((m) => m !== modId)
        : [...current.filter((m) => modId === "general" ? true : m !== "general"), modId];
      if (next.length === 0) next = ["general"];
      return {
        ...prev,
        modulesEnabled: next,
        industryType: next.join(", "),
      };
    });
  };
  const [showPassword, setShowPassword] = useState(false);
  const [msg, setMsg] = useState("");
  const [isError, setIsError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [timer, setTimer] = useState(0);

  const navigate = useNavigate();

  const handleChange = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  const finishInstantLogin = (data) => {
    const token = data?.token;
    const userObj = data?.user;
    if (!token) return false;

    localStorage.removeItem("isGuestMode");
    localStorage.removeItem("isDemoActive");
    localStorage.removeItem("companyId");
    localStorage.removeItem("selectedCompany");
    localStorage.removeItem("categories");
    localStorage.removeItem("subCategories");
    localStorage.setItem("authToken", token);
    localStorage.setItem("token", token);
    localStorage.setItem("last_login_timestamp", String(Date.now()));

    if (userObj) {
      const rawCoId = userObj.companyId || userObj.company;
      if (rawCoId) {
        localStorage.setItem("companyId", String(rawCoId));
        localStorage.setItem("selectedCompany", String(rawCoId));
      }
      localStorage.setItem("user", JSON.stringify({ ...userObj, _id: userObj._id || userObj.id, companyId: rawCoId }));
      persistAuthSession({ token, user: { ...userObj, _id: userObj._id || userObj.id, companyId: rawCoId }, companyId: rawCoId });
    } else {
      persistAuthSession({ token });
    }

    const isInAppWebView = typeof navigator !== "undefined" && /VyaparBookApp/i.test(navigator.userAgent || "");
    const isMobile = window.innerWidth < 768 || isInAppWebView || localStorage.getItem("preferred_app_mode") === "mobile";
    navigate(isMobile ? "/m" : "/dashboard");
    return true;
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    setMsg("");
    setIsError(false);

    if (!form.phone.trim() && !form.email.trim()) {
      setIsError(true);
      setMsg("कृपया मोबाइल नंबर या Gmail ID में से कम से कम एक दर्ज करें।");
      return;
    }
    if (!form.password.trim() || form.password.trim().length < 4) {
      setIsError(true);
      setMsg("कृपया कम से कम 4 अक्षरों का पासवर्ड दर्ज करें।");
      return;
    }

    setLoading(true);
    try {
      const res = await api.post("/api/auth/register", { ...form, skipOtp: true });
      const data = res.data || res;

      if (data?.instantLogin && data?.token) {
        setIsError(false);
        setMsg(data?.message || "नया बिज़नेस खाता सफलतापूर्वक बन गया! लॉगिन हो रहा है...");
        finishInstantLogin(data);
        return;
      }

      if (data?.token) {
        finishInstantLogin(data);
        return;
      }

      if (data?.requiresVerification && (data?.userId || data?.id)) {
        setUserId(data.userId || data.id);
        setOtpSent(true);
        setStep(2);
        setTimer(60);
      } else if (data?.success) {
        setMsg("रजिस्ट्रेशन सफल रहा! लॉगिन हो रहा है...");
        navigate("/login");
      } else {
        setIsError(true);
        setMsg(data?.message || "रजिस्ट्रेशन पूरा नहीं हो सका। पुनः प्रयास करें।");
      }
    } catch (err) {
      const errData = err.response?.data || err;
      if (errData?.requiresVerification && (errData?.userId || errData?.id)) {
        setUserId(errData.userId || errData.id);
        setOtpSent(true);
        setStep(2);
        setTimer(60);
        setIsError(false);
        setMsg(errData.message || "कृपया ईमेल पर भेजा गया OTP दर्ज करें।");
      } else {
        setIsError(true);
        setMsg(errData?.message || err.message || "रजिस्ट्रेशन विफल रहा। पुनः प्रयास करें।");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMsg("");
    setIsError(false);
    try {
      const res = await api.post("/api/auth/verify-otp", { userId, otp });
      const data = res.data || res;
      if (data?.success || (data?.message && data.message.includes("verified successfully"))) {
        alert("खाता सफलतापूर्वक सत्यापित हो गया! 🎉 अब लॉगिन करें।");
        navigate("/login");
      } else {
        setIsError(true);
        setMsg(data?.message || "गलत OTP।");
      }
    } catch (err) {
      const errData = err.response?.data || err;
      setIsError(true);
      setMsg(errData?.message || err.message || "अमान्य या एक्सपायर OTP।");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let interval;
    if (timer > 0) {
      interval = setInterval(() => setTimer((prev) => prev - 1), 1000);
    }
    return () => clearInterval(interval);
  }, [timer]);

  const handleResendOtp = async () => {
    if (timer > 0) return;
    setLoading(true);
    setMsg("");
    try {
      const res = await api.post("/api/auth/register", form);
      const data = res.data || res;
      if (data?.requiresVerification) {
        setOtpSent(true);
        setTimer(60);
        alert("नया OTP आपके ईमेल पर भेज दिया गया है!");
      }
    } catch (err) {
      setIsError(true);
      setMsg("OTP दोबारा भेजने में समस्या आई।");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex justify-center items-center min-h-screen bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-950 py-10 px-4">
      <div className="w-full max-w-md space-y-6">
        {/* Step 1: Register Box */}
        <div
          className={`bg-white p-6 sm:p-7 rounded-2xl shadow-2xl transition-all duration-300 ${
            step === 2 ? "opacity-50 pointer-events-none grayscale border-l-4 border-gray-400" : "border-l-4 border-blue-600"
          }`}
        >
          <form onSubmit={handleRegister} className="space-y-3">
            <div>
              <h2 className="text-2xl font-black text-slate-900">नया बिज़नेस खाता बनाएँ</h2>
              <p className="text-xs text-slate-600 mt-1 font-medium">
                सिर्फ <b>मोबाइल नंबर + पासवर्ड</b> से भी तुरंत ID बन जाएगी (Gmail बाद में भी जोड़ सकते हैं)।
              </p>
            </div>

            <div className="relative">
              <Smartphone size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="tel"
                name="phone"
                value={form.phone}
                placeholder="मोबाइल नंबर (जैसे 9876543210)"
                onChange={handleChange}
                className="border border-slate-300 pl-9 pr-3 py-2.5 w-full rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50 text-sm font-semibold"
              />
            </div>

            <div className="relative">
              <Mail size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="email"
                name="email"
                value={form.email}
                placeholder="Gmail ID (वैकल्पिक — न हो तो खाली छोड़ें)"
                onChange={handleChange}
                className="border border-slate-300 pl-9 pr-3 py-2.5 w-full rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50 text-sm"
              />
            </div>

            <div className="relative">
              <Lock size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type={showPassword ? "text" : "password"}
                name="password"
                value={form.password}
                placeholder="पासवर्ड बनाएँ (कम से कम 4 अक्षर) *"
                onChange={handleChange}
                className="border border-slate-300 pl-9 pr-11 py-2.5 w-full rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50 text-sm font-semibold"
                required
              />
              <button
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700"
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="relative">
                <User size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  name="name"
                  value={form.name}
                  placeholder="आपका नाम (वैकल्पिक)"
                  onChange={handleChange}
                  className="border border-slate-300 pl-8 pr-3 py-2.5 w-full rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50 text-xs"
                />
              </div>
              <div className="relative">
                <Building2 size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  name="businessName"
                  value={form.businessName}
                  placeholder="दुकान / ब्रांड नाम (जैसे: Bee Verse)"
                  onChange={handleChange}
                  className="border border-slate-300 pl-8 pr-3 py-2.5 w-full rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50 text-xs"
                />
              </div>
            </div>

            <div className="relative">
              <Building2 size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-indigo-400" />
              <input
                type="text"
                name="legalName"
                value={form.legalName}
                placeholder="कानूनी / GST फर्म नाम (वैकल्पिक — जैसे: Shri Ganesh Ventures)"
                onChange={handleChange}
                className="border border-slate-300 pl-8 pr-3 py-2 w-full rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50 text-xs"
              />
            </div>

            <div>
              <p className="text-[11px] font-bold text-slate-700 mb-1.5">
                बिज़नेस प्रकार चुनें (1 या एक से अधिक चुन सकते हैं):
              </p>
              <div className="grid grid-cols-2 gap-1.5 max-h-40 overflow-y-auto p-1 border border-slate-200 rounded-xl bg-slate-50">
                {REGISTER_MODULE_OPTIONS.map((opt) => {
                  const selected = Array.isArray(form.modulesEnabled) && form.modulesEnabled.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => toggleRegisterModule(opt.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-left border transition cursor-pointer ${
                        selected
                          ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                          : "bg-white text-slate-700 border-slate-200 hover:border-indigo-300"
                      }`}
                    >
                      {selected ? "✓ " : ""}{opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              disabled={loading || step === 2}
              className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white w-full py-3 rounded-xl transition font-black text-sm shadow-lg cursor-pointer"
            >
              {loading && step === 1
                ? "खाता बन रहा है..."
                : "⚡ नया खाता बनाएँ व तुरंत लॉगिन हों"}
            </button>

            {step === 1 && msg && (
              <p className={`mt-2 text-center text-xs font-bold ${isError ? "text-red-600" : "text-emerald-600"}`}>
                {msg}
              </p>
            )}

            <p className="pt-2 text-center text-xs text-gray-600">
              पहले से खाता है?{" "}
              <Link to="/login" className="text-blue-600 hover:underline font-bold">
                यहाँ लॉगिन करें (Login)
              </Link>
            </p>
          </form>
        </div>

        {otpSent && (
          <div className="bg-white p-6 rounded-2xl shadow-xl transition-all duration-300 border-l-4 border-green-500">
            <form onSubmit={handleVerifyOtp}>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-bold text-gray-800">2. Verify OTP</h2>
                <span className="bg-green-100 text-green-700 text-xs font-bold px-2 py-1 rounded animate-pulse">OTP Sent!</span>
              </div>
              <p className="text-sm text-gray-600 mb-4 font-medium">अपने ईमेल पर आया 6-अंकों का कोड दर्ज करें।</p>
              <input
                type="text"
                maxLength="6"
                placeholder="Enter 6-digit OTP"
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                className="border border-gray-300 p-4 w-full mb-4 rounded-lg text-center tracking-[0.7em] text-2xl font-black focus:outline-none focus:ring-2 focus:ring-green-500 bg-gray-50"
                required
              />
              <button
                disabled={loading}
                className="bg-green-600 hover:bg-green-700 text-white w-full py-3 rounded-lg transition font-bold shadow-sm disabled:bg-gray-400"
              >
                {loading ? "वेरीफाई हो रहा है..." : "वेरीफाई करें और लॉगिन हों"}
              </button>

              <div className="mt-4 text-center">
                <button
                  type="button"
                  disabled={timer > 0 || loading}
                  onClick={handleResendOtp}
                  className="text-blue-600 hover:underline font-semibold disabled:text-gray-400 disabled:no-underline text-sm transition"
                >
                  {timer > 0 ? `Resend OTP in ${timer}s` : "OTP नहीं मिला? दोबारा भेजें"}
                </button>
              </div>
              {msg && <p className="mt-3 text-center text-sm font-medium text-red-500">{msg}</p>}
            </form>
          </div>
        )}
      </div>
    </div>
  );
}

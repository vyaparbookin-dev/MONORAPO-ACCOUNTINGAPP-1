import React, { useState, useEffect } from "react";
import { Mail, Smartphone, User, Lock, CheckCircle2, AlertCircle, Save } from "lucide-react";
import api from "../../services/api";

const Profile = () => {
  const [profile, setProfile] = useState({
    name: "",
    email: "",
    phone: "",
    newPassword: "",
    hasRealEmail: false,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState({ type: "", text: "" });

  useEffect(() => {
    const loadProfile = async () => {
      try {
        const res = await api.get("/api/user/profile");
        const data = res.data || res || {};
        const rawEmail = String(data.email || "");
        const isPlaceholder = !rawEmail || rawEmail.endsWith("@vyapar.local");
        setProfile({
          name: data.name || "",
          email: isPlaceholder ? "" : rawEmail,
          phone: data.phone || "",
          newPassword: "",
          hasRealEmail: Boolean(data.hasRealEmail ?? !isPlaceholder),
        });
      } catch (err) {
        try {
          const cached = JSON.parse(localStorage.getItem("user") || "{}");
          const rawEmail = String(cached.email || "");
          const isPlaceholder = !rawEmail || rawEmail.endsWith("@vyapar.local");
          setProfile({
            name: cached.name || "",
            email: isPlaceholder ? "" : rawEmail,
            phone: cached.phone || "",
            newPassword: "",
            hasRealEmail: !isPlaceholder,
          });
        } catch (e) {}
      } finally {
        setLoading(false);
      }
    };
    loadProfile();
  }, []);

  const handleChange = (e) => {
    setProfile({ ...profile, [e.target.name]: e.target.value });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFeedback({ type: "", text: "" });
    try {
      const payload = {
        name: profile.name,
        email: profile.email,
        phone: profile.phone,
      };
      if (profile.newPassword.trim()) {
        payload.newPassword = profile.newPassword.trim();
      }
      const res = await api.put("/api/user/profile", payload);
      const data = res.data || res;
      if (data?.user) {
        const prevUser = JSON.parse(localStorage.getItem("user") || "{}");
        localStorage.setItem("user", JSON.stringify({ ...prevUser, ...data.user }));
      }
      setProfile((prev) => ({
        ...prev,
        hasRealEmail: Boolean(data?.hasRealEmail ?? (prev.email && !prev.email.endsWith("@vyapar.local"))),
        newPassword: "",
      }));
      setFeedback({
        type: "success",
        text: data?.message || "✅ प्रोफ़ाइल अपडेट हो गई! अब आप मोबाइल नंबर या Gmail दोनों से लॉगिन कर सकते हैं।",
      });
    } catch (err) {
      const errMsg = err.response?.data?.message || err.message || "अपडेट करने में समस्या आई।";
      setFeedback({ type: "error", text: errMsg });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-xl mx-auto">
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 space-y-5">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-xl font-black text-slate-900">🔐 लॉगिन प्रोफ़ाइल व Gmail लिंकिंग</h2>
            <p className="text-xs text-slate-600 mt-1">
              अपना <b>मोबाइल नंबर</b> और <b>Gmail ID</b> दोनों यहाँ जोड़कर रखें — फिर आप दोनों में से किसी से भी लॉगिन कर सकेंगे।
            </p>
          </div>
          {profile.hasRealEmail ? (
            <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">
              <CheckCircle2 size={14} /> Gmail लिंक्ड
            </span>
          ) : (
            <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-xs font-bold">
              <AlertCircle size={14} /> Gmail जोड़ें
            </span>
          )}
        </div>

        {loading ? (
          <p className="text-sm text-slate-500">लोड हो रहा है...</p>
        ) : (
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">आपका नाम (Full Name)</label>
              <div className="relative">
                <User size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  name="name"
                  className="border border-slate-300 pl-9 pr-3 py-2.5 w-full rounded-xl text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                  placeholder="पूरा नाम"
                  value={profile.name}
                  onChange={handleChange}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Gmail / Email ID (Google लॉगिन के लिए जोड़ें या बदलें)
              </label>
              <div className="relative">
                <Mail size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="email"
                  name="email"
                  className="border border-slate-300 pl-9 pr-3 py-2.5 w-full rounded-xl text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                  placeholder="example@gmail.com"
                  value={profile.email}
                  onChange={handleChange}
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Gmail जोड़ने के बाद आप पासवर्ड या "Sign in with Google" बटन से भी इसी खाते में प्रवेश कर पाएँगे।
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                लॉगिन मोबाइल नंबर
              </label>
              <div className="relative">
                <Smartphone size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="tel"
                  name="phone"
                  className="border border-slate-300 pl-9 pr-3 py-2.5 w-full rounded-xl text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                  placeholder="10 अंकों का मोबाइल नंबर"
                  value={profile.phone}
                  onChange={handleChange}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                नया पासवर्ड (केवल बदलने के लिए भरें, वरना खाली छोड़ें)
              </label>
              <div className="relative">
                <Lock size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="password"
                  name="newPassword"
                  className="border border-slate-300 pl-9 pr-3 py-2.5 w-full rounded-xl text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                  placeholder="नया पासवर्ड (कम से कम 4 अक्षर)"
                  value={profile.newPassword}
                  onChange={handleChange}
                />
              </div>
            </div>

            {feedback.text && (
              <div
                className={`p-3 rounded-xl text-xs font-bold ${
                  feedback.type === "success"
                    ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                    : "bg-red-50 text-red-700 border border-red-200"
                }`}
              >
                {feedback.text}
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-black text-sm rounded-xl flex items-center justify-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-50"
            >
              <Save size={16} />
              <span>{saving ? "सेव हो रहा है..." : "लॉगिन जानकारी सेव / लिंक करें"}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

export default Profile;

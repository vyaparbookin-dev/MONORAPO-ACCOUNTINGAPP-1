import React, { useState, useEffect } from "react";
import { useParams } from "react-router-dom";
import {
  ShieldCheck,
  CheckCircle2,
  Calendar,
  Clock,
  Building2,
  FileText,
  AlertTriangle,
  Smartphone,
  ChevronDown,
  Camera,
  Percent
} from "lucide-react";
import axios from "axios";

const API_BASE = import.meta.env.VITE_BACKEND_URL || "http://localhost:5001";

export default function PublicUdharApprovalPage() {
  const { token } = useParams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [data, setData] = useState(null);
  const [accepting, setAccepting] = useState(false);
  const [isApproved, setIsApproved] = useState(false);
  const [revealedOtp, setRevealedOtp] = useState("");
  const [showItems, setShowItems] = useState(true);

  useEffect(() => {
    if (!token) {
      setError("अमान्य या गायब स्वीकृति लिंक!");
      setLoading(false);
      return;
    }

    const fetchApprovalDetails = async () => {
      try {
        setLoading(true);
        const res = await axios.get(`${API_BASE}/api/billing/public/approval/${token}`);
        if (res.data?.success) {
          setData(res.data);
          if (res.data.alreadyApproved) {
            setIsApproved(true);
            setRevealedOtp(res.data.bill?.otpCode || "");
          }
        } else {
          setError(res.data?.message || "बिल लोड करने में विफल");
        }
      } catch (err) {
        console.error("Public approval fetch error:", err);
        setError(err.response?.data?.message || "यह लिंक अमान्य है या समाप्त हो चुका है।");
      } finally {
        setLoading(false);
      }
    };

    fetchApprovalDetails();
  }, [token]);

  const handleAcceptApproval = async () => {
    try {
      setAccepting(true);
      const res = await axios.post(`${API_BASE}/api/billing/public/approval/${token}`);
      if (res.data?.success) {
        setIsApproved(true);
        setRevealedOtp(res.data.otpCode || data?.bill?.otpCode || "");
      } else {
        alert(res.data?.message || "स्वीकृति दर्ज करने में विफल");
      }
    } catch (err) {
      console.error("Accept approval error:", err);
      alert(err.response?.data?.message || "सर्वर से कनेक्ट करने में विफल!");
    } finally {
      setAccepting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-100 flex flex-col items-center justify-center p-4">
        <div className="w-12 h-12 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mb-4" />
        <p className="text-slate-600 font-bold text-sm">डिजिटल उधारी वचनपत्र लोड हो रहा है...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-slate-100 flex flex-col items-center justify-center p-4">
        <div className="bg-white rounded-3xl p-6 max-w-md w-full shadow-xl border border-rose-200 text-center space-y-4">
          <div className="w-16 h-16 bg-rose-100 text-rose-600 rounded-full flex items-center justify-center mx-auto">
            <AlertTriangle size={32} />
          </div>
          <h2 className="text-lg font-black text-slate-800">लिंक अमान्य या समाप्त</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            {error || "यह उधारी स्वीकृति लिंक समाप्त हो चुका है या हटाया जा चुका है। कृपया दुकानदार से संपर्क करें।"}
          </p>
        </div>
      </div>
    );
  }

  const { bill, company } = data;
  const dueDateStr = bill.dueDate
    ? new Date(bill.dueDate).toLocaleDateString("hi-IN", { day: "numeric", month: "short", year: "numeric" })
    : "15 दिन";

  return (
    <div className="min-h-screen bg-slate-100 py-6 px-3 sm:px-6 flex flex-col items-center justify-center">
      <div className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col animate-in fade-in">
        
        {/* HEADER */}
        <div className="bg-gradient-to-r from-indigo-700 via-blue-700 to-indigo-900 p-5 text-white">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[10px] font-extrabold uppercase tracking-wider bg-white/20 px-2 py-0.5 rounded-full inline-block mb-1">
                कानूनी उधारी वचनपत्र
              </span>
              <h1 className="text-lg font-black leading-tight">{company.name}</h1>
              {company.address && (
                <p className="text-[11px] text-indigo-100 opacity-90 mt-0.5 line-clamp-1">{company.address}</p>
              )}
            </div>
            <div className="p-2.5 bg-white/10 rounded-2xl backdrop-blur-xs border border-white/20">
              <ShieldCheck size={28} className="text-emerald-300" />
            </div>
          </div>
          {company.gstin && (
            <p className="text-[10px] text-indigo-200 font-mono mt-2">GSTIN: {company.gstin}</p>
          )}
        </div>

        {/* STATUS BANNER */}
        {isApproved ? (
          <div className="bg-emerald-500 text-white p-4 text-center space-y-1">
            <div className="flex items-center justify-center gap-2 font-black text-sm">
              <CheckCircle2 size={20} />
              <span>उधारी व माल डिलीवरी सफलतापूर्वक स्वीकृत!</span>
            </div>
            <p className="text-[11px] text-emerald-100 font-medium">
              आपकी डिजिटल सहमति दर्ज कर ली गई है।
            </p>
          </div>
        ) : (
          <div className="bg-amber-500 text-white px-4 py-2 text-center text-xs font-bold flex items-center justify-center gap-2">
            <Clock size={15} />
            <span>कृपया नीचे दिए विवरण की जांच कर उधारी व सामान प्राप्ति स्वीकार करें</span>
          </div>
        )}

        {/* MAIN BODY */}
        <div className="p-5 space-y-4">
          
          {/* CUSTOMER & BILL CARD */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
            <div className="flex justify-between items-start">
              <div>
                <span className="text-[10px] font-extrabold text-slate-400 uppercase">ग्राहक का नाम</span>
                <div className="text-sm font-black text-slate-900">{bill.customerName}</div>
                {bill.customerMobile && (
                  <div className="text-xs text-slate-500 font-mono flex items-center gap-1 mt-0.5">
                    <Smartphone size={12} /> +91 {bill.customerMobile.slice(-10)}
                  </div>
                )}
              </div>
              <div className="text-right">
                <span className="text-[10px] font-extrabold text-slate-400 uppercase">उधारी बिल राशि</span>
                <div className="text-2xl font-black text-rose-600">₹{Number(bill.finalAmount || 0).toLocaleString("en-IN")}</div>
                <div className="text-[10px] font-mono text-slate-500">बिल नं: {bill.billNumber}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 text-xs">
              <div className="flex items-center gap-1 text-slate-600">
                <Calendar size={13} className="text-indigo-600" />
                <span>देय तारीख: <strong>{dueDateStr}</strong></span>
              </div>
              <div className="flex items-center gap-1 text-slate-600">
                <Percent size={13} className="text-rose-600" />
                <span>विलंब ब्याज: <strong>{bill.lateInterestPercent ?? 2}% / माह</strong></span>
              </div>
            </div>
          </div>

          {/* HANDOVER PHOTO (IF ATTACHED) */}
          {bill.handoverPhotoUrl && (
            <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-2xl flex items-center gap-3">
              <img
                src={bill.handoverPhotoUrl}
                alt="Delivery Handover"
                className="w-16 h-16 rounded-xl object-cover border border-indigo-300 shadow-xs shrink-0"
              />
              <div>
                <span className="text-[11px] font-black text-indigo-900 flex items-center gap-1">
                  <Camera size={13} /> काउण्टर फोटो / सामान पावती
                </span>
                <p className="text-[10px] text-slate-600 mt-0.5">
                  दुकान के काउण्टर पर सामान सुपुर्दगी की लाइव फोटो संलग्न है।
                </p>
              </div>
            </div>
          )}

          {/* ITEMS BREAKDOWN (COLLAPSIBLE) */}
          {bill.items && bill.items.length > 0 && (
            <div className="border border-slate-200 rounded-2xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowItems(!showItems)}
                className="w-full px-4 py-2.5 bg-slate-50 hover:bg-slate-100 font-bold text-xs text-slate-700 flex justify-between items-center cursor-pointer transition"
              >
                <span>📦 खरीदे गए सामान का विवरण ({bill.items.length} आइटम)</span>
                <ChevronDown size={16} className={`transition-transform duration-200 ${showItems ? "rotate-180" : ""}`} />
              </button>

              {showItems && (
                <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                  {bill.items.map((item, idx) => (
                    <div key={idx} className="p-3 text-xs flex justify-between items-center hover:bg-slate-50/50">
                      <div>
                        <div className="font-bold text-slate-800">{item.name}</div>
                        <div className="text-[10px] text-slate-500">
                          {item.quantity} {item.unit} @ ₹{item.rate}
                        </div>
                      </div>
                      <div className="font-black text-slate-900">
                        ₹{Number(item.total || (item.quantity * item.rate)).toLocaleString("en-IN")}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* LEGAL UNDERTAKING TEXT */}
          <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-2xl space-y-1 text-slate-800 text-[11px] leading-relaxed">
            <span className="font-black text-amber-900 uppercase block tracking-wider text-[10px]">
              ⚖️ वचनपत्र एवं कानूनी शर्तें (IT Act 2000 धारा 10A):
            </span>
            <p>
              "मैं प्रमाणित करता हूँ कि मैंने <strong>{company.name}</strong> से उपरोक्त बिल का समस्त सामान सही स्थिति में प्राप्त कर लिया है। मैं इस कुल बकाया राशि <strong>₹{Number(bill.finalAmount || 0).toLocaleString("en-IN")}</strong> का भुगतान नियत देय तारीख <strong>({dueDateStr})</strong> तक करने का वचन देता हूँ। नियत तारीख तक भुगतान न होने पर <strong>{bill.lateInterestPercent ?? 2}% प्रति माह</strong> की दर से विलंब ब्याज देय होगा।"
            </p>
          </div>

          {/* REVEALED SECRET OTP (POST-APPROVAL OR ALREADY APPROVED) */}
          {(isApproved || revealedOtp) && (
            <div className="p-4 bg-emerald-50 border-2 border-emerald-300 rounded-2xl text-center space-y-1 animate-in zoom-in-95">
              <span className="text-[11px] font-black text-emerald-900 uppercase tracking-wider block">
                🔐 आपका डिलीवरी सत्यापन कोड (Secret OTP):
              </span>
              <div className="text-3xl font-black tracking-[0.4em] text-emerald-700 font-mono my-1">
                {revealedOtp || bill.otpCode || "----"}
              </div>
              <p className="text-[10px] text-emerald-800 font-medium">
                यदि दुकानदार द्वारा पूछा जाए तो यह कोड उन्हें बताएं।
              </p>
            </div>
          )}

          {/* ACTION BUTTON */}
          {!isApproved && (
            <div className="pt-2">
              <button
                type="button"
                disabled={accepting}
                onClick={handleAcceptApproval}
                className="w-full py-4 px-6 bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-700 hover:to-green-700 disabled:opacity-50 text-white font-black text-base rounded-2xl shadow-lg shadow-emerald-600/30 active:scale-98 transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 size={22} />
                <span>{accepting ? "स्वीकृति दर्ज हो रही है..." : "✅ मैं उधारी व सामान प्राप्ति स्वीकार करता हूँ"}</span>
              </button>
              <p className="text-[10px] text-slate-500 text-center mt-2 font-medium">
                स्वीकार करते ही दुकान के सिस्टम में डिलीवरी सत्यापित हो जाएगी।
              </p>
            </div>
          )}

        </div>

        {/* FOOTER */}
        <div className="p-3 bg-slate-50 border-t border-slate-200 text-center text-[10px] text-slate-400 font-medium">
          🛡️ Digital Verification Logged • भारतीय साक्ष्य अधिनियम 2023 के तहत मान्य
        </div>

      </div>
    </div>
  );
}

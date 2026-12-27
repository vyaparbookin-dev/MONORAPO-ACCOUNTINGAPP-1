import React, { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import api from "../../services/api";
import Loader from "../../components/Loader";
import { useCompany } from "../../contexts/CompanyContext";
import { useLanguage } from "../../contexts/LanguageContext";
import { ShieldCheck, KeyRound } from "lucide-react";
import storageManager from "../../services/storageManager";
import UdharOtpVerificationModal from "../../components/modals/UdharOtpVerificationModal";
import { formatCompanyContactsWhatsApp, formatCompanyContactsInline, getCompanyBrandInfo } from "@repo/shared";

export default function BillDetailPage({ bill: propBill, onBack }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [bill, setBill] = useState(propBill || null);
  const [loading, setLoading] = useState(!propBill);
  const [error, setError] = useState(null);
  const [showUdharOtpModal, setShowUdharOtpModal] = useState(false);

  const { selectedCompany } = useCompany();
  const activeCompany = React.useMemo(() => {
    if (selectedCompany && (selectedCompany.name || selectedCompany.tradeName)) return selectedCompany;
    const coId = localStorage.getItem("selectedCompany") || localStorage.getItem("companyId") || "default";
    return storageManager.getCompany(coId) || selectedCompany || {};
  }, [selectedCompany]);
  const { invoicePrintLanguage, toggleInvoicePrintLanguage, tInvoice } = useLanguage();
  const gstType = selectedCompany?.gstType || "regular";
  const isComposition = String(gstType).toLowerCase() === "composition";

  useEffect(() => {
    if (!bill && id) {
      fetchBill(id);
    }
  }, [id, bill]);

  const fetchBill = async (billId) => {
    try {
      setLoading(true);
      const res = await api.get(`/api/billing/${billId}`);
      setBill(res.bill || res);
    } catch (err) {
      console.error(err);
      setError("Failed to load bill details");
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = async () => {
    if (!bill) return;
    try {
      const res = await api.get(`/api/billing/pdf/${bill._id}`, {
        responseType: "blob",
      });
      const url = window.URL.createObjectURL(new Blob([res]));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${bill.billNumber || bill.billNo || 'invoice'}.pdf`;
      a.click();
    } catch (e) {
      alert("Failed to download PDF");
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handleWhatsAppShare = async () => {
    if (!bill) return;
    let phone = bill.customerMobile || bill.customerPhone || bill.phone || '';
    if (String(phone).replace(/\D/g, '').length < 10) {
      const entered = window.prompt('ग्राहक का 10-अंकीय WhatsApp नंबर डालें:', phone);
      if (entered === null) return;
      phone = entered.trim();
    }
    const cleanPhone = String(phone).replace(/\D/g, '');
    const brand = getCompanyBrandInfo(activeCompany);
    const contactsBlock = formatCompanyContactsWhatsApp(activeCompany);
    const text = `नमस्ते ${bill.customerName || 'Customer'},\n\n*${brand.brandName || activeCompany?.name || 'हमारी दुकान'}* से आपका इनवॉइस *${bill.billNumber || bill.billNo}* (राशि: *Rs. ${(bill.finalAmount || bill.total || bill.totalAmount || 0).toLocaleString('en-IN')}*) तैयार है।${contactsBlock ? `\n\n${contactsBlock}` : ''}\n\nThank you for your business!`;

    if (cleanPhone.length >= 10) {
      try {
        const res = await api.post('/api/whatsapp/send-invoice', {
          billId: bill._id || bill.id,
          mobileNumber: cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone,
          customText: text
        });
        if (res?.data?.sentDirectly) {
          alert(`✅ बिल #${bill.billNumber || bill.billNo} WhatsApp (+91 ${cleanPhone.slice(-10)}) पर बैकग्राउंड में भेज दिया गया!`);
          return;
        }
      } catch (e) {}
    }

    if (window.confirm("⚠️ दुकान का WhatsApp QR कनेक्ट नहीं है — सीधे बिना Chrome खोले भेजने हेतु Company Profile से WhatsApp QR स्कैन करें।\n\nक्या आप अभी Chrome/WhatsApp Web से भेजना चाहते हैं?")) {
      const encodedText = encodeURIComponent(text);
      const url = cleanPhone
        ? `https://wa.me/91${cleanPhone.slice(-10)}?text=${encodedText}`
        : `https://wa.me/?text=${encodedText}`;
      window.open(url, '_blank');
    }
  };

  if (loading) return <Loader />;
  if (error) return <div className="p-6 text-red-600 bg-white rounded-xl shadow">{error}</div>;
  if (!bill) return <div className="p-6 text-gray-600 bg-white rounded-xl shadow">Bill not found</div>;

  return (
    <div className="p-6 bg-white rounded-xl shadow-md max-w-4xl mx-auto my-6">
      {isComposition && (
        <div className="mb-6 p-2 bg-gray-100 border border-gray-400 rounded text-gray-800 text-sm font-bold text-center uppercase tracking-wide print:hidden">
          Composition Scheme
        </div>
      )}
      <button 
        onClick={onBack || (() => navigate("/billing"))} 
        className="mb-6 flex items-center gap-2 text-gray-600 hover:text-gray-900 font-medium print:hidden"
      >
        ← Back to List
      </button>
      
      <div className="flex justify-between items-start mb-6 border-b pb-6">
        <div>
          {(() => {
            const brand = getCompanyBrandInfo(activeCompany);
            return (
              <div className="mb-1 flex items-center gap-2.5">
                {brand.logo && (
                  <img src={brand.logo} alt="" className="w-10 h-10 rounded-lg object-cover border border-slate-200" />
                )}
                <div>
                  {brand.brandName && <p className="text-base font-black text-slate-900 uppercase">{brand.brandName}</p>}
                  {(brand.hasDistinctLegal || brand.gstNumber) && (
                    <p className="text-[11px] font-semibold text-indigo-700">
                      {brand.hasDistinctLegal ? `Operated by: ${brand.legalName}` : ""}
                      {brand.hasDistinctLegal && brand.gstNumber ? " • " : ""}
                      {brand.gstNumber ? `GSTIN: ${brand.gstNumber}` : ""}
                    </p>
                  )}
                </div>
              </div>
            );
          })()}
          {formatCompanyContactsInline(activeCompany) && (
            <p className="text-xs font-semibold text-slate-600 mb-1">
              📞 {formatCompanyContactsInline(activeCompany)}
            </p>
          )}
          <h1 className="text-2xl font-bold text-gray-900">
            {invoicePrintLanguage === "hi" ? "टैक्स इनवॉइस / बिल" : "Tax Invoice"} #{bill.billNumber || bill.billNo}
          </h1>
          <p className="text-gray-500">
            {invoicePrintLanguage === "hi" ? "तारीख:" : "Created on"} {new Date(bill.date || bill.createdAt).toLocaleDateString(invoicePrintLanguage === "hi" ? "hi-IN" : "en-IN")}
          </p>
        </div>
        <div className={`px-4 py-1 rounded-full text-sm font-semibold capitalize ${
          bill.status === 'paid' ? 'bg-green-100 text-green-800' : 
          bill.status === 'issued' ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-800'
        }`}>
          {bill.status}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-8 mb-8">
        <div>
          <h3 className="text-sm font-semibold text-gray-500 uppercase mb-2">
            {invoicePrintLanguage === "hi" ? "बिल सेवा में (Bill To)" : "Bill To"}
          </h3>
          <p className="font-medium text-lg">{bill.customerName}</p>
          {bill.customerMobile && <p className="text-gray-600">{bill.customerMobile}</p>}
          {bill.customerAddress && <p className="text-gray-600">{bill.customerAddress}</p>}
        </div>
        <div className="text-right">
          <h3 className="text-sm font-semibold text-gray-500 uppercase mb-2">
            {invoicePrintLanguage === "hi" ? "कुल देय राशि (Total Amount)" : "Total Amount"}
          </h3>
          <p className="text-3xl font-bold text-blue-600">₹{(bill.total || bill.totalAmount || 0).toLocaleString("en-IN")}</p>
          {bill.dueDate && <p className="text-sm text-red-500 mt-1">{invoicePrintLanguage === "hi" ? "अंतिम तिथि:" : "Due:"} {new Date(bill.dueDate).toLocaleDateString(invoicePrintLanguage === "hi" ? "hi-IN" : "en-IN")}</p>}
        </div>
      </div>

      {/* 🛡️ Legal Udhar Protection Banner (IT Act 2000 Section 10A) */}
      {bill.isUdharProtected && (
        <div className={`mb-8 p-4 rounded-2xl border transition ${
          bill.isOtpVerified || bill.handoverStatus === 'VERIFIED_HANDED_OVER'
            ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
            : bill.handoverStatus === 'BYPASSED'
            ? 'bg-amber-50 border-amber-300 text-amber-950'
            : 'bg-rose-50 border-rose-300 text-rose-950'
        }`}>
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <div className="flex items-center gap-2 font-black text-sm">
                <ShieldCheck size={18} className={
                  bill.isOtpVerified || bill.handoverStatus === 'VERIFIED_HANDED_OVER' ? "text-emerald-600" : "text-rose-600"
                } />
                <span>
                  {bill.isOtpVerified || bill.handoverStatus === 'VERIFIED_HANDED_OVER'
                    ? "🛡️ कानूनी उधारी वचनपत्र सत्यापित (IT Act 2000 धारा 10A)"
                    : bill.handoverStatus === 'BYPASSED'
                    ? "⚠️ उधारी डिलीवरी: व्यापारी द्वारा मैनुअल बायपास"
                    : "⏳ उधारी डिलीवरी OTP पेंडिंग (सत्यापन आवश्यक)"}
                </span>
              </div>
              <p className="text-xs mt-1 text-slate-600">
                {bill.isOtpVerified || bill.handoverStatus === 'VERIFIED_HANDED_OVER'
                  ? `ग्राहक ने 4-अंकों के OTP से डिलीवरी पावती दी है। विलंब शुल्क ब्याज: ${bill.lateInterestPercent ?? 2}% प्रति माह। डिलीवरी कानूनी तौर पर सुरक्षित है।`
                  : bill.handoverStatus === 'BYPASSED'
                  ? `यह उधारी बिना OTP के व्यापारी द्वारा बायपास की गई थी।`
                  : `ग्राहक को WhatsApp पर वचन-पत्र व 4-अंकों का OTP भेजा गया है। सामान हैंडओवर करने हेतु OTP सत्यापित करें।`}
              </p>
            </div>

            {(!bill.isOtpVerified && bill.handoverStatus !== 'VERIFIED_HANDED_OVER' && bill.handoverStatus !== 'BYPASSED') && (
              <button
                type="button"
                onClick={() => setShowUdharOtpModal(true)}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-md transition cursor-pointer flex items-center gap-1.5 shrink-0"
              >
                <KeyRound size={14} /> 🔑 डिलीवरी OTP दर्ज करें
              </button>
            )}
          </div>
        </div>
      )}

      <div className="overflow-x-auto mb-8">
        <table className="w-full text-left">
          <thead className="bg-gray-50 border-b">
            <tr>
              <th className="py-3 px-4 font-semibold text-gray-600">{invoicePrintLanguage === "hi" ? "आइटम / विवरण" : "Item"}</th>
              <th className="py-3 px-4 font-semibold text-gray-600 text-right">{invoicePrintLanguage === "hi" ? "मात्रा (Qty)" : "Qty"}</th>
              <th className="py-3 px-4 font-semibold text-gray-600 text-right">{invoicePrintLanguage === "hi" ? "दर (Rate)" : "Rate"}</th>
              <th className="py-3 px-4 font-semibold text-gray-600 text-right">{invoicePrintLanguage === "hi" ? "योग (Total)" : "Total"}</th>
            </tr>
          </thead>
          <tbody>
            {bill.items && bill.items.map((item, idx) => (
              <tr key={idx} className="border-b last:border-0">
                <td className="py-3 px-4">
                  <div className="font-medium">{item.name}</div>
                  {(Number(item.gstRate) > 0 || Number(item.less) > 0 || item.preGstRate) && (
                    <div className="text-[11px] text-gray-500 mt-0.5 flex flex-wrap gap-2">
                      {item.preGstRate && <span>Base (Pre-GST): <strong className="text-gray-700">₹{item.preGstRate}</strong></span>}
                      {Number(item.less) > 0 && <span className="text-amber-700 font-semibold">Less: <strong>-{item.lessType === '%' ? `${item.less}%` : `₹${item.less}`}</strong></span>}
                      {Number(item.gstRate) > 0 && <span className="text-indigo-600 font-bold">GST {item.gstRate}% (+₹{item.gstAmount || Math.round((((item.taxableAmount || (item.preGstRate || item.rate) * (item.quantity || 1)) * item.gstRate) / 100) * 100) / 100})</span>}
                      {item.withGstRate && <span className="text-emerald-700 font-bold">Net Rate: ₹{item.withGstRate}</span>}
                    </div>
                  )}
                  {(item.serialNumber || item.warranty) && (
                    <div className="text-xs text-gray-500 mt-1 flex gap-3">
                      {item.serialNumber && <span><strong className="text-gray-700">SN/IMEI:</strong> {item.serialNumber}</span>}
                      {item.warranty && <span><strong className="text-gray-700">Warranty:</strong> {item.warranty}</span>}
                    </div>
                  )}
                  {(item.batchNumber || item.mfgDate || item.expiryDate) && (
                    <div className="text-xs text-gray-500 mt-1 flex gap-3">
                      {item.batchNumber && <span><strong className="text-gray-700">Batch:</strong> {item.batchNumber}</span>}
                      {item.mfgDate && <span><strong className="text-gray-700">Mfg:</strong> {item.mfgDate}</span>}
                      {item.expiryDate && <span><strong className="text-red-600">Exp:</strong> <span className="text-red-500 font-medium">{item.expiryDate}</span></span>}
                    </div>
                  )}
                </td>
                <td className="py-3 px-4 text-right">{item.quantity} {item.unit}</td>
                <td className="py-3 px-4 text-right">₹{item.rate || item.price}</td>
                <td className="py-3 px-4 text-right font-medium">₹{item.total || ((item.rate || item.price) * item.quantity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 📊 Bill Financial Breakdown (Taxable, Less/Discount, GST, Grand Total) */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center bg-gray-50 p-4 rounded-xl border border-gray-200 mb-8 gap-4">
        <div className="text-xs text-gray-500 space-y-1">
          <div><span className="font-semibold text-gray-700">कुल सामान (Items):</span> {bill.items?.length || 0}</div>
          {bill.customerGst && <div><span className="font-semibold text-gray-700">GSTIN:</span> {bill.customerGst}</div>}
        </div>
        <div className="w-full sm:w-72 space-y-1.5 text-xs text-right">
          {(bill.subTotal > 0 || bill.taxableAmount > 0) && (
            <div className="flex justify-between text-gray-600">
              <span>{invoicePrintLanguage === "hi" ? "टैक्सेबल मूल्य (Taxable Value):" : "Taxable Value:"}</span>
              <span className="font-semibold text-gray-800">₹{Number(bill.subTotal || bill.taxableAmount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
            </div>
          )}
          {bill.discountAmount > 0 && (
            <div className="flex justify-between text-amber-700">
              <span>{invoicePrintLanguage === "hi" ? "कुल छूट (Less / Discount):" : "Total Discount:"}</span>
              <span className="font-bold">-₹{Number(bill.discountAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
            </div>
          )}
          {bill.tax > 0 && (
            <div className="flex justify-between text-indigo-700">
              <span>{invoicePrintLanguage === "hi" ? "कुल GST (CGST+SGST/IGST):" : "Total GST:"}</span>
              <span className="font-bold">+₹{Number(bill.tax).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
            </div>
          )}
          <div className="flex justify-between text-sm font-extrabold text-gray-900 border-t border-gray-300 pt-1.5">
            <span>{invoicePrintLanguage === "hi" ? "कुल देय राशि (Grand Total):" : "Grand Total:"}</span>
            <span className="text-indigo-700 text-base">₹{Number(bill.finalAmount || bill.total || bill.totalAmount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
          </div>
        </div>
      </div>

      {/* 📷 Attached Bill Photos / Receipts */}
      {(() => {
        const imgs = Array.from(new Set([
          ...(Array.isArray(bill.billImageUrls) ? bill.billImageUrls : []),
          bill.billImageUrl,
          bill.handoverPhotoUrl,
        ].filter(Boolean)));
        if (imgs.length === 0) return null;
        return (
          <div className="mb-8 p-4 bg-indigo-50/50 border border-indigo-200 rounded-xl print:hidden">
            <h3 className="text-sm font-bold text-indigo-950 mb-3">📷 बिल / पर्ची की फोटो ({imgs.length})</h3>
            <div className="flex flex-wrap gap-3">
              {imgs.map((src, idx) => (
                <a
                  key={idx}
                  href={src}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block border-2 border-indigo-200 rounded-xl overflow-hidden shadow-xs hover:shadow-md transition"
                  title="फुल साइज में देखें"
                >
                  <img src={src} alt={`Bill Slip ${idx + 1}`} className="w-28 h-28 object-cover" />
                </a>
              ))}
            </div>
          </div>
        );
      })()}

      {/* Dynamic UPI QR Code Section */}
      {bill.paymentQrCode && (
        <div className="flex justify-end mb-8">
          <div className="flex flex-col items-center justify-center p-4 border rounded-lg shadow-sm bg-white w-max">
            <h3 className="text-sm font-semibold text-gray-700 mb-2">Scan & Pay via UPI</h3>
            <div className="p-2 bg-gray-50 rounded-md border border-gray-200">
              <img 
                src={bill.paymentQrCode} 
                alt="UPI QR Code" 
                className="w-32 h-32 object-contain"
              />
            </div>
            <p className="text-xs text-gray-500 mt-2">
              Amount: <span className="font-bold text-gray-800">₹{(bill.finalAmount || bill.total || bill.totalAmount || 0).toLocaleString()}</span>
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-3 mt-6 print:hidden">
        <button
          type="button"
          onClick={toggleInvoicePrintLanguage}
          className="bg-gray-100 hover:bg-gray-200 text-gray-800 px-4 py-2 rounded-lg transition shadow-xs font-semibold border border-gray-300 text-xs flex items-center gap-1.5 cursor-pointer"
          title="Toggle Bill Language / बिल प्रिंट भाषा बदलें"
        >
          <span>{invoicePrintLanguage === "en" ? "🇬🇧 English Bill" : "🇮🇳 हिन्दी बिल"}</span>
        </button>
        <button
          onClick={handleWhatsAppShare}
          className="bg-green-600 text-white px-6 py-2 rounded-lg hover:bg-green-700 transition shadow-sm font-medium"
        >
          Share via WhatsApp
        </button>
        <button
          onClick={handlePrint}
          className="bg-gray-800 text-white px-6 py-2 rounded-lg hover:bg-gray-900 transition shadow-sm font-medium"
        >
          {invoicePrintLanguage === "hi" ? "प्रिंट करें (Print)" : "Print Document"}
        </button>
        <button
          onClick={handleDownload}
          className="bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700 transition shadow-sm"
        >
          Download PDF
        </button>
      </div>

      {/* 🛡️ Legal Udhar OTP Verification Modal */}
      <UdharOtpVerificationModal
        isOpen={showUdharOtpModal}
        onClose={() => setShowUdharOtpModal(false)}
        billData={bill}
        onVerified={(verifiedData) => {
          setBill(prev => ({ ...prev, ...verifiedData, isOtpVerified: true, handoverStatus: verifiedData.handoverStatus || "VERIFIED_HANDED_OVER" }));
        }}
      />
    </div>
  );
}
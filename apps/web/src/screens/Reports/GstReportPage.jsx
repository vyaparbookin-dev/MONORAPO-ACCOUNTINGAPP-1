import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../../services/api";
import Loader from "../../components/Loader";
import { Download, FileText, CheckCircle, Printer, ArrowLeft } from "lucide-react";

const GstReportPage = () => {
  const navigate = useNavigate();
  const [report, setReport] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState("GSTR1");
  const [gstData, setGstData] = useState(null);

  // Month selection for proper reporting
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [year, setYear] = useState(new Date().getFullYear());

  const fetchGstReport = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get(`/api/gst/report?month=${month}&year=${year}`);
      const payload = response?.data?.gstr1
        ? response.data
        : (response?.gstr1 ? response : (response?.data?.data || response?.data || null));
      setGstData(payload);
    } catch (error) {
      console.error("Error fetching GST report:", error);
      setError(error?.response?.data?.message || error?.message || "Failed to fetch GST report");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchGstReport();
  }, [month, year]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center bg-white p-4 rounded-xl shadow-sm border border-gray-200 print:hidden">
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
            <h1 className="text-xl sm:text-2xl font-bold text-gray-900 flex items-center gap-2"><FileText className="text-blue-600"/> GST Filing Reports</h1>
            <p className="text-gray-600 mt-1 text-xs sm:text-sm">GSTR-1, GSTR-2, and GSTR-3B Summary</p>
          </div>
        </div>
        
        <div className="flex gap-2 mt-4 md:mt-0">
          <select className="border border-gray-300 rounded p-2 outline-none" value={month} onChange={e => setMonth(e.target.value)}>
            <option value="all">सभी महीने (Full Year)</option>
            {Array.from({length: 12}, (_, i) => i + 1).map(m => (
              <option key={m} value={m}>{new Date(0, m - 1).toLocaleString('en', { month: 'long' })}</option>
            ))}
          </select>
          <select className="border border-gray-300 rounded p-2 outline-none" value={year} onChange={e => setYear(Number(e.target.value))}>
            {Array.from({ length: 6 }, (_, idx) => new Date().getFullYear() - 3 + idx).map(y => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <button onClick={() => window.print()} className="flex items-center gap-2 bg-gray-700 text-white px-4 py-2 rounded-lg hover:bg-gray-800 transition">
            <Printer size={16} />
          </button>
          <button onClick={fetchGstReport} className="flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition">
            Refresh
          </button>
        </div>
      </div>

      {loading && <Loader />}

      {!loading && error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-medium">
          ⚠️ {error}
        </div>
      )}
      
      {/* Tabs */}
      {!loading && gstData && (
        <>
          <div className="flex border-b border-gray-300">
            <button onClick={() => setActiveTab("GSTR1")} className={`py-3 px-6 font-semibold ${activeTab === 'GSTR1' ? 'text-blue-600 border-b-2 border-blue-600' : 'text-gray-500 hover:text-gray-700'}`}>GSTR-1 (Sales)</button>
            <button onClick={() => setActiveTab("GSTR2")} className={`py-3 px-6 font-semibold ${activeTab === 'GSTR2' ? 'text-blue-600 border-b-2 border-blue-600' : 'text-gray-500 hover:text-gray-700'}`}>GSTR-2 (Purchases)</button>
            <button onClick={() => setActiveTab("GSTR3B")} className={`py-3 px-6 font-semibold ${activeTab === 'GSTR3B' ? 'text-blue-600 border-b-2 border-blue-600' : 'text-gray-500 hover:text-gray-700'}`}>GSTR-3B (Summary)</button>
          </div>

          {activeTab === 'GSTR1' && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-bold text-lg">B2B Invoices (Business to Business)</h3>
                <span className="bg-green-100 text-green-800 px-3 py-1 rounded-full text-sm font-bold">Total GST Liability: ₹{(gstData.gstr1.totalGst || 0).toFixed(2)}</span>
              </div>
              <DataTable records={gstData.gstr1.b2b} type="Sales" emptyMsg="No B2B sales found this month." />

              <h3 className="font-bold text-lg mt-8 mb-4 border-t pt-4">B2C Invoices (Business to Customer)</h3>
              <DataTable records={gstData.gstr1.b2c} type="Sales" emptyMsg="No B2C sales found." />
            </div>
          )}

          {activeTab === 'GSTR2' && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-bold text-lg">Inward Supplies (B2B Purchases)</h3>
                <span className="bg-blue-100 text-blue-800 px-3 py-1 rounded-full text-sm font-bold">Total Input Tax Credit (ITC): ₹{(gstData.gstr2.totalGst || 0).toFixed(2)}</span>
              </div>
              <DataTable records={gstData.gstr2.b2b} type="Purchases" emptyMsg="No purchases recorded." />
            </div>
          )}

          {activeTab === 'GSTR3B' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="bg-white p-5 rounded-xl border border-gray-200 text-center shadow-sm">
                  <p className="text-gray-500 text-xs font-bold mb-1">Total Output Tax (Sales / Billing)</p>
                  <p className="text-2xl font-extrabold text-red-600">₹{(gstData.gstr3b.outwardGst || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
                <div className="bg-white p-5 rounded-xl border border-gray-200 text-center shadow-sm">
                  <p className="text-gray-500 text-xs font-bold mb-1">Eligible ITC (Purchases Credit)</p>
                  <p className="text-2xl font-extrabold text-green-600">₹{(gstData.gstr3b.eligibleItc ?? gstData.gstr3b.inwardGst ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
                <div className="bg-amber-50 p-5 rounded-xl border border-amber-200 text-center shadow-sm">
                  <p className="text-amber-800 text-xs font-bold mb-1">Blocked ITC (5% Restro / u/s 17(5))</p>
                  <p className="text-2xl font-extrabold text-amber-700">₹{(gstData.gstr3b.blockedItc || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
                <div className={`p-5 rounded-xl border text-center shadow-sm ${gstData.gstr3b.netGstPayable > 0 ? 'bg-red-50 border-red-200' : 'bg-emerald-50 border-emerald-200'}`}>
                  <p className={`font-bold text-xs mb-1 ${gstData.gstr3b.netGstPayable > 0 ? 'text-red-700' : 'text-emerald-800'}`}>
                    {gstData.gstr3b.netGstPayable > 0 ? 'Net Cash GST Payable to Govt.' : 'ITC Carry-Forward Balance (Credit Ledger)'}
                  </p>
                  <p className={`text-2xl font-extrabold ${gstData.gstr3b.netGstPayable > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                    ₹{Math.abs(Number(gstData.gstr3b.netGstPayable || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                </div>
              </div>
              {gstData.gstr3b.hasMixedRestaurantAndTaxable && (
                <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-xl text-xs text-indigo-900 space-y-1">
                  <p className="font-bold">⚖️ Section 49(4) & Rule 42 Multi-Business GST Rule (एक ही GSTIN में Restaurant + Gamezone/Trading):</p>
                  <p>• 5% Restaurant के Raw Material पर Input Tax Credit (ITC) <strong>Blocked (0%)</strong> रहता है, लेकिन दूसरे वैध बिज़नेस (जैसे Gamezone/Hardware 18%) से जमा हुआ वैध Credit Ledger बैलेंस Section 49(4) के तहत कुल Output Liability (Restaurant 5% सहित) के भुगतान में उपयोग किया जा सकता है।</p>
                </div>
              )}
            </div>
          )}
        </>
      )}

    </div>
  );
};

const DataTable = ({ records, type, emptyMsg }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-left border-collapse">
      <thead className="bg-gray-50 border-y">
        <tr>
          <th className="p-3 font-semibold text-gray-600 text-sm">Invoice No</th>
          <th className="p-3 font-semibold text-gray-600 text-sm">Date</th>
          <th className="p-3 font-semibold text-gray-600 text-sm">{type === 'Sales' ? 'Customer' : 'Supplier'}</th>
          <th className="p-3 font-semibold text-gray-600 text-sm">GSTIN</th>
          <th className="p-3 font-semibold text-gray-600 text-sm text-right">Taxable Value</th>
          <th className="p-3 font-semibold text-gray-600 text-sm text-right">GST Amount</th>
          <th className="p-3 font-semibold text-gray-600 text-sm text-right">Total Amount</th>
        </tr>
      </thead>
      <tbody>
        {records.length === 0 ? <tr><td colSpan="7" className="p-6 text-center text-gray-500">{emptyMsg}</td></tr> : null}
        {records.map((r, i) => (
          <tr key={i} className="border-b hover:bg-gray-50">
            <td className="p-3 text-sm font-medium">{r.invoiceNo}</td>
            <td className="p-3 text-sm">{new Date(r.date).toLocaleDateString()}</td>
            <td className="p-3 text-sm">{r.customer || r.supplier}</td>
            <td className="p-3 text-sm font-mono text-gray-600">{r.gstin}</td>
            <td className="p-3 text-sm text-right text-gray-700">₹{Number(r?.taxableValue || 0).toFixed(2)}</td>
            <td className="p-3 text-sm text-right text-purple-600 font-semibold">₹{Number(r?.gstAmount || 0).toFixed(2)}</td>
            <td className="p-3 text-sm text-right font-bold">₹{Number(r?.totalValue || 0).toFixed(2)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export default GstReportPage;
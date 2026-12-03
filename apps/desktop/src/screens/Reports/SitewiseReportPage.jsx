import React, { useEffect, useState } from "react";
import api from "../../services/api";
import Loader from "../../components/Loader";
import { Printer, User, MapPin, ChevronDown, ChevronRight } from "lucide-react";

const SitewiseReportPage = () => {
  const [partyReports, setPartyReports] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [dateRange, setDateRange] = useState("all");
  const [selectedParty, setSelectedParty] = useState("");
  const [selectedSite, setSelectedSite] = useState("");
  const [availableParties, setAvailableParties] = useState([]);
  const [availableSites, setAvailableSites] = useState([]);
  const [expandedParties, setExpandedParties] = useState({});

  const dateRanges = [
    { label: "This Week", value: "week" },
    { label: "This Month", value: "month" },
    { label: "This Quarter", value: "quarter" },
    { label: "This Year", value: "year" },
    { label: "All Time", value: "all" }
  ];

  const fetchReport = async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = {
        type: "sitewise",
        dateRange
      };
      if (selectedParty) payload.partyName = selectedParty;
      if (selectedSite) payload.siteName = selectedSite;

      const res = await api.post("/report/generate", payload);
      const data = res?.data || res || {};
      const list = Array.isArray(data.partyReports) ? data.partyReports : [];
      setPartyReports(list);

      if (Array.isArray(data.availableParties)) setAvailableParties(data.availableParties);
      if (Array.isArray(data.availableSites)) setAvailableSites(data.availableSites);

      const exp = {};
      list.forEach((p) => {
        exp[p.partyKey || p.partyName] = true;
      });
      setExpandedParties(exp);
    } catch (err) {
      console.error(err);
      setError(err.message || "Failed to fetch party & sitewise report");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReport();
  }, [dateRange, selectedParty, selectedSite]);

  const toggleParty = (key) => {
    setExpandedParties((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const grandTotalAmount = partyReports.reduce((s, p) => s + Number(p.totalAmount || 0), 0);
  const grandTotalBills = partyReports.reduce((s, p) => s + Number(p.totalBills || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-start flex-wrap gap-3">
        <div>
          <h1 className="text-3xl font-bold print:text-2xl">पार्टी-वाइज़ व साइट-वाइज़ रिपोर्ट</h1>
          <p className="text-sm text-gray-600">
            हर पार्टी के नाम के अंदर उनकी सभी अलग-अलग साइट्स (Sites) का पूरा हिसाब
          </p>
        </div>
        <div className="flex gap-2 print:hidden">
          <button
            onClick={() => window.print()}
            className="bg-gray-700 text-white px-4 py-2 rounded-lg inline-flex items-center gap-2 hover:bg-gray-800"
          >
            <Printer size={16} /> Print
          </button>
          <button onClick={fetchReport} className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700">
            Refresh
          </button>
        </div>
      </div>

      {error && <div className="text-red-600 font-semibold">{error}</div>}
      {loading && <Loader />}

      {/* Filters: Date Range -> Party -> Site */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 print:hidden">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">अवधि (Date Range)</label>
            <select
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value)}
            >
              {dateRanges.map((range) => (
                <option key={range.value} value={range.value}>{range.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">1. पार्टी चुनें (Select Party)</label>
            <select
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
              value={selectedParty}
              onChange={(e) => {
                setSelectedParty(e.target.value);
                setSelectedSite("");
              }}
            >
              <option value="">सभी पार्टियां ({availableParties.length})</option>
              {availableParties.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">2. साइट चुनें (Select Site)</label>
            <select
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
              value={selectedSite}
              onChange={(e) => setSelectedSite(e.target.value)}
            >
              <option value="">सभी साइट्स ({availableSites.length})</option>
              {availableSites.map((site) => (
                <option key={site} value={site}>{site}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Summary Bar */}
      {partyReports.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs">
            <span className="text-xs font-bold text-gray-500 uppercase">कुल पार्टियां</span>
            <p className="text-2xl font-black text-slate-900 mt-1">{partyReports.length}</p>
          </div>
          <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs">
            <span className="text-xs font-bold text-gray-500 uppercase">कुल बिल</span>
            <p className="text-2xl font-black text-indigo-700 mt-1">{grandTotalBills}</p>
          </div>
          <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs">
            <span className="text-xs font-bold text-gray-500 uppercase">कुल बिक्री राशि</span>
            <p className="text-2xl font-black text-emerald-700 mt-1">
              ₹{grandTotalAmount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
            </p>
          </div>
        </div>
      )}

      {/* Party -> Sites Nested Cards */}
      {partyReports.length === 0 && !loading ? (
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-gray-500">
          चुनी गई अवधि में कोई पार्टी या साइट बिक्री रिकॉर्ड नहीं मिला।
        </div>
      ) : (
        <div className="space-y-4">
          {partyReports.map((party) => {
            const pKey = party.partyKey || party.partyName;
            const isOpen = expandedParties[pKey] !== false;
            return (
              <div key={pKey} className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                {/* Party Header */}
                <button
                  type="button"
                  onClick={() => toggleParty(pKey)}
                  className="w-full px-5 py-4 bg-slate-50 hover:bg-indigo-50/50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-left transition cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <span className="p-2 rounded-xl bg-indigo-100 text-indigo-700">
                      <User size={18} />
                    </span>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-black text-slate-900">{party.partyName}</h3>
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                          {party.totalSites} साइट्स
                        </span>
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                          {party.totalBills} बिल
                        </span>
                      </div>
                      {party.partyPhone && (
                        <p className="text-xs text-slate-500 mt-0.5">📞 {party.partyPhone}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <span className="text-lg font-black text-emerald-700 block">
                        ₹{Number(party.totalAmount || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Tax: ₹{Number(party.totalTax || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    {isOpen ? <ChevronDown size={18} className="text-slate-500" /> : <ChevronRight size={18} className="text-slate-500" />}
                  </div>
                </button>

                {/* Sites belonging ONLY to this Party */}
                {isOpen && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-gray-50/80 text-xs text-gray-600 border-b">
                        <tr>
                          <th className="px-5 py-2.5 text-left">साइट का नाम (Site)</th>
                          <th className="px-4 py-2.5 text-right">कुल बिल</th>
                          <th className="px-4 py-2.5 text-right">कुल राशि</th>
                          <th className="px-4 py-2.5 text-right">टैक्स (GST)</th>
                          <th className="px-4 py-2.5 text-left">सामान विवरण (Items Sold)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {(party.sites || []).map((site, idx) => (
                          <tr key={`${pKey}_${site.siteName}_${idx}`} className="hover:bg-slate-50/70">
                            <td className="px-5 py-3 font-bold text-slate-800 align-top">
                              <div className="flex items-center gap-1.5">
                                <MapPin size={14} className="text-indigo-600 shrink-0" />
                                <span>{site.siteName}</span>
                              </div>
                              {Array.isArray(site.bills) && site.bills.length > 0 && (
                                <div className="text-[10px] text-slate-400 mt-1">
                                  बिल नं.: {site.bills.slice(0, 5).map((b) => `#${b.billNumber}`).join(", ")}
                                  {site.bills.length > 5 ? ` +${site.bills.length - 5} और` : ""}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-semibold align-top">{site.totalBills}</td>
                            <td className="px-4 py-3 text-right font-black text-slate-900 align-top">
                              ₹{Number(site.totalAmount || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                            </td>
                            <td className="px-4 py-3 text-right text-slate-600 align-top">
                              ₹{Number(site.totalTax || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                            </td>
                            <td className="px-4 py-3 text-left text-xs text-slate-600 align-top">
                              {(site.itemsSold || []).length === 0 ? (
                                <span className="text-slate-400">-</span>
                              ) : (
                                site.itemsSold.map((item, i) => (
                                  <p key={i}>
                                    {item.name} ({item.totalQuantity} units, ₹{Number(item.totalValue || 0).toLocaleString("en-IN")})
                                  </p>
                                ))
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default SitewiseReportPage;

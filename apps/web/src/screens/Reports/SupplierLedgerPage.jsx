import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import api from "../../services/api";
import { ArrowLeft, Printer, RefreshCw, Search, Building2 } from "lucide-react";

const extractList = (res, keys = []) => {
  for (const k of keys) {
    if (Array.isArray(res?.[k])) return res[k];
    if (Array.isArray(res?.data?.[k])) return res.data[k];
  }
  if (Array.isArray(res?.data)) return res.data;
  if (Array.isArray(res)) return res;
  return [];
};

export default function SupplierLedgerPage() {
  const navigate = useNavigate();
  const [suppliers, setSuppliers] = useState([]);
  const [allPurchases, setAllPurchases] = useState([]);
  const [selectedSupplierKey, setSelectedSupplierKey] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [ledgerData, setLedgerData] = useState([]);
  const [selectedSupplierInfo, setSelectedSupplierInfo] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingList, setLoadingList] = useState(true);

  const loadSuppliersAndPurchases = async () => {
    setLoadingList(true);
    try {
      const [partiesRes, purRes, invRes] = await Promise.all([
        api.get("/api/parties").catch(() => null),
        api.get("/api/purchase?limit=all").catch(() => null),
        api.get("/api/inventory?limit=5000").catch(() => null),
      ]);

      const partiesList = extractList(partiesRes, ["parties"]);
      const purchasesList = extractList(purRes, ["purchases"]);
      const inventoryList = extractList(invRes, ["products", "items"]);
      setAllPurchases(purchasesList);

      const supMap = new Map();

      // 1. All Supplier parties from Parties / Khata (including suppliers with Opening Balance!)
      for (const p of partiesList) {
        if (!p || p.isActive === false || p.isDeleted === true) continue;
        const pType = String(p.partyType || p.type || "").toLowerCase();
        const curBal = Number(p.currentBalance ?? p.balance ?? 0);
        const opBal = Number(p.openingBalance || 0);
        const isSup =
          pType === "supplier" ||
          pType === "both" ||
          curBal < -0.01;
        if (!isSup) continue;

        const name = String(p.name || p.partyName || "").trim();
        if (!name) continue;
        const key = String(p._id || p.id || name.toLowerCase());
        supMap.set(name.toLowerCase(), {
          key,
          partyId: p._id || p.id || null,
          name,
          phone: p.mobileNumber || p.phone || "",
          village: p.village || p.city || "",
          address: p.address || "",
          partyType: pType || "supplier",
          openingBalance: opBal,
          openingBalanceDate: p.openingBalanceDate || p.createdAt,
          balanceType: p.balanceType || (curBal < 0 || pType === "supplier" ? "PAY" : "RECEIVE"),
          currentBalance: curBal,
          totalPurchase: 0,
          totalPaid: 0,
        });
      }

      // 2. Fold in all purchases (creating entry if vendor came only from Purchase bill)
      for (const pur of purchasesList) {
        const sName = String(pur.supplierName || pur.partyId?.name || "").trim();
        if (!sName) continue;
        const norm = sName.toLowerCase();
        if (!supMap.has(norm)) {
          supMap.set(norm, {
            key: String(pur.partyId?._id || pur.partyId || norm),
            partyId: pur.partyId?._id || (typeof pur.partyId === "string" ? pur.partyId : null),
            name: sName,
            phone: pur.partyId?.mobileNumber || pur.partyId?.phone || "",
            village: "",
            address: "",
            partyType: "supplier",
            openingBalance: 0,
            currentBalance: 0,
            totalPurchase: 0,
            totalPaid: 0,
          });
        }
        const entry = supMap.get(norm);
        entry.totalPurchase += Number(pur.finalAmount ?? pur.totalAmount ?? pur.total ?? 0);
        entry.totalPaid += Number(pur.amountPaid ?? 0);
      }

      // 3. Include any unique vendor names tagged on Inventory products
      for (const item of inventoryList) {
        const sName = String(item?.supplier || "").trim();
        if (!sName) continue;
        const norm = sName.toLowerCase();
        if (!supMap.has(norm)) {
          supMap.set(norm, {
            key: norm,
            partyId: null,
            name: sName,
            phone: "",
            village: "",
            address: "",
            partyType: "supplier",
            openingBalance: 0,
            currentBalance: 0,
            totalPurchase: 0,
            totalPaid: 0,
          });
        }
      }

      const list = Array.from(supMap.values()).sort((a, b) => {
        const dueDiff = Math.abs(b.currentBalance || 0) - Math.abs(a.currentBalance || 0);
        if (dueDiff !== 0) return dueDiff;
        return a.name.localeCompare(b.name);
      });
      setSuppliers(list);
    } catch (e) {
      console.error("Load suppliers error:", e);
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    loadSuppliersAndPurchases();
  }, []);

  const loadSupplierLedger = async (supObj) => {
    if (!supObj) {
      setSelectedSupplierInfo(null);
      setLedgerData([]);
      return;
    }
    setSelectedSupplierInfo(supObj);
    setLoading(true);
    try {
      const rows = [];
      let handledByStatement = false;

      // 1. If party exists in Parties DB, load authoritative party statement (includes Opening Balance + Udhar + Purchases!)
      if (supObj.partyId) {
        try {
          const stRes = await api.get(`/api/party/${supObj.partyId}/statement`);
          const txList = stRes?.transactions || stRes?.data?.transactions || stRes?.statement || stRes?.data?.statement || [];
          const stOpening = Number(
            stRes?.party?.openingBalance ??
            stRes?.data?.party?.openingBalance ??
            supObj.openingBalance ??
            0
          );

          if (stOpening > 0) {
            const hasExplicitOpeningRow = txList.some(
              (t) => String(t.type || "").toLowerCase() === "opening" || /opening/i.test(String(t.notes || t.description || ""))
            );
            if (!hasExplicitOpeningRow) {
              const isPayable = supObj.balanceType === "PAY" || supObj.partyType === "supplier" || supObj.currentBalance < 0;
              rows.push({
                date: supObj.openingBalanceDate || new Date(),
                type: "Opening Balance (शुरुआती बाकी)",
                refNo: "OP-BAL",
                debit: isPayable ? 0 : stOpening,
                credit: isPayable ? stOpening : 0,
                balance: 0,
              });
            }
          }

          if (Array.isArray(txList) && txList.length > 0) {
            handledByStatement = true;
            for (const tx of txList) {
              rows.push({
                date: tx.date || tx.createdAt || new Date(),
                type: tx.type || (Number(tx.credit || 0) > 0 ? "Purchase / Bill" : "Payment"),
                refNo: tx.billNumber || tx.refNo || tx.notes || "-",
                debit: Number(tx.debit || 0),
                credit: Number(tx.credit || 0),
                balance: 0,
              });
            }
          }
        } catch (stErr) {
          console.warn("Party statement fetch note:", stErr?.message || stErr);
        }
      }

      // 2. Fallback / merge Opening Balance + Purchase Bills if statement returned no transactions
      if (!handledByStatement) {
        const opBal = Math.abs(Number(supObj.openingBalance || 0));
        if (opBal > 0) {
          const isPayable = supObj.balanceType === "PAY" || supObj.partyType === "supplier" || supObj.currentBalance < 0;
          rows.push({
            date: supObj.openingBalanceDate || new Date(),
            type: "Opening Balance (शुरुआती बाकी)",
            refNo: "OP-BAL",
            debit: isPayable ? 0 : opBal,
            credit: isPayable ? opBal : 0,
            balance: 0,
          });
        } else if (Math.abs(Number(supObj.currentBalance || 0)) > 0 && supObj.totalPurchase === 0) {
          const cur = Number(supObj.currentBalance || 0);
          rows.push({
            date: supObj.openingBalanceDate || new Date(),
            type: "Opening / Current Balance",
            refNo: "BAL-INIT",
            debit: cur > 0 ? cur : 0,
            credit: cur < 0 ? Math.abs(cur) : 0,
            balance: 0,
          });
        }

        const matchedPurs = allPurchases.filter((p) => {
          const pName = String(p.supplierName || p.partyId?.name || "").trim().toLowerCase();
          const pId = String(p.partyId?._id || p.partyId || "");
          return (supObj.partyId && pId === String(supObj.partyId)) || pName === supObj.name.toLowerCase();
        });

        matchedPurs.forEach((p, idx) => {
          rows.push({
            date: p.date || p.createdAt,
            type: "Purchase Bill (माल खरीद)",
            refNo: p.purchaseNumber || p.billNumber || `PUR-${idx + 1}`,
            debit: Number(p.amountPaid || 0),
            credit: Number(p.finalAmount ?? p.totalAmount ?? p.total ?? 0),
            balance: 0,
          });
        });
      }

      rows.sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
      let runBal = 0;
      rows.forEach((r) => {
        runBal += Number(r.credit || 0) - Number(r.debit || 0);
        r.balance = runBal;
      });
      setLedgerData(rows);
    } catch (err) {
      console.error("Failed to fetch ledger", err);
      setLedgerData([]);
    } finally {
      setLoading(false);
    }
  };

  const handleSelectSupplier = (val) => {
    setSelectedSupplierKey(val);
    const supObj = suppliers.find((s) => s.key === val || s.name === val) || null;
    loadSupplierLedger(supObj);
  };

  const filteredSuppliers = suppliers.filter((s) => {
    if (!searchTerm.trim()) return true;
    const q = searchTerm.toLowerCase().trim();
    return (
      s.name.toLowerCase().includes(q) ||
      s.phone.includes(q) ||
      s.village.toLowerCase().includes(q) ||
      s.address.toLowerCase().includes(q)
    );
  });

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-5">
      <div className="flex flex-wrap justify-between items-center gap-3 print:hidden">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate("/m")}
            className="p-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl flex items-center gap-1 text-xs font-bold cursor-pointer"
          >
            <ArrowLeft size={16} />
            <span>वापस</span>
          </button>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-gray-900">🏢 सप्लायर लेज़र (Supplier Ledger)</h1>
            <p className="text-xs text-gray-500">सभी सप्लायर खाते, शुरुआती बकाया (Opening Balance), खरीद बिल व भुगतान</p>
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={loadSuppliersAndPurchases}
            className="flex items-center gap-1.5 px-3 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 text-xs font-bold cursor-pointer"
          >
            <RefreshCw size={15} className={loadingList ? "animate-spin" : ""} /> Refresh
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-4 py-2 bg-gray-800 text-white rounded-lg hover:bg-gray-900 text-xs font-bold cursor-pointer"
          >
            <Printer size={15} /> Print / PDF
          </button>
        </div>
      </div>

      {/* Supplier Selector + Search */}
      <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-200 grid grid-cols-1 sm:grid-cols-2 gap-3 print:hidden">
        <div>
          <label className="block text-xs font-bold text-gray-700 mb-1">सप्लायर चुनें ({suppliers.length})</label>
          <select
            className="w-full border border-gray-300 p-2 rounded-lg text-sm font-medium"
            value={selectedSupplierKey}
            onChange={(e) => handleSelectSupplier(e.target.value)}
          >
            <option value="">-- सभी सप्लायर सारांश देखें ({suppliers.length}) --</option>
            {suppliers.map((s) => (
              <option key={s.key} value={s.key}>
                {s.name} {Number(s.currentBalance || 0) !== 0 ? `(बाकी: ₹${Math.abs(Number(s.currentBalance)).toLocaleString("en-IN")})` : ""}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-bold text-gray-700 mb-1">खोजें (नाम / फोन / गाँव)</label>
          <div className="relative">
            <Search size={16} className="absolute left-3 top-2.5 text-gray-400" />
            <input
              type="text"
              placeholder="सप्लायर का नाम, नंबर या गाँव खोजें..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm"
            />
          </div>
        </div>
      </div>

      {/* All Suppliers Overview List when none individually selected */}
      {!selectedSupplierInfo ? (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b flex justify-between items-center">
            <h2 className="font-bold text-sm text-slate-800 flex items-center gap-2">
              <Building2 size={16} className="text-rose-600" />
              सभी सप्लायर ({filteredSuppliers.length}) — किसी पर भी क्लिक करके पूरा लेज़र देखें
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 border-b text-xs text-gray-600">
                <tr>
                  <th className="p-3.5 font-bold">सप्लायर नाम</th>
                  <th className="p-3.5 font-bold text-right">शुरुआती बाकी (Opening Bal)</th>
                  <th className="p-3.5 font-bold text-right">कुल खरीद (Purchase)</th>
                  <th className="p-3.5 font-bold text-right">कुल भुगतान (Paid)</th>
                  <th className="p-3.5 font-bold text-right">वर्तमान देय / बाकी</th>
                </tr>
              </thead>
              <tbody>
                {loadingList ? (
                  <tr><td colSpan="5" className="p-8 text-center text-gray-500">सप्लायर लोड हो रहे हैं...</td></tr>
                ) : filteredSuppliers.length === 0 ? (
                  <tr><td colSpan="5" className="p-8 text-center text-gray-500">कोई सप्लायर नहीं मिला। Parties में Supplier के रूप में पार्टी जोड़ें।</td></tr>
                ) : (
                  filteredSuppliers.map((sup) => {
                    const curBal = Number(sup.currentBalance || 0);
                    return (
                      <tr
                        key={sup.key}
                        onClick={() => handleSelectSupplier(sup.key)}
                        className="border-b hover:bg-indigo-50/50 cursor-pointer transition"
                      >
                        <td className="p-3.5">
                          <div className="font-bold text-slate-900">{sup.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {sup.phone ? `📞 ${sup.phone} ` : ""}
                            {sup.village ? `🏘️ ${sup.village} ` : ""}
                            {sup.address && sup.address !== "Local" && sup.address !== sup.village ? `📍 ${sup.address}` : ""}
                          </div>
                        </td>
                        <td className="p-3.5 text-right font-semibold text-amber-700">
                          {sup.openingBalance ? `₹${Math.abs(sup.openingBalance).toLocaleString("en-IN")}` : "₹0"}
                        </td>
                        <td className="p-3.5 text-right font-semibold text-slate-700">
                          ₹{Number(sup.totalPurchase || 0).toLocaleString("en-IN")}
                        </td>
                        <td className="p-3.5 text-right font-semibold text-emerald-700">
                          ₹{Number(sup.totalPaid || 0).toLocaleString("en-IN")}
                        </td>
                        <td className={`p-3.5 text-right font-black ${curBal < 0 ? "text-rose-600" : curBal > 0 ? "text-emerald-600" : "text-slate-500"}`}>
                          {curBal < 0 ? `🔴 देने हैं ₹${Math.abs(curBal).toLocaleString("en-IN")}` : curBal > 0 ? `🟢 एडवांस ₹${curBal.toLocaleString("en-IN")}` : "₹0"}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-xl border border-indigo-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-black text-slate-900">{selectedSupplierInfo.name}</h2>
              <p className="text-xs text-slate-500">
                Opening Balance: ₹{Math.abs(selectedSupplierInfo.openingBalance || 0).toLocaleString("en-IN")} •
                Current Balance: {selectedSupplierInfo.currentBalance < 0 ? `देने हैं ₹${Math.abs(selectedSupplierInfo.currentBalance).toLocaleString("en-IN")}` : `₹${Number(selectedSupplierInfo.currentBalance || 0).toLocaleString("en-IN")}`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleSelectSupplier("")}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold cursor-pointer print:hidden"
            >
              ← सभी सप्लायर देखें
            </button>
          </div>

          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 border-b text-xs text-gray-600">
                <tr>
                  <th className="p-3.5 font-bold">Date (तारीख)</th>
                  <th className="p-3.5 font-bold">Transaction Type</th>
                  <th className="p-3.5 font-bold">Reference / Note</th>
                  <th className="p-3.5 text-right font-bold">Debit (Paid / दिया)</th>
                  <th className="p-3.5 text-right font-bold">Credit (Bill / बाकी)</th>
                  <th className="p-3.5 text-right font-bold">Running Balance</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan="6" className="p-8 text-center">Loading ledger...</td></tr>
                ) : ledgerData.length > 0 ? (
                  ledgerData.map((row, idx) => (
                    <tr key={idx} className="border-b hover:bg-gray-50">
                      <td className="p-3.5">{row.date ? new Date(row.date).toLocaleDateString("en-IN") : "-"}</td>
                      <td className="p-3.5 font-medium">{row.type}</td>
                      <td className="p-3.5 text-slate-600">{row.refNo}</td>
                      <td className="p-3.5 text-right text-emerald-700 font-semibold">{row.debit ? `₹${Number(row.debit).toLocaleString("en-IN")}` : "-"}</td>
                      <td className="p-3.5 text-right text-rose-600 font-semibold">{row.credit ? `₹${Number(row.credit).toLocaleString("en-IN")}` : "-"}</td>
                      <td className="p-3.5 text-right font-black">
                        {row.balance >= 0 ? `₹${row.balance.toLocaleString("en-IN")} (देने)` : `-₹${Math.abs(row.balance).toLocaleString("en-IN")} (एडवांस)`}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr><td colSpan="6" className="p-8 text-center text-gray-500">इस सप्लायर के लिए कोई ट्रांज़ैक्शन नहीं मिला।</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

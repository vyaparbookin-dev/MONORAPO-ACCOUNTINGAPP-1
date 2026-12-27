import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Users, Search, Edit, Bot, MapPin } from 'lucide-react';
import api from '../../services/api';
import { storageManager } from '../../services/storageManager';
import Loader from '../../components/Loader';

export default function LeadListPage() {
  const companyId = String(localStorage.getItem('companyId') || localStorage.getItem('selectedCompany') || 'default').trim();
  const [leads, setLeads] = useState(() => storageManager.getLeads(companyId));
  const [loading, setLoading] = useState(leads.length === 0);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    const fetchLeads = async () => {
      try {
        const res = await api.get('/api/leads');
        const list = Array.isArray(res?.data) ? res.data : (Array.isArray(res?.data?.data) ? res.data.data : []);
        if (!res?._isOfflineCached) {
          const merged = storageManager.mergeLeads(companyId, list);
          setLeads(merged);
        }
      } catch (err) {
        console.error("Failed to fetch leads", err);
      } finally {
        setLoading(false);
      }
    };
    fetchLeads();
  }, [companyId]);

  const filteredLeads = (leads || []).filter((lead) => {
    const q = String(searchTerm || '').toLowerCase().trim();
    if (!q) return true;
    const hay = `${lead?.name || ''} ${lead?.mobileNumber || ''} ${lead?.city || ''} ${lead?.demandDetails || ''} ${lead?.notes || ''} ${lead?.quotationNumber || ''}`.toLowerCase();
    return hay.includes(q);
  });

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
          <Users className="text-purple-600" /> CRM Leads & Customer Demands (DealCloseAI)
        </h1>
        <Link to="/leads/create" className="flex items-center gap-2 px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700">
          <Plus size={18} /> Add Customer Demand / Lead
        </Link>
      </div>

      <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-200 mb-6 flex items-center gap-3">
        <Search size={20} className="text-gray-400" />
        <input
          type="text"
          placeholder="Search by customer name, city, phone, demand or quotation..."
          className="flex-1 outline-none text-gray-700"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
      </div>

      {loading ? (
        <Loader />
      ) : filteredLeads.length === 0 ? (
        <div className="text-center p-10 bg-white rounded-xl shadow-sm border border-gray-200">
          <p className="text-gray-500">No leads found. Start by adding a new customer call or demand!</p>
        </div>
      ) : (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="p-4 font-semibold text-gray-600">Customer & City</th>
                <th className="p-4 font-semibold text-gray-600">Demand / Quotation</th>
                <th className="p-4 font-semibold text-gray-600">Dates (Added / Needed)</th>
                <th className="p-4 font-semibold text-gray-600">Follow-up / DealCloseAI</th>
                <th className="p-4 text-center font-semibold text-gray-600">Status</th>
                <th className="p-4 text-center font-semibold text-gray-600">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredLeads.map((lead) => (
                <tr key={lead._id} className="border-b hover:bg-gray-50">
                  <td className="p-4">
                    <Link to={`/leads/${lead._id}`} className="font-bold text-gray-900 hover:text-purple-700">{lead.name}</Link>
                    <div className="text-xs text-gray-500 mt-0.5">{lead.mobileNumber || 'No phone'}</div>
                    {lead.city && (
                      <div className="text-xs text-gray-600 flex items-center gap-1 mt-0.5"><MapPin size={12} /> {lead.city}</div>
                    )}
                  </td>
                  <td className="p-4 max-w-xs">
                    {lead.quotationNumber && (
                      <span className="inline-block px-2 py-0.5 rounded bg-blue-50 text-blue-700 text-xs font-bold mb-1">
                        #{lead.quotationNumber}
                      </span>
                    )}
                    <div className="text-gray-700 line-clamp-2">{lead.demandDetails || lead.notes || '—'}</div>
                  </td>
                  <td className="p-4 text-xs text-gray-600">
                    <div>Added: {new Date(lead.entryDate || lead.createdAt).toLocaleDateString('en-IN')}</div>
                    {lead.expectedDate && <div className="text-blue-700 font-semibold">Need by: {new Date(lead.expectedDate).toLocaleDateString('en-IN')}</div>}
                  </td>
                  <td className="p-4 text-xs">
                    <div>{lead.followUpDate ? new Date(lead.followUpDate).toLocaleDateString('en-IN') : 'Auto Tomorrow Evening'}</div>
                    <span className={`inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full font-bold ${lead.aiCallingEnabled !== false ? 'bg-purple-100 text-purple-800' : 'bg-gray-100 text-gray-500'}`}>
                      <Bot size={11} /> {lead.aiCallingEnabled !== false ? 'AI Queue ON' : 'AI OFF'}
                    </span>
                  </td>
                  <td className="p-4 text-center">
                    <span className={`px-2 py-1 rounded-full text-xs font-bold ${lead.status === 'qualified' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-800'}`}>
                      {String(lead.status || 'new').toUpperCase()}
                    </span>
                  </td>
                  <td className="p-4 text-center">
                    <Link to={`/leads/edit/${lead._id}`} className="text-blue-600 hover:text-blue-800 inline-flex"><Edit size={18} /></Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
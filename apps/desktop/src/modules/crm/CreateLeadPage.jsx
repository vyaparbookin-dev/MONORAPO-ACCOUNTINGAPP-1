import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Save, Bot } from 'lucide-react';
import api from '../../services/api';
import { storageManager } from '../../services/storageManager';
import { syncQueue } from '@repo/shared';
import { compressImageFile } from '../../utils/photoStorage';
import Loader from '../../components/Loader';

const toDateVal = (v, fallbackToday = false) => {
  if (!v) return fallbackToday ? new Date().toISOString().split('T')[0] : '';
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? (fallbackToday ? new Date().toISOString().split('T')[0] : '') : d.toISOString().split('T')[0];
};

export default function CreateLeadPage() {
  const navigate = useNavigate();
  const { id } = useParams();
  const [loading, setLoading] = useState(false);
  const companyId = String(localStorage.getItem('companyId') || localStorage.getItem('selectedCompany') || 'default').trim();
  const [formData, setFormData] = useState({
    name: '',
    mobileNumber: '',
    city: '',
    email: '',
    source: 'Phone Call',
    status: 'new',
    demandDetails: '',
    quotationNumber: '',
    entryDate: new Date().toISOString().split('T')[0],
    expectedDate: '',
    followUpDate: '',
    aiCallingEnabled: true,
    aiPreferredSlot: 'evening',
    notes: '',
    imageUrls: [],
  });

  useEffect(() => {
    if (id) {
      const fetchLead = async () => {
        setLoading(true);
        try {
          const cached = (storageManager.getLeads(companyId) || []).find((l) => String(l._id || l.id) === String(id));
          if (cached) {
            setFormData({
              ...cached,
              city: cached.city || '',
              demandDetails: cached.demandDetails || cached.notes || '',
              quotationNumber: cached.quotationNumber || '',
              entryDate: toDateVal(cached.entryDate || cached.createdAt, true),
              expectedDate: toDateVal(cached.expectedDate, false),
              followUpDate: toDateVal(cached.followUpDate, false),
              aiCallingEnabled: cached.aiCallingEnabled !== false,
              aiPreferredSlot: cached.aiPreferredSlot || 'evening',
              imageUrls: Array.isArray(cached.imageUrls) ? cached.imageUrls.filter(Boolean) : [],
            });
          }
          if (!String(id).startsWith('lead_local_')) {
            const res = await api.get(`/api/leads/${id}`);
            const lead = res?.data?.data || res?.data || res;
            if (lead && lead._id) {
              setFormData({
                ...lead,
                city: lead.city || '',
                demandDetails: lead.demandDetails || lead.notes || '',
                quotationNumber: lead.quotationNumber || '',
                entryDate: toDateVal(lead.entryDate || lead.createdAt, true),
                expectedDate: toDateVal(lead.expectedDate, false),
                followUpDate: toDateVal(lead.followUpDate, false),
                aiCallingEnabled: lead.aiCallingEnabled !== false,
                aiPreferredSlot: lead.aiPreferredSlot || 'evening',
                imageUrls: Array.isArray(lead.imageUrls) ? lead.imageUrls.filter(Boolean) : [],
              });
            }
          }
        } catch (err) {
          console.error("Failed to fetch lead", err);
        } finally {
          setLoading(false);
        }
      };
      fetchLead();
    }
  }, [id, companyId]);

  const handleInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFormData({ ...formData, [name]: type === 'checkbox' ? checked : value });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      alert('ग्राहक का नाम दर्ज करें।');
      return;
    }
    setLoading(true);
    try {
      const payload = {
        ...formData,
        name: formData.name.trim(),
        mobileNumber: (formData.mobileNumber || '').trim(),
        city: (formData.city || '').trim(),
        demandDetails: (formData.demandDetails || '').trim(),
        notes: (formData.notes || formData.demandDetails || '').trim(),
        expectedDate: formData.expectedDate || null,
        followUpDate: formData.followUpDate || null,
      };
      const isLocalOnlyId = Boolean(id && String(id).startsWith('lead_local_'));
      let savedRecord = null;
      try {
        if (id && !isLocalOnlyId) {
          const res = await api.put(`/api/leads/${id}`, payload);
          savedRecord = res?.data?.data || res?.data || null;
        } else {
          const res = await api.post('/api/leads', payload);
          savedRecord = res?.data?.data || res?.data || null;
        }
      } catch (netErr) {
        savedRecord = null;
      }

      if (!savedRecord || !savedRecord._id) {
        const tempId = id || `lead_local_${Date.now()}`;
        savedRecord = { ...payload, _id: tempId, _offline: true, createdAt: new Date().toISOString() };
        await syncQueue.addToQueue({
          entity: 'lead',
          entityId: tempId,
          method: id && !isLocalOnlyId ? 'PUT' : 'POST',
          url: id && !isLocalOnlyId ? `/api/leads/${id}` : '/api/leads',
          data: payload,
          payload,
        });
      }

      const existing = storageManager.getLeads(companyId);
      const next = id
        ? existing.map((l) => ((l._id || l.id) === id ? savedRecord : l))
        : [savedRecord, ...existing];
      storageManager.saveLeads(companyId, next);

      alert(id ? "Lead updated successfully!" : "Lead saved & synced with DealCloseAI!");
      navigate('/leads');
    } catch (err) {
      console.error("Failed to save lead", err);
      alert("Failed to save lead.");
    } finally {
      setLoading(false);
    }
  };

  if (loading) return <Loader />;

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-800 mb-6">{id ? 'Edit Lead / Customer Demand' : 'New Customer Call / Demand (CRM)'}</h1>
      <form onSubmit={handleSubmit} className="bg-white p-6 rounded-xl shadow-sm border border-gray-200 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700">Customer Name *</label>
            <input type="text" name="name" value={formData.name} onChange={handleInputChange} className="mt-1 block w-full border p-2 rounded-md" required />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Mobile Number (Optional — for DealCloseAI)</label>
            <input type="text" name="mobileNumber" value={formData.mobileNumber} onChange={handleInputChange} className="mt-1 block w-full border p-2 rounded-md" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">City / Town (Optional)</label>
            <input type="text" name="city" value={formData.city} onChange={handleInputChange} placeholder="e.g., Raipur" className="mt-1 block w-full border p-2 rounded-md" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Quotation # (Optional)</label>
            <input type="text" name="quotationNumber" value={formData.quotationNumber} onChange={handleInputChange} placeholder="e.g., QUO-1024" className="mt-1 block w-full border p-2 rounded-md" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Source</label>
            <input type="text" name="source" value={formData.source} onChange={handleInputChange} className="mt-1 block w-full border p-2 rounded-md" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Status</label>
            <select name="status" value={formData.status} onChange={handleInputChange} className="mt-1 block w-full border p-2 rounded-md">
              <option value="new">New</option>
              <option value="contacted">Contacted</option>
              <option value="qualified">Qualified</option>
              <option value="unqualified">Unqualified</option>
              <option value="converted">Converted</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Added Date (कब जोड़ा)</label>
            <input type="date" name="entryDate" value={formData.entryDate} onChange={handleInputChange} className="mt-1 block w-full border p-2 rounded-md" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Expected / Needed-by Date (कब तक चाहिए - Optional)</label>
            <input type="date" name="expectedDate" value={formData.expectedDate} onChange={handleInputChange} className="mt-1 block w-full border p-2 rounded-md" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Follow-up Date (Optional — खाली रहने पर AI कल कॉल करेगा)</label>
            <input type="date" name="followUpDate" value={formData.followUpDate} onChange={handleInputChange} className="mt-1 block w-full border p-2 rounded-md" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Email (Optional)</label>
            <input type="email" name="email" value={formData.email} onChange={handleInputChange} className="mt-1 block w-full border p-2 rounded-md" />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700">Customer Demand / Discussion Details (ग्राहक क्या माँग रहा है)</label>
          <textarea name="demandDetails" value={formData.demandDetails} onChange={handleInputChange} rows="3" placeholder="Discuss ki gayi items, paint/pipe sizes, rates..." className="mt-1 block w-full border p-2 rounded-md"></textarea>
        </div>

        <div className="p-4 bg-gray-50 border rounded-xl space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-gray-800">📄 कागज़ / पर्ची की फोटो सेव करें ({(formData.imageUrls || []).length}/6)</span>
            <label className="px-3 py-1.5 bg-purple-600 text-white rounded-lg text-xs font-bold cursor-pointer hover:bg-purple-700">
              + फोटो चुनें / अपलोड
              <input
                type="file"
                multiple
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const files = Array.from(e.target.files || []);
                  for (const f of files.slice(0, 4)) {
                    const comp = await compressImageFile(f, 1200, 0.78, true);
                    if (!comp) continue;
                    let url = comp;
                    try {
                      const up = await api.post('/api/upload/bill-image', { fileData: comp, fileName: f.name || 'crm_paper.jpg', targetType: 'lead' });
                      if (up?.url || up?.data?.url) url = up?.url || up?.data?.url;
                    } catch (err) {}
                    setFormData((prev) => ({
                      ...prev,
                      imageUrls: Array.from(new Set([...(prev.imageUrls || []), url])).slice(0, 6),
                    }));
                  }
                  e.target.value = '';
                }}
              />
            </label>
          </div>
          {Array.isArray(formData.imageUrls) && formData.imageUrls.length > 0 && (
            <div className="flex flex-wrap gap-3">
              {formData.imageUrls.map((src, idx) => (
                <div key={idx} className="relative">
                  <a href={src} target="_blank" rel="noopener noreferrer">
                    <img src={src} alt={`CRM Paper ${idx + 1}`} className="w-20 h-20 object-cover rounded-lg border" />
                  </a>
                  <button
                    type="button"
                    onClick={() => setFormData((prev) => ({ ...prev, imageUrls: (prev.imageUrls || []).filter((_, i) => i !== idx) }))}
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-600 text-white text-xs font-bold flex items-center justify-center"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 bg-purple-50 border border-purple-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              name="aiCallingEnabled"
              checked={Boolean(formData.aiCallingEnabled)}
              onChange={handleInputChange}
              className="w-5 h-5 accent-purple-700"
            />
            <div>
              <div className="font-bold text-purple-950 flex items-center gap-1.5">
                <Bot size={16} /> Send to DealCloseAI Calling Agent
              </div>
              <div className="text-xs text-purple-800">
                {formData.followUpDate
                  ? `Scheduled for follow-up on ${formData.followUpDate}`
                  : 'No follow-up date set — DealCloseAI will automatically pick up for tomorrow / tomorrow evening call.'}
              </div>
            </div>
          </label>
          {formData.aiCallingEnabled && (
            <select
              name="aiPreferredSlot"
              value={formData.aiPreferredSlot}
              onChange={handleInputChange}
              className="border border-purple-300 bg-white rounded-lg p-2 text-sm font-semibold text-purple-950"
            >
              <option value="evening">Tomorrow Evening</option>
              <option value="morning">Morning</option>
              <option value="afternoon">Afternoon</option>
              <option value="anytime">Anytime</option>
            </select>
          )}
        </div>

        <div className="flex justify-end gap-3">
          <button type="button" onClick={() => navigate('/leads')} className="px-4 py-2 border rounded-lg text-gray-600 hover:bg-gray-50">Cancel</button>
          <button type="submit" className="flex items-center gap-2 px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700">
            <Save size={18} /> {id ? 'Update Lead' : 'Save Lead'}
          </button>
        </div>
      </form>
    </div>
  );
}
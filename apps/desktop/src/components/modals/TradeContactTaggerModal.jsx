import React, { useState, useMemo } from 'react';
import { X, Smartphone, Upload, Users, Search, CheckCircle2, Plus, Loader2, Tag } from 'lucide-react';
import api from '../../services/api';

const DEFAULT_TAP_TAGS = [
  { id: 'plumber', label: '🔧 Plumber', keywords: ['plumber', 'plumb', 'nal', 'pipe', 'sanitary'] },
  { id: 'painter', label: '🎨 Painter', keywords: ['painter', 'paint', 'putty', 'rang'] },
  { id: 'bore_mistri', label: '🛠️ Bore/Mistri', keywords: ['mistri', 'bore', 'borwell', 'mason', 'rajmistri'] },
  { id: 'electrician', label: '⚡ Bijli', keywords: ['electric', 'bijli', 'wireman', 'motor'] },
  { id: 'contractor', label: '🏗️ Thekedar', keywords: ['thekedar', 'contractor', 'builder'] },
  { id: 'customer', label: '👤 Customer', keywords: [] },
  { id: 'supplier', label: '🏭 Supplier', keywords: ['supplier', 'distributor', 'agency', 'traders'] }
];

function parseContactFileText(text = '', fileName = '') {
  if (/\.csv$/i.test(fileName) || (!/BEGIN:VCARD/i.test(text) && text.includes(','))) {
    const lines = String(text).split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length < 2) return [];
    const headers = lines[0].split(',').map(h => h.trim().replace(/^["']|["']$/g, '').toLowerCase());
    const nameIdx = headers.findIndex(h => /^(name|first name|given name|full name|display name)$/i.test(h));
    const lastIdx = headers.findIndex(h => /^(last name|family name)$/i.test(h));
    const telIndices = headers.map((h, i) => (/phone|mobile|tel|number|contact/i.test(h) ? i : -1)).filter(i => i >= 0);
    const out = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map(v => v.trim().replace(/^["']|["']$/g, ''));
      const first = nameIdx >= 0 ? (cols[nameIdx] || '') : (cols[0] || '');
      const last = lastIdx >= 0 ? (cols[lastIdx] || '') : '';
      const name = `${first} ${last}`.trim();
      for (const ti of (telIndices.length ? telIndices : [1])) {
        const digits = String(cols[ti] || '').replace(/\D/g, '');
        if (digits.length >= 10) {
          out.push({ name: name || 'Contact', phone: digits.slice(-10) });
          break;
        }
      }
    }
    return out;
  }

  const cards = String(text).split(/BEGIN:VCARD/i).slice(1);
  const parsed = [];
  for (const card of cards) {
    const fnMatch = card.match(/^FN[^:]*:(.+)$/im);
    const nMatch = card.match(/^N[^:]*:([^;\r\n]*);?([^;\r\n]*)/im);
    const telMatches = [...card.matchAll(/^TEL[^:]*:([^\r\n]+)$/gim)];
    let name = fnMatch?.[1]?.trim() || '';
    if (!name && nMatch) name = `${nMatch[2] || ''} ${nMatch[1] || ''}`.trim();
    for (const m of telMatches) {
      const digits = (m[1] || '').replace(/\D/g, '');
      if (digits.length >= 10) {
        parsed.push({ name: name || 'Contact', phone: digits.slice(-10) });
        break;
      }
    }
  }
  return parsed;
}

function autoDetectRole(name = '', allTags = []) {
  const lower = String(name).toLowerCase();
  for (const t of allTags) {
    if (t.keywords?.some(kw => kw && lower.includes(kw.toLowerCase()))) {
      return t.id;
    }
  }
  return null;
}

export default function TradeContactTaggerModal({ isOpen, onClose, onSaved, existingParties = [] }) {
  const [customTags, setCustomTags] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('vb_custom_tap_tags') || '[]');
    } catch (_) {
      return [];
    }
  });
  const [newTagInput, setNewTagInput] = useState('');
  const [commonNote, setCommonNote] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [rows, setRows] = useState([]);
  const [selectedTags, setSelectedTags] = useState({});
  const [rowNotes, setRowNotes] = useState({});
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const allTags = useMemo(() => {
    const extras = (customTags || []).map(tag => ({
      id: String(tag).trim().toLowerCase().replace(/\s+/g, '_'),
      label: `🏷️ ${tag}`,
      keywords: [String(tag).trim().toLowerCase()]
    }));
    const seen = new Set(DEFAULT_TAP_TAGS.map(t => t.id));
    return [...DEFAULT_TAP_TAGS, ...extras.filter(e => e.id && !seen.has(e.id))];
  }, [customTags]);

  if (!isOpen) return null;

  const hydrateContacts = (rawList) => {
    const dedup = new Map();
    for (const c of rawList) {
      const digits = String(c.phone || c.mobileNumber || '').replace(/\D/g, '');
      const cleanPhone = digits.length >= 10 ? digits.slice(-10) : '';
      const key = cleanPhone || String(c.name || '').trim().toLowerCase();
      if (!key || dedup.has(key)) continue;
      dedup.set(key, {
        name: String(c.name || 'Contact').trim(),
        phone: cleanPhone,
        existingCategory: c.contactCategory || c.profession || ''
      });
    }
    const finalRows = Array.from(dedup.values());
    const initialMap = {};
    finalRows.forEach((r, idx) => {
      const detected = r.existingCategory && r.existingCategory !== 'customer'
        ? r.existingCategory
        : autoDetectRole(r.name, allTags);
      if (detected) initialMap[r.phone || `${r.name}_${idx}`] = detected;
    });
    setRows(finalRows);
    setSelectedTags(initialMap);
    setStatusMsg(`✅ ${finalRows.length} contacts load hue! Ab bas 1-1 tap karke tag chunein.`);
  };

  const handlePhonebookPick = async () => {
    try {
      if (typeof window !== 'undefined' && typeof window.AndroidBridge?.getPhoneContactsJson === 'function') {
        const json = window.AndroidBridge.getPhoneContactsJson();
        const arr = JSON.parse(json || '[]');
        hydrateContacts(arr);
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.contacts?.select) {
        const picked = await navigator.contacts.select(['name', 'tel'], { multiple: true });
        const list = [];
        for (const p of picked) {
          const name = p.name?.[0] || 'Contact';
          const tel = p.tel?.[0] || '';
          if (tel) list.push({ name, phone: tel });
        }
        hydrateContacts(list);
        return;
      }
      alert('Phonebook picker sirf Android Chrome / Mobile App par chalta hai. PC par neeche "VCF/CSV Upload" ya "Existing Parties Load" use karein!');
    } catch (err) {
      alert(err?.message || 'Phonebook access cancelled');
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const parsed = parseContactFileText(String(ev.target?.result || ''), file.name);
      if (parsed.length === 0) {
        alert('Is file me koi valid 10-digit mobile number nahi mila.');
        return;
      }
      hydrateContacts(parsed);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleLoadExistingParties = () => {
    if (!existingParties || existingParties.length === 0) {
      alert('Abhi koi existing party loaded nahi hai.');
      return;
    }
    hydrateContacts(existingParties);
  };

  const handleAddCustomTag = () => {
    const clean = newTagInput.trim();
    if (!clean) return;
    const next = [...new Set([...customTags, clean])];
    setCustomTags(next);
    try { localStorage.setItem('vb_custom_tap_tags', JSON.stringify(next)); } catch (_) {}
    setNewTagInput('');
  };

  const toggleTag = (rowKey, roleId) => {
    setSelectedTags(prev => {
      const copy = { ...prev };
      if (copy[rowKey] === roleId) delete copy[rowKey];
      else copy[rowKey] = roleId;
      return copy;
    });
  };

  const handleSaveAll = async () => {
    const toSave = [];
    rows.forEach((r, idx) => {
      const key = r.phone || `${r.name}_${idx}`;
      const role_id = selectedTags[key];
      if (role_id) {
        toSave.push({
          name: r.name,
          phone: r.phone,
          role_id,
          notes: (rowNotes[key] || commonNote || '').trim()
        });
      }
    });
    if (toSave.length === 0) {
      alert('Kam se kam 1 contact par Plumber / Painter / Mistri / Customer tap karein!');
      return;
    }
    setSaving(true);
    try {
      const res = await api.post('/party/bulk-trade-tag', { contacts: toSave });
      alert(res.data?.message || `✅ ${toSave.length} contacts tag & sync ho gaye!`);
      onSaved?.();
      onClose?.();
    } catch (err) {
      alert(err?.response?.data?.error || err?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const filteredRows = rows.filter(r => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (r.name || '').toLowerCase().includes(q) || (r.phone || '').includes(q);
  });

  const taggedCount = Object.keys(selectedTags).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
        <div className="px-5 py-4 bg-gradient-to-r from-indigo-700 to-emerald-700 text-white flex items-center justify-between">
          <div>
            <h2 className="text-lg font-black flex items-center gap-2">
              <Smartphone size={20} /> 📱 1-Tap Mistri, Plumber, Painter & Contact Tagger
            </h2>
            <p className="text-xs text-indigo-100 mt-0.5">
              Zero typing — Phonebook ya existing parties par bas 1 tap karein; VyaparBook + DealClose Contacts dono me save hoga!
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/20 cursor-pointer">
            <X size={20} />
          </button>
        </div>

        <div className="p-4 border-b border-slate-200 bg-slate-50 space-y-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handlePhonebookPick}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Smartphone size={15} /> 📱 Phonebook Se Chunein
            </button>
            <label className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm">
              <Upload size={15} /> 📂 .VCF / .CSV Upload
              <input type="file" accept=".vcf,.csv,text/vcard,text/csv" onChange={handleFileChange} className="hidden" />
            </label>
            <button
              type="button"
              onClick={handleLoadExistingParties}
              className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Users size={15} /> 📋 Maujooda Parties Load Karein ({existingParties.length})
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <div className="flex-1 flex items-center gap-2 bg-white border border-slate-300 rounded-xl px-3 py-1.5">
              <Tag size={14} className="text-indigo-600 shrink-0" />
              <input
                type="text"
                value={newTagInput}
                onChange={(e) => setNewTagInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddCustomTag())}
                placeholder="Apna Custom Tag jodein (e.g. Carpenter, Salon, Broker)..."
                className="flex-1 text-xs outline-none text-slate-800"
              />
              <button
                type="button"
                onClick={handleAddCustomTag}
                className="px-2.5 py-1 bg-indigo-100 hover:bg-indigo-200 text-indigo-800 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus size={12} /> Add
              </button>
            </div>
            <input
              type="text"
              value={commonNote}
              onChange={(e) => setCommonNote(e.target.value)}
              placeholder="Optional Scheme / Note (e.g. Asian Paints Rate)"
              className="sm:w-72 bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-xs outline-none text-slate-800"
            />
          </div>

          {statusMsg && <p className="text-xs font-semibold text-emerald-700">{statusMsg}</p>}
        </div>

        <div className="p-4 flex-1 overflow-y-auto space-y-3">
          {rows.length > 0 && (
            <div className="relative">
              <Search size={15} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Contact naam ya number se khojein..."
                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl text-xs outline-none focus:border-indigo-500"
              />
            </div>
          )}

          {filteredRows.length === 0 ? (
            <div className="text-center py-12 text-slate-400 text-sm">
              Upar diye kisi ek button par click karke contacts load karein — phir har contact ke saamne bas 1 tap karein!
            </div>
          ) : (
            <div className="space-y-2">
              {filteredRows.map((r, idx) => {
                const key = r.phone || `${r.name}_${idx}`;
                const activeRole = selectedTags[key];
                return (
                  <div
                    key={key}
                    className={`p-3 rounded-xl border transition ${
                      activeRole ? 'bg-emerald-50/70 border-emerald-300' : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-800 text-sm flex items-center gap-1.5">
                          {activeRole && <CheckCircle2 size={15} className="text-emerald-600" />}
                          <span>{r.name}</span>
                        </div>
                        <div className="text-xs text-slate-500">{r.phone || 'No mobile number'}</div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {allTags.map(tag => {
                          const isSelected = activeRole === tag.id;
                          return (
                            <button
                              key={tag.id}
                              type="button"
                              onClick={() => toggleTag(key, tag.id)}
                              className={`px-2.5 py-1 rounded-full text-xs font-bold border transition cursor-pointer ${
                                isSelected
                                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                                  : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-indigo-50 hover:border-indigo-300'
                              }`}
                            >
                              {tag.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    {activeRole && (
                      <div className="mt-2 pt-2 border-t border-emerald-200/70">
                        <input
                          type="text"
                          value={rowNotes[key] || ''}
                          onChange={(e) => setRowNotes(prev => ({ ...prev, [key]: e.target.value }))}
                          placeholder={`Is ${r.name} ke liye alag Scheme / Note likhein (optional)...`}
                          className="w-full px-3 py-1.5 bg-white border border-emerald-300 rounded-lg text-xs outline-none focus:border-indigo-500"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <div className="text-xs font-bold text-slate-600">
            Selected: <span className="text-emerald-700">{taggedCount} contacts</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-100 cursor-pointer"
            >
              Band Karein
            </button>
            <button
              type="button"
              disabled={saving || taggedCount === 0}
              onClick={handleSaveAll}
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-md"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              <span>{saving ? 'Save Ho Raha Hai...' : `✅ ${taggedCount} Contacts Save & Sync Karein`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

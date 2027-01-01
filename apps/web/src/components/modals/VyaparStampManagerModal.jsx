import React, { useState, useEffect } from 'react';
import { X, Star, Gift, Users, CheckCircle2, MessageSquare, Loader2, Sparkles, Plus } from 'lucide-react';
import api from '../../services/api';

export default function VyaparStampManagerModal({ isOpen, onClose }) {
  const [activeTab, setActiveTab] = useState('cards');
  const [loading, setLoading] = useState(false);
  const [savingProgram, setSavingProgram] = useState(false);
  const [punching, setPunching] = useState(false);

  const [program, setProgram] = useState(null);
  const [cards, setCards] = useState([]);

  // Program form
  const [title, setTitle] = useState('VIP ग्राहक लॉयल्टी स्टैम्प कार्ड');
  const [totalStamps, setTotalStamps] = useState(5);
  const [minBillAmount, setMinBillAmount] = useState(0);
  const [rewardType, setRewardType] = useState('free_item');
  const [rewardItemName, setRewardItemName] = useState('1 मुफ़्त विशेष उपहार');
  const [discountPercentage, setDiscountPercentage] = useState(10);
  const [discountAmount, setDiscountAmount] = useState(100);
  const [oneStampPerDay, setOneStampPerDay] = useState(true);
  const [customWhatsappMessage, setCustomWhatsappMessage] = useState('');

  // Quick manual stamp punch
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [billAmt, setBillAmt] = useState('');

  const loadData = async () => {
    setLoading(true);
    try {
      const [progRes, cardsRes] = await Promise.all([
        api.get('/api/stamps/programs').catch(() => ({ data: { programs: [] } })),
        api.get('/api/stamps/customer-cards').catch(() => ({ data: { cards: [] } }))
      ]);
      const progs = progRes.data?.programs || [];
      if (progs.length > 0) {
        const p = progs[0];
        setProgram(p);
        setTitle(p.title || 'VIP ग्राहक लॉयल्टी स्टैम्प कार्ड');
        setTotalStamps(Number(p.totalStamps || 5));
        setMinBillAmount(Number(p.minBillAmount || 0));
        setRewardType(p.rewardType || 'free_item');
        setRewardItemName(p.rewardItemName || '1 मुफ़्त विशेष उपहार');
        setDiscountPercentage(Number(p.discountPercentage || 10));
        setDiscountAmount(Number(p.discountAmount || 100));
        setOneStampPerDay(p.oneStampPerDay !== false);
        setCustomWhatsappMessage(p.customWhatsappMessage || '');
      }
      setCards(cardsRes.data?.cards || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) loadData();
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSaveProgram = async (e) => {
    e.preventDefault();
    setSavingProgram(true);
    try {
      const payload = {
        title: title.trim() || 'VIP ग्राहक लॉयल्टी स्टैम्प कार्ड',
        totalStamps: Number(totalStamps) || 5,
        minBillAmount: Number(minBillAmount) || 0,
        rewardType,
        rewardItemName: rewardItemName.trim(),
        discountPercentage: Number(discountPercentage) || 0,
        discountAmount: Number(discountAmount) || 0,
        oneStampPerDay,
        customWhatsappMessage: customWhatsappMessage.trim(),
        businessModule: 'all',
        isActive: true
      };
      if (program?._id) {
        await api.put(`/api/stamps/programs/${program._id}`, payload);
      } else {
        await api.post('/api/stamps/programs', payload);
      }
      alert('✅ VyaparBook Stamp Card स्कीम व Custom WhatsApp Message सेव हो गया!');
      loadData();
      setActiveTab('cards');
    } catch (err) {
      alert(err?.response?.data?.message || 'Save failed');
    } finally {
      setSavingProgram(false);
    }
  };

  const handleManualPunch = async (e) => {
    e.preventDefault();
    const cleanPhone = custPhone.replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) {
      alert('कृपया 10 अंकों का मान्य मोबाइल नंबर डालें');
      return;
    }
    setPunching(true);
    try {
      const res = await api.post('/api/stamps/award-stamp', {
        customerName: custName.trim() || 'ग्राहक',
        customerPhone: cleanPhone,
        billAmount: Number(billAmt || 0),
        programId: program?._id
      });
      if (res.data?.awarded) {
        alert(`⭐ स्टैम्प जुड़ गया! (${res.data.visualStamps})`);
        setCustName('');
        setCustPhone('');
        setBillAmt('');
        loadData();
      } else {
        alert(res.data?.reason || res.data?.message || 'स्टैम्प नहीं जुड़ा (शायद आज का 1 स्टैम्प पहले ही लग चुका है)।');
      }
    } catch (err) {
      alert(err?.response?.data?.message || 'Punch failed');
    } finally {
      setPunching(false);
    }
  };

  const handleRedeem = async (card) => {
    if (!card?.rewardCode) return;
    if (!window.confirm(`Kya aap ${card.customerName} ka reward code (${card.rewardCode}) redeem karna chahte hain?`)) return;
    try {
      await api.post('/api/stamps/redeem-reward', { rewardCode: card.rewardCode, customerPhone: card.customerPhone });
      alert('🎁 Reward redeemed successfully!');
      loadData();
    } catch (err) {
      alert(err?.response?.data?.message || 'Redeem failed');
    }
  };

  const openWaForCard = (card) => {
    const clean = String(card.customerPhone || '').replace(/\D/g, '').slice(-10);
    const total = card.totalStamps || program?.totalStamps || 5;
    const cur = card.currentStamps || 0;
    const passLink = `https://dealcloseai.in/pass/${clean}`;
    const tpl = String(customWhatsappMessage || '').trim();
    const text = tpl
      ? tpl
          .replace(/\{name\}/gi, card.customerName || 'ग्राहक')
          .replace(/\{stamps\}/gi, `${cur}/${total}`)
          .replace(/\{reward\}/gi, program?.rewardItemName || 'Free Gift')
          .replace(/\{passLink\}/gi, passLink)
      : `🌟 *डिजिटल लॉयल्टी स्टैम्प कार्ड*\nनमस्ते ${card.customerName || 'ग्राहक'} जी!\n⭐ आपके स्टैम्प: *${cur} / ${total}*\n${card.rewardCode ? `🎁 अनलॉक कोड: *${card.rewardCode}*\n` : ''}👉 पास देखें: ${passLink}`;
    window.open(`https://wa.me/91${clean}?text=${encodeURIComponent(text)}`, '_blank');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
        <div className="px-5 py-4 bg-gradient-to-r from-amber-600 to-orange-600 text-white flex items-center justify-between">
          <div>
            <h2 className="text-base sm:text-lg font-black flex items-center gap-2">
              <Star size={20} className="fill-white" /> ⭐ VyaparBook Stamp Card &amp; Loyalty Manager
            </h2>
            <p className="text-xs text-amber-100 mt-0.5">
              Bina kisi external app ke seedhe VyaparBook me Stamp Scheme, Customer Cards aur Custom WhatsApp Message chalayein
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/20 cursor-pointer">
            <X size={20} />
          </button>
        </div>

        <div className="px-4 pt-2.5 bg-slate-50 border-b border-slate-200 flex gap-4">
          <button
            type="button"
            onClick={() => setActiveTab('cards')}
            className={`pb-2 text-xs font-black border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'cards' ? 'border-amber-600 text-amber-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Users size={14} /> Customer Stamp Cards ({cards.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('scheme')}
            className={`pb-2 text-xs font-black border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'scheme' ? 'border-amber-600 text-amber-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Sparkles size={14} /> ⚙️ Scheme &amp; Custom WhatsApp Message
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {loading ? (
            <div className="py-12 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 size={16} className="animate-spin text-amber-600" /> Loading Stamp Data...
            </div>
          ) : activeTab === 'cards' ? (
            <>
              <form onSubmit={handleManualPunch} className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 space-y-2.5">
                <div className="text-xs font-black text-amber-900 flex items-center gap-1.5">
                  <Plus size={14} /> Quick Manual +1 Stamp Punch (Bina Bill Ke Ya Counter Par)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <input
                    type="text"
                    value={custName}
                    onChange={(e) => setCustName(e.target.value)}
                    placeholder="Customer Name"
                    className="px-3 py-2 bg-white border border-amber-300 rounded-lg text-xs outline-none"
                  />
                  <input
                    type="text"
                    required
                    value={custPhone}
                    onChange={(e) => setCustPhone(e.target.value)}
                    placeholder="10-digit Mobile"
                    className="px-3 py-2 bg-white border border-amber-300 rounded-lg text-xs outline-none"
                  />
                  <input
                    type="number"
                    value={billAmt}
                    onChange={(e) => setBillAmt(e.target.value)}
                    placeholder="Bill ₹ (optional)"
                    className="px-3 py-2 bg-white border border-amber-300 rounded-lg text-xs outline-none"
                  />
                  <button
                    type="submit"
                    disabled={punching}
                    className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-black text-xs rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    {punching ? 'Punching...' : '⭐ +1 Stamp Lagayein'}
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {cards.length === 0 ? (
                  <div className="text-center py-10 text-xs text-slate-400">
                    Abhi koi customer stamp card nahi hai — pehle Scheme tab me program save karein ya billing karein!
                  </div>
                ) : (
                  cards.map((c) => {
                    const total = c.totalStamps || program?.totalStamps || 5;
                    const cur = c.currentStamps || 0;
                    return (
                      <div key={c._id} className="p-3 bg-white border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm text-slate-800 flex items-center gap-2">
                            <span>{c.customerName || 'Customer'}</span>
                            <span className="text-xs font-mono text-slate-500">{c.customerPhone}</span>
                          </div>
                          <div className="text-xs text-amber-700 font-bold mt-0.5">
                            ⭐ Stamps: {cur} / {total} • Status: {c.status || 'active'}
                            {c.rewardCode && <span className="ml-2 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">🎁 Code: {c.rewardCode}</span>}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openWaForCard(c)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <MessageSquare size={13} /> WhatsApp
                          </button>
                          {c.rewardCode && c.status !== 'redeemed' && (
                            <button
                              type="button"
                              onClick={() => handleRedeem(c)}
                              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Gift size={13} /> Redeem
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <form onSubmit={handleSaveProgram} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Program Name / Title</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl outline-none focus:border-amber-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Total Stamps Target</label>
                    <input
                      type="number"
                      min={2}
                      max={20}
                      value={totalStamps}
                      onChange={(e) => setTotalStamps(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl outline-none"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Min Bill ₹ (for 1 Stamp)</label>
                    <input
                      type="number"
                      min={0}
                      value={minBillAmount}
                      onChange={(e) => setMinBillAmount(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Reward Type</label>
                  <select
                    value={rewardType}
                    onChange={(e) => setRewardType(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl outline-none"
                  >
                    <option value="free_item">🎁 Free Gift / Item</option>
                    <option value="percentage">💯 % Discount</option>
                    <option value="flat_discount">💵 Flat ₹ Discount</option>
                  </select>
                </div>
                <div>
                  {rewardType === 'free_item' ? (
                    <>
                      <label className="font-bold text-slate-700 block mb-1">Free Gift Name</label>
                      <input
                        type="text"
                        value={rewardItemName}
                        onChange={(e) => setRewardItemName(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl outline-none"
                      />
                    </>
                  ) : rewardType === 'percentage' ? (
                    <>
                      <label className="font-bold text-slate-700 block mb-1">Discount %</label>
                      <input
                        type="number"
                        value={discountPercentage}
                        onChange={(e) => setDiscountPercentage(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl outline-none"
                      />
                    </>
                  ) : (
                    <>
                      <label className="font-bold text-slate-700 block mb-1">Flat ₹ Discount</label>
                      <input
                        type="number"
                        value={discountAmount}
                        onChange={(e) => setDiscountAmount(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl outline-none"
                      />
                    </>
                  )}
                </div>
              </div>

              <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={oneStampPerDay}
                  onChange={(e) => setOneStampPerDay(e.target.checked)}
                />
                <span>Anti-Fraud: Ek din me ek customer ko sirf 1 stamp lage (Same-Day Lock)</span>
              </label>

              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  💬 Custom WhatsApp Stamp Message (Tags: {'{name}'} {'{billNo}'} {'{amount}'} {'{stamps}'} {'{reward}'} {'{passLink}'})
                </label>
                <textarea
                  rows={3}
                  value={customWhatsappMessage}
                  onChange={(e) => setCustomWhatsappMessage(e.target.value)}
                  placeholder="Khali chhodenge toh default Hindi message jayega..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl outline-none focus:border-amber-500"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingProgram}
                  className="px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-black rounded-xl flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 size={15} /> {savingProgram ? 'Saving...' : 'Save VyaparBook Stamp Scheme'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

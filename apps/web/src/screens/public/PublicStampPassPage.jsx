import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Star, Gift, Share2, CheckCircle2, Store, MapPin, Phone, Loader2, RefreshCw } from 'lucide-react';
import api from '../../services/api';

export default function PublicStampPassPage({ mode = 'pass' }) {
  const { companyId, phone } = useParams();
  const navigate = useNavigate();

  // Join form
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Pass view
  const [loading, setLoading] = useState(mode === 'pass');
  const [passData, setPassData] = useState(null);
  const [stampEnabled, setStampEnabled] = useState(false);

  useEffect(() => {
    if (mode === 'join' && companyId) {
      api.get(`/api/stamps/public/config/${companyId}`).then(r => {
        if (r.data?.success) setStampEnabled(Boolean(r.data.stampSystemEnabled));
      }).catch(() => {});
    }
  }, [mode, companyId]);

  const loadPass = async () => {
    if (!companyId || !phone) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.get(`/api/stamps/public/pass/${companyId}/${phone}`);
      if (res.data?.success) setPassData(res.data);
      else setErrorMsg(res.data?.message || 'Pass load nahi ho paaya.');
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Pass load nahi ho paaya.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (mode === 'pass') loadPass();
  }, [mode, companyId, phone]);

  const handleJoinSubmit = async (e) => {
    e.preventDefault();
    const clean = mobile.replace(/\D/g, '').slice(-10);
    if (clean.length !== 10) {
      setErrorMsg('कृपया 10 अंकों का मान्य व्हाट्सएप नंबर दर्ज करें।');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await api.post(`/api/stamps/public/register/${companyId}`, {
        name: name.trim() || 'सम्मानित ग्राहक',
        phone: clean
      });
      if (res.data?.success) {
        navigate(`/stamp-pass/${companyId}/${clean}`, { replace: true });
      } else {
        setErrorMsg(res.data?.message || 'रजिस्ट्रेशन में समस्या आई।');
      }
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'रजिस्ट्रेशन में समस्या आई।');
    } finally {
      setSubmitting(false);
    }
  };

  if (mode === 'join') {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-5 shadow-2xl">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 rounded-2xl bg-amber-500 text-black flex items-center justify-center mx-auto shadow-lg">
              <Star className="w-7 h-7 fill-black" />
            </div>
            <h1 className="text-xl font-black">
              {stampEnabled ? 'अपना डिजिटल स्टैम्प पास पाएं' : 'VIP ग्राहक चेक-इन'}
            </h1>
            <p className="text-xs text-slate-400">
              {stampEnabled
                ? 'हर विजिट/बिल पर स्टैम्प पाएं और लक्ष्य पूरा होने पर मुफ़्त उपहार या छूट अनलॉक करें!'
                : 'अपना नाम और व्हाट्सएप नंबर दर्ज करें — विशेष ऑफर्स व VIP अपडेट्स सीधे पाएं!'}
            </p>
          </div>

          <form onSubmit={handleJoinSubmit} className="space-y-3">
            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">आपका नाम</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. राहुल शर्मा"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-white outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">10-अंकों का व्हाट्सएप नंबर</label>
              <input
                type="tel"
                required
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="9876543210"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-white outline-none focus:border-amber-500 font-mono"
              />
            </div>
            {errorMsg && <p className="text-xs text-rose-400 font-semibold">{errorMsg}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-black font-black text-sm rounded-xl transition cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'पास बन रहा है...' : '⭐ मेरा डिजिटल पास बनाएं'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4">
        <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
          <Loader2 className="w-5 h-5 animate-spin" /> आपका स्टैम्प पास लोड हो रहा है...
        </div>
      </div>
    );
  }

  if (errorMsg || !passData) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4 text-center">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-sm w-full space-y-3">
          <p className="text-sm text-rose-400 font-bold">{errorMsg || 'Pass not found'}</p>
          <button
            onClick={loadPass}
            className="px-4 py-2 bg-amber-500 text-black font-bold rounded-xl text-xs inline-flex items-center gap-1.5"
          >
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      </div>
    );
  }

  const { shop, program, card } = passData;
  const isStampOn = Boolean(passData.stampSystemEnabled);
  const total = card.totalStamps || 5;
  const cur = card.currentStamps || 0;
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(card.qrData)}`;

  const handleShareWa = () => {
    const text = `मेरा ${shop.name} डिजिटल स्टैम्प पास (${cur}/${total} स्टैम्प):\n👉 ${window.location.href}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  };

  return (
    <div className="min-h-screen bg-slate-950 text-white p-4 flex items-center justify-center">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-800 pb-3">
          <div>
            <div className="text-xs font-bold text-amber-400 flex items-center gap-1">
              <Store size={13} /> {shop.name}
            </div>
            <h1 className="text-lg font-black mt-0.5">{card.customerName}</h1>
            <p className="text-xs text-slate-400 font-mono">{card.customerPhone}</p>
          </div>
          {isStampOn && (
            <span className="px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-xs font-black">
              {cur} / {total} ⭐
            </span>
          )}
        </div>

        {isStampOn && (
          <>
            <div className="grid grid-cols-5 gap-2">
              {Array.from({ length: total }).map((_, idx) => {
                const filled = idx < cur;
                return (
                  <div
                    key={idx}
                    className={`aspect-square rounded-2xl border flex items-center justify-center ${
                      filled
                        ? 'bg-amber-500 border-amber-300 text-black shadow-md'
                        : 'bg-slate-950 border-dashed border-slate-700 text-slate-600'
                    }`}
                  >
                    {filled ? <Star className="w-5 h-5 fill-black" /> : <span className="text-xs font-bold">{idx + 1}</span>}
                  </div>
                );
              })}
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3 text-xs flex items-center justify-between">
              <span className="text-slate-300 flex items-center gap-1.5">
                <Gift size={14} className="text-amber-400" /> इनाम: <strong>{program.rewardDescription}</strong>
              </span>
              {card.rewardCode && (
                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-mono font-bold">
                  {card.rewardCode}
                </span>
              )}
            </div>
          </>
        )}

        <div className="bg-white rounded-2xl p-4 flex flex-col items-center text-center">
          <img src={qrUrl} alt="Stamp Pass QR" className="w-44 h-44 object-contain" />
          <p className="text-xs text-slate-700 font-bold mt-2">
            काउंटर पर कैशियर को यह QR दिखाएं — तुरंत +1 स्टैम्प जुड़ेगा!
          </p>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          {shop.address && (
            <span className="text-slate-400 flex items-center gap-1 truncate">
              <MapPin size={12} /> {shop.address}
            </span>
          )}
          <button
            type="button"
            onClick={handleShareWa}
            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Share2 size={13} /> WhatsApp Share
          </button>
        </div>
      </div>
    </div>
  );
}

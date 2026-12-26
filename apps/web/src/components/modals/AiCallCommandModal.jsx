import React, { useState, useRef } from 'react';
import { X, Mic, MicOff, Send, Bot, PhoneCall, Loader2, BarChart3, RefreshCw } from 'lucide-react';
import api from '../../services/api';

const QUICK_CHIPS = [
  { label: '🔧 All Plumbers ko Call', command: 'sabhi plumbers ko call lagao' },
  { label: '🎨 All Painters ko Call', command: 'sabhi painters ko call lagao' },
  { label: '🛠️ All Mistri/Thekedar ko Call', command: 'sabhi contractors ko call lagao' },
  { label: '⚡ All Electricians ko Call', command: 'sabhi electricians ko call lagao' }
];

export default function AiCallCommandModal({ isOpen, onClose }) {
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      text: '🙏 Namaste! Main aapka AI Calling Assistant hoon.\nAap bolkar ya likhkar:\n• **"10 plumbers ko call lagao"** (sabhi ko unke alag scheme ke saath call jayegi)\n• Ya koi bhi **random 10-digit number** (e.g. *9876543210 ko call lagao*) de sakte hain — agar naam/reason nahi bataya toh main khud pooch lunga!'
    }
  ]);
  const [input, setInput] = useState('');
  const [commonScheme, setCommonScheme] = useState('');
  const [pendingState, setPendingState] = useState(null);
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [activeTab, setActiveTab] = useState('chat');
  const [reportData, setReportData] = useState(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const recognitionRef = useRef(null);

  const loadReport = async () => {
    setLoadingReport(true);
    try {
      const res = await api.get('/party/ai-call-report');
      setReportData(res.data?.report || null);
    } catch (_) {
      setReportData(null);
    } finally {
      setLoadingReport(false);
    }
  };

  if (!isOpen) return null;

  const sendCommand = async (rawText) => {
    const text = String(rawText || input).trim();
    if (!text || sending) return;
    setMessages(prev => [...prev, { role: 'user', text }]);
    setInput('');
    setSending(true);
    try {
      const res = await api.post('/party/ai-call-command', {
        command: text,
        scheme: commonScheme.trim(),
        pendingPhone: pendingState?.pendingPhone || '',
        contactName: pendingState?.knownName || '',
        reason: pendingState?.knownReason || ''
      });
      const data = res.data || {};
      if (data.needsDetails && data.pendingPhone) {
        setPendingState({
          pendingPhone: data.pendingPhone,
          knownName: data.knownName || '',
          knownReason: data.knownReason || ''
        });
      } else {
        setPendingState(null);
      }
      setMessages(prev => [
        ...prev,
        { role: 'assistant', text: data.reply || '✅ Command processed!' }
      ]);
    } catch (err) {
      setMessages(prev => [
        ...prev,
        { role: 'assistant', text: `⚠️ Error: ${err?.response?.data?.error || err?.message || 'Failed'}` }
      ]);
    } finally {
      setSending(false);
    }
  };

  const toggleMic = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      alert('Voice Mic aapke browser me supported nahi hai — kripya Chrome use karein ya neeche type karein.');
      return;
    }
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'hi-IN';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const spoken = e.results?.[0]?.[0]?.transcript || '';
      if (spoken) {
        setInput(spoken);
        sendCommand(spoken);
      }
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden border border-slate-200">
        <div className="px-5 py-4 bg-gradient-to-r from-indigo-700 to-purple-700 text-white flex items-center justify-between">
          <div>
            <h2 className="text-base sm:text-lg font-black flex items-center gap-2">
              <Bot size={20} /> 🤖 AI Voice & Chat Calling (Plumbers / Random Numbers)
            </h2>
            <p className="text-xs text-indigo-100 mt-0.5">
              Bolkar ya chat me kisi bhi group ya random mobile number par AI call lagayein
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/20 cursor-pointer">
            <X size={20} />
          </button>
        </div>

        <div className="px-4 pt-2 bg-white border-b border-slate-200 flex gap-4">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`pb-2 text-xs font-black border-b-2 transition cursor-pointer ${
              activeTab === 'chat' ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            🤖 AI Call Chat / Mic
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('report'); loadReport(); }}
            className={`pb-2 text-xs font-black border-b-2 transition cursor-pointer flex items-center gap-1 ${
              activeTab === 'report' ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <BarChart3 size={14} /> 📊 Today&apos;s Report &amp; Baatcheet
          </button>
        </div>

        {activeTab === 'report' ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-slate-50/50">
            <div className="flex items-center justify-between">
              <div className="text-xs font-black text-slate-700">
                Aaj ke AI Calls ({reportData?.date || 'Today'}) — Total: {reportData?.totalTodayCalls || 0} (VyaparBook Local: {reportData?.localTodayCount || 0})
              </div>
              <button
                type="button"
                onClick={loadReport}
                className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw size={12} /> Refresh
              </button>
            </div>

            {loadingReport ? (
              <div className="py-10 text-center text-xs text-slate-500">Report load ho rahi hai...</div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {(reportData?.roleBreakdown || []).map((r) => (
                    <div key={r.roleId} className="bg-white border border-slate-200 rounded-xl p-3 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black uppercase text-slate-800">{r.roleId}</span>
                        <span className="text-xs font-bold text-indigo-700">{r.totalCalls} Calls</span>
                      </div>
                      <div className="flex flex-wrap gap-1 text-[10px] font-bold">
                        <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">Interested: {r.interested}</span>
                        <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800">Ordered: {r.ordered}</span>
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800">Callback: {r.callback}</span>
                        <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800">Not Int: {r.notInterested}</span>
                        <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700">No Ans: {r.noAnswer}</span>
                        {r.paymentPromised > 0 && <span className="px-2 py-0.5 rounded bg-cyan-100 text-cyan-800">Udhar Date: {r.paymentPromised}</span>}
                        {r.wantsToJoin > 0 && <span className="px-2 py-0.5 rounded bg-teal-100 text-teal-800">Join: {r.wantsToJoin}</span>}
                        {r.notJoining > 0 && <span className="px-2 py-0.5 rounded bg-orange-100 text-orange-800">No Join: {r.notJoining}</span>}
                        {r.issuesCount > 0 && <span className="px-2 py-0.5 rounded bg-red-100 text-red-800">Issues: {r.issuesCount}</span>}
                      </div>
                    </div>
                  ))}
                  {(!reportData?.roleBreakdown || reportData.roleBreakdown.length === 0) && (
                    <div className="col-span-full text-xs text-slate-500 bg-white border border-slate-200 rounded-xl p-4 text-center">
                      Aaj abhi tak koi role-wise AI call nahi hua hai.
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <h4 className="text-xs font-black text-slate-700">💬 Recent Baatcheet / Transcripts:</h4>
                  {(reportData?.recentTranscripts || []).map((t) => (
                    <div key={t.id} className="bg-white border border-slate-200 rounded-xl p-3 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">{t.contactName} ({t.contactPhone}) — <span className="uppercase text-indigo-700">{t.roleId}</span></span>
                        <div className="flex items-center gap-1">
                          {t.smartTag && t.smartTag !== t.outcome && (
                            <span className="text-[10px] px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold uppercase">{String(t.smartTag).replace(/_/g, ' ')}</span>
                          )}
                          <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold uppercase">{t.outcome}</span>
                        </div>
                      </div>
                      <p className="text-xs text-slate-600 whitespace-pre-line">{t.transcript || 'Summary pending'}</p>
                    </div>
                  ))}
                  {(!reportData?.recentTranscripts || reportData.recentTranscripts.length === 0) && (
                    <p className="text-xs text-slate-400">Abhi koi transcript available nahi hai.</p>
                  )}
                </div>
              </>
            )}
          </div>
        ) : (
        <>
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {QUICK_CHIPS.map(chip => (
              <button
                key={chip.label}
                type="button"
                onClick={() => sendCommand(chip.command)}
                className="px-2.5 py-1 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold cursor-pointer flex items-center gap-1"
              >
                <PhoneCall size={11} /> {chip.label}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={commonScheme}
            onChange={(e) => setCommonScheme(e.target.value)}
            placeholder="Optional Common Scheme (agar har party par alag note nahi hai toh yahan likhein)..."
            className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs outline-none focus:border-indigo-500"
          />
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/40">
          {messages.map((m, idx) => (
            <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-xs sm:text-sm whitespace-pre-line shadow-sm ${
                  m.role === 'user'
                    ? 'bg-indigo-600 text-white rounded-br-none'
                    : 'bg-white text-slate-800 border border-slate-200 rounded-bl-none'
                }`}
              >
                {m.text}
              </div>
            </div>
          ))}
          {sending && (
            <div className="flex justify-start">
              <div className="bg-white border border-slate-200 rounded-2xl px-4 py-2 text-xs text-slate-500 flex items-center gap-2">
                <Loader2 size={14} className="animate-spin text-indigo-600" /> AI check & call dispatch ho rahi hai...
              </div>
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => { e.preventDefault(); sendCommand(); }}
          className="p-3 bg-white border-t border-slate-200 flex items-center gap-2"
        >
          <button
            type="button"
            onClick={toggleMic}
            className={`p-2.5 rounded-xl border cursor-pointer transition ${
              listening
                ? 'bg-red-600 text-white border-red-700 animate-pulse'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
            }`}
            title="Bolkar AI Call Command dein"
          >
            {listening ? <MicOff size={18} /> : <Mic size={18} />}
          </button>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              pendingState
                ? `Name aur reason likhein (${pendingState.pendingPhone} ke liye)...`
                : 'Likhein: "10 plumbers ko call lagao" ya "9876543210 ko call lagao"'
            }
            className="flex-1 px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs sm:text-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Send size={15} /> Bhejein
          </button>
        </form>
        </>
        )}
      </div>
    </div>
  );
}

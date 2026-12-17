import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Sparkles,
  Mic,
  Send,
  Square,
  Loader2,
  AlertCircle,
  Lock,
  Trash2,
  ArrowUpLeft,
  Calendar,
  Info,
  AlertTriangle,
  Unlock
} from 'lucide-react';
import { useApp } from '../store/AppContext';
import { createProfitIdleLock } from '../lib/profitLock';
import {
  createEmptyConversationState,
  understandAndExecuteAsync,
  type AIResult,
  type AISubResult,
  type ConversationState
} from '../lib/aiEngine';
import { startRecording, stopRecording, isRecordingSupported } from '../lib/audioRecorder';
import { appAlert } from '../lib/dialogs';

const SUGGESTIONS = [
  'بعت كام النهارده وكام اتحصل؟',
  'مين العملاء اللي عليهم فلوس؟',
  'إيه الأصناف اللي قربت تخلص؟',
  'كسبنا كام الشهر ده؟',
  'قارن المبيعات عن الشهر اللي فات',
  'إيه الأصناف الراكدة وتقييم المخزون؟'
];

interface HistoryItem {
  query: string;
  result: AIResult;
}

export default function AIAssistant() {
  const { data, verifyProfitPassword } = useApp();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [convState, setConvState] = useState<ConversationState>(() => createEmptyConversationState());
  const [profitUnlocked, setProfitUnlocked] = useState(false);
  // M-97: قفل تلقائي بعد ٥ دقايق خمول — كان بيفضل مفتوح لحد ما المستخدم يدوس القفل بنفسه.
  // المنطق في `src/lib/profitLock.ts` عشان يتقاس بمؤقتات مزيفة (حارس m97).
  useEffect(() => {
    if (!profitUnlocked) return;
    const lock = createProfitIdleLock({ onLock: () => setProfitUnlocked(false) });
    const arm = () => lock.arm();
    arm();
    const events: Array<keyof WindowEventMap> = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel'];
    events.forEach((e) => window.addEventListener(e, arm, { passive: true }));
    return () => {
      events.forEach((e) => window.removeEventListener(e, arm));
      lock.dispose();
    };
  }, [profitUnlocked]);
  const [pendingProfitQuery, setPendingProfitQuery] = useState<string | null>(null);
  const [profitPasswordInput, setProfitPasswordInput] = useState('');
  const [profitPasswordError, setProfitPasswordError] = useState('');

  const [running, setRunning] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceAvailable, setVoiceAvailable] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const api = window.electronAPI;
    // M-96: فحص الصوت كان `.then` بلا `.catch`. لو النداء رفض (وحدة الصوت مش موجودة في نسخة
    // مبنية ناقصة)، الوعد يفضل مرفوض بلا التقاط ⇒ العملية تقع بلا أي رسالة للموظف.
    // الصوت ميزة اختيارية: أي فشل معناه «مش متاح»، ومش سبب يوقف شاشة المساعد.
    try {
      if (api?.aiVoiceAvailable && isRecordingSupported()) {
        Promise.resolve(api.aiVoiceAvailable())
          .then((v: boolean) => setVoiceAvailable(Boolean(v)))
          .catch(() => setVoiceAvailable(false));
      }
    } catch {
      setVoiceAvailable(false);
    }
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [history, pendingProfitQuery]);

  const runQuery = async (text: string, unlockedOverride?: boolean) => {
    const q = text.trim();
    if (!q || running) return;
    setRunning(true);
    setProfitPasswordError('');
    try {
      const effectiveUnlocked = unlockedOverride ?? profitUnlocked;
      const { result, nextState } = await understandAndExecuteAsync(q, data, convState, {
        profitUnlocked: effectiveUnlocked
      });
      setConvState(nextState);
      setHistory(h => [...h, { query: q, result }]);
      setQuery('');

      if (result.requiresProfitUnlock) {
        setPendingProfitQuery(q);
      } else {
        setPendingProfitQuery(null);
      }
    } catch (e: any) {
      // M-95: استثناء من المحرك كان بيضيع — المستخدم يشوف سؤاله وبعده ولا حاجة، مش عارف
      // إذا كان «مفيش بيانات» ولا البرنامج وقع. دلوقتي بيتقال إن حصل خطأ وبسببه.
      setHistory(h => [...h, {
        query: q,
        result: {
          understood: false,
          intent: 'unknown',
          title: 'حصل خطأ وأنا بنفّذ السؤال',
          needsClarification: `مش عارف أكمّل السؤال ده دلوقتي: ${e?.message || 'خطأ غير معروف'}. جرّب تاني، ولو اتكرر اقفل البرنامج وافتحه — البيانات المحفوظة مش متأثرة.`
        }
      }]);
    } finally {
      setRunning(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runQuery(query);
  };

  const handleUnlockProfit = async (e: React.FormEvent) => {
    e.preventDefault();
    const hasPass = Boolean(
      data.settings?.hasProfitPassword ||
        (data.settings?.profitPassword && data.settings.profitPassword.trim() !== '')
    );
    if (!hasPass) {
      setProfitPasswordError('لم يتم إعداد كلمة مرور الأرباح بعد.');
      return;
    }
    const authRes = await verifyProfitPassword(profitPasswordInput);
    if (!authRes.valid) {
      setProfitPasswordError('كلمة المرور غير صحيحة.');
      return;
    }
    setProfitUnlocked(true);
    const replayQuery = pendingProfitQuery;
    setProfitPasswordInput('');
    setProfitPasswordError('');
    setPendingProfitQuery(null);
    if (replayQuery) {
      await runQuery(replayQuery, true);
    }
  };

  const handleClearChat = () => {
    setHistory([]);
    setConvState(createEmptyConversationState());
    setPendingProfitQuery(null);
    setProfitPasswordInput('');
    setProfitPasswordError('');
    inputRef.current?.focus();
  };

  const stoppingRef = useRef(false);

  const finalizeRecording = async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    const api = window.electronAPI;
    setRecording(false);
    setTranscribing(true);
    try {
      const wavBase64 = await stopRecording();
      if (!api?.aiTranscribeAudio) return;
      const text: string = await api.aiTranscribeAudio(wavBase64);
      if (text) await runQuery(text);
      else appAlert('لم أفهم أي كلام واضح — حاول مرة أخرى بصوت أوضح.');
    } catch (e: any) {
      appAlert('تعذّر تحويل الصوت لنص: ' + (e?.message || 'خطأ غير معروف'));
    } finally {
      setTranscribing(false);
      stoppingRef.current = false;
    }
  };

  const handleMicClick = async () => {
    const api = window.electronAPI;
    if (!voiceAvailable || !api?.aiTranscribeAudio) return;

    if (!recording) {
      try {
        await startRecording(() => {
          void finalizeRecording();
        });
        setRecording(true);
      } catch {
        setRecording(false);
        appAlert('تعذّر الوصول للميكروفون — تأكد من منح الإذن للبرنامج.');
      }
    } else {
      await finalizeRecording();
    }
  };

  return (
    <div className="max-w-4xl mx-auto flex flex-col h-full">
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 pb-4 border-b border-slate-200 dark:border-slate-700/70 mb-4">
        <div className="flex items-center gap-3">
          <span className="inline-flex w-11 h-11 items-center justify-center rounded-2xl bg-gradient-to-br from-secondary to-emerald-700 shadow-lg shadow-emerald-600/25 shrink-0">
            <Sparkles className="w-6 h-6 text-white" />
          </span>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-800 dark:text-white">
              مساعد Agri Plus الذكي
            </h1>
            <p className="text-slate-500 dark:text-slate-400 text-xs sm:text-sm">
              مساعد محاسبي محلي بالكامل — مبيعات، عملاء، تحصيلات، مخزون، أرباح ومقارنات
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {profitUnlocked && (
            <button
              type="button"
              onClick={() => setProfitUnlocked(false)}
              title="إعادة قفل بيانات الأرباح"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:opacity-90"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>الأرباح مفتوحة (قفل)</span>
            </button>
          )}
          {history.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>مسح المحادثة</span>
            </button>
          )}
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto space-y-4 pb-4 px-1">
        {history.length === 0 && (
          <div className="space-y-4 py-2">
            <div className="bg-surface border border-slate-200 dark:border-slate-700 rounded-2xl p-4 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              اسأل بلغتك الطبيعية أو بالعامية المصرية عن أي رقم في بياناتك؛ يجلب المساعد الأرقام من قاعدة البيانات بدقة دون اختلاق أي بيانات غير مسجلة، ويفهم الأسئلة المركبة ومتابعة الحوار.
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {SUGGESTIONS.map(s => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void runQuery(s)}
                  className="text-right px-4 py-3 rounded-2xl bg-surface border border-slate-200 dark:border-slate-700 hover:border-secondary text-sm text-slate-700 dark:text-slate-200 transition-colors"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {history.map((h, i) => (
          <div key={i} className="space-y-2.5">
            <div className="flex justify-end">
              <div className="bg-accent-bg text-white px-4 py-2.5 rounded-2xl rounded-tl-sm max-w-[85%] text-sm shadow-sm">
                {h.query}
              </div>
            </div>
            <ResultCard
              result={h.result}
              onQuickReply={q => void runQuery(q)}
              onNavigate={to => navigate(to)}
            />
          </div>
        ))}

        {pendingProfitQuery && !profitUnlocked && (
          <div className="flex justify-start">
            <form
              onSubmit={handleUnlockProfit}
              className="bg-surface border border-amber-300 dark:border-amber-700 rounded-2xl p-4 max-w-md w-full shadow-sm space-y-3"
            >
              <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-bold text-sm">
                <Lock className="w-4 h-4 shrink-0" />
                <span>أدخل كلمة مرور الأرباح لعرض النتيجة</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  value={profitPasswordInput}
                  onChange={e => setProfitPasswordInput(e.target.value)}
                  placeholder="كلمة مرور الأرباح"
                  autoComplete="off"
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-accent-bg text-white text-xs font-bold hover:opacity-90"
                >
                  فتح وعرض
                </button>
              </div>
              {profitPasswordError && (
                <p className="text-xs text-red-500">{profitPasswordError}</p>
              )}
            </form>
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-2 pt-3 border-t border-slate-200 dark:border-slate-700">
        <input
          ref={inputRef}
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder={recording ? 'جارٍ الاستماع...' : 'اسأل بالعامية أو الفصحى (مثلاً: أحمد عليه كام؟ أو بعت كام النهارده وكام اتحصل؟)'}
          disabled={recording || transcribing || running}
          autoComplete="off"
          className="flex-1 px-4 py-3 rounded-2xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary text-sm disabled:opacity-60"
        />
        <button
          type="button"
          onClick={handleMicClick}
          disabled={!voiceAvailable || transcribing || running}
          title={voiceAvailable ? 'تسجيل صوتي' : 'الإدخال الصوتي غير مُفعَّل على هذا الجهاز'}
          className={`w-11 h-11 shrink-0 rounded-2xl flex items-center justify-center transition-colors ${
            recording ? 'bg-red-500 text-white animate-pulse' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
          } disabled:opacity-40 disabled:cursor-not-allowed`}
        >
          {transcribing ? <Loader2 className="w-5 h-5 animate-spin" /> : recording ? <Square className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
        </button>
        <button
          type="submit"
          disabled={!query.trim() || recording || transcribing || running}
          className="w-11 h-11 shrink-0 rounded-2xl bg-accent-bg text-white flex items-center justify-center disabled:opacity-40"
        >
          {running ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
        </button>
      </form>

      {!voiceAvailable && (
        <p className="text-[11px] text-slate-400 text-center mt-2">
          الإدخال الصوتي يحتاج تفعيلاً لمرة واحدة من الإعدادات — الكتابة تعمل بكامل قدرة الفهم الآن.
        </p>
      )}
    </div>
  );
}

function SubResultView({
  sub,
  onQuickReply,
  onNavigate,
  nested = false
}: {
  sub: AISubResult;
  onQuickReply: (q: string) => void;
  onNavigate: (to: string) => void;
  nested?: boolean;
}) {
  const toneClass = (tone?: string) =>
    tone === 'good'
      ? 'text-emerald-600 dark:text-emerald-400'
      : tone === 'bad'
        ? 'text-red-500 dark:text-red-400'
        : 'text-slate-800 dark:text-slate-100';

  if (!sub.understood) {
    return (
      <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-2xl px-4 py-3 space-y-2.5">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="w-4.5 h-4.5 text-amber-500 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-sm font-bold text-amber-800 dark:text-amber-300">{sub.title}</p>
            {sub.needsClarification && (
              <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
                {sub.needsClarification}
              </p>
            )}
          </div>
        </div>

        {sub.quickReplies && sub.quickReplies.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {sub.quickReplies.map((qr, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onQuickReply(qr.query)}
                className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-secondary transition-colors"
              >
                {qr.label}
              </button>
            ))}
          </div>
        )}

        {sub.actionLinks && sub.actionLinks.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {sub.actionLinks.map((lnk, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onNavigate(lnk.to)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-accent-bg/10 text-secondary text-xs font-bold hover:bg-accent-bg/20"
              >
                <span>{lnk.label}</span>
                <ArrowUpLeft className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={nested ? 'border-t border-slate-100 dark:border-slate-700 pt-3 space-y-2.5' : 'space-y-3'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {!nested && (
            <span className="w-6 h-6 rounded-lg bg-gradient-to-br from-secondary to-emerald-700 flex items-center justify-center shrink-0">
              <Sparkles className="w-3.5 h-3.5 text-white" />
            </span>
          )}
          <h3 className="font-bold text-sm text-slate-800 dark:text-white">{sub.title}</h3>
        </div>
        {sub.periodLabel && (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300">
            <Calendar className="w-3 h-3" />
            {sub.periodLabel}
          </span>
        )}
      </div>

      {sub.summary && (
        <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
          {sub.summary}
        </p>
      )}

      {sub.warning && (
        <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{sub.warning}</span>
        </div>
      )}

      {sub.stats && sub.stats.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {sub.stats.map((s, i) => (
            <div key={i} className="bg-slate-50 dark:bg-slate-800 rounded-xl p-2.5 text-center">
              <p className="text-[10px] text-slate-400 dark:text-slate-500 mb-0.5">{s.label}</p>
              <p className={`text-sm font-extrabold ${toneClass(s.tone)}`}>{s.value}</p>
            </div>
          ))}
        </div>
      )}

      {sub.table && sub.table.rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-100 dark:border-slate-700">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800">
              <tr>
                {sub.table.headers.map((h, i) => (
                  <th key={i} className="text-right p-2 font-bold text-slate-600 dark:text-slate-300">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sub.table.rows.map((row, ri) => (
                <tr key={ri} className="border-t border-slate-100 dark:border-slate-700">
                  {row.map((cell, ci) => (
                    <td key={ci} className="p-2 text-slate-700 dark:text-slate-200">{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {sub.calculationNote && (
        <div className="flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{sub.calculationNote}</span>
        </div>
      )}

      {!nested && ((sub.quickReplies && sub.quickReplies.length > 0) || (sub.actionLinks && sub.actionLinks.length > 0)) && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {sub.quickReplies?.map((qr, idx) => (
            <button
              key={`qr-${idx}`}
              type="button"
              onClick={() => onQuickReply(qr.query)}
              className="px-3 py-1 rounded-xl border border-slate-200 dark:border-slate-600 text-xs text-slate-600 dark:text-slate-300 hover:border-secondary hover:text-secondary transition-colors"
            >
              {qr.label}
            </button>
          ))}
          {sub.actionLinks?.map((lnk, idx) => (
            <button
              key={`al-${idx}`}
              type="button"
              onClick={() => onNavigate(lnk.to)}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-accent-bg/10 text-secondary text-xs font-bold hover:bg-accent-bg/20 transition-colors"
            >
              <span>{lnk.label}</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ResultCard({
  result,
  onQuickReply,
  onNavigate
}: {
  result: AIResult;
  onQuickReply: (q: string) => void;
  onNavigate: (to: string) => void;
}) {
  if (result.subResults && result.subResults.length > 1) {
    return (
      <div className="flex justify-start">
        <div className="bg-surface border border-slate-200 dark:border-slate-700 rounded-2xl rounded-tr-sm px-5 py-4 max-w-[94%] w-full shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-lg bg-gradient-to-br from-secondary to-emerald-700 flex items-center justify-center shrink-0">
              <Sparkles className="w-3.5 h-3.5 text-white" />
            </span>
            <h3 className="font-bold text-sm text-slate-800 dark:text-white">{result.title}</h3>
          </div>
          {result.subResults.map((sr, idx) => (
            <SubResultView
              key={idx}
              sub={sr}
              nested
              onQuickReply={onQuickReply}
              onNavigate={onNavigate}
            />
          ))}
          {result.actionLinks && result.actionLinks.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-700">
              {result.actionLinks.map((lnk, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onNavigate(lnk.to)}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-accent-bg/10 text-secondary text-xs font-bold hover:bg-accent-bg/20 transition-colors"
                >
                  <span>{lnk.label}</span>
                  <ArrowUpLeft className="w-3.5 h-3.5" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!result.understood) {
    return (
      <div className="flex justify-start">
        <div className="max-w-[90%] w-full">
          <SubResultView sub={result} onQuickReply={onQuickReply} onNavigate={onNavigate} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      <div className="bg-surface border border-slate-200 dark:border-slate-700 rounded-2xl rounded-tr-sm px-5 py-4 max-w-[94%] w-full shadow-sm">
        <SubResultView sub={result} onQuickReply={onQuickReply} onNavigate={onNavigate} />
      </div>
    </div>
  );
}

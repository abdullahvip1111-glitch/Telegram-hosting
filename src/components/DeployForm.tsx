import { CheckCircle2, Eye, EyeOff, FileCode2, FileText, Play, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { getCopy } from '../i18n.ts';
import { BOT_TEMPLATES } from '../templates.ts';
import type { BotTemplate, Language } from '../types.ts';

interface DeployFormProps {
  lang: Language;
  initialTemplate?: BotTemplate | null;
  onCreated: (botId: string) => void;
}

export function DeployForm({ lang, initialTemplate, onCreated }: DeployFormProps) {
  const t = getCopy(lang);
  const firstTemplate = initialTemplate ?? BOT_TEMPLATES[0];

  const [name, setName] = useState(initialTemplate ? initialTemplate.defaultName : '');
  const [botToken, setBotToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [telegramUsername, setTelegramUsername] = useState<string | null>(null);
  const [tokenStatus, setTokenStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [verifying, setVerifying] = useState(false);

  const [pythonCode, setPythonCode] = useState(firstTemplate.pythonCode);
  const [textFileName, setTextFileName] = useState(firstTemplate.textFileName);
  const [textContent, setTextContent] = useState(firstTemplate.textContent);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [uploadedPyName, setUploadedPyName] = useState<string | null>(null);
  const [uploadedTxtName, setUploadedTxtName] = useState<string | null>(null);

  const pyInputRef = useRef<HTMLInputElement>(null);
  const txtInputRef = useRef<HTMLInputElement>(null);

  async function handleVerifyToken() {
    if (!botToken.trim()) return;
    setVerifying(true);
    setTokenStatus(null);
    try {
      const resp = await fetch('/api/telegram/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: botToken.trim() }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setTelegramUsername(data.username || null);
        setTokenStatus({
          ok: true,
          text: data.username ? `@${data.username} (${data.firstName})` : data.firstName,
        });
      } else {
        setTokenStatus({ ok: false, text: data.error || 'Token check failed' });
      }
    } catch {
      setTokenStatus({ ok: false, text: 'Network error while verifying token' });
    } finally {
      setVerifying(false);
    }
  }

  function handleFileRead(e: React.ChangeEvent<HTMLInputElement>, target: 'py' | 'txt') {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (target === 'py') {
        setPythonCode(content);
        setUploadedPyName(file.name);
        if (!name.trim()) {
          setName(file.name.replace(/\.py$/i, ''));
        }
      } else {
        setTextContent(content);
        const cleanName = file.name.endsWith('.txt') ? file.name : `${file.name}.txt`;
        setTextFileName(cleanName);
        setUploadedTxtName(cleanName);
      }
    };
    reader.readAsText(file);
  }

  function applyTemplate(tpl: BotTemplate) {
    if (!name.trim()) setName(tpl.defaultName);
    setPythonCode(tpl.pythonCode);
    setTextFileName(tpl.textFileName);
    setTextContent(tpl.textContent);
    setUploadedPyName(null);
    setUploadedTxtName(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const resolvedName =
      name.trim() || (uploadedPyName ? uploadedPyName.replace(/\.py$/i, '') : '');
    if (!resolvedName) {
      setError(lang === 'bn' ? 'দয়া করে বটের একটি নাম দিন।' : 'Please enter a bot name.');
      return;
    }
    if (!pythonCode.trim()) {
      setError(lang === 'bn' ? 'পাইথন কোড খালি রাখা যাবে না।' : 'Python code is required.');
      return;
    }

    setSubmitting(true);
    try {
      const resp = await fetch('/api/bots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: resolvedName,
          botToken: botToken.trim(),
          telegramUsername,
          pythonCode,
          textFileName: textFileName.trim() || 'data.txt',
          textContent,
          startImmediately: true,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setError(data.error || 'Failed to deploy bot.');
        return;
      }
      onCreated(data.bot.id);
    } catch {
      setError('Server connection error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="glass-panel rounded-2xl p-6 lg:p-8 flex flex-col gap-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <h1 className="text-xl lg:text-2xl font-bold tracking-tight text-white">
            {t.deployTitle}
          </h1>
          <p className="mt-1.5 text-sm text-slate-300/85 max-w-2xl leading-relaxed">
            {t.deploySubtitle}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label={t.loadTemplate}
            onChange={(e) => {
              const found = BOT_TEMPLATES.find((tpl) => tpl.id === e.target.value);
              if (found) applyTemplate(found);
            }}
            defaultValue=""
            className="glass-recessed rounded-xl px-3.5 py-2 text-xs text-slate-200 outline-none focus:ring-2 focus:ring-sky-300/50 cursor-pointer"
          >
            <option value="" disabled className="bg-slate-900">
              {t.loadTemplate}
            </option>
            {BOT_TEMPLATES.map((tpl) => (
              <option key={tpl.id} value={tpl.id} className="bg-slate-900">
                {lang === 'bn' ? tpl.titleBn : tpl.titleEn}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Identity & Token Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div>
          <label className="block text-xs font-medium text-slate-200/90 mb-2">
            {t.botNameLabel}
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t.botNamePlaceholder}
            className="w-full glass-recessed rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-slate-400/70 outline-none focus:ring-2 focus:ring-sky-300/50"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-200/90 mb-2">
            {t.tokenLabel}
          </label>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                type={showToken ? 'text' : 'password'}
                value={botToken}
                onChange={(e) => {
                  setBotToken(e.target.value);
                  setTokenStatus(null);
                }}
                placeholder={t.tokenPlaceholder}
                className="w-full glass-recessed rounded-xl pl-4 pr-10 py-2.5 text-sm font-mono text-white placeholder:text-slate-400/70 outline-none focus:ring-2 focus:ring-sky-300/50"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-300/70 hover:text-white p-1 cursor-pointer"
                aria-label="Toggle token visibility"
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <button
              type="button"
              disabled={!botToken.trim() || verifying}
              onClick={handleVerifyToken}
              className="glass-secondary-btn px-3.5 py-2.5 rounded-xl text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
            >
              {verifying ? t.verifying : t.verifyToken}
            </button>
          </div>
          {tokenStatus && (
            <p
              className={`mt-1.5 text-xs flex items-center gap-1.5 ${
                tokenStatus.ok ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {tokenStatus.ok && <CheckCircle2 className="w-3.5 h-3.5" />}
              <span>{tokenStatus.text}</span>
            </p>
          )}
        </div>
      </div>

      {/* Dual Code + Text Editors */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Python Code Editor */}
        <div className="xl:col-span-7 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-200 min-w-0">
              <FileCode2 className="w-4 h-4 text-sky-300 shrink-0" />
              <span className="truncate">{t.pythonLabel}</span>
              {uploadedPyName && (
                <span className="text-[11px] font-mono text-emerald-300 truncate">
                  · {uploadedPyName}
                </span>
              )}
            </label>
            <input
              ref={pyInputRef}
              type="file"
              accept=".py,.txt"
              className="hidden"
              onChange={(e) => handleFileRead(e, 'py')}
            />
            <button
              type="button"
              onClick={() => pyInputRef.current?.click()}
              className="glass-secondary-btn px-3 py-1.5 rounded-lg text-xs font-medium text-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t.uploadPy}</span>
            </button>
          </div>
          <textarea
            value={pythonCode}
            onChange={(e) => setPythonCode(e.target.value)}
            spellCheck={false}
            rows={15}
            className="w-full glass-recessed rounded-xl p-4 text-xs sm:text-[13px] leading-relaxed font-mono text-sky-50 placeholder:text-slate-400/60 outline-none focus:ring-2 focus:ring-sky-300/50 resize-y"
          />
        </div>

        {/* Companion Text File Editor */}
        <div className="xl:col-span-5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-200 min-w-0">
              <FileText className="w-4 h-4 text-sky-300 shrink-0" />
              <span className="truncate">{t.textFileLabel}</span>
              {uploadedTxtName && (
                <span className="text-[11px] font-mono text-emerald-300 truncate">
                  · {uploadedTxtName}
                </span>
              )}
            </label>
            <input
              ref={txtInputRef}
              type="file"
              accept=".txt,.env,.cfg"
              className="hidden"
              onChange={(e) => handleFileRead(e, 'txt')}
            />
            <button
              type="button"
              onClick={() => txtInputRef.current?.click()}
              className="glass-secondary-btn px-3 py-1.5 rounded-lg text-xs font-medium text-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t.uploadTxt}</span>
            </button>
          </div>

          <input
            type="text"
            value={textFileName}
            onChange={(e) => setTextFileName(e.target.value)}
            aria-label={t.textFileNameLabel}
            placeholder="data.txt"
            className="w-full glass-recessed rounded-xl px-3.5 py-2 text-xs font-mono text-slate-100 outline-none focus:ring-2 focus:ring-sky-300/50"
          />

          <textarea
            value={textContent}
            onChange={(e) => setTextContent(e.target.value)}
            spellCheck={false}
            rows={12}
            placeholder="Write text data, responses, or requirements.txt..."
            className="w-full flex-1 glass-recessed rounded-xl p-4 text-xs sm:text-[13px] leading-relaxed font-mono text-slate-100 placeholder:text-slate-400/60 outline-none focus:ring-2 focus:ring-sky-300/50 resize-y"
          />
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-400/35 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-4 pt-2 border-t border-white/10">
        <button
          type="submit"
          disabled={submitting}
          className="glass-cta px-6 py-2.5 rounded-xl text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
        >
          <Play className="w-4 h-4 fill-current" />
          <span>{submitting ? t.deploying : t.deploySubmit}</span>
        </button>
      </div>
    </form>
  );
}

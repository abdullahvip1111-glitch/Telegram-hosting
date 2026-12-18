import {
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  FileText,
  Play,
  Power,
  RefreshCw,
  Save,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getCopy } from '../i18n.ts';
import type { BotDetail, Language, LogEntry } from '../types.ts';
import {
  formatCountdown,
  formatLogTime,
  formatTimestamp,
  TWENTY_FOUR_HOURS_MS,
} from '../utils/time.ts';

interface BotConsoleProps {
  bot: BotDetail;
  logs: LogEntry[];
  nowMs: number;
  lang: Language;
  busy: boolean;
  onStart: (id: string) => void;
  onRenew: (id: string) => void;
  onStop: (id: string) => void;
  onSave: (
    id: string,
    payload: {
      name: string;
      pythonCode: string;
      textFileName: string;
      textContent: string;
      botToken: string;
      telegramUsername: string | null;
      restart: boolean;
    }
  ) => Promise<void>;
  onDelete: (id: string) => void;
  onClearLogs: (id: string) => void;
}

export function BotConsole({
  bot,
  logs,
  nowMs,
  lang,
  busy,
  onStart,
  onRenew,
  onStop,
  onSave,
  onDelete,
  onClearLogs,
}: BotConsoleProps) {
  const t = getCopy(lang);
  const [activeTab, setActiveTab] = useState<'files' | 'logs'>('logs');
  const [name, setName] = useState(bot.name);
  const [botToken, setBotToken] = useState(bot.botToken);
  const [telegramUsername, setTelegramUsername] = useState<string | null>(bot.telegramUsername);
  const [pythonCode, setPythonCode] = useState(bot.pythonCode);
  const [textFileName, setTextFileName] = useState(bot.textFileName);
  const [textContent, setTextContent] = useState(bot.textContent);

  const [showToken, setShowToken] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [tokenFeedback, setTokenFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [uploadedPyName, setUploadedPyName] = useState<string | null>(null);
  const [uploadedTxtName, setUploadedTxtName] = useState<string | null>(null);

  const logsEndRef = useRef<HTMLDivElement>(null);
  const pyUploadRef = useRef<HTMLInputElement>(null);
  const txtUploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setName(bot.name);
    setBotToken(bot.botToken);
    setTelegramUsername(bot.telegramUsername);
    setPythonCode(bot.pythonCode);
    setTextFileName(bot.textFileName);
    setTextContent(bot.textContent);
    setConfirmingDelete(false);
    setTokenFeedback(null);
    setSavedNotice(false);
    setUploadedPyName(null);
    setUploadedTxtName(null);
  }, [bot.id]);

  useEffect(() => {
    if (activeTab === 'logs') {
      logsEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [logs.length, activeTab]);

  const isOnline = bot.status === 'online';
  const remainingMs =
    isOnline && bot.expiresAt ? Math.max(0, bot.expiresAt - nowMs) : 0;
  const progressPct = isOnline
    ? Math.min(100, Math.max(0, (remainingMs / TWENTY_FOUR_HOURS_MS) * 100))
    : 0;

  const isDirty =
    name !== bot.name ||
    botToken !== bot.botToken ||
    pythonCode !== bot.pythonCode ||
    textFileName !== bot.textFileName ||
    textContent !== bot.textContent;

  const lastCrashError =
    !isOnline && bot.offlineReason === 'crashed'
      ? [...logs].reverse().find((l) => l.stream === 'stderr')?.message ?? null
      : null;

  const offlineSubtitle =
    bot.offlineReason === 'expired_24h'
      ? t.sessionEnded
      : bot.offlineReason === 'crashed'
      ? t.crashedReason
      : bot.offlineReason === 'created'
      ? t.readyReason
      : t.stoppedManual;

  async function handleVerifyToken() {
    if (!botToken.trim()) return;
    setVerifying(true);
    setTokenFeedback(null);
    try {
      const resp = await fetch('/api/telegram/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: botToken.trim() }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setTelegramUsername(data.username || null);
        setTokenFeedback({
          ok: true,
          text: data.username ? `@${data.username} (${data.firstName})` : data.firstName,
        });
      } else {
        setTokenFeedback({ ok: false, text: data.error || 'Token check failed' });
      }
    } catch {
      setTokenFeedback({ ok: false, text: 'Network error' });
    } finally {
      setVerifying(false);
    }
  }

  async function handleSaveClick(restart: boolean) {
    setSaving(true);
    try {
      await onSave(bot.id, {
        name: name.trim() || bot.name,
        pythonCode,
        textFileName: textFileName.trim() || 'data.txt',
        textContent,
        botToken: botToken.trim(),
        telegramUsername,
        restart,
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2200);
      if (restart) {
        setActiveTab('logs');
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleBringOnlineClick() {
    if (isDirty) {
      await handleSaveClick(true);
    } else {
      setActiveTab('logs');
      onStart(bot.id);
    }
  }

  async function handleRenewClick() {
    if (isDirty) {
      await handleSaveClick(true);
    } else {
      onRenew(bot.id);
    }
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>, kind: 'py' | 'txt') {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (kind === 'py') {
        setPythonCode(text);
        setUploadedPyName(file.name);
      } else {
        setTextContent(text);
        const cleanName = file.name.endsWith('.txt') ? file.name : `${file.name}.txt`;
        setTextFileName(cleanName);
        setUploadedTxtName(cleanName);
      }
    };
    reader.readAsText(file);
  }

  async function handleCopyLogs() {
    const raw = logs
      .map((l) => `[${formatLogTime(l.ts)}] [${l.stream}] ${l.message}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(raw);
      setCopiedLogs(true);
      setTimeout(() => setCopiedLogs(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <section className="glass-panel rounded-2xl flex flex-col overflow-hidden">
      {/* Top Bot Header Strip */}
      <div className="px-6 py-5 border-b border-white/10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-white truncate">
              {bot.name}
            </h1>
            {telegramUsername && (
              <span className="text-xs font-mono text-sky-200/85">
                @{telegramUsername}
              </span>
            )}
          </div>

          <div className="mt-1.5 flex items-center flex-wrap gap-x-2.5 gap-y-1 text-xs text-slate-300/85">
            <span className="inline-flex items-center gap-1.5 font-medium">
              {isOnline ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-emerald-400" aria-hidden="true" />
                  <span className="text-emerald-300">{t.onlineLabel}</span>
                </>
              ) : (
                <>
                  <Power className="w-3.5 h-3.5 text-amber-300" />
                  <span className="text-amber-200">{t.offlineLabel}</span>
                </>
              )}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {isOnline
                ? `${t.expiresLabel}: ${formatTimestamp(bot.expiresAt)}`
                : offlineSubtitle}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {t.runsLabel}: {bot.totalRuns}
            </span>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center flex-wrap gap-2.5 shrink-0">
          {!isOnline ? (
            <button
              type="button"
              disabled={busy || saving}
              onClick={handleBringOnlineClick}
              className="glass-cta px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{t.bringOnline}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={busy || saving}
                onClick={handleRenewClick}
                className="glass-secondary-btn px-3.5 py-2 rounded-xl text-xs font-medium text-sky-100 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t.renew24h}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onStop(bot.id)}
                className="glass-secondary-btn px-3.5 py-2 rounded-xl text-xs font-medium text-amber-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>{t.stopBot}</span>
              </button>
            </>
          )}

          {confirmingDelete ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => onDelete(bot.id)}
                className="px-3 py-2 rounded-xl text-xs font-medium bg-rose-500/85 hover:bg-rose-500 text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t.confirmDelete}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                className="glass-secondary-btn px-3 py-2 rounded-xl text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t.cancel}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="glass-secondary-btn px-3 py-2 rounded-xl text-xs font-medium text-slate-300 hover:text-rose-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              title={t.deleteBot}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t.deleteBot}</span>
            </button>
          )}
        </div>
      </div>

      {/* 24-Hour Countdown Progress Strip */}
      <div className="px-6 py-4 border-b border-white/10 bg-white/[0.02]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-300/80">{t.remainingTime}</p>
            <p className="mt-0.5 text-2xl sm:text-3xl font-mono font-semibold tabular-nums tracking-tight text-white">
              {isOnline ? formatCountdown(remainingMs) : '00:00:00'}
            </p>
          </div>
          <div className="flex items-center gap-6 text-xs text-slate-300/80 font-mono tabular-nums">
            <div>
              <span className="block text-[11px] font-sans text-slate-400">
                {t.startedLabel}
              </span>
              <span className="text-slate-100">{formatTimestamp(bot.startedAt)}</span>
            </div>
            <div>
              <span className="block text-[11px] font-sans text-slate-400">
                {t.expiresLabel}
              </span>
              <span className="text-slate-100">{formatTimestamp(bot.expiresAt)}</span>
            </div>
          </div>
        </div>

        <div className="mt-3 h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              isOnline
                ? 'bg-gradient-to-r from-sky-300 via-cyan-200 to-emerald-300'
                : 'bg-white/20'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {lastCrashError && (
        <div className="px-6 py-3 border-b border-rose-400/25 bg-rose-950/35 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-200">
          <span className="font-mono truncate">{lastCrashError}</span>
          <button
            type="button"
            onClick={() => setActiveTab('files')}
            className="text-sky-200 hover:text-white underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
          >
            {t.tabFiles}
          </button>
        </div>
      )}

      {/* Workspace Segmented Tabs */}
      <div className="px-6 py-3.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 rounded-xl glass-segmented">
          <button
            type="button"
            onClick={() => setActiveTab('logs')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-all ${
              activeTab === 'logs'
                ? 'glass-segmented-active text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {t.tabLogs}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('files')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-all ${
              activeTab === 'files'
                ? 'glass-segmented-active text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {t.tabFiles}
          </button>
        </div>

        {activeTab === 'logs' ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyLogs}
              className="glass-secondary-btn px-3 py-1.5 rounded-lg text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedLogs ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedLogs ? t.copied : t.copyLogs}</span>
            </button>
            <button
              type="button"
              onClick={() => onClearLogs(bot.id)}
              className="glass-secondary-btn px-3 py-1.5 rounded-lg text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t.clearLogs}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2.5">
            {savedNotice && (
              <span className="text-xs text-emerald-300 inline-flex items-center gap-1">
                <Check className="w-3.5 h-3.5" />
                Saved
              </span>
            )}
            <button
              type="button"
              disabled={saving || !isDirty}
              onClick={() => handleSaveClick(false)}
              className="glass-secondary-btn px-3.5 py-1.5 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{t.saveChanges}</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSaveClick(true)}
              className="glass-cta px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{t.saveAndRestart}</span>
            </button>
          </div>
        )}
      </div>

      {/* Tab Body */}
      {activeTab === 'logs' ? (
        <div className="p-6">
          <div className="glass-recessed rounded-xl p-4 h-[380px] overflow-y-auto font-mono text-xs leading-relaxed">
            {logs.length === 0 ? (
              <div className="h-full flex items-center justify-center text-slate-400 text-center px-4">
                {t.emptyLogs}
              </div>
            ) : (
              <div className="space-y-1.5">
                {logs.map((entry) => (
                  <div key={entry.id} className="flex items-start gap-3">
                    <span className="text-slate-500 tabular-nums shrink-0 select-none">
                      {formatLogTime(entry.ts)}
                    </span>
                    <span
                      className={`break-words whitespace-pre-wrap ${
                        entry.stream === 'stderr'
                          ? 'text-rose-300'
                          : entry.stream === 'system'
                          ? 'text-sky-200/90'
                          : 'text-slate-100'
                      }`}
                    >
                      {entry.message}
                    </span>
                  </div>
                ))}
                <div ref={logsEndRef} />
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="p-6 flex flex-col gap-5">
          {/* Name + Token edit */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {t.botNameLabel}
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full glass-recessed rounded-xl px-3.5 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-sky-300/50"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {t.tokenLabel}
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type={showToken ? 'text' : 'password'}
                    value={botToken}
                    onChange={(e) => {
                      setBotToken(e.target.value);
                      setTokenFeedback(null);
                    }}
                    placeholder={t.tokenPlaceholder}
                    className="w-full glass-recessed rounded-xl pl-3.5 pr-9 py-2 text-sm font-mono text-white outline-none focus:ring-2 focus:ring-sky-300/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-300/70 hover:text-white p-1 cursor-pointer"
                    aria-label="Toggle token visibility"
                  >
                    {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={!botToken.trim() || verifying}
                  onClick={handleVerifyToken}
                  className="glass-secondary-btn px-3 py-2 rounded-xl text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
                >
                  {verifying ? t.verifying : t.verifyToken}
                </button>
              </div>
              {tokenFeedback && (
                <p
                  className={`mt-1 text-xs flex items-center gap-1 ${
                    tokenFeedback.ok ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {tokenFeedback.ok && <CheckCircle2 className="w-3.5 h-3.5" />}
                  <span>{tokenFeedback.text}</span>
                </p>
              )}
            </div>
          </div>

          {/* Python & Text File Split */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-7 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-200 min-w-0">
                  <FileCode2 className="w-4 h-4 text-sky-300 shrink-0" />
                  <span className="truncate">{t.pythonLabel}</span>
                  {uploadedPyName && (
                    <span className="text-[11px] font-mono text-emerald-300 truncate">
                      · {uploadedPyName}
                    </span>
                  )}
                </span>
                <input
                  ref={pyUploadRef}
                  type="file"
                  accept=".py,.txt"
                  className="hidden"
                  onChange={(e) => handleFileUpload(e, 'py')}
                />
                <button
                  type="button"
                  onClick={() => pyUploadRef.current?.click()}
                  className="glass-secondary-btn px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-3 h-3" />
                  <span>{t.uploadPy}</span>
                </button>
              </div>
              <textarea
                value={pythonCode}
                onChange={(e) => setPythonCode(e.target.value)}
                spellCheck={false}
                rows={14}
                className="w-full glass-recessed rounded-xl p-4 text-xs leading-relaxed font-mono text-sky-50 outline-none focus:ring-2 focus:ring-sky-300/50 resize-y"
              />
            </div>

            <div className="xl:col-span-5 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-200 min-w-0">
                  <FileText className="w-4 h-4 text-sky-300 shrink-0" />
                  <span className="truncate">{t.textFileLabel}</span>
                  {uploadedTxtName && (
                    <span className="text-[11px] font-mono text-emerald-300 truncate">
                      · {uploadedTxtName}
                    </span>
                  )}
                </span>
                <input
                  ref={txtUploadRef}
                  type="file"
                  accept=".txt,.env,.cfg"
                  className="hidden"
                  onChange={(e) => handleFileUpload(e, 'txt')}
                />
                <button
                  type="button"
                  onClick={() => txtUploadRef.current?.click()}
                  className="glass-secondary-btn px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-3 h-3" />
                  <span>{t.uploadTxt}</span>
                </button>
              </div>
              <input
                type="text"
                value={textFileName}
                onChange={(e) => setTextFileName(e.target.value)}
                className="w-full glass-recessed rounded-xl px-3.5 py-2 text-xs font-mono text-slate-100 outline-none focus:ring-2 focus:ring-sky-300/50"
              />
              <textarea
                value={textContent}
                onChange={(e) => setTextContent(e.target.value)}
                spellCheck={false}
                rows={11}
                className="w-full flex-1 glass-recessed rounded-xl p-4 text-xs leading-relaxed font-mono text-slate-100 outline-none focus:ring-2 focus:ring-sky-300/50 resize-y"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

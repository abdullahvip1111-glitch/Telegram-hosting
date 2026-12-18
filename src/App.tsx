import { Plus, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BotConsole } from './components/BotConsole.tsx';
import { BotSidebar } from './components/BotSidebar.tsx';
import { DeployForm } from './components/DeployForm.tsx';
import { GuideView } from './components/GuideView.tsx';
import { TemplatesView } from './components/TemplatesView.tsx';
import { getCopy } from './i18n.ts';
import type {
  BotDetail,
  BotSummary,
  BotTemplate,
  Language,
  LogEntry,
  StatusFilter,
  WorkspaceView,
} from './types.ts';

const BACKDROP_SRC = '/src/assets/images/liquid_glass_canvas_1797568413285.jpg';

export default function App() {
  const [lang, setLang] = useState<Language>(() => {
    try {
      const saved = localStorage.getItem('teleglass_lang');
      return saved === 'en' ? 'en' : 'bn';
    } catch {
      return 'bn';
    }
  });

  const t = getCopy(lang);

  const [view, setView] = useState<WorkspaceView>('console');
  const [bots, setBots] = useState<BotSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<BotDetail | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyBotId, setBusyBotId] = useState<string | null>(null);
  const [pendingTemplate, setPendingTemplate] = useState<BotTemplate | null>(null);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Server-synchronized monotonic tick for 1s countdown updates
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    try {
      localStorage.setItem('teleglass_lang', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => clearInterval(timer);
  }, [serverOffsetMs]);

  const fetchBots = useCallback(async () => {
    try {
      const resp = await fetch('/api/bots');
      if (!resp.ok) return;
      const data = await resp.json();
      if (typeof data.serverNow === 'number') {
        setServerOffsetMs(data.serverNow - Date.now());
        setNowMs(data.serverNow);
      }
      const list: BotSummary[] = Array.isArray(data.bots) ? data.bots : [];
      setBots(list);
      setSelectedBotId((prev) => {
        if (prev && list.some((b) => b.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } finally {
      setLoadingList(false);
    }
  }, []);

  const fetchBotDetail = useCallback(async (id: string) => {
    try {
      const resp = await fetch(`/api/bots/${id}`);
      if (!resp.ok) return;
      const data = await resp.json();
      if (data.bot) setSelectedDetail(data.bot);
      if (Array.isArray(data.logs)) setLogs(data.logs);
    } catch {
      // ignore transient poll errors
    }
  }, []);

  const fetchBotLogs = useCallback(async (id: string) => {
    try {
      const resp = await fetch(`/api/bots/${id}/logs`);
      if (!resp.ok) return;
      const data = await resp.json();
      if (Array.isArray(data.logs)) setLogs(data.logs);
      if (data.bot) {
        setSelectedDetail((prev) => (prev && prev.id === id ? { ...prev, ...data.bot } : prev));
        setBots((prev) => prev.map((b) => (b.id === id ? data.bot : b)));
      }
    } catch {
      // ignore
    }
  }, []);

  const scheduleBurstRefresh = useCallback(
    (id: string) => {
      setTimeout(() => {
        fetchBots();
        fetchBotLogs(id);
      }, 600);
      setTimeout(() => {
        fetchBots();
        fetchBotLogs(id);
      }, 1600);
    },
    [fetchBots, fetchBotLogs]
  );

  useEffect(() => {
    fetchBots();
    const poll = setInterval(fetchBots, 4000);
    return () => clearInterval(poll);
  }, [fetchBots]);

  useEffect(() => {
    if (!selectedBotId) {
      setSelectedDetail(null);
      setLogs([]);
      return;
    }
    fetchBotDetail(selectedBotId);
    const logPoll = setInterval(() => fetchBotLogs(selectedBotId), 2000);
    return () => clearInterval(logPoll);
  }, [selectedBotId, fetchBotDetail, fetchBotLogs]);

  async function handleStartBot(id: string) {
    setBusyBotId(id);
    setActionError(null);
    try {
      const resp = await fetch(`/api/bots/${id}/start`, { method: 'POST' });
      const data = await resp.json();
      if (!resp.ok) {
        setActionError(data.error || 'Could not start bot.');
        return;
      }
      if (data.bot) {
        await fetchBots();
        if (selectedBotId === id) {
          await fetchBotDetail(id);
        } else {
          setSelectedBotId(id);
          setView('console');
        }
        scheduleBurstRefresh(id);
      }
    } catch {
      setActionError('Failed to connect to server.');
    } finally {
      setBusyBotId(null);
    }
  }

  async function handleRenewBot(id: string) {
    setBusyBotId(id);
    setActionError(null);
    try {
      const resp = await fetch(`/api/bots/${id}/renew`, { method: 'POST' });
      const data = await resp.json();
      if (!resp.ok) {
        setActionError(data.error || 'Could not renew 24h session.');
        return;
      }
      await fetchBots();
      await fetchBotDetail(id);
      scheduleBurstRefresh(id);
    } catch {
      setActionError('Failed to connect to server.');
    } finally {
      setBusyBotId(null);
    }
  }

  async function handleStopBot(id: string) {
    setBusyBotId(id);
    setActionError(null);
    try {
      const resp = await fetch(`/api/bots/${id}/stop`, { method: 'POST' });
      if (!resp.ok) {
        const data = await resp.json();
        setActionError(data.error || 'Could not stop bot.');
        return;
      }
      await fetchBots();
      await fetchBotDetail(id);
    } finally {
      setBusyBotId(null);
    }
  }

  async function handleSaveBot(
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
  ) {
    setBusyBotId(id);
    setActionError(null);
    try {
      const resp = await fetch(`/api/bots/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setActionError(data.error || 'Could not save changes.');
        return;
      }
      await fetchBots();
      await fetchBotDetail(id);
      if (payload.restart) {
        scheduleBurstRefresh(id);
      }
    } catch {
      setActionError('Failed to connect to server.');
    } finally {
      setBusyBotId(null);
    }
  }

  async function handleDeleteBot(id: string) {
    setBusyBotId(id);
    try {
      const resp = await fetch(`/api/bots/${id}`, { method: 'DELETE' });
      if (resp.ok) {
        setSelectedDetail(null);
        setSelectedBotId(null);
        await fetchBots();
      }
    } finally {
      setBusyBotId(null);
    }
  }

  async function handleClearLogs(id: string) {
    const resp = await fetch(`/api/bots/${id}/logs/clear`, { method: 'POST' });
    if (resp.ok) {
      const data = await resp.json();
      setLogs(data.logs ?? []);
    }
  }

  const filteredBots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bots.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (q && !b.name.toLowerCase().includes(q) && !b.textFileName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [bots, statusFilter, searchQuery]);

  const onlineCount = useMemo(
    () => bots.filter((b) => b.status === 'online').length,
    [bots]
  );
  const offlineCount = bots.length - onlineCount;

  const navItems: { id: WorkspaceView; label: string }[] = [
    { id: 'console', label: t.navConsole },
    { id: 'deploy', label: t.navDeploy },
    { id: 'templates', label: t.navTemplates },
    { id: 'guide', label: t.navGuide },
  ];

  return (
    <div className="min-h-screen relative flex flex-col text-slate-100">
      {/* Liquid Glass Ambient Canvas Backdrop */}
      <div className="fixed inset-0 -z-10 overflow-hidden bg-[#060B14]">
        {!backdropFailed && (
          <img
            src={BACKDROP_SRC}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setBackdropFailed(true)}
            className="w-full h-full object-cover opacity-55 scale-105"
          />
        )}
        <div
          className="absolute inset-0 bg-gradient-to-b from-[#060B14]/75 via-[#07101F]/70 to-[#050912]/90"
          aria-hidden="true"
        />
      </div>

      {/* Top Bar Contract: 3 Zones separated by gap-8 */}
      <header className="sticky top-0 z-30 glass-header">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => setView('console')}
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.brand}
          </button>

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav className="hidden md:flex items-center gap-7">
            {navItems.map((item) => {
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'deploy') setPendingTemplate(null);
                    setView(item.id);
                  }}
                  className={`text-sm font-medium py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-white border-sky-300'
                      : 'text-slate-300/80 border-transparent hover:text-white hover:border-white/30'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <button
            type="button"
            onClick={() => {
              setPendingTemplate(null);
              setView('deploy');
            }}
            className="glass-cta px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t.newBotCta}</span>
          </button>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-[1380px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 flex flex-col gap-6">
        {/* Workspace Toolbar: Mobile Nav + Filters + Language Toggle */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            {/* Mobile compact view switcher */}
            <div className="flex md:hidden items-center p-1 rounded-xl glass-segmented">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    view === item.id
                      ? 'glass-segmented-active text-white'
                      : 'text-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Segmented Status Filter */}
            <div className="inline-flex items-center p-1 rounded-xl glass-segmented">
              {(['all', 'online', 'offline'] as StatusFilter[]).map((f) => {
                const label =
                  f === 'all'
                    ? t.filterAll
                    : f === 'online'
                    ? t.filterOnline
                    : t.filterOffline;
                return (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      setStatusFilter(f);
                      setView('console');
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                      statusFilter === f
                        ? 'glass-segmented-active text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="glass-recessed rounded-xl pl-8 pr-3.5 py-1.5 text-xs text-white placeholder:text-slate-400/75 outline-none focus:ring-2 focus:ring-sky-300/50 w-44 sm:w-56"
              />
            </div>

            {/* Unboxed Summary Telemetry */}
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-300/80 pl-1 font-mono tabular-nums">
              <span className="text-emerald-300">
                {onlineCount} {t.onlineLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-amber-200/90">
                {offlineCount} {t.offlineLabel}
              </span>
            </div>
          </div>

          {/* Language Switcher */}
          <div className="inline-flex items-center p-1 rounded-xl glass-segmented self-start lg:self-auto">
            <button
              type="button"
              onClick={() => setLang('bn')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                lang === 'bn'
                  ? 'glass-segmented-active text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              বাংলা
            </button>
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                lang === 'en'
                  ? 'glass-segmented-active text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              English
            </button>
          </div>
        </div>

        {actionError && (
          <div className="rounded-xl border border-rose-400/35 bg-rose-950/50 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-4">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-rose-200/80 hover:text-white underline underline-offset-2 cursor-pointer shrink-0"
            >
              {t.cancel}
            </button>
          </div>
        )}

        {/* Active View Content */}
        {view === 'templates' ? (
          <TemplatesView
            lang={lang}
            onSelectTemplate={(tpl) => {
              setPendingTemplate(tpl);
              setView('deploy');
            }}
          />
        ) : view === 'guide' ? (
          <GuideView
            lang={lang}
            onStartDeploy={() => {
              setPendingTemplate(null);
              setView('deploy');
            }}
          />
        ) : view === 'deploy' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-4 xl:col-span-3">
              <BotSidebar
                bots={filteredBots}
                selectedBotId={selectedBotId}
                nowMs={nowMs}
                lang={lang}
                busyBotId={busyBotId}
                onSelectBot={(id) => {
                  setSelectedBotId(id);
                  setView('console');
                }}
                onBringOnline={handleStartBot}
                onCreateNew={() => setView('deploy')}
              />
            </div>
            <div className="lg:col-span-8 xl:col-span-9">
              <DeployForm
                key={pendingTemplate?.id ?? 'blank'}
                lang={lang}
                initialTemplate={pendingTemplate}
                onCreated={async (newId) => {
                  await fetchBots();
                  setSelectedBotId(newId);
                  setView('console');
                  scheduleBurstRefresh(newId);
                }}
              />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-4 xl:col-span-3">
              <BotSidebar
                bots={filteredBots}
                selectedBotId={selectedBotId}
                nowMs={nowMs}
                lang={lang}
                busyBotId={busyBotId}
                onSelectBot={(id) => setSelectedBotId(id)}
                onBringOnline={handleStartBot}
                onCreateNew={() => {
                  setPendingTemplate(null);
                  setView('deploy');
                }}
              />
            </div>

            <div className="lg:col-span-8 xl:col-span-9">
              {loadingList ? (
                <div className="glass-panel rounded-2xl p-8 h-[640px] flex flex-col gap-6 animate-pulse">
                  <div className="h-7 w-56 rounded-lg bg-white/10" />
                  <div className="h-24 w-full rounded-xl bg-white/[0.06]" />
                  <div className="flex-1 w-full rounded-xl bg-white/[0.05]" />
                </div>
              ) : selectedDetail ? (
                <BotConsole
                  bot={selectedDetail}
                  logs={logs}
                  nowMs={nowMs}
                  lang={lang}
                  busy={busyBotId === selectedDetail.id}
                  onStart={handleStartBot}
                  onRenew={handleRenewBot}
                  onStop={handleStopBot}
                  onSave={handleSaveBot}
                  onDelete={handleDeleteBot}
                  onClearLogs={handleClearLogs}
                />
              ) : bots.length > 0 ? (
                <div className="glass-panel rounded-2xl p-8 min-h-[420px] flex flex-col items-center justify-center text-center">
                  <p className="text-sm text-slate-300">{t.noSearchMatch}</p>
                </div>
              ) : (
                <DeployForm
                  lang={lang}
                  onCreated={async (newId) => {
                    await fetchBots();
                    setSelectedBotId(newId);
                    scheduleBurstRefresh(newId);
                  }}
                />
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

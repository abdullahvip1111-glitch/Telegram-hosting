import { Play, Power, Terminal } from 'lucide-react';
import { getCopy } from '../i18n.ts';
import type { BotSummary, Language } from '../types.ts';
import { formatCountdown } from '../utils/time.ts';

interface BotSidebarProps {
  bots: BotSummary[];
  selectedBotId: string | null;
  nowMs: number;
  lang: Language;
  busyBotId: string | null;
  onSelectBot: (id: string) => void;
  onBringOnline: (id: string) => void;
  onCreateNew: () => void;
}

export function BotSidebar({
  bots,
  selectedBotId,
  nowMs,
  lang,
  busyBotId,
  onSelectBot,
  onBringOnline,
  onCreateNew,
}: BotSidebarProps) {
  const t = getCopy(lang);

  return (
    <aside className="glass-panel rounded-2xl flex flex-col overflow-hidden min-h-[420px] lg:min-h-[640px]">
      <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold tracking-tight text-white">
          {t.sidebarHeading}
        </h2>
        <span className="text-xs font-mono tabular-nums text-slate-300/80">
          {bots.length}
        </span>
      </div>

      {bots.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-12">
          <div className="w-11 h-11 rounded-xl glass-recessed flex items-center justify-center mb-4 text-sky-200/80">
            <Terminal className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-white mb-1.5">
            {t.emptyBotsTitle}
          </p>
          <p className="text-xs text-slate-300/80 leading-relaxed mb-5 max-w-[240px]">
            {t.emptyBotsDesc}
          </p>
          <button
            type="button"
            onClick={onCreateNew}
            className="glass-cta px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.newBotCta}
          </button>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto divide-y divide-white/10">
          {bots.map((bot) => {
            const isSelected = bot.id === selectedBotId;
            const isOnline = bot.status === 'online';
            const remaining =
              isOnline && bot.expiresAt
                ? Math.max(0, bot.expiresAt - nowMs)
                : 0;
            const isBusy = busyBotId === bot.id;

            return (
              <div
                key={bot.id}
                onClick={() => onSelectBot(bot.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectBot(bot.id);
                  }
                }}
                className={`px-5 py-4 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-sky-300/60 ${
                  isSelected
                    ? 'bg-white/[0.09]'
                    : 'hover:bg-white/[0.04]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-white truncate">
                        {bot.name}
                      </p>
                    </div>
                    <div className="mt-1.5 flex items-center flex-wrap gap-x-2 gap-y-1 text-xs text-slate-300/80">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        {isOnline ? (
                          <>
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-emerald-400"
                              aria-hidden="true"
                            />
                            <span className="text-emerald-300">
                              {t.onlineLabel}
                            </span>
                          </>
                        ) : (
                          <>
                            <Power className="w-3 h-3 text-amber-300/80" />
                            <span className="text-amber-200/90">
                              {t.offlineLabel}
                            </span>
                          </>
                        )}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-slate-200/90">
                        {isOnline ? formatCountdown(remaining) : '00:00:00'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate max-w-[110px] text-slate-300/75">
                        {bot.textFileName}
                      </span>
                    </div>
                  </div>

                  {!isOnline && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={(e) => {
                        e.stopPropagation();
                        onBringOnline(bot.id);
                      }}
                      className="glass-secondary-btn px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-sky-100 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      title={t.bringOnline}
                    >
                      <Play className="w-3 h-3" />
                      <span>{t.bringOnlineShort}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}

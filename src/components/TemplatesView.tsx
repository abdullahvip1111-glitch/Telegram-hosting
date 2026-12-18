import { ArrowRight } from 'lucide-react';
import { getCopy } from '../i18n.ts';
import { BOT_TEMPLATES } from '../templates.ts';
import type { BotTemplate, Language } from '../types.ts';

interface TemplatesViewProps {
  lang: Language;
  onSelectTemplate: (template: BotTemplate) => void;
}

export function TemplatesView({ lang, onSelectTemplate }: TemplatesViewProps) {
  const t = getCopy(lang);

  return (
    <section className="glass-panel rounded-2xl p-6 lg:p-8">
      <div className="border-b border-white/10 pb-6 mb-6">
        <h1 className="text-xl lg:text-2xl font-bold tracking-tight text-white">
          {t.templatesTitle}
        </h1>
        <p className="mt-1.5 text-sm text-slate-300/85 max-w-2xl leading-relaxed">
          {t.templatesSubtitle}
        </p>
      </div>

      <div className="divide-y divide-white/10">
        {BOT_TEMPLATES.map((tpl) => (
          <div
            key={tpl.id}
            className="py-6 first:pt-0 last:pb-0 flex flex-col lg:flex-row lg:items-center justify-between gap-5"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-3 flex-wrap">
                <h2 className="text-base font-semibold text-white">
                  {lang === 'bn' ? tpl.titleBn : tpl.titleEn}
                </h2>
                <span className="text-xs font-mono text-sky-200/80">
                  {tpl.libraryLabel}
                </span>
              </div>
              <p className="mt-1.5 text-sm text-slate-300/80 leading-relaxed max-w-2xl">
                {lang === 'bn' ? tpl.summaryBn : tpl.summaryEn}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onSelectTemplate(tpl)}
              className="glass-cta px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer self-start lg:self-center"
            >
              <span>{t.useTemplate}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

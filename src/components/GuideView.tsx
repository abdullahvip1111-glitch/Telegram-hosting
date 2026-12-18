import { getCopy } from '../i18n.ts';
import type { Language } from '../types.ts';

interface GuideViewProps {
  lang: Language;
  onStartDeploy: () => void;
}

export function GuideView({ lang, onStartDeploy }: GuideViewProps) {
  const t = getCopy(lang);

  const steps =
    lang === 'bn'
      ? [
          {
            num: '01.',
            title: 'পাইথন কোড ও টেক্সট ফাইল দিন',
            body: 'আপনার টেলিগ্রাম বটের Python স্ক্রিপ্ট (bot.py) এবং সহায়ক Text ফাইল (যেমন data.txt, responses.txt বা requirements.txt) পেস্ট বা আপলোড করুন। বট রান হওয়ার সময় দুটি ফাইল একই ফোল্ডারে থাকে, তাই open("data.txt") সরাসরি কাজ করবে।',
          },
          {
            num: '02.',
            title: '২৪ ঘণ্টার লাইভ হোস্টিং সেশন',
            body: 'হোস্ট বাটনে ক্লিক করার সাথে সাথে বটটি অনলাইন হয়ে যায় এবং ২৪:০০:০০ ঘণ্টার কাউন্টডাউন শুরু হয়। লাইভ লগ ট্যাবে আপনি বটের রিয়েল-টাইম প্রিন্ট ও এরর দেখতে পারবেন।',
          },
          {
            num: '03.',
            title: 'অফলাইন হলে আবার অনলাইন করুন',
            body: '২৪ ঘণ্টা পূর্ণ হলে বট স্বয়ংক্রিয়ভাবে অফলাইন হয়ে যায়। আপনার বট ও সব কোড সেভ করা থাকে — আপনি আবার এই ওয়েবসাইটে এসে মাত্র এক ক্লিকে "২৪ ঘণ্টার জন্য অনলাইন করুন" বাটনে চাপলেই বট পুনরায় ২৪ ঘণ্টার জন্য চালু হবে।',
          },
        ]
      : [
          {
            num: '01.',
            title: 'Provide Python Code and Companion Text',
            body: 'Paste or upload your Telegram bot Python script (bot.py) alongside any companion text file (such as data.txt, responses.txt, or requirements.txt). Both files live side by side in the runtime directory so open("data.txt") works out of the box.',
          },
          {
            num: '02.',
            title: 'Active 24-Hour Hosting Window',
            body: 'Deploying starts your Python process immediately and begins a 24:00:00 countdown. Built-in compatibility for telebot, requests, dotenv, and Python standard library lets common Telegram bots run smoothly.',
          },
          {
            num: '03.',
            title: 'Bring Offline Bots Back Online Anytime',
            body: 'Once 24 hours pass, the bot automatically switches to Offline. Your scripts and text files stay saved—return to this console anytime and click "Bring Online (24h)" to start a fresh 24-hour cycle.',
          },
        ];

  return (
    <section className="glass-panel rounded-2xl p-6 lg:p-8">
      <div className="border-b border-white/10 pb-6 mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl lg:text-2xl font-bold tracking-tight text-white">
            {t.guideTitle}
          </h1>
          <p className="mt-1.5 text-sm text-slate-300/85 max-w-2xl leading-relaxed">
            {t.guideSubtitle}
          </p>
        </div>
        <button
          type="button"
          onClick={onStartDeploy}
          className="glass-cta px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
        >
          {t.newBotCta}
        </button>
      </div>

      <div className="divide-y divide-white/10">
        {steps.map((step) => (
          <div key={step.num} className="py-5 first:pt-0 last:pb-0">
            <h2 className="text-base font-semibold text-white">
              <span className="font-mono text-sky-200 mr-2.5">{step.num}</span>
              {step.title}
            </h2>
            <p className="mt-2 text-sm text-slate-300/85 leading-relaxed max-w-3xl">
              {step.body}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

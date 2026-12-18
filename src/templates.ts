import type { BotTemplate } from './types.ts';

export const BOT_TEMPLATES: BotTemplate[] = [
  {
    id: 'telebot-welcome',
    titleBn: 'ওয়েলকাম ও অটো-রিপ্লাই বট',
    titleEn: 'Welcome & Auto-Reply Bot',
    summaryBn: 'telebot ব্যবহার করে /start ও মেসেজের উত্তর দেয় এবং data.txt থেকে মেসেজ পড়ে।',
    summaryEn: 'Uses telebot to answer /start and echo messages while reading welcome text from data.txt.',
    libraryLabel: 'telebot + data.txt',
    defaultName: 'Welcome Glass Bot',
    textFileName: 'data.txt',
    textContent: `Welcome to our Telegram Bot!
Type /help to view commands.
Hosted on TeleGlass for 24 hours.`,
    pythonCode: `import os
import telebot

TOKEN = os.environ.get("BOT_TOKEN", "").strip()
if not TOKEN:
    raise SystemExit("Missing BOT_TOKEN. Add your Telegram Bot Token above and restart.")

def load_welcome_text():
    try:
        with open("data.txt", "r", encoding="utf-8") as f:
            return f.read().strip()
    except FileNotFoundError:
        return "Hello! Bot is online."

bot = telebot.TeleBot(TOKEN)

@bot.message_handler(commands=["start", "help"])
def handle_start(message):
    welcome = load_welcome_text()
    bot.reply_to(message, welcome)

@bot.message_handler(func=lambda m: True)
def handle_all(message):
    bot.reply_to(message, f"Received: {message.text}")

print("Bot polling started...", flush=True)
bot.infinity_polling(timeout=20)
`,
  },
  {
    id: 'faq-keyword',
    titleBn: 'কীওয়ার্ড FAQ সাপোর্ট বট',
    titleEn: 'Keyword FAQ Support Bot',
    summaryBn: 'responses.txt ফাইল থেকে প্রশ্ন=উত্তর পড়ে ইউজারদের অটোমেটিক সাপোর্ট দেয়।',
    summaryEn: 'Zero-dependency Python bot that reads keyword=reply pairs from responses.txt.',
    libraryLabel: 'Pure Python + responses.txt',
    defaultName: 'FAQ Support Bot',
    textFileName: 'responses.txt',
    textContent: `price=Our starter access is free for 24-hour sessions.
help=Send any keyword like price, status, or contact.
status=Bot is currently online and responding live.
contact=Reach the admin directly on Telegram.`,
    pythonCode: `import json
import os
import time
import urllib.request

TOKEN = os.environ.get("BOT_TOKEN", "").strip()
if not TOKEN:
    raise SystemExit("Missing BOT_TOKEN. Add your Telegram Bot Token above and restart.")

API = f"https://api.telegram.org/bot{TOKEN}"

def load_faq():
    rules = {}
    if os.path.exists("responses.txt"):
        with open("responses.txt", "r", encoding="utf-8") as f:
            for line in f:
                if "=" in line:
                    k, v = line.strip().split("=", 1)
                    rules[k.lower().strip()] = v.strip()
    return rules

def tg_call(method, payload):
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(f"{API}/{method}", data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))

offset = 0
print("FAQ Support Bot is live...", flush=True)
while True:
    try:
        res = tg_call("getUpdates", {"offset": offset, "timeout": 20})
        rules = load_faq()
        for upd in res.get("result", []):
            offset = upd["update_id"] + 1
            msg = upd.get("message") or {}
            chat_id = (msg.get("chat") or {}).get("id")
            text = (msg.get("text") or "").strip().lower()
            if not chat_id or not text:
                continue
            reply = rules.get(text.lstrip("/"), "Send: " + ", ".join(rules.keys()))
            tg_call("sendMessage", {"chat_id": chat_id, "text": reply})
            print(f"Replied to {chat_id}: {text}", flush=True)
    except Exception as exc:
        print(f"Polling retry: {exc}", flush=True)
        time.sleep(3)
`,
  },
  {
    id: 'notes-keeper',
    titleBn: 'নোটস ও লিস্ট সেভার বট',
    titleEn: 'Notes & List Keeper Bot',
    summaryBn: 'requests ব্যবহার করে টেলিগ্রাম মেসেজগুলো notes.txt ফাইলে সেভ করে ও /notes দিলে দেখায়।',
    summaryEn: 'Uses requests to append user messages into notes.txt and list them via /notes.',
    libraryLabel: 'requests + notes.txt',
    defaultName: 'Notes Keeper Bot',
    textFileName: 'notes.txt',
    textContent: `- Welcome to Notes Keeper`,
    pythonCode: `import os
import time
import requests

TOKEN = os.environ.get("BOT_TOKEN", "").strip()
if not TOKEN:
    raise SystemExit("Missing BOT_TOKEN. Add your Telegram Bot Token above and restart.")

BASE = f"https://api.telegram.org/bot{TOKEN}"
offset = 0
print("Notes Keeper Bot started...", flush=True)

while True:
    try:
        r = requests.get(f"{BASE}/getUpdates", params={"offset": offset, "timeout": 20}, timeout=30)
        data = r.json()
        for upd in data.get("result", []):
            offset = upd["update_id"] + 1
            msg = upd.get("message") or {}
            chat_id = (msg.get("chat") or {}).get("id")
            text = (msg.get("text") or "").strip()
            if not chat_id or not text:
                continue
            if text.startswith("/notes"):
                with open("notes.txt", "r", encoding="utf-8") as f:
                    content = f.read().strip() or "No notes saved yet."
                requests.post(f"{BASE}/sendMessage", json={"chat_id": chat_id, "text": content})
            elif text.startswith("/start"):
                requests.post(f"{BASE}/sendMessage", json={"chat_id": chat_id, "text": "Send any message to save it to notes.txt, or type /notes."})
            else:
                with open("notes.txt", "a", encoding="utf-8") as f:
                    f.write(f"\\n- {text}")
                requests.post(f"{BASE}/sendMessage", json={"chat_id": chat_id, "text": "Saved to notes.txt"})
    except Exception as exc:
        print(f"Error: {exc}", flush=True)
        time.sleep(3)
`,
  },
];

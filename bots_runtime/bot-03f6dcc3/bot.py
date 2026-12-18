"""
SourceGrabber Telegram Bot — Premium Full HTML Source Extractor
=============================================================
A production-ready, asynchronous Telegram bot that fetches the complete
source HTML of any public website URL and delivers it as a downloadable
.html document, with inline pretty-formatting, page metadata inspection,
SSRF protection, rate limiting, and a built-in keep-alive web server for
effortless 24/7 cloud hosting (Render, Railway, Koyeb, VPS).
"""

import asyncio
import html
import io
import ipaddress
import logging
import os
import re
import socket
import time
from datetime import datetime, timezone
from urllib.parse import urlparse

import httpx
from aiohttp import web
from bs4 import BeautifulSoup
from telegram import InlineKeyboardButton, InlineKeyboardMarkup, InputFile, Update
from telegram.constants import ChatAction, ParseMode
from telegram.ext import (
    Application,
    CallbackQueryHandler,
    CommandHandler,
    ContextTypes,
    MessageHandler,
    filters,
)

# ---------------------------------------------------------------------------
# Configuration & Environment
# ---------------------------------------------------------------------------
BOT_TOKEN = os.getenv("9174383113:AAEKbtAyD0KNBjSI5t_gmnpWkeSY70z8VzM", "").strip()
ADMIN_ID = os.getenv("9226264509", "").strip()
PORT = int(os.getenv("PORT", "8080"))
REQUEST_TIMEOUT = float(os.getenv("REQUEST_TIMEOUT", "25"))
MAX_FILE_SIZE_MB = float(os.getenv("MAX_FILE_SIZE_MB", "45"))
COOLDOWN_SECONDS = float(os.getenv("COOLDOWN_SECONDS", "3"))
ENABLE_KEEPALIVE_SERVER = os.getenv("ENABLE_KEEPALIVE_SERVER", "true").lower() == "true"

MAX_BYTES = int(MAX_FILE_SIZE_MB * 1024 * 1024)

logging.basicConfig(
    format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
    level=logging.INFO,
)
logger = logging.getLogger("SourceGrabberBot")

# In-memory state (per-user cooldown & short-lived cache for inline buttons)
USER_LAST_REQUEST: dict[int, float] = {}
URL_CACHE: dict[str, dict] = {}
BOT_STATS = {
    "started_at": datetime.now(timezone.utc),
    "total_requests": 0,
    "successful_fetches": 0,
    "failed_fetches": 0,
}

BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": (
        "text/html,application/xhtml+xml,application/xml;q=0.9,"
        "image/avif,image/webp,*/*;q=0.8"
    ),
    "Accept-Language": "en-US,en;q=0.9,bn;q=0.8",
    "Accept-Encoding": "gzip, deflate, br",
    "Cache-Control": "no-cache",
    "Pragma": "no-cache",
    "Upgrade-Insecure-Requests": "1",
}

URL_PATTERN = re.compile(
    r"(?:https?://)?(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?::\d{1,5})?(?:/[^\s<>\"']*)?",
    re.IGNORECASE,
)


# ---------------------------------------------------------------------------
# Security & Helper Utilities
# ---------------------------------------------------------------------------
def format_bytes(size: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if size < 1024:
            return f"{size:.1f} {unit}" if unit != "B" else f"{size} B"
        size /= 1024
    return f"{size:.1f} TB"


def sanitize_filename(url: str, suffix: str = "") -> str:
    parsed = urlparse(url)
    host = parsed.netloc.split(":")[0] or "website"
    host = re.sub(r"[^a-zA-Z0-9._-]", "_", host)
    path_slug = parsed.path.strip("/").replace("/", "_")
    path_slug = re.sub(r"[^a-zA-Z0-9._-]", "_", path_slug)[:32]
    base = f"{host}_{path_slug}" if path_slug else host
    return f"{base}{suffix}.html"


def normalize_url(raw_text: str) -> str | None:
    match = URL_PATTERN.search(raw_text.strip())
    if not match:
        return None
    candidate = match.group(0).rstrip(".,);!?'\"")
    if not candidate.lower().startswith(("http://", "https://")):
        candidate = f"https://{candidate}"
    parsed = urlparse(candidate)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None
    return candidate


def is_safe_public_host(hostname: str) -> tuple[bool, str]:
    """Blocks localhost, loopback, link-local, and private network IPs (SSRF protection)."""
    lowered = hostname.lower().strip(".")
    if lowered in ("localhost", "localhost.localdomain") or lowered.endswith(".local"):
        return False, "Localhost or internal domains are not permitted."

    try:
        addr_infos = socket.getaddrinfo(hostname, None)
    except socket.gaierror:
        return False, "Could not resolve the domain name (DNS lookup failed)."

    for info in addr_infos:
        ip_str = info[4][0]
        try:
            ip_obj = ipaddress.ip_address(ip_str)
            if (
                ip_obj.is_private
                or ip_obj.is_loopback
                or ip_obj.is_link_local
                or ip_obj.is_multicast
                or ip_obj.is_reserved
                or ip_obj.is_unspecified
            ):
                return False, "Private or restricted IP addresses cannot be accessed."
        except ValueError:
            continue

    return True, ""


def extract_page_summary(raw_html: str) -> dict:
    soup = BeautifulSoup(raw_html, "lxml")
    title = soup.title.string.strip() if soup.title and soup.title.string else "Untitled Page"
    title = re.sub(r"\s+", " ", title)[:120]

    meta_desc_tag = soup.find("meta", attrs={"name": re.compile("^description$", re.I)})
    meta_desc = (
        meta_desc_tag.get("content", "").strip()[:180]
        if meta_desc_tag and meta_desc_tag.get("content")
        else "None"
    )

    return {
        "title": title,
        "description": meta_desc,
        "scripts": len(soup.find_all("script")),
        "stylesheets": len(soup.find_all("link", rel=lambda v: v and "stylesheet" in str(v).lower())),
        "images": len(soup.find_all("img")),
        "links": len(soup.find_all("a")),
        "lines": raw_html.count("\n") + 1,
    }


async def fetch_website_html(url: str) -> dict:
    parsed = urlparse(url)
    hostname = parsed.hostname
    if not hostname:
        raise ValueError("Invalid website hostname.")

    safe, reason = await asyncio.to_thread(is_safe_public_host, hostname)
    if not safe:
        raise ValueError(reason)

    start_time = time.perf_counter()
    async with httpx.AsyncClient(
        headers=BROWSER_HEADERS,
        follow_redirects=True,
        max_redirects=8,
        timeout=httpx.Timeout(REQUEST_TIMEOUT, connect=10.0),
        http2=True,
    ) as client:
        async with client.stream("GET", url) as response:
            # Verify final redirected host is also public
            final_host = response.url.host
            if final_host:
                safe_final, reason_final = await asyncio.to_thread(is_safe_public_host, final_host)
                if not safe_final:
                    raise ValueError(reason_final)

            chunks: list[bytes] = []
            total = 0
            async for chunk in response.aiter_bytes(chunk_size=65536):
                total += len(chunk)
                if total > MAX_BYTES:
                    raise ValueError(
                        f"Page exceeds the maximum allowed size of {MAX_FILE_SIZE_MB:.0f} MB."
                    )
                chunks.append(chunk)

            raw_bytes = b"".join(chunks)
            encoding = response.encoding or "utf-8"
            try:
                html_text = raw_bytes.decode(encoding, errors="replace")
            except LookupError:
                html_text = raw_bytes.decode("utf-8", errors="replace")

            elapsed_ms = int((time.perf_counter() - start_time) * 1000)
            content_type = response.headers.get("content-type", "text/html")

            return {
                "final_url": str(response.url),
                "status_code": response.status_code,
                "content_type": content_type,
                "encoding": encoding,
                "raw_bytes": raw_bytes,
                "html_text": html_text,
                "elapsed_ms": elapsed_ms,
                "server": response.headers.get("server", "Unknown"),
            }


def store_cache(cache_key: str, data: dict) -> None:
    if len(URL_CACHE) > 200:
        oldest_key = next(iter(URL_CACHE))
        URL_CACHE.pop(oldest_key, None)
    URL_CACHE[cache_key] = data


# ---------------------------------------------------------------------------
# Telegram Bot Handlers
# ---------------------------------------------------------------------------
async def start_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    user = update.effective_user
    first_name = html.escape(user.first_name if user and user.first_name else "User")
    welcome_text = (
        f"👋 <b>স্বাগতম {first_name}!</b>\n\n"
        "আমি একটি প্রিমিয়াম <b>Website Source HTML Extractor Bot</b>।\n"
        "আমাকে যেকোনো ওয়েবসাইটের লিংক দিন, আমি সাথে সাথে ওই পেজের সম্পূর্ণ "
        "<b>Source HTML ফাইল (.html)</b> ডাউনলোডের জন্য পাঠিয়ে দেব।\n\n"
        "<b>যেভাবে ব্যবহার করবেন:</b>\n"
        "• সরাসরি যেকোনো লিংক পাঠান (যেমন: <code>https://example.com</code> বা <code>openai.com</code>)\n"
        "• অথবা কমান্ড দিন: <code>/html https://example.com</code>\n\n"
        "✨ <i>বোনাস ফিচার:</i> ফাইল পাওয়ার পর নিচের বাটনে ক্লিক করে Pretty Formatted HTML এবং "
        "ওয়েবসাইটের সম্পূর্ণ টেকনিক্যাল সামারি দেখতে পারবেন।"
    )
    await update.message.reply_text(
        welcome_text,
        parse_mode=ParseMode.HTML,
        disable_web_page_preview=True,
    )


async def help_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    help_text = (
        "<b>📖 ব্যবহারবিধি ও কমান্ডসমূহ</b>\n\n"
        "• <b>লিংক পাঠান:</b> যেকোনো পাবলিক ওয়েবসাইটের URL মেসেজ করুন।\n"
        "• <code>/html &lt;url&gt;</code> — নির্দিষ্ট URL-এর সোর্স কোড ডাউনলোড করুন।\n"
        "• <code>/stats</code> — বটের আপটাইম ও পরিসংখ্যান দেখুন।\n"
        "• <code>/help</code> — এই সাহায্য মেনু দেখুন।\n\n"
        "<b>নোট:</b>\n"
        "• এটি সার্ভার থেকে সরাসরি সম্পূর্ণ HTTP/HTML সোর্স সংগ্রহ করে।\n"
        "• শুধুমাত্র পাবলিক ওয়েবসাইট সাপোর্টেড (লোকাল/প্রাইভেট নেটওয়ার্ক ব্লক করা থাকে)।"
    )
    await update.message.reply_text(
        help_text,
        parse_mode=ParseMode.HTML,
        disable_web_page_preview=True,
    )


async def stats_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    uptime = datetime.now(timezone.utc) - BOT_STATS["started_at"]
    hours, rem = divmod(int(uptime.total_seconds()), 3600)
    minutes, seconds = divmod(rem, 60)

    text = (
        "<b>📊 বট স্ট্যাটাস ও পরিসংখ্যান</b>\n\n"
        f"• <b>আপটাইম:</b> {hours}h {minutes}m {seconds}s\n"
        f"• <b>মোট রিকোয়েস্ট:</b> {BOT_STATS['total_requests']}\n"
        f"• <b>সফল ডাউনলোড:</b> {BOT_STATS['successful_fetches']}\n"
        f"• <b>ব্যর্থ রিকোয়েস্ট:</b> {BOT_STATS['failed_fetches']}"
    )
    await update.message.reply_text(text, parse_mode=ParseMode.HTML)


async def process_url_request(update: Update, context: ContextTypes.DEFAULT_TYPE, raw_input: str) -> None:
    message = update.effective_message
    user = update.effective_user
    if not message or not user:
        return

    # Cooldown check
    now = time.monotonic()
    last_ts = USER_LAST_REQUEST.get(user.id, 0.0)
    if now - last_ts < COOLDOWN_SECONDS:
        wait_sec = COOLDOWN_SECONDS - (now - last_ts)
        await message.reply_text(
            f"⏳ অনুগ্রহ করে {wait_sec:.1f} সেকেন্ড অপেক্ষা করে আবার চেষ্টা করুন।"
        )
        return
    USER_LAST_REQUEST[user.id] = now

    target_url = normalize_url(raw_input)
    if not target_url:
        await message.reply_text(
            "⚠️ সঠিক ওয়েবসাইট লিংক দিন।\nউদাহরণ: <code>https://example.com</code>",
            parse_mode=ParseMode.HTML,
        )
        return

    BOT_STATS["total_requests"] += 1
    status_msg = await message.reply_text(
        f"🔍 <code>{html.escape(target_url)}</code> থেকে সম্পূর্ণ HTML সোর্স আনা হচ্ছে...",
        parse_mode=ParseMode.HTML,
        disable_web_page_preview=True,
    )

    try:
        await context.bot.send_chat_action(
            chat_id=message.chat_id, action=ChatAction.UPLOAD_DOCUMENT
        )
        result = await fetch_website_html(target_url)
        summary = await asyncio.to_thread(extract_page_summary, result["html_text"])

        cache_key = f"{message.chat_id}:{message.message_id}"
        store_cache(
            cache_key,
            {
                "final_url": result["final_url"],
                "html_text": result["html_text"],
                "summary": summary,
                "status_code": result["status_code"],
                "content_type": result["content_type"],
                "encoding": result["encoding"],
                "server": result["server"],
                "elapsed_ms": result["elapsed_ms"],
                "raw_size": len(result["raw_bytes"]),
            },
        )

        filename = sanitize_filename(result["final_url"])
        file_buffer = io.BytesIO(result["raw_bytes"])
        file_buffer.name = filename

        caption = (
            f"✅ <b>সম্পূর্ণ HTML সোর্স প্রস্তুত</b>\n\n"
            f"• <b>শিরোনাম:</b> {html.escape(summary['title'])}\n"
            f"• <b>URL:</b> {html.escape(result['final_url'])}\n"
            f"• <b>HTTP স্ট্যাটাস:</b> <code>{result['status_code']}</code> · "
            f"<b>ফাইল সাইজ:</b> <code>{format_bytes(len(result['raw_bytes']))}</code>\n"
            f"• <b>লাইন সংখ্যা:</b> <code>{summary['lines']:,}</code> · "
            f"<b>সময়:</b> <code>{result['elapsed_ms']} ms</code>"
        )

        keyboard = InlineKeyboardMarkup(
            [
                [
                    InlineKeyboardButton(
                        "✨ Formatted HTML ফাইল", callback_data=f"pretty:{cache_key}"
                    ),
                    InlineKeyboardButton(
                        "📊 টেকনিক্যাল সামারি", callback_data=f"info:{cache_key}"
                    ),
                ]
            ]
        )

        await message.reply_document(
            document=InputFile(file_buffer, filename=filename),
            caption=caption,
            parse_mode=ParseMode.HTML,
            reply_markup=keyboard,
        )
        await status_msg.delete()
        BOT_STATS["successful_fetches"] += 1

    except httpx.TimeoutException:
        BOT_STATS["failed_fetches"] += 1
        await status_msg.edit_text(
            "⏱️ ওয়েবসাইট থেকে সাড়া পেতে অনেক সময় লাগছে (Timeout)। অনুগ্রহ করে একটু পর আবার চেষ্টা করুন।"
        )
    except httpx.HTTPError as err:
        BOT_STATS["failed_fetches"] += 1
        await status_msg.edit_text(
            f"❌ নেটওয়ার্ক ত্রুটি হয়েছে: <code>{html.escape(str(err))}</code>",
            parse_mode=ParseMode.HTML,
        )
    except ValueError as err:
        BOT_STATS["failed_fetches"] += 1
        await status_msg.edit_text(
            f"🚫 অনুরোধ সম্পন্ন করা যায়নি: <code>{html.escape(str(err))}</code>",
            parse_mode=ParseMode.HTML,
        )
    except Exception as err:
        BOT_STATS["failed_fetches"] += 1
        logger.exception("Unexpected error fetching %s", target_url)
        await status_msg.edit_text(
            f"❌ অপ্রত্যাশিত ত্রুটি: <code>{html.escape(str(err))}</code>",
            parse_mode=ParseMode.HTML,
        )


async def html_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not context.args:
        await update.message.reply_text(
            "ব্যবহার: <code>/html https://example.com</code>",
            parse_mode=ParseMode.HTML,
        )
        return
    await process_url_request(update, context, " ".join(context.args))


async def text_message_handler(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if update.message and update.message.text:
        await process_url_request(update, context, update.message.text)


async def callback_handler(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    if not query or not query.data:
        return
    await query.answer()

    action, _, cache_key = query.data.partition(":")
    cached = URL_CACHE.get(cache_key)
    if not cached:
        await query.message.reply_text(
            "ℹ️ এই ফাইলটির সেশন মেয়াদ শেষ হয়েছে। অনুগ্রহ করে লিংকটি আবার পাঠান।"
        )
        return

    if action == "pretty":
        await context.bot.send_chat_action(
            chat_id=query.message.chat_id, action=ChatAction.UPLOAD_DOCUMENT
        )
        soup = BeautifulSoup(cached["html_text"], "lxml")
        pretty_html = soup.prettify()
        pretty_bytes = pretty_html.encode("utf-8")
        filename = sanitize_filename(cached["final_url"], suffix="_formatted")
        buffer = io.BytesIO(pretty_bytes)
        buffer.name = filename

        await query.message.reply_document(
            document=InputFile(buffer, filename=filename),
            caption=(
                f"✨ <b>Formatted (Beautified) HTML</b>\n"
                f"• <b>ফাইল সাইজ:</b> <code>{format_bytes(len(pretty_bytes))}</code>\n"
                f"• <b>লাইন:</b> <code>{pretty_html.count(chr(10)) + 1:,}</code>"
            ),
            parse_mode=ParseMode.HTML,
        )

    elif action == "info":
        s = cached["summary"]
        info_text = (
            f"<b>📊 টেকনিক্যাল পেজ সামারি</b>\n\n"
            f"• <b>Final URL:</b> {html.escape(cached['final_url'])}\n"
            f"• <b>Title:</b> {html.escape(s['title'])}\n"
            f"• <b>Description:</b> {html.escape(s['description'])}\n"
            f"• <b>Content-Type:</b> <code>{html.escape(cached['content_type'])}</code>\n"
            f"• <b>Encoding:</b> <code>{html.escape(cached['encoding'])}</code>\n"
            f"• <b>Server:</b> <code>{html.escape(cached['server'])}</code>\n"
            f"• <b>Scripts:</b> <code>{s['scripts']}</code> · "
            f"<b>Stylesheets:</b> <code>{s['stylesheets']}</code>\n"
            f"• <b>Images:</b> <code>{s['images']}</code> · "
            f"<b>Links:</b> <code>{s['links']}</code>"
        )
        await query.message.reply_text(
            info_text,
            parse_mode=ParseMode.HTML,
            disable_web_page_preview=True,
        )


# ---------------------------------------------------------------------------
# Keep-Alive Web Server (For Render / Koyeb / Railway Web Services)
# ---------------------------------------------------------------------------
async def health_handler(_request: web.Request) -> web.Response:
    return web.json_response(
        {
            "status": "ok",
            "bot": "SourceGrabberBot",
            "total_requests": BOT_STATS["total_requests"],
            "successful_fetches": BOT_STATS["successful_fetches"],
        }
    )


async def start_keepalive_server() -> web.AppRunner:
    app = web.Application()
    app.router.add_get("/", health_handler)
    app.router.add_get("/health", health_handler)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "0.0.0.0", PORT)
    await site.start()
    logger.info("Keep-alive HTTP server listening on 0.0.0.0:%s", PORT)
    return runner


# ---------------------------------------------------------------------------
# Application Entry Point
# ---------------------------------------------------------------------------
async def main() -> None:
    if not BOT_TOKEN:
        raise RuntimeError(
            "BOT_TOKEN is missing! Add BOT_TOKEN=your_token inside .env or environment variables."
        )

    application = Application.builder().token(BOT_TOKEN).build()
    application.add_handler(CommandHandler("start", start_command))
    application.add_handler(CommandHandler("help", help_command))
    application.add_handler(CommandHandler("stats", stats_command))
    application.add_handler(CommandHandler("html", html_command))
    application.add_handler(CallbackQueryHandler(callback_handler))
    application.add_handler(
        MessageHandler(filters.TEXT & ~filters.COMMAND, text_message_handler)
    )

    runner = None
    if ENABLE_KEEPALIVE_SERVER:
        runner = await start_keepalive_server()

    logger.info("Starting SourceGrabber Telegram Bot (polling mode)...")
    await application.initialize()
    await application.start()
    await application.updater.start_polling(allowed_updates=Update.ALL_TYPES)

    try:
        while True:
            await asyncio.sleep(3600)
    finally:
        logger.info("Shutting down bot...")
        await application.updater.stop()
        await application.stop()
        await application.shutdown()
        if runner:
            await runner.cleanup()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        logger.info("Bot stopped by user.")

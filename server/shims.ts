import fs from 'node:fs';
import path from 'node:path';

const REQUESTS_SHIM = `import json as _json
import urllib.error
import urllib.parse
import urllib.request


class RequestException(Exception):
    pass


class HTTPError(RequestException):
    pass


class _Headers(dict):
    def get(self, key, default=None):
        low = key.lower()
        for k, v in self.items():
            if k.lower() == low:
                return v
        return default


class Response:
    def __init__(self, status_code, content, headers=None, url=""):
        self.status_code = status_code
        self.content = content
        self.headers = _Headers(headers or {})
        self.url = url

    @property
    def ok(self):
        return 200 <= self.status_code < 400

    @property
    def text(self):
        return self.content.decode("utf-8", errors="replace")

    def json(self):
        return _json.loads(self.text)

    def raise_for_status(self):
        if not self.ok:
            raise HTTPError(f"HTTP {self.status_code}: {self.text[:250]}")


class _Exceptions:
    RequestException = RequestException
    HTTPError = HTTPError


exceptions = _Exceptions()


def request(method, url, params=None, data=None, json=None, headers=None, timeout=30, **kwargs):
    req_headers = {"User-Agent": "TeleGlass-Python/1.0"}
    if headers:
        req_headers.update(headers)

    if params:
        query = urllib.parse.urlencode(params)
        sep = "&" if "?" in url else "?"
        url = f"{url}{sep}{query}"

    body = None
    if json is not None:
        body = _json.dumps(json).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/json")
    elif data is not None:
        if isinstance(data, dict):
            body = urllib.parse.urlencode(data).encode("utf-8")
            req_headers.setdefault("Content-Type", "application/x-www-form-urlencoded")
        elif isinstance(data, str):
            body = data.encode("utf-8")
        else:
            body = data

    req = urllib.request.Request(url, data=body, headers=req_headers, method=method.upper())
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return Response(resp.status, resp.read(), dict(resp.headers), resp.geturl())
    except urllib.error.HTTPError as e:
        return Response(e.code, e.read(), dict(e.headers), url)


def get(url, params=None, headers=None, timeout=30, **kwargs):
    return request("GET", url, params=params, headers=headers, timeout=timeout, **kwargs)


def post(url, data=None, json=None, headers=None, timeout=30, **kwargs):
    return request("POST", url, data=data, json=json, headers=headers, timeout=timeout, **kwargs)


def put(url, data=None, json=None, headers=None, timeout=30, **kwargs):
    return request("PUT", url, data=data, json=json, headers=headers, timeout=timeout, **kwargs)


def patch(url, data=None, json=None, headers=None, timeout=30, **kwargs):
    return request("PATCH", url, data=data, json=json, headers=headers, timeout=timeout, **kwargs)


def delete(url, headers=None, timeout=30, **kwargs):
    return request("DELETE", url, headers=headers, timeout=timeout, **kwargs)


def head(url, headers=None, timeout=30, **kwargs):
    return request("HEAD", url, headers=headers, timeout=timeout, **kwargs)


class Session:
    def __init__(self):
        self.headers = {}

    def get(self, url, **kwargs):
        merged = {**self.headers, **(kwargs.pop("headers", None) or {})}
        return get(url, headers=merged, **kwargs)

    def post(self, url, **kwargs):
        merged = {**self.headers, **(kwargs.pop("headers", None) or {})}
        return post(url, headers=merged, **kwargs)

    def put(self, url, **kwargs):
        merged = {**self.headers, **(kwargs.pop("headers", None) or {})}
        return put(url, headers=merged, **kwargs)

    def delete(self, url, **kwargs):
        merged = {**self.headers, **(kwargs.pop("headers", None) or {})}
        return delete(url, headers=merged, **kwargs)

    def close(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()
`;

const HTTPX_SHIM = `import asyncio
import gzip
import json as _json
import socket
import urllib.error
import urllib.parse
import urllib.request
import zlib


class HTTPError(Exception):
    pass


class RequestError(HTTPError):
    pass


class TimeoutException(HTTPError):
    pass


class HTTPStatusError(HTTPError):
    def __init__(self, message, request=None, response=None):
        super().__init__(message)
        self.request = request
        self.response = response


class Timeout:
    def __init__(self, timeout=25.0, connect=None, read=None, write=None, pool=None):
        self.timeout = timeout if timeout is not None else 25.0
        self.connect = connect
        self.read = read


class URL:
    def __init__(self, url_str):
        self._raw = str(url_str)
        self._parsed = urllib.parse.urlparse(self._raw)

    @property
    def host(self):
        return self._parsed.hostname

    @property
    def scheme(self):
        return self._parsed.scheme

    @property
    def path(self):
        return self._parsed.path

    def __str__(self):
        return self._raw


class _Headers(dict):
    def get(self, key, default=None):
        low = key.lower()
        for k, v in self.items():
            if k.lower() == low:
                return v
        return default


def _maybe_decompress(raw_bytes, headers):
    enc = (headers.get("content-encoding") or "").lower()
    if "gzip" in enc:
        try:
            return gzip.decompress(raw_bytes)
        except Exception:
            return raw_bytes
    if "deflate" in enc:
        try:
            return zlib.decompress(raw_bytes)
        except Exception:
            return raw_bytes
    return raw_bytes


class Response:
    def __init__(self, status_code, content, headers=None, url=""):
        self.status_code = status_code
        self.headers = _Headers(headers or {})
        self.content = _maybe_decompress(content, self.headers)
        self.url = URL(url)
        self.encoding = self._detect_encoding()

    def _detect_encoding(self):
        ct = self.headers.get("content-type", "")
        if "charset=" in ct.lower():
            part = ct.lower().split("charset=", 1)[1].split(";")[0].strip().strip('"').strip("'")
            if part:
                return part
        return "utf-8"

    @property
    def is_success(self):
        return 200 <= self.status_code < 400

    @property
    def text(self):
        return self.content.decode(self.encoding or "utf-8", errors="replace")

    def json(self):
        return _json.loads(self.text)

    def raise_for_status(self):
        if self.status_code >= 400:
            raise HTTPStatusError(f"HTTP {self.status_code}", response=self)

    async def aiter_bytes(self, chunk_size=65536):
        data = self.content
        for i in range(0, len(data), chunk_size):
            yield data[i:i + chunk_size]

    async def aread(self):
        return self.content


class _StreamContext:
    def __init__(self, client, method, url, **kwargs):
        self.client = client
        self.method = method
        self.url = url
        self.kwargs = kwargs

    async def __aenter__(self):
        return await self.client.request(self.method, self.url, **self.kwargs)

    async def __aexit__(self, *args):
        return False


def _sync_request(method, url, headers=None, params=None, data=None, json=None, timeout=25.0):
    req_headers = {"User-Agent": "TeleGlass-HTTPX/1.0", "Accept-Encoding": "gzip, deflate"}
    if headers:
        for k, v in headers.items():
            if k.lower() == "accept-encoding" and "br" in str(v):
                req_headers[k] = "gzip, deflate"
            else:
                req_headers[k] = v

    if params:
        q = urllib.parse.urlencode(params)
        url = f"{url}{'&' if '?' in url else '?'}{q}"

    body = None
    if json is not None:
        body = _json.dumps(json).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/json")
    elif data is not None:
        if isinstance(data, dict):
            body = urllib.parse.urlencode(data).encode("utf-8")
            req_headers.setdefault("Content-Type", "application/x-www-form-urlencoded")
        elif isinstance(data, str):
            body = data.encode("utf-8")
        else:
            body = data

    t_val = timeout.timeout if isinstance(timeout, Timeout) else float(timeout or 25.0)
    req = urllib.request.Request(url, data=body, headers=req_headers, method=method.upper())
    try:
        with urllib.request.urlopen(req, timeout=t_val) as resp:
            return Response(resp.status, resp.read(), dict(resp.headers), resp.geturl())
    except urllib.error.HTTPError as e:
        return Response(e.code, e.read(), dict(e.headers), e.geturl() or url)
    except (TimeoutError, socket.timeout) as e:
        raise TimeoutException(str(e))
    except urllib.error.URLError as e:
        if isinstance(e.reason, (TimeoutError, socket.timeout)):
            raise TimeoutException(str(e.reason))
        raise RequestError(str(e.reason))
    except Exception as e:
        raise RequestError(str(e))


class AsyncClient:
    def __init__(self, headers=None, timeout=25.0, follow_redirects=True, max_redirects=8, http2=False, **kwargs):
        self.headers = dict(headers or {})
        self.timeout = timeout

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def request(self, method, url, **kwargs):
        merged_headers = {**self.headers, **(kwargs.pop("headers", None) or {})}
        t_val = kwargs.pop("timeout", self.timeout)
        return await asyncio.to_thread(_sync_request, method, url, merged_headers, kwargs.get("params"), kwargs.get("data"), kwargs.get("json"), t_val)

    def stream(self, method, url, **kwargs):
        return _StreamContext(self, method, url, **kwargs)

    async def get(self, url, **kwargs):
        return await self.request("GET", url, **kwargs)

    async def post(self, url, **kwargs):
        return await self.request("POST", url, **kwargs)


class Client:
    def __init__(self, headers=None, timeout=25.0, **kwargs):
        self.headers = dict(headers or {})
        self.timeout = timeout

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def get(self, url, **kwargs):
        merged = {**self.headers, **(kwargs.pop("headers", None) or {})}
        return _sync_request("GET", url, headers=merged, timeout=kwargs.pop("timeout", self.timeout), **kwargs)

    def post(self, url, **kwargs):
        merged = {**self.headers, **(kwargs.pop("headers", None) or {})}
        return _sync_request("POST", url, headers=merged, timeout=kwargs.pop("timeout", self.timeout), **kwargs)
`;

const AIOHTTP_SHIM = `import asyncio
import json as _json


class _Request:
    def __init__(self, method="GET", path="/"):
        self.method = method
        self.path = path


class _Response:
    def __init__(self, text="", status=200, content_type="text/plain"):
        self.text = text
        self.status = status
        self.content_type = content_type


class _Router:
    def __init__(self):
        self.routes = {}

    def add_get(self, path, handler):
        self.routes[("GET", path)] = handler

    def add_post(self, path, handler):
        self.routes[("POST", path)] = handler


class _Application:
    def __init__(self):
        self.router = _Router()


class _AppRunner:
    def __init__(self, app):
        self.app = app
        self.servers = []

    async def setup(self):
        pass

    async def cleanup(self):
        for srv in self.servers:
            srv.close()
            await srv.wait_closed()


class _TCPSite:
    def __init__(self, runner, host="0.0.0.0", port=8080):
        self.runner = runner
        self.host = host
        self.port = port

    async def _handle_client(self, reader, writer):
        try:
            line = await asyncio.wait_for(reader.readline(), timeout=5)
            parts = line.decode("utf-8", errors="replace").split()
            method = parts[0] if len(parts) > 0 else "GET"
            path = parts[1].split("?")[0] if len(parts) > 1 else "/"
            handler = self.runner.app.router.routes.get((method, path))
            if handler:
                resp = await handler(_Request(method, path))
                body = resp.text.encode("utf-8")
                ct = resp.content_type
                status = resp.status
            else:
                body = b"Not Found"
                ct = "text/plain"
                status = 404
            header = (
                f"HTTP/1.1 {status} OK\\r\\n"
                f"Content-Type: {ct}; charset=utf-8\\r\\n"
                f"Content-Length: {len(body)}\\r\\n"
                "Connection: close\\r\\n\\r\\n"
            ).encode("utf-8")
            writer.write(header + body)
            await writer.drain()
        except Exception:
            pass
        finally:
            try:
                writer.close()
            except Exception:
                pass

    async def start(self):
        try:
            srv = await asyncio.start_server(self._handle_client, self.host, self.port)
        except OSError:
            srv = await asyncio.start_server(self._handle_client, self.host, 0)
        self.runner.servers.append(srv)


class _WebNamespace:
    Request = _Request
    Response = _Response
    Application = _Application
    AppRunner = _AppRunner
    TCPSite = _TCPSite

    @staticmethod
    def json_response(data, status=200):
        return _Response(_json.dumps(data), status=status, content_type="application/json")


web = _WebNamespace()
`;

const BS4_SHIM = `from html.parser import HTMLParser
import re


class _Tag:
    def __init__(self, name, attrs=None, parent=None):
        self.name = (name or "").lower()
        self.attrs = dict(attrs or {})
        self.parent = parent
        self.children = []
        self._text_parts = []

    @property
    def string(self):
        if not self.children and self._text_parts:
            return "".join(self._text_parts)
        texts = [c if isinstance(c, str) else c.get_text() for c in self.children]
        joined = "".join(texts).strip()
        return joined or None

    def get(self, key, default=None):
        return self.attrs.get(key, default)

    def get_text(self, separator="", strip=False):
        out = []
        for c in self.children:
            if isinstance(c, str):
                out.append(c)
            else:
                out.append(c.get_text(separator=separator, strip=False))
        res = separator.join(out)
        return res.strip() if strip else res

    def _matches(self, name=None, attrs=None, **kwargs):
        if name is not None:
            if isinstance(name, (list, tuple, set)):
                if self.name not in [str(n).lower() for n in name]:
                    return False
            elif self.name != str(name).lower():
                return False

        checks = {}
        if attrs:
            checks.update(attrs)
        checks.update(kwargs)

        for k, expected in checks.items():
            attr_name = "class" if k == "class_" else k
            actual = self.attrs.get(attr_name)
            if callable(expected):
                if not expected(actual):
                    return False
            elif hasattr(expected, "search"):
                if actual is None or not expected.search(str(actual)):
                    return False
            else:
                if actual != expected:
                    return False
        return True

    def find_all(self, name=None, attrs=None, **kwargs):
        results = []
        for c in self.children:
            if isinstance(c, _Tag):
                if c._matches(name=name, attrs=attrs, **kwargs):
                    results.append(c)
                results.extend(c.find_all(name=name, attrs=attrs, **kwargs))
        return results

    def find(self, name=None, attrs=None, **kwargs):
        found = self.find_all(name=name, attrs=attrs, **kwargs)
        return found[0] if found else None

    @property
    def title(self):
        return self.find("title")

    def _render_pretty(self, indent=0):
        pad = "  " * indent
        if self.name == "[document]":
            return "\\n".join(
                c._render_pretty(0) if isinstance(c, _Tag) else c.strip()
                for c in self.children
                if (isinstance(c, _Tag) or c.strip())
            )
        attr_str = "".join(f' {k}="{v}"' if v is not None else f" {k}" for k, v in self.attrs.items())
        void_tags = {"meta", "link", "img", "br", "hr", "input", "source", "area", "base", "col", "embed", "param", "track", "wbr"}
        if self.name in void_tags:
            return f"{pad}<{self.name}{attr_str}/>"
        if not self.children:
            return f"{pad}<{self.name}{attr_str}></{self.name}>"
        lines = [f"{pad}<{self.name}{attr_str}>"]
        for c in self.children:
            if isinstance(c, _Tag):
                lines.append(c._render_pretty(indent + 1))
            elif c.strip():
                lines.append(("  " * (indent + 1)) + c.strip())
        lines.append(f"{pad}</{self.name}>")
        return "\\n".join(lines)

    def prettify(self):
        return self._render_pretty(0)


class _TreeBuilder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = _Tag("[document]")
        self.stack = [self.root]
        self.void_tags = {"meta", "link", "img", "br", "hr", "input", "source", "area", "base", "col", "embed", "param", "track", "wbr"}

    def handle_starttag(self, tag, attrs):
        node = _Tag(tag, dict(attrs), parent=self.stack[-1])
        self.stack[-1].children.append(node)
        if tag.lower() not in self.void_tags:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        node = _Tag(tag, dict(attrs), parent=self.stack[-1])
        self.stack[-1].children.append(node)

    def handle_endtag(self, tag):
        low = tag.lower()
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].name == low:
                del self.stack[i:]
                break

    def handle_data(self, data):
        if data:
            self.stack[-1].children.append(data)
            self.stack[-1]._text_parts.append(data)


class BeautifulSoup(_Tag):
    def __init__(self, markup, features="html.parser", **kwargs):
        builder = _TreeBuilder()
        try:
            builder.feed(markup or "")
            builder.close()
        except Exception:
            pass
        super().__init__("[document]")
        self.children = builder.root.children
`;

const DOTENV_SHIM = `import os


def dotenv_values(dotenv_path=".env"):
    vals = {}
    if not os.path.exists(dotenv_path):
        return vals
    with open(dotenv_path, "r", encoding="utf-8") as f:
        for raw in f:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            vals[key.strip()] = val.strip().strip('"').strip("'")
    return vals


def load_dotenv(dotenv_path=".env", override=False):
    vals = dotenv_values(dotenv_path)
    loaded = False
    for key, val in vals.items():
        if override or key not in os.environ:
            os.environ[key] = val
            loaded = True
    return loaded
`;

const TELEBOT_TYPES_SHIM = `import json


class User:
    def __init__(self, data=None):
        data = data or {}
        self.id = data.get("id")
        self.is_bot = data.get("is_bot", False)
        self.first_name = data.get("first_name", "")
        self.last_name = data.get("last_name", "")
        self.username = data.get("username", "")


class Chat:
    def __init__(self, data=None):
        data = data or {}
        self.id = data.get("id")
        self.type = data.get("type", "private")
        self.title = data.get("title", "")
        self.username = data.get("username", "")
        self.first_name = data.get("first_name", "")


class Document:
    def __init__(self, data=None):
        data = data or {}
        self.file_id = data.get("file_id")
        self.file_name = data.get("file_name", "")
        self.mime_type = data.get("mime_type", "")
        self.file_size = data.get("file_size", 0)


class PhotoSize:
    def __init__(self, data=None):
        data = data or {}
        self.file_id = data.get("file_id")
        self.width = data.get("width", 0)
        self.height = data.get("height", 0)
        self.file_size = data.get("file_size", 0)


class Message:
    def __init__(self, data=None):
        self._raw = data or {}
        self.message_id = self._raw.get("message_id")
        self.date = self._raw.get("date")
        self.text = self._raw.get("text")
        self.caption = self._raw.get("caption")
        self.chat = Chat(self._raw.get("chat"))
        self.from_user = User(self._raw.get("from"))
        self.document = Document(self._raw["document"]) if self._raw.get("document") else None
        self.photo = [PhotoSize(p) for p in self._raw.get("photo", [])] if self._raw.get("photo") else None
        self.reply_to_message = (
            Message(self._raw["reply_to_message"]) if self._raw.get("reply_to_message") else None
        )
        if self.text is not None:
            self.content_type = "text"
        elif self.document is not None:
            self.content_type = "document"
        elif self.photo is not None:
            self.content_type = "photo"
        else:
            self.content_type = "unknown"


class CallbackQuery:
    def __init__(self, data=None):
        self._raw = data or {}
        self.id = self._raw.get("id")
        self.data = self._raw.get("data")
        self.from_user = User(self._raw.get("from"))
        self.message = Message(self._raw.get("message")) if self._raw.get("message") else None


class BotCommand:
    def __init__(self, command, description):
        self.command = command
        self.description = description

    def to_dict(self):
        return {"command": self.command, "description": self.description}


class InlineKeyboardButton:
    def __init__(self, text, url=None, callback_data=None, web_app=None):
        self.text = text
        self.url = url
        self.callback_data = callback_data
        self.web_app = web_app

    def to_dict(self):
        d = {"text": self.text}
        if self.url is not None:
            d["url"] = self.url
        if self.callback_data is not None:
            d["callback_data"] = self.callback_data
        return d


class InlineKeyboardMarkup:
    def __init__(self, row_width=3):
        self.row_width = row_width
        self.keyboard = []

    def add(self, *buttons, row_width=None):
        rw = row_width or self.row_width
        row = []
        for btn in buttons:
            row.append(btn.to_dict() if hasattr(btn, "to_dict") else btn)
            if len(row) >= rw:
                self.keyboard.append(row)
                row = []
        if row:
            self.keyboard.append(row)

    def row(self, *buttons):
        self.keyboard.append([b.to_dict() if hasattr(b, "to_dict") else b for b in buttons])

    def to_json(self):
        return json.dumps({"inline_keyboard": self.keyboard})


class KeyboardButton:
    def __init__(self, text, request_contact=False, request_location=False):
        self.text = text
        self.request_contact = request_contact
        self.request_location = request_location

    def to_dict(self):
        d = {"text": self.text}
        if self.request_contact:
            d["request_contact"] = True
        if self.request_location:
            d["request_location"] = True
        return d


class ReplyKeyboardMarkup:
    def __init__(self, resize_keyboard=True, one_time_keyboard=False, row_width=3):
        self.resize_keyboard = resize_keyboard
        self.one_time_keyboard = one_time_keyboard
        self.row_width = row_width
        self.keyboard = []

    def add(self, *buttons, row_width=None):
        rw = row_width or self.row_width
        row = []
        for btn in buttons:
            if isinstance(btn, str):
                row.append({"text": btn})
            elif hasattr(btn, "to_dict"):
                row.append(btn.to_dict())
            else:
                row.append(btn)
            if len(row) >= rw:
                self.keyboard.append(row)
                row = []
        if row:
            self.keyboard.append(row)

    def row(self, *buttons):
        self.add(*buttons, row_width=max(1, len(buttons)))

    def to_json(self):
        return json.dumps({
            "keyboard": self.keyboard,
            "resize_keyboard": self.resize_keyboard,
            "one_time_keyboard": self.one_time_keyboard,
        })


class ReplyKeyboardRemove:
    def __init__(self, selective=False):
        self.selective = selective

    def to_json(self):
        return json.dumps({"remove_keyboard": True, "selective": self.selective})
`;

const TELEBOT_INIT_SHIM = `import json
import re
import sys
import time
import urllib.error
import urllib.request
from . import types


class _ApiHelper:
    ApiException = RuntimeError


apihelper = _ApiHelper()


class TeleBot:
    def __init__(self, token, parse_mode=None, threaded=False, **kwargs):
        if not token:
            raise ValueError("Telegram bot token is required")
        self.token = token.strip()
        self.parse_mode = parse_mode
        self.api_base = f"https://api.telegram.org/bot{self.token}"
        self.message_handlers = []
        self.callback_handlers = []
        self.next_step_handlers = {}
        self._running = False
        self._offset = 0

    def _call(self, method, payload=None, timeout=35):
        url = f"{self.api_base}/{method}"
        data = json.dumps(payload or {}).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                parsed = json.loads(resp.read().decode("utf-8"))
                if not parsed.get("ok"):
                    raise RuntimeError(f"Telegram API error: {parsed}")
                return parsed.get("result")
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Telegram HTTP {e.code}: {body}")

    def get_me(self):
        return types.User(self._call("getMe"))

    def set_my_commands(self, commands):
        serialized = [c.to_dict() if hasattr(c, "to_dict") else c for c in commands]
        return self._call("setMyCommands", {"commands": serialized})

    def send_message(self, chat_id, text, parse_mode=None, reply_markup=None, reply_to_message_id=None, disable_web_page_preview=None, **kwargs):
        payload = {"chat_id": chat_id, "text": str(text)}
        mode = parse_mode or self.parse_mode
        if mode:
            payload["parse_mode"] = mode
        if reply_to_message_id:
            payload["reply_to_message_id"] = reply_to_message_id
        if disable_web_page_preview is not None:
            payload["disable_web_page_preview"] = disable_web_page_preview
        if reply_markup is not None:
            payload["reply_markup"] = (
                reply_markup.to_json() if hasattr(reply_markup, "to_json") else reply_markup
            )
        return types.Message(self._call("sendMessage", payload))

    def reply_to(self, message, text, **kwargs):
        return self.send_message(
            message.chat.id,
            text,
            reply_to_message_id=message.message_id,
            **kwargs,
        )

    def send_photo(self, chat_id, photo, caption=None, parse_mode=None, reply_markup=None, **kwargs):
        if isinstance(photo, str):
            payload = {"chat_id": chat_id, "photo": photo}
            if caption is not None:
                payload["caption"] = str(caption)
            mode = parse_mode or self.parse_mode
            if mode:
                payload["parse_mode"] = mode
            if reply_markup is not None:
                payload["reply_markup"] = (
                    reply_markup.to_json() if hasattr(reply_markup, "to_json") else reply_markup
                )
            return types.Message(self._call("sendPhoto", payload))
        raise RuntimeError("send_photo file upload requires URL or file_id in shim")

    def delete_message(self, chat_id, message_id):
        return self._call("deleteMessage", {"chat_id": chat_id, "message_id": message_id})

    def forward_message(self, chat_id, from_chat_id, message_id):
        return types.Message(self._call("forwardMessage", {
            "chat_id": chat_id,
            "from_chat_id": from_chat_id,
            "message_id": message_id,
        }))

    def send_chat_action(self, chat_id, action="typing"):
        return self._call("sendChatAction", {"chat_id": chat_id, "action": action})

    def get_chat(self, chat_id):
        return types.Chat(self._call("getChat", {"chat_id": chat_id}))

    def edit_message_text(self, text, chat_id=None, message_id=None, parse_mode=None, reply_markup=None, **kwargs):
        payload = {"text": str(text)}
        if chat_id is not None:
            payload["chat_id"] = chat_id
        if message_id is not None:
            payload["message_id"] = message_id
        mode = parse_mode or self.parse_mode
        if mode:
            payload["parse_mode"] = mode
        if reply_markup is not None:
            payload["reply_markup"] = (
                reply_markup.to_json() if hasattr(reply_markup, "to_json") else reply_markup
            )
        return self._call("editMessageText", payload)

    def answer_callback_query(self, callback_query_id, text=None, show_alert=False, **kwargs):
        payload = {"callback_query_id": callback_query_id, "show_alert": show_alert}
        if text is not None:
            payload["text"] = text
        return self._call("answerCallbackQuery", payload)

    def register_next_step_handler(self, message, callback, *args, **kwargs):
        self.next_step_handlers[message.chat.id] = (callback, args, kwargs)

    def clear_step_handler_by_chat_id(self, chat_id):
        self.next_step_handlers.pop(chat_id, None)

    def message_handler(self, commands=None, regexp=None, func=None, content_types=None, **kwargs):
        def decorator(handler_fn):
            self.message_handlers.append({
                "commands": [c.lower() for c in commands] if commands else None,
                "regexp": re.compile(regexp) if regexp else None,
                "func": func,
                "content_types": content_types or ["text"],
                "fn": handler_fn,
            })
            return handler_fn
        return decorator

    def callback_query_handler(self, func=None, **kwargs):
        def decorator(handler_fn):
            self.callback_handlers.append({"func": func, "fn": handler_fn})
            return handler_fn
        return decorator

    def _dispatch_message(self, msg):
        if msg.chat.id in self.next_step_handlers:
            cb, args, kwargs = self.next_step_handlers.pop(msg.chat.id)
            cb(msg, *args, **kwargs)
            return

        text = msg.text or ""
        cmd = None
        if text.startswith("/"):
            cmd = text[1:].split()[0].split("@")[0].lower()
        for h in self.message_handlers:
            if h["content_types"] and msg.content_type not in h["content_types"]:
                continue
            if h["commands"] is not None and cmd not in h["commands"]:
                continue
            if h["regexp"] is not None and not h["regexp"].search(text):
                continue
            if h["func"] is not None and not h["func"](msg):
                continue
            h["fn"](msg)
            return

    def _dispatch_callback(self, cb):
        for h in self.callback_handlers:
            if h["func"] is not None and not h["func"](cb):
                continue
            h["fn"](cb)
            return

    def polling(self, none_stop=True, non_stop=True, interval=0, timeout=20, long_polling_timeout=20, skip_pending=False, **kwargs):
        self._running = True
        keep_running = none_stop and non_stop
        me = self.get_me()
        print(f"[telebot] Connected as @{me.username} ({me.first_name})", flush=True)
        if skip_pending:
            try:
                old = self._call("getUpdates", {"offset": -1, "timeout": 0}, timeout=10)
                if old:
                    self._offset = old[-1]["update_id"] + 1
            except Exception:
                pass
        while self._running:
            try:
                updates = self._call(
                    "getUpdates",
                    {"offset": self._offset, "timeout": timeout},
                    timeout=timeout + 10,
                )
                for upd in updates or []:
                    self._offset = max(self._offset, upd["update_id"] + 1)
                    if "message" in upd:
                        self._dispatch_message(types.Message(upd["message"]))
                    elif "callback_query" in upd:
                        self._dispatch_callback(types.CallbackQuery(upd["callback_query"]))
            except Exception as exc:
                print(f"[telebot] Polling error: {exc}", file=sys.stderr, flush=True)
                if not keep_running:
                    raise
                time.sleep(3)
            if interval:
                time.sleep(interval)

    def infinity_polling(self, timeout=20, long_polling_timeout=20, skip_pending=False, **kwargs):
        return self.polling(
            none_stop=True,
            non_stop=True,
            timeout=timeout,
            long_polling_timeout=long_polling_timeout,
            skip_pending=skip_pending,
            **kwargs,
        )

    def stop_polling(self):
        self._running = False
`;

const TELEGRAM_INIT_SHIM = `import asyncio
import json
import uuid
import urllib.error
import urllib.request


class User:
    def __init__(self, data=None):
        data = data or {}
        self.id = data.get("id")
        self.is_bot = data.get("is_bot", False)
        self.first_name = data.get("first_name", "")
        self.last_name = data.get("last_name", "")
        self.username = data.get("username", "")
        self.full_name = f"{self.first_name} {self.last_name}".strip()


class Chat:
    def __init__(self, data=None):
        data = data or {}
        self.id = data.get("id")
        self.type = data.get("type", "private")
        self.title = data.get("title", "")
        self.username = data.get("username", "")
        self.first_name = data.get("first_name", "")


class InputFile:
    def __init__(self, obj, filename=None):
        if hasattr(obj, "read"):
            if hasattr(obj, "seek"):
                try:
                    obj.seek(0)
                except Exception:
                    pass
            self.data = obj.read()
            self.filename = filename or getattr(obj, "name", "file.bin")
        elif isinstance(obj, (bytes, bytearray)):
            self.data = bytes(obj)
            self.filename = filename or "file.bin"
        else:
            self.data = str(obj).encode("utf-8")
            self.filename = filename or "file.txt"


class InlineKeyboardButton:
    def __init__(self, text, url=None, callback_data=None):
        self.text = text
        self.url = url
        self.callback_data = callback_data

    def to_dict(self):
        d = {"text": self.text}
        if self.url is not None:
            d["url"] = self.url
        if self.callback_data is not None:
            d["callback_data"] = self.callback_data
        return d


class InlineKeyboardMarkup:
    def __init__(self, inline_keyboard):
        self.inline_keyboard = inline_keyboard

    def to_dict(self):
        return {
            "inline_keyboard": [
                [b.to_dict() if hasattr(b, "to_dict") else b for b in row]
                for row in self.inline_keyboard
            ]
        }


class KeyboardButton:
    def __init__(self, text):
        self.text = text

    def to_dict(self):
        return {"text": self.text}


class ReplyKeyboardMarkup:
    def __init__(self, keyboard, resize_keyboard=True, one_time_keyboard=False):
        self.keyboard = keyboard
        self.resize_keyboard = resize_keyboard
        self.one_time_keyboard = one_time_keyboard

    def to_dict(self):
        return {
            "keyboard": [
                [b.to_dict() if hasattr(b, "to_dict") else {"text": str(b)} for b in row]
                for row in self.keyboard
            ],
            "resize_keyboard": self.resize_keyboard,
            "one_time_keyboard": self.one_time_keyboard,
        }


class Message:
    def __init__(self, data=None, bot=None):
        self._raw = data or {}
        self._bot = bot
        self.message_id = self._raw.get("message_id")
        self.text = self._raw.get("text")
        self.caption = self._raw.get("caption")
        self.chat = Chat(self._raw.get("chat"))
        self.chat_id = self.chat.id
        self.from_user = User(self._raw.get("from"))

    async def reply_text(self, text, parse_mode=None, reply_markup=None, disable_web_page_preview=None, **kwargs):
        return await self._bot.send_message(
            chat_id=self.chat.id,
            text=text,
            parse_mode=parse_mode,
            reply_markup=reply_markup,
            reply_to_message_id=self.message_id,
            disable_web_page_preview=disable_web_page_preview,
        )

    async def reply_document(self, document, caption=None, parse_mode=None, reply_markup=None, **kwargs):
        return await self._bot.send_document(
            chat_id=self.chat.id,
            document=document,
            caption=caption,
            parse_mode=parse_mode,
            reply_markup=reply_markup,
            reply_to_message_id=self.message_id,
        )

    async def edit_text(self, text, parse_mode=None, reply_markup=None, disable_web_page_preview=None, **kwargs):
        payload = {
            "chat_id": self.chat.id,
            "message_id": self.message_id,
            "text": str(text),
        }
        if parse_mode:
            payload["parse_mode"] = parse_mode
        if disable_web_page_preview is not None:
            payload["disable_web_page_preview"] = disable_web_page_preview
        if reply_markup is not None:
            payload["reply_markup"] = reply_markup.to_dict() if hasattr(reply_markup, "to_dict") else reply_markup
        res = await asyncio.to_thread(self._bot._call_sync, "editMessageText", payload)
        return Message(res, bot=self._bot) if isinstance(res, dict) else self

    async def delete(self):
        return await asyncio.to_thread(
            self._bot._call_sync,
            "deleteMessage",
            {"chat_id": self.chat.id, "message_id": self.message_id},
        )


class CallbackQuery:
    def __init__(self, data=None, bot=None):
        self._raw = data or {}
        self._bot = bot
        self.id = self._raw.get("id")
        self.data = self._raw.get("data")
        self.from_user = User(self._raw.get("from"))
        self.message = Message(self._raw.get("message"), bot=bot) if self._raw.get("message") else None

    async def answer(self, text=None, show_alert=False):
        return await asyncio.to_thread(
            self._bot._call_sync,
            "answerCallbackQuery",
            {"callback_query_id": self.id, "text": text, "show_alert": show_alert},
        )

    async def edit_message_text(self, text, parse_mode=None, reply_markup=None):
        payload = {"text": str(text)}
        if self.message:
            payload["chat_id"] = self.message.chat.id
            payload["message_id"] = self.message.message_id
        if parse_mode:
            payload["parse_mode"] = parse_mode
        if reply_markup is not None:
            payload["reply_markup"] = reply_markup.to_dict() if hasattr(reply_markup, "to_dict") else reply_markup
        return await asyncio.to_thread(self._bot._call_sync, "editMessageText", payload)


class Update:
    ALL_TYPES = ["message", "callback_query"]

    def __init__(self, data=None, bot=None):
        self._raw = data or {}
        self.update_id = self._raw.get("update_id")
        self.message = Message(self._raw.get("message"), bot=bot) if self._raw.get("message") else None
        self.effective_message = self.message
        self.callback_query = (
            CallbackQuery(self._raw.get("callback_query"), bot=bot)
            if self._raw.get("callback_query")
            else None
        )
        if self.message:
            self.effective_chat = self.message.chat
            self.effective_user = self.message.from_user
        elif self.callback_query:
            self.effective_chat = self.callback_query.message.chat if self.callback_query.message else Chat()
            self.effective_user = self.callback_query.from_user
        else:
            self.effective_chat = Chat()
            self.effective_user = User()


class Bot:
    def __init__(self, token):
        self.token = token.strip()
        self.api_base = f"https://api.telegram.org/bot{self.token}"

    def _call_sync(self, method, payload=None, timeout=35):
        url = f"{self.api_base}/{method}"
        data = json.dumps(payload or {}).encode("utf-8")
        req = urllib.request.Request(
            url, data=data, headers={"Content-Type": "application/json"}, method="POST"
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                parsed = json.loads(resp.read().decode("utf-8"))
                if not parsed.get("ok"):
                    raise RuntimeError(f"Telegram API error: {parsed}")
                return parsed.get("result")
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Telegram HTTP {e.code}: {body}")

    def _upload_document_sync(self, fields, file_field, filename, file_bytes, timeout=60):
        boundary = f"----TeleGlassBoundary{uuid.uuid4().hex}"
        chunks = []
        for k, v in fields.items():
            if v is None:
                continue
            chunks.append(f"--{boundary}\\r\\n".encode("utf-8"))
            chunks.append(f'Content-Disposition: form-data; name="{k}"\\r\\n\\r\\n'.encode("utf-8"))
            chunks.append(f"{v}\\r\\n".encode("utf-8"))
        chunks.append(f"--{boundary}\\r\\n".encode("utf-8"))
        chunks.append(
            f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"\\r\\n'.encode("utf-8")
        )
        chunks.append(b"Content-Type: application/octet-stream\\r\\n\\r\\n")
        chunks.append(file_bytes)
        chunks.append(f"\\r\\n--{boundary}--\\r\\n".encode("utf-8"))
        body = b"".join(chunks)

        req = urllib.request.Request(
            f"{self.api_base}/sendDocument",
            data=body,
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            parsed = json.loads(resp.read().decode("utf-8"))
            if not parsed.get("ok"):
                raise RuntimeError(f"Telegram API error: {parsed}")
            return parsed.get("result")

    def _send_message_sync(self, chat_id, text, parse_mode=None, reply_markup=None, reply_to_message_id=None, disable_web_page_preview=None, **kwargs):
        payload = {"chat_id": chat_id, "text": str(text)}
        if parse_mode:
            payload["parse_mode"] = parse_mode
        if reply_to_message_id:
            payload["reply_to_message_id"] = reply_to_message_id
        if disable_web_page_preview is not None:
            payload["disable_web_page_preview"] = disable_web_page_preview
        if reply_markup is not None:
            payload["reply_markup"] = reply_markup.to_dict() if hasattr(reply_markup, "to_dict") else reply_markup
        return Message(self._call_sync("sendMessage", payload), bot=self)

    async def get_me(self):
        return User(await asyncio.to_thread(self._call_sync, "getMe"))

    async def send_chat_action(self, chat_id, action="typing"):
        return await asyncio.to_thread(
            self._call_sync, "sendChatAction", {"chat_id": chat_id, "action": action}
        )

    async def send_message(self, chat_id, text, parse_mode=None, reply_markup=None, reply_to_message_id=None, disable_web_page_preview=None, **kwargs):
        return await asyncio.to_thread(
            self._send_message_sync,
            chat_id,
            text,
            parse_mode,
            reply_markup,
            reply_to_message_id,
            disable_web_page_preview,
        )

    async def send_document(self, chat_id, document, caption=None, parse_mode=None, reply_markup=None, reply_to_message_id=None, **kwargs):
        if isinstance(document, str):
            payload = {"chat_id": chat_id, "document": document}
            if caption is not None:
                payload["caption"] = caption
            if parse_mode:
                payload["parse_mode"] = parse_mode
            if reply_to_message_id:
                payload["reply_to_message_id"] = reply_to_message_id
            if reply_markup is not None:
                payload["reply_markup"] = reply_markup.to_dict() if hasattr(reply_markup, "to_dict") else reply_markup
            res = await asyncio.to_thread(self._call_sync, "sendDocument", payload)
            return Message(res, bot=self)

        inp = document if isinstance(document, InputFile) else InputFile(document)
        fields = {"chat_id": chat_id}
        if caption is not None:
            fields["caption"] = caption
        if parse_mode:
            fields["parse_mode"] = parse_mode
        if reply_to_message_id:
            fields["reply_to_message_id"] = reply_to_message_id
        if reply_markup is not None:
            fields["reply_markup"] = json.dumps(
                reply_markup.to_dict() if hasattr(reply_markup, "to_dict") else reply_markup
            )
        res = await asyncio.to_thread(
            self._upload_document_sync, fields, "document", inp.filename, inp.data
        )
        return Message(res, bot=self)


class constants:
    class ParseMode:
        HTML = "HTML"
        MARKDOWN = "Markdown"
        MARKDOWN_V2 = "MarkdownV2"

    class ChatAction:
        TYPING = "typing"
        UPLOAD_DOCUMENT = "upload_document"
        UPLOAD_PHOTO = "upload_photo"
`;

const TELEGRAM_EXT_SHIM = `import asyncio
import inspect
import sys
from . import Bot, Update


class _ContextTypes:
    DEFAULT_TYPE = object


ContextTypes = _ContextTypes


class CallbackContext:
    def __init__(self, bot, args=None):
        self.bot = bot
        self.args = args or []
        self.user_data = {}
        self.chat_data = {}
        self.bot_data = {}


class _Filter:
    def __init__(self, fn):
        self.fn = fn

    def __call__(self, msg):
        return self.fn(msg)

    def __and__(self, other):
        return _Filter(lambda m: self.fn(m) and other.fn(m))

    def __or__(self, other):
        return _Filter(lambda m: self.fn(m) or other.fn(m))

    def __invert__(self):
        return _Filter(lambda m: not self.fn(m))


class _FiltersNamespace:
    TEXT = _Filter(lambda m: bool(m and m.text is not None))
    COMMAND = _Filter(lambda m: bool(m and m.text and m.text.startswith("/")))
    ALL = _Filter(lambda m: True)

    @staticmethod
    def Regex(pattern):
        import re
        rx = re.compile(pattern)
        return _Filter(lambda m: bool(m and m.text and rx.search(m.text)))


filters = _FiltersNamespace()
Filters = filters


class CommandHandler:
    def __init__(self, command, callback):
        self.commands = [command.lower()] if isinstance(command, str) else [c.lower() for c in command]
        self.callback = callback

    def matches(self, update):
        msg = update.message
        if not msg or not msg.text or not msg.text.startswith("/"):
            return False, []
        parts = msg.text.split()
        cmd = parts[0][1:].split("@")[0].lower()
        if cmd in self.commands:
            return True, parts[1:]
        return False, []


class MessageHandler:
    def __init__(self, filter_obj, callback):
        self.filter_obj = filter_obj
        self.callback = callback

    def matches(self, update):
        msg = update.message
        if not msg:
            return False, []
        if self.filter_obj is None:
            return True, []
        return bool(self.filter_obj(msg)), []


class CallbackQueryHandler:
    def __init__(self, callback, pattern=None):
        self.callback = callback
        self.pattern = pattern

    def matches(self, update):
        cb = update.callback_query
        if not cb:
            return False, []
        if self.pattern:
            import re
            return bool(re.search(self.pattern, cb.data or "")), []
        return True, []


class _Updater:
    def __init__(self, app):
        self.app = app
        self._task = None
        self.running = False

    async def start_polling(self, poll_interval=0.0, allowed_updates=None, **kwargs):
        self.running = True
        self.app._running = True
        self._task = asyncio.create_task(self.app._poll_loop(poll_interval=poll_interval))

    async def stop(self):
        self.running = False
        self.app._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass


class _ApplicationBuilder:
    def __init__(self):
        self._token = None

    def token(self, token):
        self._token = token
        return self

    def build(self):
        return Application(self._token)


class Application:
    def __init__(self, token):
        self.bot = Bot(token)
        self.handlers = []
        self._running = False
        self._offset = 0
        self.updater = _Updater(self)

    @classmethod
    def builder(cls):
        return _ApplicationBuilder()

    def add_handler(self, handler, group=0):
        self.handlers.append(handler)

    async def initialize(self):
        pass

    async def start(self):
        self._running = True

    async def stop(self):
        self._running = False

    async def shutdown(self):
        self._running = False

    async def _invoke(self, handler, update, args):
        ctx = CallbackContext(self.bot, args=args)
        res = handler.callback(update, ctx)
        if inspect.isawaitable(res):
            await res

    async def _poll_loop(self, poll_interval=0.0):
        me = await self.bot.get_me()
        print(f"[python-telegram-bot] Connected as @{me.username} ({me.first_name})", flush=True)
        self._running = True
        while self._running:
            try:
                updates = await asyncio.to_thread(
                    self.bot._call_sync,
                    "getUpdates",
                    {"offset": self._offset, "timeout": 20},
                    30,
                )
                for raw in updates or []:
                    self._offset = max(self._offset, raw["update_id"] + 1)
                    upd = Update(raw, bot=self.bot)
                    for h in self.handlers:
                        matched, args = h.matches(upd)
                        if matched:
                            asyncio.create_task(self._invoke(h, upd, args))
                            break
            except asyncio.CancelledError:
                break
            except Exception as exc:
                print(f"[python-telegram-bot] Polling error: {exc}", file=sys.stderr, flush=True)
                await asyncio.sleep(3)
            if poll_interval:
                await asyncio.sleep(poll_interval)

    def run_polling(self, poll_interval=0.0, **kwargs):
        asyncio.run(self._poll_loop(poll_interval=poll_interval))


class Updater:
    def __init__(self, token, use_context=True):
        self.app = Application(token)
        self.dispatcher = self

    def add_handler(self, handler, group=0):
        self.app.add_handler(handler, group=group)

    def start_polling(self, **kwargs):
        self.app.run_polling()

    def idle(self):
        pass
`;

const AIOGRAM_SHIM = `import asyncio
import inspect
import json
import sys
import urllib.request
from aiohttp import web


class _User:
    def __init__(self, data=None):
        data = data or {}
        self.id = data.get("id")
        self.username = data.get("username", "")
        self.first_name = data.get("first_name", "")


class _Chat:
    def __init__(self, data=None):
        data = data or {}
        self.id = data.get("id")


class Message:
    def __init__(self, data=None, bot=None):
        data = data or {}
        self._bot = bot
        self.message_id = data.get("message_id")
        self.text = data.get("text")
        self.chat = _Chat(data.get("chat"))
        self.from_user = _User(data.get("from"))

    async def answer(self, text, **kwargs):
        return await self._bot.send_message(self.chat.id, text, **kwargs)

    async def reply(self, text, **kwargs):
        return await self._bot.send_message(self.chat.id, text, reply_to_message_id=self.message_id, **kwargs)


class types:
    Message = Message


class _CommandFilter:
    def __init__(self, *commands):
        self.commands = [c.lower().lstrip("/") for c in commands]

    def __call__(self, msg):
        if not msg or not msg.text or not msg.text.startswith("/"):
            return False
        cmd = msg.text[1:].split()[0].split("@")[0].lower()
        return cmd in self.commands


class filters:
    @staticmethod
    def CommandStart():
        return _CommandFilter("start")

    @staticmethod
    def Command(*cmds):
        return _CommandFilter(*cmds)


class Bot:
    def __init__(self, token, **kwargs):
        self.token = token.strip()
        self.api_base = f"https://api.telegram.org/bot{self.token}"

    def _call(self, method, payload=None, timeout=35):
        data = json.dumps(payload or {}).encode("utf-8")
        req = urllib.request.Request(
            f"{self.api_base}/{method}",
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            parsed = json.loads(resp.read().decode("utf-8"))
            if not parsed.get("ok"):
                raise RuntimeError(f"Telegram API error: {parsed}")
            return parsed.get("result")

    async def send_message(self, chat_id, text, reply_to_message_id=None, **kwargs):
        payload = {"chat_id": chat_id, "text": str(text)}
        if reply_to_message_id:
            payload["reply_to_message_id"] = reply_to_message_id
        return Message(await asyncio.to_thread(self._call, "sendMessage", payload), bot=self)


class Dispatcher:
    def __init__(self):
        self.handlers = []
        self._offset = 0

    def message(self, *flt):
        def decorator(fn):
            self.handlers.append((flt, fn))
            return fn
        return decorator

    async def start_polling(self, bot):
        me = await asyncio.to_thread(bot._call, "getMe")
        print(f"[aiogram] Connected as @{me.get('username')}", flush=True)
        while True:
            try:
                updates = await asyncio.to_thread(bot._call, "getUpdates", {"offset": self._offset, "timeout": 20}, 30)
                for raw in updates or []:
                    self._offset = max(self._offset, raw["update_id"] + 1)
                    if "message" in raw:
                        msg = Message(raw["message"], bot=bot)
                        for flt, fn in self.handlers:
                            if all(f(msg) for f in flt):
                                res = fn(msg)
                                if inspect.isawaitable(res):
                                    await res
                                break
            except Exception as exc:
                print(f"[aiogram] Polling error: {exc}", file=sys.stderr, flush=True)
                await asyncio.sleep(3)


Router = Dispatcher
`;

export function ensurePythonShims(shimsDir: string): void {
  fs.mkdirSync(shimsDir, { recursive: true });
  const telebotDir = path.join(shimsDir, 'telebot');
  const telegramDir = path.join(shimsDir, 'telegram');
  const aiogramDir = path.join(shimsDir, 'aiogram');

  fs.mkdirSync(telebotDir, { recursive: true });
  fs.mkdirSync(telegramDir, { recursive: true });
  fs.mkdirSync(aiogramDir, { recursive: true });

  fs.writeFileSync(path.join(shimsDir, 'requests.py'), REQUESTS_SHIM, 'utf8');
  fs.writeFileSync(path.join(shimsDir, 'httpx.py'), HTTPX_SHIM, 'utf8');
  fs.writeFileSync(path.join(shimsDir, 'aiohttp.py'), AIOHTTP_SHIM, 'utf8');
  fs.writeFileSync(path.join(shimsDir, 'bs4.py'), BS4_SHIM, 'utf8');
  fs.writeFileSync(path.join(shimsDir, 'dotenv.py'), DOTENV_SHIM, 'utf8');
  fs.writeFileSync(path.join(telebotDir, '__init__.py'), TELEBOT_INIT_SHIM, 'utf8');
  fs.writeFileSync(path.join(telebotDir, 'types.py'), TELEBOT_TYPES_SHIM, 'utf8');
  fs.writeFileSync(path.join(telegramDir, '__init__.py'), TELEGRAM_INIT_SHIM, 'utf8');
  fs.writeFileSync(path.join(telegramDir, 'constants.py'), 'from . import constants\nParseMode = constants.ParseMode\nChatAction = constants.ChatAction\n', 'utf8');
  fs.writeFileSync(path.join(telegramDir, 'ext.py'), TELEGRAM_EXT_SHIM, 'utf8');
  fs.writeFileSync(path.join(aiogramDir, '__init__.py'), AIOGRAM_SHIM, 'utf8');
  fs.writeFileSync(
    path.join(aiogramDir, 'filters.py'),
    'from . import filters\nCommandStart = filters.CommandStart\nCommand = filters.Command\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(aiogramDir, 'types.py'),
    'from . import Message\n',
    'utf8'
  );
}

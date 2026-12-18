import 'dotenv/config';
import express from 'express';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { ensurePythonShims } from './server/shims.ts';

const PORT = Number(process.env.PORT) || 3000;
const HOST_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_LOG_LINES = 300;
const MAX_FILE_BYTES = 2_000_000;
const MAX_BOTS = 25;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const LOGS_DIR = path.join(DATA_DIR, 'logs');
const RUNTIME_ROOT = path.resolve(process.cwd(), 'bots_runtime');
const SHIMS_DIR = path.resolve(process.cwd(), 'py_shims');
const DB_FILE = path.join(DATA_DIR, 'bots.json');

type BotStatus = 'online' | 'offline';
type OfflineReason = 'manual' | 'expired_24h' | 'crashed' | 'created' | null;

interface LogEntry {
  id: string;
  ts: number;
  stream: 'stdout' | 'stderr' | 'system';
  message: string;
}

interface BotRecord {
  id: string;
  name: string;
  pythonCode: string;
  textFileName: string;
  textContent: string;
  botToken: string;
  telegramUsername: string | null;
  status: BotStatus;
  offlineReason: OfflineReason;
  startedAt: number | null;
  expiresAt: number | null;
  lastStoppedAt: number | null;
  totalRuns: number;
  createdAt: number;
  updatedAt: number;
  pid: number | null;
  exitCode: number | null;
}

const runningProcesses = new Map<string, ChildProcess>();
const botLogs = new Map<string, LogEntry[]>();
let botsStore: BotRecord[] = [];

function ensureDirectories(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  fs.mkdirSync(RUNTIME_ROOT, { recursive: true });
  ensurePythonShims(SHIMS_DIR);
}

function loadStore(): void {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        botsStore = parsed;
      }
    }
  } catch {
    botsStore = [];
  }
  for (const bot of botsStore) {
    if (!isValidBotId(bot.id)) continue;
    const logPath = path.join(LOGS_DIR, `${bot.id}.json`);
    try {
      if (fs.existsSync(logPath)) {
        const parsed = JSON.parse(fs.readFileSync(logPath, 'utf8'));
        if (Array.isArray(parsed)) {
          botLogs.set(bot.id, parsed.slice(-MAX_LOG_LINES));
        }
      }
    } catch {
      // ignore corrupted log cache
    }
  }
}

function saveStore(): void {
  const tempFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(botsStore, null, 2), 'utf8');
  fs.renameSync(tempFile, DB_FILE);
}

function saveBotLogs(botId: string): void {
  if (!isValidBotId(botId)) return;
  const list = botLogs.get(botId) ?? [];
  const logPath = path.join(LOGS_DIR, `${botId}.json`);
  try {
    fs.writeFileSync(logPath, JSON.stringify(list.slice(-MAX_LOG_LINES)), 'utf8');
  } catch {
    // ignore disk log flush errors
  }
}

function isValidBotId(id: string): boolean {
  return /^[a-z0-9-]{4,48}$/.test(id);
}

function sanitizeTextFileName(rawName: unknown): string {
  const str = typeof rawName === 'string' ? rawName.trim() : '';
  if (!str) return 'data.txt';
  const base = path.basename(str);
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleaned || cleaned.startsWith('.')) return 'data.txt';
  return cleaned.endsWith('.txt') ? cleaned : `${cleaned}.txt`;
}

function resolveSafeBotDir(botId: string): string {
  if (!isValidBotId(botId)) {
    throw new Error('Invalid bot identifier');
  }
  const resolved = path.resolve(RUNTIME_ROOT, botId);
  if (!resolved.startsWith(RUNTIME_ROOT + path.sep)) {
    throw new Error('Invalid bot directory path');
  }
  return resolved;
}

function resolveSafeChildFile(botDir: string, fileName: string): string {
  const resolved = path.resolve(botDir, fileName);
  if (!resolved.startsWith(botDir + path.sep)) {
    throw new Error('Invalid file path');
  }
  return resolved;
}

function isValidTelegramToken(token: string): boolean {
  return /^\d{6,15}:[A-Za-z0-9_-]{20,60}$/.test(token.trim());
}

function extractFallbackToken(bot: BotRecord): string {
  if (bot.botToken.trim()) return bot.botToken.trim();
  const txtMatch = bot.textContent.match(/\b\d{6,15}:[A-Za-z0-9_-]{20,60}\b/);
  if (txtMatch) return txtMatch[0];
  const pyMatch = bot.pythonCode.match(/\b\d{6,15}:[A-Za-z0-9_-]{20,60}\b/);
  return pyMatch ? pyMatch[0] : '';
}

function maskToken(token: string): string {
  const t = token.trim();
  if (!t) return '';
  if (t.length <= 12) return '••••••••';
  return `${t.slice(0, 6)}••••••${t.slice(-4)}`;
}

function appendLog(botId: string, stream: 'stdout' | 'stderr' | 'system', rawMessage: string): void {
  const lines = rawMessage
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => line.length > 0);
  if (lines.length === 0) return;

  const list = botLogs.get(botId) ?? [];
  const now = Date.now();
  for (const line of lines) {
    list.push({
      id: crypto.randomUUID(),
      ts: now,
      stream,
      message: line.slice(0, 1200),
    });
  }
  if (list.length > MAX_LOG_LINES) {
    list.splice(0, list.length - MAX_LOG_LINES);
  }
  botLogs.set(botId, list);
  saveBotLogs(botId);
}

function writeBotFiles(bot: BotRecord): string {
  const botDir = resolveSafeBotDir(bot.id);
  fs.mkdirSync(botDir, { recursive: true });

  const pyPath = resolveSafeChildFile(botDir, 'bot.py');
  const txtPath = resolveSafeChildFile(botDir, bot.textFileName);
  const envPath = resolveSafeChildFile(botDir, '.env');

  fs.writeFileSync(pyPath, bot.pythonCode, 'utf8');
  fs.writeFileSync(txtPath, bot.textContent, 'utf8');
  const effectiveToken = extractFallbackToken(bot);
  if (effectiveToken) {
    fs.writeFileSync(envPath, `BOT_TOKEN=${effectiveToken}\nTELEGRAM_BOT_TOKEN=${effectiveToken}\n`, 'utf8');
  } else if (fs.existsSync(envPath)) {
    fs.unlinkSync(envPath);
  }
  return botDir;
}

function stopBotProcess(bot: BotRecord, reason: 'manual' | 'expired_24h'): void {
  const proc = runningProcesses.get(bot.id);
  bot.status = 'offline';
  bot.offlineReason = reason;
  bot.lastStoppedAt = Date.now();
  bot.pid = null;
  saveStore();

  if (proc && !proc.killed) {
    try {
      proc.kill('SIGTERM');
      setTimeout(() => {
        if (!proc.killed && proc.exitCode === null) {
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
      }, 1500);
    } catch {
      // ignore
    }
  }
  runningProcesses.delete(bot.id);
  if (reason === 'expired_24h') {
    appendLog(
      bot.id,
      'system',
      '24-hour hosting cycle finished. Bot is now offline. Click "Bring Online (24h)" to start another 24-hour session.'
    );
  } else {
    appendLog(bot.id, 'system', 'Bot stopped by user.');
  }
}

function buildSafePythonEnv(botDir: string, bot: BotRecord): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: botDir,
    LANG: process.env.LANG ?? 'C.UTF-8',
    LC_ALL: process.env.LC_ALL ?? 'C.UTF-8',
    PYTHONUNBUFFERED: '1',
    PYTHONPATH: SHIMS_DIR,
  };

  // Forward network proxy & CA bundle env vars required in sandboxed runtimes
  const networkEnvKeys = [
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'REQUESTS_CA_BUNDLE',
    'CURL_CA_BUNDLE',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'http_proxy',
    'https_proxy',
    'no_proxy',
  ];
  for (const key of networkEnvKeys) {
    if (process.env[key]) {
      env[key] = process.env[key];
    }
  }

  const effectiveToken = extractFallbackToken(bot);
  env.BOT_TOKEN = effectiveToken;
  env.TELEGRAM_BOT_TOKEN = effectiveToken;
  env.TELEGRAM_TOKEN = effectiveToken;
  env.TOKEN = effectiveToken;
  env.API_TOKEN = effectiveToken;
  env.TEXT_FILE = bot.textFileName;

  // Handle scripts where user placed the bot token inside os.getenv("<token>", "")
  const tokenKeyMatch = bot.pythonCode.match(
    /(?:os\.getenv|os\.environ\.get)\(\s*["'](\d{6,15}:[A-Za-z0-9_-]{20,60})["']/
  );
  if (tokenKeyMatch && tokenKeyMatch[1]) {
    env[tokenKeyMatch[1]] = effectiveToken || tokenKeyMatch[1];
  }
  return env;
}

function startBotProcess(bot: BotRecord, customExpiresAt?: number): void {
  const existing = runningProcesses.get(bot.id);
  if (existing && !existing.killed) {
    try {
      existing.kill('SIGTERM');
    } catch {
      // ignore
    }
    runningProcesses.delete(bot.id);
  }

  const botDir = writeBotFiles(bot);
  const now = Date.now();
  const expiresAt = customExpiresAt ?? now + HOST_DURATION_MS;

  const child = spawn('python3', ['-u', 'bot.py'], {
    cwd: botDir,
    shell: false,
    env: buildSafePythonEnv(botDir, bot),
  });

  runningProcesses.set(bot.id, child);
  bot.status = 'online';
  bot.offlineReason = null;
  if (!customExpiresAt) {
    bot.startedAt = now;
    bot.expiresAt = expiresAt;
    bot.totalRuns += 1;
  }
  bot.pid = child.pid ?? null;
  bot.exitCode = null;
  bot.updatedAt = now;
  saveStore();

  appendLog(
    bot.id,
    'system',
    `Bot started (PID ${child.pid ?? 'active'}) · 24-hour session active until ${new Date(expiresAt).toLocaleString()}.`
  );

  if (bot.textFileName.toLowerCase() === 'requirements.txt' && bot.textContent.trim()) {
    const pkgs = bot.textContent
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    if (pkgs.length > 0) {
      appendLog(
        bot.id,
        'system',
        `Loaded text config (${bot.textFileName}): ${pkgs.join(', ')}`
      );
    }
  }

  child.stdout.on('data', (chunk: Buffer) => {
    appendLog(bot.id, 'stdout', chunk.toString('utf8'));
  });

  child.stderr.on('data', (chunk: Buffer) => {
    appendLog(bot.id, 'stderr', chunk.toString('utf8'));
  });

  child.on('error', (err) => {
    appendLog(bot.id, 'stderr', `Process failed to start: ${err.message}`);
    runningProcesses.delete(bot.id);
    if (bot.status === 'online') {
      bot.status = 'offline';
      bot.offlineReason = 'crashed';
      bot.lastStoppedAt = Date.now();
      bot.pid = null;
      saveStore();
    }
  });

  child.on('close', (code) => {
    if (runningProcesses.get(bot.id) === child) {
      runningProcesses.delete(bot.id);
    }
    bot.exitCode = code;
    bot.pid = null;
    if (bot.status === 'online') {
      bot.status = 'offline';
      bot.offlineReason = code === 0 ? 'manual' : 'crashed';
      bot.lastStoppedAt = Date.now();
      saveStore();
      appendLog(
        bot.id,
        code === 0 ? 'system' : 'stderr',
        `Python process exited with code ${code ?? 'unknown'}. Bot is now offline.`
      );
    }
  });
}

function serializeBotSummary(bot: BotRecord) {
  const now = Date.now();
  const remainingMs =
    bot.status === 'online' && bot.expiresAt ? Math.max(0, bot.expiresAt - now) : 0;
  return {
    id: bot.id,
    name: bot.name,
    textFileName: bot.textFileName,
    hasToken: bot.botToken.trim().length > 0,
    tokenMasked: maskToken(bot.botToken),
    telegramUsername: bot.telegramUsername,
    status: bot.status,
    offlineReason: bot.offlineReason,
    startedAt: bot.startedAt,
    expiresAt: bot.expiresAt,
    remainingMs,
    lastStoppedAt: bot.lastStoppedAt,
    totalRuns: bot.totalRuns,
    createdAt: bot.createdAt,
    updatedAt: bot.updatedAt,
    pid: bot.pid,
    exitCode: bot.exitCode,
    pythonLines: bot.pythonCode.split('\n').length,
    textLines: bot.textContent.split('\n').length,
  };
}

function resumeActiveBotsOnBoot(): void {
  const now = Date.now();
  let changed = false;
  for (const bot of botsStore) {
    if (bot.status === 'online') {
      if (bot.expiresAt && bot.expiresAt > now) {
        startBotProcess(bot, bot.expiresAt);
      } else {
        bot.status = 'offline';
        bot.offlineReason = 'expired_24h';
        bot.lastStoppedAt = now;
        bot.pid = null;
        changed = true;
      }
    }
  }
  if (changed) {
    saveStore();
  }
}

async function bootstrap(): Promise<void> {
  ensureDirectories();
  loadStore();
  resumeActiveBotsOnBoot();

  // Enforce 24-hour expiration every 5 seconds
  setInterval(() => {
    const now = Date.now();
    for (const bot of botsStore) {
      if (bot.status === 'online' && bot.expiresAt !== null && now >= bot.expiresAt) {
        stopBotProcess(bot, 'expired_24h');
      }
    }
  }, 5000);

  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, now: Date.now(), hostDurationMs: HOST_DURATION_MS });
  });

  app.get('/api/bots', (_req, res) => {
    const list = [...botsStore]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(serializeBotSummary);
    res.json({ bots: list, serverNow: Date.now() });
  });

  app.get('/api/bots/:id', (req, res) => {
    const { id } = req.params;
    if (!isValidBotId(id)) {
      res.status(400).json({ error: 'Invalid bot ID' });
      return;
    }
    const bot = botsStore.find((b) => b.id === id);
    if (!bot) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }
    res.json({
      bot: {
        ...serializeBotSummary(bot),
        pythonCode: bot.pythonCode,
        textContent: bot.textContent,
        botToken: bot.botToken,
      },
      logs: botLogs.get(bot.id) ?? [],
      serverNow: Date.now(),
    });
  });

  app.post('/api/bots', (req, res) => {
    if (botsStore.length >= MAX_BOTS) {
      res.status(400).json({ error: `Maximum ${MAX_BOTS} bots allowed in workspace.` });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 64) : '';
    const pythonCode = typeof req.body?.pythonCode === 'string' ? req.body.pythonCode : '';
    const textContent = typeof req.body?.textContent === 'string' ? req.body.textContent : '';
    const textFileName = sanitizeTextFileName(req.body?.textFileName);
    const botToken = typeof req.body?.botToken === 'string' ? req.body.botToken.trim().slice(0, 128) : '';
    const telegramUsername =
      typeof req.body?.telegramUsername === 'string'
        ? req.body.telegramUsername.trim().slice(0, 64)
        : null;
    const startImmediately = req.body?.startImmediately !== false;

    if (!name) {
      res.status(400).json({ error: 'Bot name is required.' });
      return;
    }
    if (!pythonCode.trim()) {
      res.status(400).json({ error: 'Python code is required.' });
      return;
    }
    if (Buffer.byteLength(pythonCode, 'utf8') > MAX_FILE_BYTES || Buffer.byteLength(textContent, 'utf8') > MAX_FILE_BYTES) {
      res.status(400).json({ error: 'File content exceeds 2MB limit.' });
      return;
    }

    const now = Date.now();
    const id = `bot-${crypto.randomBytes(4).toString('hex')}`;
    const bot: BotRecord = {
      id,
      name,
      pythonCode,
      textFileName,
      textContent,
      botToken,
      telegramUsername,
      status: 'offline',
      offlineReason: 'created',
      startedAt: null,
      expiresAt: null,
      lastStoppedAt: null,
      totalRuns: 0,
      createdAt: now,
      updatedAt: now,
      pid: null,
      exitCode: null,
    };

    botsStore.push(bot);
    writeBotFiles(bot);
    saveStore();

    if (startImmediately) {
      startBotProcess(bot);
    } else {
      appendLog(bot.id, 'system', 'Bot saved. Click "Bring Online (24h)" to start hosting.');
    }

    res.status(201).json({
      bot: {
        ...serializeBotSummary(bot),
        pythonCode: bot.pythonCode,
        textContent: bot.textContent,
        botToken: bot.botToken,
      },
      logs: botLogs.get(bot.id) ?? [],
      serverNow: Date.now(),
    });
  });

  app.put('/api/bots/:id', (req, res) => {
    const { id } = req.params;
    if (!isValidBotId(id)) {
      res.status(400).json({ error: 'Invalid bot ID' });
      return;
    }
    const bot = botsStore.find((b) => b.id === id);
    if (!bot) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 64) : bot.name;
    const pythonCode = typeof req.body?.pythonCode === 'string' ? req.body.pythonCode : bot.pythonCode;
    const textContent = typeof req.body?.textContent === 'string' ? req.body.textContent : bot.textContent;
    const newTextFileName =
      req.body?.textFileName !== undefined
        ? sanitizeTextFileName(req.body.textFileName)
        : bot.textFileName;
    const botToken =
      typeof req.body?.botToken === 'string' ? req.body.botToken.trim().slice(0, 128) : bot.botToken;
    const restartAfterSave = req.body?.restart === true;

    if (!name || !pythonCode.trim()) {
      res.status(400).json({ error: 'Bot name and Python code are required.' });
      return;
    }
    if (Buffer.byteLength(pythonCode, 'utf8') > MAX_FILE_BYTES || Buffer.byteLength(textContent, 'utf8') > MAX_FILE_BYTES) {
      res.status(400).json({ error: 'File content exceeds 2MB limit.' });
      return;
    }

    // Remove old text file if renamed
    if (newTextFileName !== bot.textFileName) {
      try {
        const botDir = resolveSafeBotDir(bot.id);
        const oldPath = resolveSafeChildFile(botDir, bot.textFileName);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      } catch {
        // ignore
      }
    }

    bot.name = name;
    bot.pythonCode = pythonCode;
    bot.textFileName = newTextFileName;
    bot.textContent = textContent;
    bot.botToken = botToken;
    if (typeof req.body?.telegramUsername === 'string') {
      bot.telegramUsername = req.body.telegramUsername.trim().slice(0, 64) || null;
    }
    bot.updatedAt = Date.now();
    writeBotFiles(bot);
    saveStore();
    appendLog(bot.id, 'system', 'Updated bot.py and text configuration.');

    if (restartAfterSave || bot.status === 'online') {
      startBotProcess(bot);
    }

    res.json({
      bot: {
        ...serializeBotSummary(bot),
        pythonCode: bot.pythonCode,
        textContent: bot.textContent,
        botToken: bot.botToken,
      },
      logs: botLogs.get(bot.id) ?? [],
      serverNow: Date.now(),
    });
  });

  app.post('/api/bots/:id/start', (req, res) => {
    const { id } = req.params;
    if (!isValidBotId(id)) {
      res.status(400).json({ error: 'Invalid bot ID' });
      return;
    }
    const bot = botsStore.find((b) => b.id === id);
    if (!bot) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }
    startBotProcess(bot);
    res.json({
      bot: serializeBotSummary(bot),
      logs: botLogs.get(bot.id) ?? [],
      serverNow: Date.now(),
    });
  });

  app.post('/api/bots/:id/renew', (req, res) => {
    const { id } = req.params;
    if (!isValidBotId(id)) {
      res.status(400).json({ error: 'Invalid bot ID' });
      return;
    }
    const bot = botsStore.find((b) => b.id === id);
    if (!bot) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }
    const now = Date.now();
    if (bot.status !== 'online' || !runningProcesses.has(bot.id)) {
      startBotProcess(bot);
    } else {
      bot.startedAt = now;
      bot.expiresAt = now + HOST_DURATION_MS;
      bot.updatedAt = now;
      saveStore();
      appendLog(
        bot.id,
        'system',
        `24-hour timer renewed. Bot stays online until ${new Date(bot.expiresAt).toLocaleString()}.`
      );
    }
    res.json({
      bot: serializeBotSummary(bot),
      logs: botLogs.get(bot.id) ?? [],
      serverNow: Date.now(),
    });
  });

  app.post('/api/bots/:id/stop', (req, res) => {
    const { id } = req.params;
    if (!isValidBotId(id)) {
      res.status(400).json({ error: 'Invalid bot ID' });
      return;
    }
    const bot = botsStore.find((b) => b.id === id);
    if (!bot) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }
    stopBotProcess(bot, 'manual');
    res.json({
      bot: serializeBotSummary(bot),
      logs: botLogs.get(bot.id) ?? [],
      serverNow: Date.now(),
    });
  });

  app.get('/api/bots/:id/logs', (req, res) => {
    const { id } = req.params;
    if (!isValidBotId(id)) {
      res.status(400).json({ error: 'Invalid bot ID' });
      return;
    }
    const bot = botsStore.find((b) => b.id === id);
    if (!bot) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }
    res.json({
      logs: botLogs.get(id) ?? [],
      bot: serializeBotSummary(bot),
      serverNow: Date.now(),
    });
  });

  app.post('/api/bots/:id/logs/clear', (req, res) => {
    const { id } = req.params;
    if (!isValidBotId(id)) {
      res.status(400).json({ error: 'Invalid bot ID' });
      return;
    }
    botLogs.set(id, []);
    appendLog(id, 'system', 'Console output cleared.');
    res.json({ logs: botLogs.get(id) ?? [] });
  });

  app.delete('/api/bots/:id', (req, res) => {
    const { id } = req.params;
    if (!isValidBotId(id)) {
      res.status(400).json({ error: 'Invalid bot ID' });
      return;
    }
    const idx = botsStore.findIndex((b) => b.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }
    const bot = botsStore[idx];
    if (bot.status === 'online') {
      stopBotProcess(bot, 'manual');
    }
    botsStore.splice(idx, 1);
    botLogs.delete(id);
    saveStore();
    try {
      const botDir = resolveSafeBotDir(id);
      if (fs.existsSync(botDir)) {
        fs.rmSync(botDir, { recursive: true, force: true });
      }
      const logPath = path.join(LOGS_DIR, `${id}.json`);
      if (fs.existsSync(logPath)) {
        fs.unlinkSync(logPath);
      }
    } catch {
      // ignore
    }
    res.json({ deleted: true });
  });

  app.post('/api/telegram/verify', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!isValidTelegramToken(token)) {
      res.status(400).json({
        ok: false,
        error: 'Invalid Telegram Bot Token format (expected 123456789:ABC...).',
      });
      return;
    }
    try {
      const tgResp = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
        signal: AbortSignal.timeout(8000),
      });
      const data = (await tgResp.json()) as {
        ok?: boolean;
        description?: string;
        result?: { id?: number; username?: string; first_name?: string };
      };
      if (!data.ok || !data.result) {
        res.status(400).json({
          ok: false,
          error: data.description ?? 'Telegram rejected this bot token.',
        });
        return;
      }
      res.json({
        ok: true,
        id: data.result.id,
        username: data.result.username ?? null,
        firstName: data.result.first_name ?? '',
      });
    } catch {
      res.status(502).json({
        ok: false,
        error: 'Could not reach api.telegram.org right now. You can still save and run the bot.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TeleGlass server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start TeleGlass server:', err);
  process.exit(1);
});

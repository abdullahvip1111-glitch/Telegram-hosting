export type BotStatus = 'online' | 'offline';
export type OfflineReason = 'manual' | 'expired_24h' | 'crashed' | 'created' | null;
export type Language = 'bn' | 'en';
export type WorkspaceView = 'console' | 'deploy' | 'templates' | 'guide';
export type StatusFilter = 'all' | 'online' | 'offline';

export interface LogEntry {
  id: string;
  ts: number;
  stream: 'stdout' | 'stderr' | 'system';
  message: string;
}

export interface BotSummary {
  id: string;
  name: string;
  textFileName: string;
  hasToken: boolean;
  tokenMasked: string;
  telegramUsername: string | null;
  status: BotStatus;
  offlineReason: OfflineReason;
  startedAt: number | null;
  expiresAt: number | null;
  remainingMs: number;
  lastStoppedAt: number | null;
  totalRuns: number;
  createdAt: number;
  updatedAt: number;
  pid: number | null;
  exitCode: number | null;
  pythonLines: number;
  textLines: number;
}

export interface BotDetail extends BotSummary {
  pythonCode: string;
  textContent: string;
  botToken: string;
}

export interface BotTemplate {
  id: string;
  titleBn: string;
  titleEn: string;
  summaryBn: string;
  summaryEn: string;
  libraryLabel: string;
  defaultName: string;
  textFileName: string;
  textContent: string;
  pythonCode: string;
}

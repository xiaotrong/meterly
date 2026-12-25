import * as SQLite from 'expo-sqlite';
import type { UsageRecord } from '../../domain/types';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS usage_records(
  id TEXT NOT NULL, workspaceId TEXT NOT NULL,
  timeCreated INTEGER NOT NULL, timeUpdated INTEGER NOT NULL,
  model TEXT NOT NULL, provider TEXT NOT NULL,
  inputTokens INTEGER NOT NULL, outputTokens INTEGER NOT NULL,
  reasoningTokens INTEGER NOT NULL, cacheReadTokens INTEGER NOT NULL,
  cacheWrite5mTokens INTEGER NOT NULL DEFAULT 0, cacheWrite1hTokens INTEGER NOT NULL DEFAULT 0,
  cost REAL, keyId TEXT NOT NULL, sessionId TEXT NOT NULL, enrichmentPlan TEXT NOT NULL DEFAULT '',
  requestCount INTEGER NOT NULL DEFAULT 1,
  userType TEXT, userId TEXT, userName TEXT,
  durationMs INTEGER, timeToFirstTokenMs INTEGER, outcome TEXT, statusCode INTEGER, errorCode TEXT,
  country TEXT, city TEXT, reasoningEffort TEXT, requestedModel TEXT, cacheWriteTokensUnspecified INTEGER,
  cacheReported INTEGER,
  PRIMARY KEY(workspaceId, id));
CREATE INDEX IF NOT EXISTS idx_ws_time_id ON usage_records(workspaceId, timeCreated, id);
CREATE INDEX IF NOT EXISTS idx_ws_model_time ON usage_records(workspaceId, model, timeCreated);
`;

export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('rainy-usage.db');
      await db.execAsync(SCHEMA);
      // Migration for installs created before cacheReported existed.
      const cols: any[] = await db.getAllAsync('PRAGMA table_info(usage_records)');
      if (!cols.some((c) => c.name === 'cacheReported')) {
        await db.execAsync('ALTER TABLE usage_records ADD COLUMN cacheReported INTEGER');
      }
      return db;
    })();
  }
  return dbPromise;
}

function toRow(r: UsageRecord) {
  return [
    r.id, r.workspaceId, r.timeCreated, r.timeUpdated, r.model, r.provider,
    r.inputTokens, r.outputTokens, r.reasoningTokens, r.cacheReadTokens,
    r.cacheWrite5mTokens, r.cacheWrite1hTokens, r.cost, r.keyId, r.sessionId, r.enrichmentPlan,
    r.requestCount, r.userType ?? null, r.userId ?? null, r.userName ?? null,
    r.durationMs ?? null, r.timeToFirstTokenMs ?? null, r.outcome ?? null, r.statusCode ?? null, r.errorCode ?? null,
    r.country ?? null, r.city ?? null, r.reasoningEffort ?? null, r.requestedModel ?? null,
    r.cacheWriteTokensUnspecified ?? null,
    r.cacheReadReported == null ? null : r.cacheReadReported ? 1 : 0,
  ];
}

const INSERT_SQL = `INSERT OR IGNORE INTO usage_records(
  id,workspaceId,timeCreated,timeUpdated,model,provider,inputTokens,outputTokens,reasoningTokens,cacheReadTokens,
  cacheWrite5mTokens,cacheWrite1hTokens,cost,keyId,sessionId,enrichmentPlan,requestCount,userType,userId,userName,
  durationMs,timeToFirstTokenMs,outcome,statusCode,errorCode,country,city,reasoningEffort,requestedModel,cacheWriteTokensUnspecified,cacheReported)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;

export async function insertRecords(records: UsageRecord[]): Promise<number> {
  if (records.length === 0) return 0;
  const db = await getDb();
  let inserted = 0;
  await db.withTransactionAsync(async () => {
    for (const r of records) {
      const res = await db.runAsync(INSERT_SQL, toRow(r) as any[]);
      if (res && typeof (res as any).changes === 'number') inserted += (res as any).changes;
      else inserted += 1;
    }
  });
  return inserted;
}

function rowToRecord(row: any): UsageRecord {
  const rec: UsageRecord = {
    id: row.id, workspaceId: row.workspaceId, timeCreated: row.timeCreated, timeUpdated: row.timeUpdated,
    model: row.model, provider: row.provider, inputTokens: row.inputTokens, outputTokens: row.outputTokens,
    reasoningTokens: row.reasoningTokens, cacheReadTokens: row.cacheReadTokens,
    cacheWrite5mTokens: row.cacheWrite5mTokens ?? 0, cacheWrite1hTokens: row.cacheWrite1hTokens ?? 0,
    cost: row.cost ?? null, keyId: row.keyId, sessionId: row.sessionId, enrichmentPlan: row.enrichmentPlan ?? '',
    requestCount: row.requestCount ?? 1, userType: row.userType, userId: row.userId, userName: row.userName,
    durationMs: row.durationMs, timeToFirstTokenMs: row.timeToFirstTokenMs, outcome: row.outcome,
    statusCode: row.statusCode, errorCode: row.errorCode, country: row.country, city: row.city,
    reasoningEffort: row.reasoningEffort, requestedModel: row.requestedModel,
    cacheWriteTokensUnspecified: row.cacheWriteTokensUnspecified,
    cacheReadReported: row.cacheReported == null ? undefined : row.cacheReported === 1 || row.cacheReported === true,
  };
  rec.totalTokens = rec.inputTokens + rec.outputTokens + rec.reasoningTokens + rec.cacheReadTokens;
  return rec;
}

function modelClause(models: string[]): { sql: string; params: string[] } {
  if (!models.length) return { sql: '', params: [] };
  return { sql: ` AND model IN (${models.map(() => '?').join(',')})`, params: models };
}

export async function countRecords(scope: string, fromTs: number | null, toTs: number | null, models: string[] = []): Promise<number> {
  const db = await getDb();
  const mc = modelClause(models);
  const row: any = await db.getFirstAsync(
    `SELECT COUNT(*) AS c FROM usage_records WHERE workspaceId=? AND timeCreated>=? AND timeCreated<=?${mc.sql}`,
    [scope, fromTs ?? Number.MIN_SAFE_INTEGER, toTs ?? Number.MAX_SAFE_INTEGER, ...mc.params] as any[],
  );
  return row?.c ?? 0;
}

export async function countByScope(scope: string): Promise<number> {
  const db = await getDb();
  const row: any = await db.getFirstAsync('SELECT COUNT(*) AS c FROM usage_records WHERE workspaceId=?', [scope]);
  return row?.c ?? 0;
}

export async function getRecordPage(scope: string, fromTs: number | null, toTs: number | null, models: string[], limit: number, offset: number): Promise<UsageRecord[]> {
  const db = await getDb();
  const mc = modelClause(models);
  const rows: any[] = await db.getAllAsync(
    `SELECT * FROM usage_records WHERE workspaceId=? AND timeCreated>=? AND timeCreated<=?${mc.sql} ORDER BY timeCreated DESC, id DESC LIMIT ? OFFSET ?`,
    [scope, fromTs ?? Number.MIN_SAFE_INTEGER, toTs ?? Number.MAX_SAFE_INTEGER, ...mc.params, limit, offset] as any[],
  );
  return rows.map(rowToRecord);
}

export interface GoPageSnapshot {
  scopeCount: number;
  filteredCount: number;
  page: number;
  records: UsageRecord[];
  models: string[];
}

/** Append-only snapshot semantics ported from Room: scope count change resets to page 1. */
export async function getGoRecordPageSnapshot(
  scope: string, fromTs: number | null, toTs: number | null, models: string[], limit: number, requestedPage: number, previousScopeCount: number | null,
): Promise<GoPageSnapshot> {
  const db = await getDb();
  let result!: GoPageSnapshot;
  await db.withTransactionAsync(async () => {
    const scopeCount = await countByScope(scope);
    const filteredCount = await countRecords(scope, fromTs, toTs, models);
    const pages = Math.max(1, Math.ceil(filteredCount / limit));
    const page = previousScopeCount === scopeCount ? Math.min(Math.max(1, requestedPage), pages) : 1;
    const records = await getRecordPage(scope, fromTs, toTs, models, limit, (page - 1) * limit);
    const allModels = await getDistinctModels(scope);
    result = { scopeCount, filteredCount, page, records, models: allModels };
  });
  return result;
}

export async function getRecords(scope: string, fromTs?: number | null, toTs?: number | null, limit = 200000): Promise<UsageRecord[]> {
  const db = await getDb();
  const rows: any[] = await db.getAllAsync(
    'SELECT * FROM usage_records WHERE workspaceId=? AND timeCreated>=? AND timeCreated<=? ORDER BY timeCreated DESC LIMIT ?',
    [scope, fromTs ?? Number.MIN_SAFE_INTEGER, toTs ?? Number.MAX_SAFE_INTEGER, limit] as any[],
  );
  return rows.map(rowToRecord);
}

export async function getDistinctModels(scope: string): Promise<string[]> {
  const db = await getDb();
  const rows: any[] = await db.getAllAsync('SELECT DISTINCT model FROM usage_records WHERE workspaceId=? ORDER BY model ASC', [scope]);
  return rows.map((r) => r.model as string);
}

export async function maxTimeCreated(scope: string): Promise<number | null> {
  const db = await getDb();
  const row: any = await db.getFirstAsync('SELECT MAX(timeCreated) AS m FROM usage_records WHERE workspaceId=?', [scope]);
  return row?.m ?? null;
}

export async function deleteByScope(scope: string): Promise<number> {
  const db = await getDb();
  const res: any = await db.runAsync('DELETE FROM usage_records WHERE workspaceId=?', [scope]);
  return res?.changes ?? 0;
}

/**
 * RAG 向量/检索配置 —— 存 system_config，与 AI 会话 Agent 分离
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import { listAiChannels } from '@/lib/ai-channel-db';
import { isMaskedSecretPlaceholder } from '@/lib/secret-mask';
import { normalizeOpenAiBaseUrl } from '@/lib/rag/openai-compatible';

const CONFIG_KEY = 'rag_embedding';

/** 多轮历史隔离强度 */
export type RagHistoryIsolation = 'strict' | 'balanced' | 'off';

export type RagEmbeddingSettings = {
  embedding_api_key: string;
  embedding_base_url: string;
  embedding_model: string;
  /** 可选；空则不传 dimensions，使用厂商默认维度 */
  embedding_dimensions: number | null;
  top_k: number;
  /** 检索前查询改写 */
  query_rewrite_enabled: boolean;
  /** 检索后重排 */
  rerank_enabled: boolean;
  /** 精确召回保底下限：实际 limit = max(top_k, exact_floor) */
  exact_floor: number;
  /** 语义候选倍数：候选数 = min(20, max(top_k * multiplier, top_k)) */
  candidate_multiplier: number;
  /** 送入对话模型的历史条数上限 */
  history_turns: number;
  /** 独立新问题是否丢弃历史 */
  history_isolation: RagHistoryIsolation;
  /** 是否启用手册提炼回答模式 */
  enable_guide_summarize: boolean;
  /** 是否启用方案附录回答模式 */
  enable_scenario_locked: boolean;
};

const DEFAULTS: RagEmbeddingSettings = {
  embedding_api_key: '',
  embedding_base_url: '',
  embedding_model: '',
  embedding_dimensions: null,
  top_k: 6,
  query_rewrite_enabled: true,
  rerank_enabled: true,
  exact_floor: 8,
  candidate_multiplier: 3,
  history_turns: 10,
  history_isolation: 'balanced',
  enable_guide_summarize: true,
  enable_scenario_locked: true,
};

function normalizeDimensions(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(4096, Math.floor(n));
}

function normalizeHistoryIsolation(raw: unknown): RagHistoryIsolation {
  const v = String(raw || '').trim();
  if (v === 'strict' || v === 'off' || v === 'balanced') return v;
  return 'balanced';
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

let tableReady: Promise<void> | null = null;

async function ensureSystemConfigTable(): Promise<void> {
  if (tableReady) {
    await tableReady;
    return;
  }
  tableReady = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS system_config (
          id INT AUTO_INCREMENT PRIMARY KEY,
          config_key VARCHAR(100) NOT NULL UNIQUE,
          config_value TEXT,
          config_type VARCHAR(50) DEFAULT 'text',
          description VARCHAR(255),
          is_encrypted BOOLEAN DEFAULT FALSE,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_config_key (config_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    } finally {
      conn.release();
    }
  })().catch((err) => {
    tableReady = null;
    throw err;
  });
  await tableReady;
}

function normalizeSettings(raw: unknown): RagEmbeddingSettings {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    embedding_api_key: String(o.embedding_api_key ?? '').trim(),
    embedding_base_url: (() => {
      const raw = String(o.embedding_base_url ?? '').trim();
      if (!raw) return '';
      try {
        return normalizeOpenAiBaseUrl(raw);
      } catch {
        return raw.replace(/^(https?):\/(?!\/)/i, '$1://').replace(/\/+$/, '');
      }
    })(),
    embedding_model: String(o.embedding_model ?? '').trim(),
    embedding_dimensions: normalizeDimensions(o.embedding_dimensions),
    top_k: clampInt(o.top_k, 1, 20, DEFAULTS.top_k),
    query_rewrite_enabled: o.query_rewrite_enabled !== false && o.query_rewrite_enabled !== 0,
    rerank_enabled: o.rerank_enabled !== false && o.rerank_enabled !== 0,
    exact_floor: clampInt(o.exact_floor, 1, 20, DEFAULTS.exact_floor),
    candidate_multiplier: clampInt(o.candidate_multiplier, 1, 5, DEFAULTS.candidate_multiplier),
    history_turns: clampInt(o.history_turns, 0, 20, DEFAULTS.history_turns),
    history_isolation: normalizeHistoryIsolation(o.history_isolation),
    enable_guide_summarize:
      o.enable_guide_summarize !== false && o.enable_guide_summarize !== 0,
    enable_scenario_locked:
      o.enable_scenario_locked !== false && o.enable_scenario_locked !== 0,
  };
}

async function writeSettings(next: RagEmbeddingSettings): Promise<void> {
  await ensureSystemConfigTable();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `INSERT INTO system_config (config_key, config_value, config_type, description, is_encrypted)
       VALUES (?, ?, 'json', 'OxAgent向量与检索配置', TRUE)
       ON DUPLICATE KEY UPDATE config_value = VALUES(config_value), updated_at = NOW()`,
      [CONFIG_KEY, JSON.stringify(next)]
    );
  } finally {
    conn.release();
  }
}

/** 从旧版 OxAgent（openai_rag）配置迁移一次向量字段 */
async function migrateFromLegacyAgentIfEmpty(
  current: RagEmbeddingSettings
): Promise<RagEmbeddingSettings> {
  if (current.embedding_api_key || current.embedding_base_url || current.embedding_model) {
    return current;
  }
  try {
    const channels = await listAiChannels('home_ai');
    const rag = channels.find((c) => c.provider === 'openai_rag');
    if (!rag?.config_values) return current;
    const v = rag.config_values;
    const migrated = normalizeSettings({
      ...current,
      embedding_api_key: v.embedding_api_key || '',
      embedding_base_url: v.embedding_base_url || '',
      embedding_model: v.embedding_model || '',
      top_k: v.top_k,
    });
    if (migrated.embedding_api_key || migrated.embedding_model || migrated.embedding_base_url) {
      await writeSettings(migrated);
      return migrated;
    }
  } catch {
    /* ignore */
  }
  return current;
}

export async function getRagEmbeddingSettings(): Promise<RagEmbeddingSettings> {
  await ensureSystemConfigTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT config_value FROM system_config WHERE config_key = ? LIMIT 1',
      [CONFIG_KEY]
    );
    if (rows.length === 0 || rows[0].config_value == null || rows[0].config_value === '') {
      return migrateFromLegacyAgentIfEmpty({ ...DEFAULTS });
    }
    try {
      const parsed = JSON.parse(String(rows[0].config_value)) as unknown;
      return migrateFromLegacyAgentIfEmpty(normalizeSettings(parsed));
    } catch {
      return { ...DEFAULTS };
    }
  } finally {
    conn.release();
  }
}

export async function saveRagEmbeddingSettings(
  incoming: Partial<RagEmbeddingSettings>,
  options?: { existing?: RagEmbeddingSettings }
): Promise<RagEmbeddingSettings> {
  const existing = options?.existing ?? (await getRagEmbeddingSettings());
  const next: RagEmbeddingSettings = { ...existing };

  if (incoming.embedding_api_key !== undefined) {
    if (!isMaskedSecretPlaceholder(incoming.embedding_api_key)) {
      next.embedding_api_key = String(incoming.embedding_api_key).trim();
    }
  }
  if (incoming.embedding_base_url !== undefined) {
    const raw = String(incoming.embedding_base_url).trim();
    if (!raw) {
      next.embedding_base_url = '';
    } else {
      try {
        next.embedding_base_url = normalizeOpenAiBaseUrl(raw);
      } catch {
        next.embedding_base_url = raw
          .replace(/^(https?):\/(?!\/)/i, '$1://')
          .replace(/\/+$/, '');
      }
    }
  }
  if (incoming.embedding_model !== undefined) {
    next.embedding_model = String(incoming.embedding_model).trim();
  }
  if (incoming.embedding_dimensions !== undefined) {
    next.embedding_dimensions = normalizeDimensions(incoming.embedding_dimensions);
  }
  if (incoming.top_k !== undefined) {
    next.top_k = clampInt(incoming.top_k, 1, 20, existing.top_k);
  }
  if (incoming.query_rewrite_enabled !== undefined) {
    next.query_rewrite_enabled = Boolean(incoming.query_rewrite_enabled);
  }
  if (incoming.rerank_enabled !== undefined) {
    next.rerank_enabled = Boolean(incoming.rerank_enabled);
  }
  if (incoming.exact_floor !== undefined) {
    next.exact_floor = clampInt(incoming.exact_floor, 1, 20, existing.exact_floor);
  }
  if (incoming.candidate_multiplier !== undefined) {
    next.candidate_multiplier = clampInt(
      incoming.candidate_multiplier,
      1,
      5,
      existing.candidate_multiplier
    );
  }
  if (incoming.history_turns !== undefined) {
    next.history_turns = clampInt(incoming.history_turns, 0, 20, existing.history_turns);
  }
  if (incoming.history_isolation !== undefined) {
    next.history_isolation = normalizeHistoryIsolation(incoming.history_isolation);
  }
  if (incoming.enable_guide_summarize !== undefined) {
    next.enable_guide_summarize = Boolean(incoming.enable_guide_summarize);
  }
  if (incoming.enable_scenario_locked !== undefined) {
    next.enable_scenario_locked = Boolean(incoming.enable_scenario_locked);
  }

  await writeSettings(next);
  return next;
}

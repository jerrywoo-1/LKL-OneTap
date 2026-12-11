/**
 * Skill 定义持久化（system_config.ox_skill_definitions）
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import {
  emptyAssembledSkill,
  parseSkillAgentPolicy,
  resolveSkillAgentPolicy,
  normalizeSkillConnectors,
  normalizeSkillConnectorPolicy,
  normalizeSkillCredentialsSource,
  parseSkillConnectorsManifest,
  resolveSkillConnectorPolicy,
  resolveSkillConnectors,
  seedCounterCheckoutDefinition,
  seedLakalaNotifyVerifyDefinition,
  seedLakalaOpenInvokeDefinition,
  seedLakalaScanpayDefinition,
  seedLakalaSettleDefinition,
  seedLakalaSplitDefinition,
  seedLedgerOrderSplitDefinition,
  seedLedgerBalanceSplitDefinition,
  seedLedgerOnboardingDefinition,
  seedReconDownloadCenterDefinition,
  seedSpreadsheetHtmlReportDefinition,
  seedSpreadsheetQaDefinition,
  seedSpreadsheetCompareReportDefinition,
  seedLinkReaderDefinition,
  seedMerchantDueDiligenceDefinition,
  seedMerchantLicenseOcrDefinition,
  seedChannelAlipayDemoDefinition,
  seedChannelUnionpayDemoDefinition,
  seedMerchantRiskScreenDefinition,
  seedYeepayYopGuideDefinition,
  seedSpecialIndustryPreReviewDefinition,
  deriveOpenInvokeFields,
  type SkillDefinition,
  type SkillToolDefinition,
  type OpenInvokeField,
} from '@/lib/skills/skill-definition';
import {
  normalizeSkillRagMode,
  parseSkillKnowledgeDomains,
} from '@/lib/skills/guidance-rag-policy';
import type { SkillOption } from '@/lib/skills/types';
import { normalizeSkillLogoForSave } from '@/lib/skill-logo';
import {
  deleteSkillPackage,
  listStoredPackageHtmlPaths,
  saveSkillPackage,
} from '@/lib/skills/skill-package-storage';
import { loadSkillMdInstructions } from '@/lib/skills/load-skill-md-instructions';
import { loadSkillPackageFromRepo } from '@/lib/skills/load-skill-package-from-repo';
import {
  PRODUCT_SKILL_PACKAGE_IDS,
  syncRepoSkillPackage,
} from '@/lib/skills/sync-repo-skill-package';
import { normalizeComposes } from '@/lib/skills/skill-compose';
import {
  normalizeSkillCategory,
  skillCategoryForStorage,
  skillProviderForStorage,
} from '@/lib/skills/skill-category';
import { readFile } from 'fs/promises';
import path from 'path';
import JSZip from 'jszip';

const CONFIG_KEY = 'ox_skill_definitions';
/** 兼容旧版运营开关 */
const LEGACY_CONFIG_KEY = 'ox_skills';

type StoredShape = {
  skills?: Record<string, unknown>;
  /** 运营已删除的 Skill id；ensureSeeded 不再把种子种回来 */
  removed_ids?: string[];
};

let tableReady: Promise<void> | null = null;
/** 与最近一次读写对齐的删除墓碑（writeRawMap 会一并落库） */
let storeRemovedIds: string[] = [];

function isSkillRemoved(skillId: string): boolean {
  return storeRemovedIds.includes(skillId);
}

function markSkillRemoved(skillId: string): void {
  if (!storeRemovedIds.includes(skillId)) {
    storeRemovedIds = [...storeRemovedIds, skillId];
  }
}

function clearSkillRemoved(skillId: string): void {
  storeRemovedIds = storeRemovedIds.filter((id) => id !== skillId);
}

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
          config_value MEDIUMTEXT,
          config_type VARCHAR(50) DEFAULT 'text',
          description VARCHAR(255),
          is_encrypted BOOLEAN DEFAULT FALSE,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_config_key (config_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      // 存量库多为 TEXT(64KB)；Skill 包指引易超限，升级为 MEDIUMTEXT
      try {
        await conn.execute(
          `ALTER TABLE system_config MODIFY COLUMN config_value MEDIUMTEXT`
        );
      } catch (e) {
        console.warn(
          '[ox_skill_definitions] alter config_value MEDIUMTEXT skipped:',
          e instanceof Error ? e.message : e
        );
      }
    } finally {
      conn.release();
    }
  })().catch((err) => {
    tableReady = null;
    throw err;
  });
  await tableReady;
}

function clampAmount(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(10000, Math.max(1, Math.floor(n)));
}

function normalizeTool(raw: unknown): SkillToolDefinition | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id || '').trim();
  const api_id = String(o.api_id || '').trim();
  if (!id || !api_id) return null;
  const paramsRaw =
    o.params && typeof o.params === 'object'
      ? (o.params as Record<string, unknown>)
      : {};
  const params: SkillToolDefinition['params'] = {};
  for (const [k, v] of Object.entries(paramsRaw)) {
    if (!v || typeof v !== 'object') continue;
    // 参数名规范化：去空白，空格/连字符 → 下划线（避免 location info 这类误键）
    const key = String(k || '')
      .trim()
      .replace(/[\s-]+/g, '_');
    if (!key) continue;
    const p = v as Record<string, unknown>;
    const type = String(p.type || 'fixed') as SkillToolDefinition['params'][string]['type'];
    const allowedGenerate = [
      'out_order_no',
      'out_trade_no',
      'out_refund_no',
      'order_efficient_time',
      'total_amount_default',
      'today_yyyymmdd',
      'biz_serial',
    ] as const;
    let generate =
      typeof p.generate === 'string' &&
      (allowedGenerate as readonly string[]).includes(p.generate)
        ? (p.generate as (typeof allowedGenerate)[number])
        : undefined;
    // 选了「自动生成」但未带 generate 时，按参数名推断
    if (type === 'generate' && !generate) {
      if (key === 'out_trade_no') generate = 'out_trade_no';
      else if (key === 'out_order_no') generate = 'out_order_no';
      else if (key === 'out_refund_no') generate = 'out_refund_no';
      else if (key === 'order_efficient_time') generate = 'order_efficient_time';
      else if (key === 'total_amount' || key === 'refund_amount') {
        generate = 'total_amount_default';
      } else {
        generate = 'out_order_no';
      }
    }
    let value = p.value;
    // location_info 误填成纯 IP 字符串时，收成对象
    if (
      key === 'location_info' &&
      type === 'fixed' &&
      typeof value === 'string' &&
      value.trim() &&
      !value.trim().startsWith('{')
    ) {
      value = { request_ip: value.trim() };
    }
    params[key] = {
      type:
        type === 'debug' ||
        type === 'generate' ||
        type === 'context' ||
        type === 'omit' ||
        type === 'fixed'
          ? type
          : 'fixed',
      value,
      contextKey: typeof p.contextKey === 'string' ? p.contextKey : undefined,
      generate,
      asArray: p.asArray === true ? true : undefined,
      optional: p.optional === true ? true : undefined,
      any_of_group:
        typeof p.any_of_group === 'string' && p.any_of_group.trim()
          ? p.any_of_group.trim().slice(0, 64)
          : typeof p.anyOfGroup === 'string' && p.anyOfGroup.trim()
            ? p.anyOfGroup.trim().slice(0, 64)
            : undefined,
    };
  }
  return {
    id,
    label: String(o.label || id).trim(),
    api_id,
    api_path:
      typeof o.api_path === 'string' && o.api_path.trim()
        ? o.api_path.trim()
        : undefined,
    executor:
      o.executor === 'file_loader' ? 'file_loader' : 'platform_debug',
    side_effect: o.side_effect === 'read' ? 'read' : 'write',
    require_confirm: Boolean(o.require_confirm),
    triggers: Array.isArray(o.triggers)
      ? o.triggers.map((x) => String(x).trim()).filter(Boolean)
      : undefined,
    omit_fields: Array.isArray(o.omit_fields)
      ? o.omit_fields.map((x) => String(x))
      : undefined,
    params,
    capture: Array.isArray(o.capture)
      ? o.capture.map((x) => String(x))
      : undefined,
  };
}

function normalizeDefinition(raw: unknown, fallbackId?: string): SkillDefinition | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id || fallbackId || '').trim();
  if (!id) return null;

  const tools = Array.isArray(o.tools)
    ? (o.tools.map(normalizeTool).filter(Boolean) as SkillToolDefinition[])
    : [];

  const kind: SkillDefinition['kind'] =
    o.kind === 'template'
      ? 'template'
      : o.kind === 'artifact'
        ? 'artifact'
        : 'assembled';
  const sourceRaw = String(o.source || '').trim();
  const source: SkillDefinition['source'] =
    sourceRaw === 'imported_package' ||
    sourceRaw === 'platform_assembled' ||
    sourceRaw === 'builtin_template'
      ? sourceRaw
      : kind === 'template' || kind === 'artifact'
        ? 'builtin_template'
        : 'platform_assembled';

  return {
    id,
    displayName: String(o.displayName || id).trim(),
    description: String(o.description || '').trim(),
    category: skillCategoryForStorage(
      typeof o.category === 'string' ? o.category : ''
    ),
    provider: skillProviderForStorage(
      typeof o.provider === 'string' ? o.provider : ''
    ),
    logo: normalizeSkillLogoForSave(
      typeof o.logo === 'string' ? o.logo : ''
    ),
    kind,
    template:
      kind === 'template'
        ? String(o.template || id).trim() || id
        : undefined,
    source,
    version:
      typeof o.version === 'string' && o.version.trim()
        ? o.version.trim().slice(0, 32)
        : undefined,
    package_hash:
      typeof o.package_hash === 'string' && o.package_hash.trim()
        ? o.package_hash.trim().slice(0, 128)
        : undefined,
    instructions:
      typeof o.instructions === 'string' && o.instructions.trim()
        ? o.instructions.trim().slice(0, 20000)
        : undefined,
    connectors: (() => {
      const parsed = parseSkillConnectorsManifest(o.connectors);
      return (
        parsed.connectors ||
        normalizeSkillConnectors(o.connectors) ||
        undefined
      );
    })(),
    connector_policy:
      normalizeSkillConnectorPolicy(o.connector_policy) ||
      parseSkillConnectorsManifest(o.connectors).connector_policy,
    connectors_override:
      o.connectors_override === true || o.connectors_override === 1,
    rag_mode:
      o.rag_mode != null && String(o.rag_mode).trim()
        ? normalizeSkillRagMode(o.rag_mode)
        : tools.length === 0
          ? 'on_demand'
          : undefined,
    knowledge_domains: parseSkillKnowledgeDomains(o.knowledge_domains),
    agent: parseSkillAgentPolicy(o.agent),
    composes: normalizeComposes(o.composes),
    enabled: o.enabled !== false && o.enabled !== 0,
    published: o.published === true || o.published === 1,
    published_at:
      typeof o.published_at === 'string' && o.published_at.trim()
        ? o.published_at.trim()
        : undefined,
    env: 'test',
    credentials_source: normalizeSkillCredentialsSource(o.credentials_source),
    max_amount_fen: clampAmount(o.max_amount_fen, 100),
    tools,
    help_suggestions: Array.isArray(o.help_suggestions)
      ? o.help_suggestions.map((s) => String(s).trim()).filter(Boolean)
      : [],
  };
}

async function readRawMap(): Promise<Record<string, unknown>> {
  await ensureSystemConfigTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT config_value FROM system_config WHERE config_key = ? LIMIT 1',
      [CONFIG_KEY]
    );
    if (rows[0]?.config_value) {
      try {
        const parsed = JSON.parse(String(rows[0].config_value)) as StoredShape;
        storeRemovedIds = Array.isArray(parsed.removed_ids)
          ? parsed.removed_ids
              .map((id) => String(id || '').trim())
              .filter(Boolean)
          : [];
        if (parsed.skills && typeof parsed.skills === 'object') {
          return parsed.skills as Record<string, unknown>;
        }
      } catch {
        storeRemovedIds = [];
      }
    } else {
      storeRemovedIds = [];
    }
    return {};
  } finally {
    conn.release();
  }
}

async function writeRawMap(skills: Record<string, SkillDefinition>): Promise<void> {
  await ensureSystemConfigTable();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `INSERT INTO system_config (config_key, config_value, config_type, description, is_encrypted)
       VALUES (?, ?, 'json', 'OxAgent Skill 结构化定义', FALSE)
       ON DUPLICATE KEY UPDATE config_value = VALUES(config_value), updated_at = NOW()`,
      [
        CONFIG_KEY,
        JSON.stringify({
          skills,
          removed_ids: storeRemovedIds,
        }),
      ]
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/Data too long for column ['`]?config_value/i.test(msg)) {
      throw new Error(
        'Skill 定义写入失败：config_value 列过短。请执行 scripts/migrations/alter-system-config-value-mediumtext.sql（或重启服务以自动 ALTER 为 MEDIUMTEXT）后重试'
      );
    }
    throw e;
  } finally {
    conn.release();
  }
}

/** 从旧 ox_skills 合并运营开关到种子定义 */
async function mergeLegacyFlags(def: SkillDefinition): Promise<SkillDefinition> {
  await ensureSystemConfigTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT config_value FROM system_config WHERE config_key = ? LIMIT 1',
      [LEGACY_CONFIG_KEY]
    );
    if (!rows[0]?.config_value) return def;
    try {
      const parsed = JSON.parse(String(rows[0].config_value)) as StoredShape;
      const legacy = parsed.skills?.[def.id];
      if (!legacy || typeof legacy !== 'object') return def;
      const L = legacy as Record<string, unknown>;
      const next = { ...def };
      if (L.enabled !== undefined) next.enabled = L.enabled !== false && L.enabled !== 0;
      if (L.max_amount_fen != null) next.max_amount_fen = clampAmount(L.max_amount_fen, def.max_amount_fen);
      // 旧开关映射到工具 confirm
      if (L.require_confirm_close !== undefined) {
        next.tools = next.tools.map((t) =>
          t.id === 'counter_order_close'
            ? {
                ...t,
                require_confirm:
                  L.require_confirm_close !== false && L.require_confirm_close !== 0,
              }
            : t
        );
      }
      if (L.require_confirm_refund !== undefined) {
        next.tools = next.tools.map((t) =>
          t.id === 'refund_create'
            ? {
                ...t,
                require_confirm:
                  L.require_confirm_refund !== false && L.require_confirm_refund !== 0,
              }
            : t
        );
      }
      return next;
    } catch {
      return def;
    }
  } finally {
    conn.release();
  }
}

async function findPublishedApiIdByPath(apiPath: string): Promise<string | null> {
  const pathNorm = apiPath.trim();
  if (!pathNorm) return null;
  try {
    const conn = await getMysqlConnection();
    try {
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT api_id FROM lkl_api_config
         WHERE is_active = 1
           AND COALESCE(publish_status, 'published') = 'published'
           AND (path = ? OR path = ?)
         ORDER BY updated_at DESC
         LIMIT 1`,
        [pathNorm, pathNorm.startsWith('/') ? pathNorm.slice(1) : `/${pathNorm}`]
      );
      const id = rows[0]?.api_id;
      return id != null ? String(id) : null;
    } finally {
      conn.release();
    }
  } catch {
    return null;
  }
}

/**
 * 若工具声明了 api_path，且当前 api_id 在库中不存在，则按 path 对齐已上架档案。
 * 用于导入后档案为随机 api_id 的场景，不写死具体 id。
 */
async function rebindToolsApiIdsByPath(
  def: SkillDefinition
): Promise<{ def: SkillDefinition; changed: boolean }> {
  if (!def.tools.some((t) => t.api_path?.trim())) {
    return { def, changed: false };
  }
  let changed = false;
  const tools: SkillToolDefinition[] = [];
  for (const tool of def.tools) {
    const pathHint = tool.api_path?.trim();
    if (!pathHint) {
      tools.push(tool);
      continue;
    }
    let idExists = false;
    try {
      const conn = await getMysqlConnection();
      try {
        const [rows] = await conn.execute<RowDataPacket[]>(
          `SELECT api_id FROM lkl_api_config
           WHERE api_id = ? AND is_active = 1
             AND COALESCE(publish_status, 'published') = 'published'
           LIMIT 1`,
          [tool.api_id]
        );
        idExists = Boolean(rows[0]);
      } finally {
        conn.release();
      }
    } catch {
      idExists = false;
    }
    if (idExists) {
      tools.push(tool);
      continue;
    }
    const resolved = await findPublishedApiIdByPath(pathHint);
    if (resolved && resolved !== tool.api_id) {
      changed = true;
      tools.push({ ...tool, api_id: resolved });
    } else {
      tools.push(tool);
    }
  }
  return { def: changed ? { ...def, tools } : def, changed };
}

/** 包内 skill.yaml.tools 优先于 TS 种子（API 配置真相源） */
async function seedWithPackageTools(
  skillId: string,
  seedFn: () => SkillDefinition
): Promise<SkillDefinition> {
  const seed = seedFn();
  const fromPkg = await loadSkillPackageFromRepo(skillId);
  if (!fromPkg?.tools?.length) return seed;
  return {
    ...seed,
    tools: fromPkg.tools,
    version: fromPkg.version || seed.version,
    displayName: fromPkg.displayName || seed.displayName,
    description: fromPkg.description || seed.description,
    connectors: fromPkg.connectors?.length
      ? fromPkg.connectors
      : seed.connectors,
    connector_policy:
      fromPkg.connector_policy || seed.connector_policy,
    credentials_source:
      fromPkg.credentials_source || seed.credentials_source,
    agent: fromPkg.agent || seed.agent,
    help_suggestions: fromPkg.help_suggestions?.length
      ? fromPkg.help_suggestions
      : seed.help_suggestions,
    max_amount_fen: fromPkg.max_amount_fen || seed.max_amount_fen,
    env: fromPkg.env || seed.env,
    source: 'imported_package',
  };
}

async function ensureSeeded(): Promise<Record<string, SkillDefinition>> {
  const raw = await readRawMap();
  const map: Record<string, SkillDefinition> = {};
  for (const [id, val] of Object.entries(raw)) {
    const n = normalizeDefinition(val, id);
    if (n) map[id] = n;
  }

  // 聚合收银台全流程：标准产品组包（从旧 template / 组装迁移）
  {
    const mdInstructions = await loadSkillMdInstructions('counter-checkout');
    if (!map['counter-checkout'] && !isSkillRemoved('counter-checkout')) {
      let seed = await seedWithPackageTools(
        'counter-checkout',
        seedCounterCheckoutDefinition
      );
      if (mdInstructions) seed.instructions = mdInstructions;
      seed = await mergeLegacyFlags(seed);
      map['counter-checkout'] = seed;
      await writeRawMap(map);
    } else {
      const seed = await seedWithPackageTools(
        'counter-checkout',
        seedCounterCheckoutDefinition
      );
      if (mdInstructions) seed.instructions = mdInstructions;
      const cur = map['counter-checkout'];
      const deprecatedWeak = new Set([
        '收银台',
        '下单',
        '查询',
        '查一下',
        '查下',
      ]);
      let dirty = false;
      let next = cur;
      if (cur.kind !== 'assembled') {
        next = { ...next, kind: 'assembled' };
        dirty = true;
      }
      if (seed.source && cur.source !== seed.source) {
        next = { ...next, source: seed.source };
        dirty = true;
      }
      if (seed.version && cur.version !== seed.version) {
        next = { ...next, version: seed.version };
        dirty = true;
      }
      if (seed.displayName && cur.displayName !== seed.displayName) {
        next = { ...next, displayName: seed.displayName };
        dirty = true;
      }
      if (seed.description && cur.description !== seed.description) {
        next = { ...next, description: seed.description };
        dirty = true;
      }
      if (seed.agent && JSON.stringify(cur.agent || null) !== JSON.stringify(seed.agent)) {
        next = { ...next, agent: seed.agent };
        dirty = true;
      }
      if (seed.instructions && cur.instructions !== seed.instructions) {
        next = { ...next, instructions: seed.instructions };
        dirty = true;
      }
      // 包内 tools 为真相源：有包则整表对齐；否则仅收敛弱触发词
      if (seed.tools.length) {
        const same =
          JSON.stringify(cur.tools || []) === JSON.stringify(seed.tools);
        if (!same) {
          next = { ...next, tools: seed.tools };
          dirty = true;
        }
      } else if (cur.tools?.length) {
        const tools = cur.tools.map((t) => {
          let triggers = Array.isArray(t.triggers) ? [...t.triggers] : [];
          const before = triggers.join('\0');
          triggers = triggers.filter((w) => w && !deprecatedWeak.has(w.trim()));
          if (triggers.join('\0') !== before) {
            dirty = true;
            return { ...t, triggers };
          }
          return t;
        });
        next = { ...next, tools };
      }
      if (seed.provider && !String(next.provider || '').trim()) {
        next = { ...next, provider: seed.provider };
        dirty = true;
      }
      if (
        seed.credentials_source &&
        cur.credentials_source !== seed.credentials_source
      ) {
        next = { ...next, credentials_source: seed.credentials_source };
        dirty = true;
      }
      if (!next.connectors_override) {
        const connectors = resolveSkillConnectors({
          ...next,
          connectors: seed.connectors,
          tools: next.tools?.length ? next.tools : seed.tools,
        });
        if (
          connectors.length &&
          JSON.stringify(next.connectors || []) !== JSON.stringify(connectors)
        ) {
          next = { ...next, connectors };
          dirty = true;
        }
      }
      if (dirty) {
        map['counter-checkout'] = next;
        await writeRawMap(map);
      }
    }
  }

  await upsertBuiltinGuidanceSeed(
    map,
    'lakala-notify-verify',
    seedLakalaNotifyVerifyDefinition
  );

  // 拉卡拉开放平台薄调用指引
  {
    const mdInstructions = await loadSkillMdInstructions('lakala-open-invoke');
    if (!map['lakala-open-invoke'] && !isSkillRemoved('lakala-open-invoke')) {
      const seed = seedLakalaOpenInvokeDefinition();
      if (mdInstructions) seed.instructions = mdInstructions;
      map['lakala-open-invoke'] = seed;
      await writeRawMap(map);
    } else {
      const cur = map['lakala-open-invoke'];
      if (!cur.connectors_override) {
        const connectors = resolveSkillConnectors(cur);
        if (
          connectors.length &&
          JSON.stringify(cur.connectors || []) !== JSON.stringify(connectors)
        ) {
          map['lakala-open-invoke'] = { ...cur, connectors };
          await writeRawMap(map);
        }
      }
    }
  }

  // 聚合扫码 / 结算 / 分账产品组（包内 tools 优先）
  for (const item of [
    {
      id: 'lakala-scanpay' as const,
      seedFn: seedLakalaScanpayDefinition,
    },
    {
      id: 'lakala-settle' as const,
      seedFn: seedLakalaSettleDefinition,
    },
    {
      id: 'lakala-split' as const,
      seedFn: seedLakalaSplitDefinition,
    },
    {
      id: 'ledger-order-split' as const,
      seedFn: seedLedgerOrderSplitDefinition,
    },
    {
      id: 'ledger-balance-split' as const,
      seedFn: seedLedgerBalanceSplitDefinition,
    },
    {
      id: 'ledger-onboarding' as const,
      seedFn: seedLedgerOnboardingDefinition,
    },
  ]) {
    const mdInstructions = await loadSkillMdInstructions(item.id);
    if (!map[item.id]) {
      if (isSkillRemoved(item.id)) continue;
      const seed = await seedWithPackageTools(item.id, item.seedFn);
      if (mdInstructions) seed.instructions = mdInstructions;
      const rebound = await rebindToolsApiIdsByPath(seed);
      map[item.id] = rebound.def;
      await writeRawMap(map);
    } else {
      const cur = map[item.id]!;
      const seed = await seedWithPackageTools(item.id, item.seedFn);
      if (mdInstructions) seed.instructions = mdInstructions;
      let next = cur;
      let dirty = false;
      if (seed.tools.length) {
        const same =
          JSON.stringify(cur.tools || []) === JSON.stringify(seed.tools);
        if (!same) {
          next = { ...next, tools: seed.tools };
          dirty = true;
        }
      } else if (!(cur.tools?.length) && seed.tools.length) {
        next = { ...next, tools: seed.tools };
        dirty = true;
      }
      if (seed.source && cur.source !== seed.source) {
        next = { ...next, source: seed.source };
        dirty = true;
      }
      if (seed.version && cur.version !== seed.version) {
        next = { ...next, version: seed.version };
        dirty = true;
      }
      if (seed.displayName && cur.displayName !== seed.displayName) {
        next = { ...next, displayName: seed.displayName };
        dirty = true;
      }
      if (seed.description && cur.description !== seed.description) {
        next = { ...next, description: seed.description };
        dirty = true;
      }
      if (!next.connectors_override) {
        const connectors = resolveSkillConnectors({
          ...next,
          connectors: seed.connectors,
          tools: next.tools?.length ? next.tools : seed.tools,
        });
        if (
          connectors.length &&
          JSON.stringify(next.connectors || []) !== JSON.stringify(connectors)
        ) {
          next = { ...next, connectors };
          dirty = true;
        }
      }
      if (seed.instructions && seed.instructions !== cur.instructions) {
        next = { ...next, instructions: seed.instructions };
        dirty = true;
      }
      if (
        seed.credentials_source &&
        cur.credentials_source !== seed.credentials_source
      ) {
        next = { ...next, credentials_source: seed.credentials_source };
        dirty = true;
      }
      if (dirty) {
        const rebound = await rebindToolsApiIdsByPath(next);
        map[item.id] = rebound.def;
        await writeRawMap(map);
      }
    }
  }

  // 对账 Skill：包内 tools 优先；再按 api_path 对齐真实档案 api_id
  {
    const mdInstructions = await loadSkillMdInstructions('recon-download-center');
    if (
      !map['recon-download-center'] &&
      !isSkillRemoved('recon-download-center')
    ) {
      const seed = await seedWithPackageTools(
        'recon-download-center',
        seedReconDownloadCenterDefinition
      );
      if (mdInstructions) seed.instructions = mdInstructions;
      const rebound = await rebindToolsApiIdsByPath(seed);
      map['recon-download-center'] = rebound.def;
      await writeRawMap(map);
    } else {
      const cur = map['recon-download-center'];
      const seed = await seedWithPackageTools(
        'recon-download-center',
        seedReconDownloadCenterDefinition
      );
      if (mdInstructions) seed.instructions = mdInstructions;
      let next = cur;
      let dirty = false;
      if (
        cur.tools.some(
          (t) =>
            t.id === 'recon_html_report' || t.api_id === 'recon_html_report'
        )
      ) {
        dirty = true;
      }
    const toolsMerged = cur.tools
      .filter(
        (t) =>
          t.id !== 'recon_html_report' && t.api_id !== 'recon_html_report'
      )
      .map((t) => {
      const seedTool = seed.tools.find((s) => s.id === t.id);
      if (!seedTool) return t;
      let changed = false;
      let api_path = t.api_path;
      if (seedTool.api_path && !t.api_path) {
        api_path = seedTool.api_path;
        changed = true;
      }
      const triggerSet = new Set(
        (Array.isArray(t.triggers) ? t.triggers : []).map((w) => w.trim()).filter(Boolean)
      );
      const beforeTriggers = triggerSet.size;
      for (const w of seedTool.triggers || []) {
        if (w?.trim()) triggerSet.add(w.trim());
      }
      const triggers = [...triggerSet];
      const captureSet = new Set(
        (Array.isArray(t.capture) ? t.capture : []).map((w) => w.trim()).filter(Boolean)
      );
      const beforeCapture = captureSet.size;
      for (const w of seedTool.capture || []) {
        if (w?.trim()) captureSet.add(w.trim());
      }
      const capture = [...captureSet];
      let omit_fields = t.omit_fields;
      if (seedTool.omit_fields?.length) {
        const omitSet = new Set([...(t.omit_fields || []), ...seedTool.omit_fields]);
        const nextOmit = [...omitSet];
        if (nextOmit.length !== (t.omit_fields || []).length) {
          omit_fields = nextOmit;
          changed = true;
        }
      }
      let params = t.params;
      // 种子 params 字段级合并（asArray / contextKey / filePath 等）
      if (seedTool.params) {
        let paramsChanged = false;
        const mergedParams = { ...(t.params || {}) };
        for (const [pk, seedSrc] of Object.entries(seedTool.params)) {
          const curSrc = mergedParams[pk];
          if (!curSrc) {
            mergedParams[pk] = { ...seedSrc };
            paramsChanged = true;
            continue;
          }
          const nextSrc = { ...curSrc };
          let fieldChanged = false;
          // 种子类型变更时整段覆盖（如 fixed→context、去掉 asArray）
          if (seedSrc.type && seedSrc.type !== curSrc.type) {
            mergedParams[pk] = { ...seedSrc };
            paramsChanged = true;
            continue;
          }
          if (seedSrc.asArray === true && curSrc.asArray !== true) {
            nextSrc.asArray = true;
            fieldChanged = true;
          } else if (seedSrc.asArray !== true && curSrc.asArray === true) {
            delete nextSrc.asArray;
            fieldChanged = true;
          }
          if (seedSrc.contextKey && seedSrc.contextKey !== curSrc.contextKey) {
            nextSrc.contextKey = seedSrc.contextKey;
            fieldChanged = true;
          }
          if (
            seedSrc.generate &&
            seedSrc.generate !== curSrc.generate
          ) {
            nextSrc.generate = seedSrc.generate;
            fieldChanged = true;
          }
          if (
            seedSrc.type === 'fixed' &&
            seedSrc.value !== undefined &&
            seedSrc.value !== curSrc.value
          ) {
            nextSrc.value = seedSrc.value;
            fieldChanged = true;
          }
          if (fieldChanged) {
            mergedParams[pk] = nextSrc;
            paramsChanged = true;
          }
        }
        // 种子已去掉的键：查询工具勿再绑 dateFrom→账单 startDate
        if (
          t.id === 'nbill_query_task_list' ||
          /queryTaskList/i.test(t.api_path || '')
        ) {
          for (const drop of ['dateFrom', 'dateTo', 'date_from', 'date_to']) {
            if (mergedParams[drop] && !(drop in seedTool.params)) {
              delete mergedParams[drop];
              paramsChanged = true;
            }
          }
        }
        if (paramsChanged) {
          params = mergedParams;
          changed = true;
        }
      }
      let executor = t.executor;
      if (seedTool.executor && t.executor !== seedTool.executor) {
        executor = seedTool.executor;
        changed = true;
      }
      if (
        triggers.length !== beforeTriggers ||
        capture.length !== beforeCapture ||
        changed
      ) {
        dirty = true;
        return { ...t, api_path, triggers, capture, omit_fields, params, executor };
      }
      return api_path !== t.api_path ? { ...t, api_path } : t;
    });
    // 种子有而库中缺的工具（如 OSS）补齐
    const missingTools = seed.tools.filter(
      (s) => !toolsMerged.some((t) => t.id === s.id)
    );
    if (missingTools.length) {
      dirty = true;
    }
    if (dirty) {
      next = { ...cur, tools: [...toolsMerged, ...missingTools] };
    }
    if (seed.version && seed.version !== cur.version) {
      next = { ...next, version: seed.version };
      dirty = true;
    }
    if (seed.source && seed.source !== cur.source) {
      next = { ...next, source: seed.source };
      dirty = true;
    }
    if (seed.description && seed.description !== cur.description) {
      next = { ...next, description: seed.description };
      dirty = true;
    }
    if (seed.provider && !String(cur.provider || next.provider || '').trim()) {
      next = { ...next, provider: seed.provider };
      dirty = true;
    }
    if (!next.connectors_override) {
      const connectors = resolveSkillConnectors(next);
      if (
        connectors.length &&
        JSON.stringify(next.connectors || []) !== JSON.stringify(connectors)
      ) {
        next = { ...next, connectors };
        dirty = true;
      }
    }
    if (seed.instructions && seed.instructions !== cur.instructions) {
      next = { ...next, instructions: seed.instructions };
      dirty = true;
    }
    if (seed.agent) {
      // 仅补缺：勿覆盖运营已保存的 agent 策略
      if (!cur.agent || Object.keys(cur.agent).length === 0) {
        next = { ...next, agent: seed.agent };
        dirty = true;
      }
    }
    // composes：仅补缺
    if (seed.composes?.length && !(cur.composes && cur.composes.length)) {
      next = { ...next, composes: seed.composes };
      dirty = true;
    }
    // help_suggestions：种子有而库中缺的补齐
    if (seed.help_suggestions?.length) {
      const helpSet = new Set(cur.help_suggestions || []);
      let helpChanged = false;
      for (const s of seed.help_suggestions) {
        if (s && !helpSet.has(s)) {
          helpSet.add(s);
          helpChanged = true;
        }
      }
      if (helpChanged) {
        next = { ...next, help_suggestions: [...helpSet] };
        dirty = true;
      }
    }
    const rebound = await rebindToolsApiIdsByPath(next);
    if (dirty || rebound.changed) {
      map['recon-download-center'] = rebound.def;
      await writeRawMap(map);
    }
    }
  }

  // 产物型预置：表格 HTML 报告
  {
    const mdInstructions = await loadSkillMdInstructions(
      'spreadsheet-html-report'
    );
    if (
      !map['spreadsheet-html-report'] &&
      !isSkillRemoved('spreadsheet-html-report')
    ) {
      const seed = seedSpreadsheetHtmlReportDefinition();
      if (mdInstructions) seed.instructions = mdInstructions;
      map['spreadsheet-html-report'] = seed;
      await writeRawMap(map);
    } else {
      const cur = map['spreadsheet-html-report'];
      const seed = seedSpreadsheetHtmlReportDefinition();
      if (mdInstructions) seed.instructions = mdInstructions;
      let next = cur;
      let dirty = false;
      if (cur.kind !== 'artifact') {
        next = { ...next, kind: 'artifact' };
        dirty = true;
      }
      if (seed.version && seed.version !== cur.version) {
        next = { ...next, version: seed.version };
        dirty = true;
      }
      if (seed.description && seed.description !== cur.description) {
        next = { ...next, description: seed.description };
        dirty = true;
      }
      if (seed.instructions && seed.instructions !== cur.instructions) {
        next = { ...next, instructions: seed.instructions };
        dirty = true;
      }
      if (seed.agent && (!cur.agent || Object.keys(cur.agent).length === 0)) {
        next = { ...next, agent: seed.agent };
        dirty = true;
      }
      // 系统预置产物 Skill：默认启用，否则 handoff / Auto 路由会被跳过，模型易编造假报告链接
      if (!cur.enabled) {
        next = { ...next, enabled: true };
        dirty = true;
      }
      if (cur.agent?.prefer_llm_plan !== false) {
        next = {
          ...next,
          agent: { ...(next.agent || cur.agent || {}), prefer_llm_plan: false },
        };
        dirty = true;
      }
      const missingTools = seed.tools.filter(
        (s) => !cur.tools.some((t) => t.id === s.id)
      );
      if (missingTools.length) {
        next = { ...next, tools: [...(next.tools || cur.tools), ...missingTools] };
        dirty = true;
      }
      // 合并种子工具：any_of_group / optional / triggers
      {
        const baseTools = next.tools || cur.tools;
        let toolsChanged = false;
        const mergedTools = baseTools.map((t) => {
          const seedTool = seed.tools.find((s) => s.id === t.id);
          if (!seedTool) return t;
          let changed = false;
          let params = t.params;
          if (seedTool.params) {
            const nextParams = { ...(t.params || {}) };
            for (const [pk, seedSrc] of Object.entries(seedTool.params)) {
              const curSrc = nextParams[pk];
              if (!curSrc) {
                nextParams[pk] = { ...seedSrc };
                changed = true;
                continue;
              }
              const patch = { ...curSrc };
              let fieldChanged = false;
              if (seedSrc.any_of_group && seedSrc.any_of_group !== curSrc.any_of_group) {
                patch.any_of_group = seedSrc.any_of_group;
                fieldChanged = true;
              }
              if (seedSrc.optional === true && curSrc.optional !== true) {
                patch.optional = true;
                fieldChanged = true;
              }
              if (fieldChanged) {
                nextParams[pk] = patch;
                changed = true;
              }
            }
            if (changed) params = nextParams;
          }
          const triggerSet = new Set(
            (Array.isArray(t.triggers) ? t.triggers : [])
              .map((w) => w.trim())
              .filter(Boolean)
          );
          const before = triggerSet.size;
          for (const w of seedTool.triggers || []) {
            if (w?.trim()) triggerSet.add(w.trim());
          }
          const triggers = [...triggerSet];
          if (triggers.length !== before) changed = true;
          if (!changed) return t;
          toolsChanged = true;
          return { ...t, params, triggers };
        });
        if (toolsChanged) {
          next = { ...next, tools: mergedTools };
          dirty = true;
        }
      }
      if (seed.help_suggestions?.length) {
        const helpSet = new Set(cur.help_suggestions || []);
        let helpChanged = false;
        for (const s of seed.help_suggestions) {
          if (s && !helpSet.has(s)) {
            helpSet.add(s);
            helpChanged = true;
          }
        }
        if (helpChanged) {
          next = { ...next, help_suggestions: [...helpSet] };
          dirty = true;
        }
      }
      if (dirty) {
        map['spreadsheet-html-report'] = next;
        await writeRawMap(map);
      }
    }
  }

  // 平台标配产物型：表格问答 / 对比报告 / 链接读取
  await upsertBuiltinArtifactSeed(map, 'spreadsheet-qa', seedSpreadsheetQaDefinition);
  await upsertBuiltinArtifactSeed(
    map,
    'spreadsheet-compare-report',
    seedSpreadsheetCompareReportDefinition
  );
  await upsertBuiltinArtifactSeed(map, 'link-reader', seedLinkReaderDefinition);

  // 支付中台场景：远程 MCP 指导 Skill（对话上架）
  await upsertBuiltinGuidanceSeed(
    map,
    'merchant-due-diligence',
    seedMerchantDueDiligenceDefinition
  );
  await upsertBuiltinGuidanceSeed(
    map,
    'merchant-license-ocr',
    seedMerchantLicenseOcrDefinition
  );
  await upsertBuiltinGuidanceSeed(
    map,
    'channel-alipay-demo',
    seedChannelAlipayDemoDefinition
  );
  await upsertBuiltinGuidanceSeed(
    map,
    'channel-unionpay-demo',
    seedChannelUnionpayDemoDefinition
  );
  await upsertBuiltinGuidanceSeed(
    map,
    'merchant-risk-screen',
    seedMerchantRiskScreenDefinition
  );
  await upsertBuiltinGuidanceSeed(
    map,
    'yeepay-yop-guide',
    seedYeepayYopGuideDefinition
  );
  await upsertSpecialIndustryPreReviewSeed(map);

  // 交易 / 下载中心产品组：确保对话可选且对客上架
  for (const id of [
    'counter-checkout',
    'lakala-scanpay',
    'recon-download-center',
    'lakala-settle',
    'lakala-split',
    'ledger-order-split',
    'ledger-balance-split',
    'ledger-onboarding',
  ] as const) {
    const cur = map[id];
    if (!cur) continue;
    if (cur.enabled && cur.published) continue;
    map[id] = {
      ...cur,
      enabled: true,
      published: true,
      published_at: cur.published_at || new Date().toISOString(),
    };
    await writeRawMap(map);
  }

  // 仓库 skills/{id} → uploads zip，运营台「包内容」可浏览
  {
    let pkgDirty = false;
    for (const id of PRODUCT_SKILL_PACKAGE_IDS) {
      const synced = await syncRepoSkillPackage(id, { force: true });
      if (!synced.ok || !synced.package_hash) continue;
      const cur = map[id];
      if (!cur) continue;
      if (
        cur.source !== 'imported_package' ||
        cur.package_hash !== synced.package_hash
      ) {
        map[id] = {
          ...cur,
          source: 'imported_package',
          package_hash: synced.package_hash,
        };
        pkgDirty = true;
      }
    }
    if (pkgDirty) await writeRawMap(map);
  }

  // 全量补全 connectors（正式字段 / api_id / instructions 回退）；运营覆盖不改
  {
    let any = false;
    for (const [id, cur] of Object.entries(map)) {
      if (cur.connectors_override) continue;
      const connectors = resolveSkillConnectors(cur);
      if (
        !connectors.length ||
        JSON.stringify(cur.connectors || []) === JSON.stringify(connectors)
      ) {
        continue;
      }
      map[id] = { ...cur, connectors };
      any = true;
    }
    if (any) await writeRawMap(map);
  }

  return map;
}

async function upsertBuiltinGuidanceSeed(
  map: Record<string, SkillDefinition>,
  skillId: string,
  seedFn: () => SkillDefinition
): Promise<void> {
  if (isSkillRemoved(skillId)) return;
  const seed = seedFn();
  if (!map[skillId]) {
    map[skillId] = seed;
    await writeRawMap(map);
    return;
  }
  const cur = map[skillId]!;
  let next = cur;
  let dirty = false;
  if (!cur.enabled || !cur.published) {
    next = {
      ...next,
      enabled: true,
      published: true,
      published_at: cur.published_at || new Date().toISOString(),
    };
    dirty = true;
  }
  if (
    seed.instructions &&
    (!cur.instructions || !/connector_id/i.test(cur.instructions))
  ) {
    next = { ...next, instructions: seed.instructions };
    dirty = true;
  }
  if (cur.description !== seed.description) {
    next = { ...next, description: seed.description };
    dirty = true;
  }
  if (cur.displayName !== seed.displayName) {
    next = { ...next, displayName: seed.displayName };
    dirty = true;
  }
  if (seed.provider && !String(cur.provider || '').trim()) {
    next = { ...next, provider: seed.provider };
    dirty = true;
  }
  if (!next.connectors_override) {
    const connectors = resolveSkillConnectors({
      ...next,
      connectors: seed.connectors?.length ? seed.connectors : next.connectors,
      instructions: next.instructions || seed.instructions,
    });
    if (
      connectors.length &&
      JSON.stringify(next.connectors || []) !== JSON.stringify(connectors)
    ) {
      next = { ...next, connectors };
      dirty = true;
    }
  }
  if ((cur.tools?.length || 0) > 0) {
    // 指导类应无 API tools；若被误改成有 tools 则收回
    next = { ...next, tools: [] };
    dirty = true;
  }
  if (dirty) {
    map[skillId] = next;
    await writeRawMap(map);
  }
}

/** 特殊行业初审：注入仓库 SKILL.md，并落盘包内 references 供 read_skill_reference */
async function upsertSpecialIndustryPreReviewSeed(
  map: Record<string, SkillDefinition>
): Promise<void> {
  const skillId = 'special-industry-pre-review';
  if (isSkillRemoved(skillId)) return;
  const seed = seedSpecialIndustryPreReviewDefinition();
  const md = await loadSkillMdInstructions(skillId, 20_000);
  if (md) seed.instructions = md;

  try {
    const root = path.join(process.cwd(), 'skills', skillId);
    const zip = new JSZip();
    const skillMd = await readFile(path.join(root, 'SKILL.md'));
    const standards = await readFile(
      path.join(root, 'references', 'admission-standards.md')
    );
    zip.file('SKILL.md', skillMd);
    zip.file('references/admission-standards.md', standards);
    try {
      const skillYaml = await readFile(path.join(root, 'skill.yaml'));
      zip.file('skill.yaml', skillYaml);
    } catch {
      /* skill.yaml 可选 */
    }
    const buf = Buffer.from(await zip.generateAsync({ type: 'uint8array' }));
    await saveSkillPackage(skillId, buf);
    seed.package_hash = undefined;
    seed.source = 'platform_assembled';
  } catch (error) {
    console.warn(
      '[skills] special-industry-pre-review package sync skipped:',
      error instanceof Error ? error.message : error
    );
  }

  const cur = map[skillId];
  if (!cur) {
    map[skillId] = seed;
    await writeRawMap(map);
    return;
  }
  map[skillId] = {
    ...cur,
    displayName: seed.displayName,
    description: seed.description,
    category: seed.category,
    provider: seed.provider || cur.provider || '',
    instructions: seed.instructions,
    help_suggestions: seed.help_suggestions,
    ...(cur.connectors_override
      ? {
          connectors: cur.connectors,
          connector_policy: cur.connector_policy,
          connectors_override: true,
        }
      : {
          connectors: seed.connectors,
          connector_policy: seed.connector_policy,
          connectors_override: false,
        }),
    tools: [],
    kind: 'assembled',
    source: seed.source || cur.source,
    enabled: true,
    published: true,
    published_at: cur.published_at || new Date().toISOString(),
    rag_mode: seed.rag_mode || cur.rag_mode || 'on_demand',
  };
  await writeRawMap(map);
}

async function upsertBuiltinArtifactSeed(
  map: Record<string, SkillDefinition>,
  skillId: string,
  seedFn: () => SkillDefinition
): Promise<void> {
  if (isSkillRemoved(skillId)) return;
  const mdInstructions = await loadSkillMdInstructions(skillId);
  if (!map[skillId]) {
    const seed = seedFn();
    if (mdInstructions) seed.instructions = mdInstructions;
    map[skillId] = seed;
    await writeRawMap(map);
    return;
  }
  const cur = map[skillId]!;
  const seed = seedFn();
  if (mdInstructions) seed.instructions = mdInstructions;
  let next = cur;
  let dirty = false;
  if (cur.kind !== 'artifact') {
    next = { ...next, kind: 'artifact' };
    dirty = true;
  }
  if (seed.source && cur.source !== seed.source) {
    next = { ...next, source: seed.source };
    dirty = true;
  }
  if (seed.version && seed.version !== cur.version) {
    next = { ...next, version: seed.version };
    dirty = true;
  }
  if (seed.description && seed.description !== cur.description) {
    next = { ...next, description: seed.description };
    dirty = true;
  }
  if (seed.displayName && seed.displayName !== cur.displayName) {
    next = { ...next, displayName: seed.displayName };
    dirty = true;
  }
  if (seed.provider && !String(cur.provider || '').trim()) {
    next = { ...next, provider: seed.provider };
    dirty = true;
  }
  if (seed.instructions && seed.instructions !== cur.instructions) {
    next = { ...next, instructions: seed.instructions };
    dirty = true;
  }
  if (seed.agent && (!cur.agent || Object.keys(cur.agent).length === 0)) {
    next = { ...next, agent: seed.agent };
    dirty = true;
  }
  const missingTools = seed.tools.filter(
    (s) => !cur.tools.some((t) => t.id === s.id)
  );
  if (missingTools.length) {
    next = { ...next, tools: [...(next.tools || cur.tools), ...missingTools] };
    dirty = true;
  }
  {
    const baseTools = next.tools || cur.tools;
    let toolsChanged = false;
    const mergedTools = baseTools.map((t) => {
      const seedTool = seed.tools.find((s) => s.id === t.id);
      if (!seedTool) return t;
      let changed = false;
      let params = t.params;
      if (seedTool.params) {
        const nextParams = { ...(t.params || {}) };
        for (const [pk, seedSrc] of Object.entries(seedTool.params)) {
          if (!nextParams[pk]) {
            nextParams[pk] = { ...seedSrc };
            changed = true;
          }
        }
        if (changed) params = nextParams;
      }
      const triggerSet = new Set(
        (Array.isArray(t.triggers) ? t.triggers : [])
          .map((w) => w.trim())
          .filter(Boolean)
      );
      const before = triggerSet.size;
      for (const w of seedTool.triggers || []) {
        if (w?.trim()) triggerSet.add(w.trim());
      }
      const triggers = [...triggerSet];
      if (triggers.length !== before) changed = true;
      const captureSet = new Set(
        (Array.isArray(t.capture) ? t.capture : [])
          .map((w) => w.trim())
          .filter(Boolean)
      );
      const beforeCap = captureSet.size;
      for (const w of seedTool.capture || []) {
        if (w?.trim()) captureSet.add(w.trim());
      }
      const capture = [...captureSet];
      if (capture.length !== beforeCap) changed = true;
      if (!changed) return t;
      toolsChanged = true;
      return { ...t, params, triggers, capture };
    });
    if (toolsChanged) {
      next = { ...next, tools: mergedTools };
      dirty = true;
    }
  }
  if (seed.help_suggestions?.length) {
    const helpSet = new Set(cur.help_suggestions || []);
    let helpChanged = false;
    for (const s of seed.help_suggestions) {
      if (s && !helpSet.has(s)) {
        helpSet.add(s);
        helpChanged = true;
      }
    }
    if (helpChanged) {
      next = { ...next, help_suggestions: [...helpSet] };
      dirty = true;
    }
  }
  if (dirty) {
    map[skillId] = next;
    await writeRawMap(map);
  }
}

export async function listSkillDefinitions(): Promise<SkillDefinition[]> {
  const map = await ensureSeeded();
  return Object.values(map).sort((a, b) => a.id.localeCompare(b.id));
}

export async function getSkillDefinition(
  skillId: string
): Promise<SkillDefinition | null> {
  const map = await ensureSeeded();
  return map[skillId] || null;
}

export async function listEnabledSkillOptions(): Promise<SkillOption[]> {
  const all = await listSkillDefinitions();
  return Promise.all(
    all
      .filter((s) => s.enabled)
      .map(async (s) => ({
        id: s.id,
        displayName: s.displayName,
        description: s.description,
        category: s.category,
        provider: s.provider || '',
        connectors: resolveSkillConnectors(s),
        connector_policy: resolveSkillConnectorPolicy(s),
        helpSuggestions: (s.help_suggestions || []).filter(Boolean).slice(0, 6),
        packageHtml: await listStoredPackageHtmlPaths(s.id).catch(() => []),
      }))
  );
}

/** 前台「Skills」对客目录：仅已上架 */
function deliveryHintForSkill(s: SkillDefinition): string | null {
  const keys = resolveSkillAgentPolicy(s).required_artifact_keys || [];
  if (keys.includes('reportPublicUrl')) return 'HTML 报告';
  if (keys.includes('filePublicUrl')) return '文件交付';
  if (s.kind === 'artifact') return '产物';
  if (!s.tools?.length) return '指导 / MCP';
  if (s.tools.some((t) => t.side_effect === 'write')) return '可写操作';
  return '查询 / 编排';
}

export async function listPublishedSkillCatalog(): Promise<
  Array<
    SkillOption & {
      kind: SkillDefinition['kind'];
      logo?: string;
      toolCount: number;
      /** 交付形态短标签（文件 / 报告 / 指导…） */
      deliveryHint?: string | null;
      tools: Array<{
        id: string;
        label: string;
        api_id: string;
        side_effect: string;
        require_confirm: boolean;
        triggers: string[];
        invoke_fields: OpenInvokeField[];
      }>;
      published_at?: string;
      max_amount_fen: number;
      help_suggestions: string[];
    }
  >
> {
  const all = await listSkillDefinitions();
  return all
    .filter((s) => s.published)
    .map((s) => ({
      id: s.id,
      displayName: s.displayName,
      description: s.description,
      category: s.category,
      provider: s.provider || '',
      connectors: resolveSkillConnectors(s),
      connector_policy: resolveSkillConnectorPolicy(s),
      logo: s.logo || '',
      kind: s.kind,
      toolCount: s.tools.length,
      deliveryHint: deliveryHintForSkill(s),
      tools: s.tools.map((t) => ({
        id: t.id,
        label: t.label,
        api_id: t.api_id,
        side_effect: t.side_effect,
        require_confirm: Boolean(t.require_confirm),
        triggers: t.triggers || [],
        invoke_fields: deriveOpenInvokeFields(t),
      })),
      published_at: s.published_at,
      max_amount_fen: s.max_amount_fen,
      help_suggestions: s.help_suggestions || [],
    }));
}

export async function isSkillEnabled(skillId: string): Promise<boolean> {
  const def = await getSkillDefinition(skillId);
  return Boolean(def?.enabled);
}

export async function saveSkillDefinition(
  def: SkillDefinition
): Promise<SkillDefinition> {
  const normalized = normalizeDefinition(def, def.id);
  if (!normalized) throw new Error('Skill 定义无效');
  // template 不允许改成 assembled 误删 runner；允许改运营字段
  if (normalized.kind === 'template' && !normalized.template) {
    normalized.template = normalized.id;
  }
  const map = await ensureSeeded();
  // 重新导入/保存同 id 视为恢复，清掉删除墓碑
  clearSkillRemoved(normalized.id);
  map[normalized.id] = normalized;
  await writeRawMap(map);
  return normalized;
}

export async function patchSkillDefinition(
  skillId: string,
  patch: Omit<
    Partial<SkillDefinition>,
    'connector_policy' | 'credentials_source'
  > & {
    require_confirm_close?: boolean;
    require_confirm_refund?: boolean;
    /** null 表示清空策略 */
    connector_policy?: SkillDefinition['connector_policy'] | null;
    /** null 表示恢复未声明（由包/默认解析） */
    credentials_source?: SkillDefinition['credentials_source'] | null;
  }
): Promise<SkillDefinition | null> {
  const existing = await getSkillDefinition(skillId);
  if (!existing) return null;

  const next: SkillDefinition = {
    ...existing,
    displayName:
      patch.displayName !== undefined
        ? String(patch.displayName).trim() || existing.displayName
        : existing.displayName,
    description:
      patch.description !== undefined
        ? String(patch.description)
        : existing.description,
    category:
      patch.category !== undefined
        ? skillCategoryForStorage(patch.category)
        : existing.category,
    provider:
      patch.provider !== undefined
        ? skillProviderForStorage(patch.provider)
        : existing.provider || '',
    logo:
      patch.logo !== undefined
        ? normalizeSkillLogoForSave(patch.logo)
        : existing.logo || '',
    enabled:
      patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled,
    published:
      patch.published !== undefined
        ? Boolean(patch.published)
        : existing.published,
    published_at:
      patch.published === true
        ? existing.published_at ||
          new Date().toISOString().replace('T', ' ').slice(0, 19)
        : patch.published === false
          ? undefined
          : existing.published_at,
    max_amount_fen:
      patch.max_amount_fen !== undefined
        ? clampAmount(patch.max_amount_fen, existing.max_amount_fen)
        : existing.max_amount_fen,
    tools: patch.tools !== undefined ? patch.tools : existing.tools,
    help_suggestions:
      patch.help_suggestions !== undefined
        ? patch.help_suggestions
        : existing.help_suggestions,
    env: 'test',
    kind: existing.kind,
    template: existing.template,
    source: existing.source,
    version: existing.version,
    package_hash: existing.package_hash,
    instructions:
      patch.instructions !== undefined
        ? String(patch.instructions || '').trim().slice(0, 20000) || undefined
        : existing.instructions,
    agent:
      patch.agent !== undefined
        ? resolveSkillAgentPolicy({
            id: existing.id,
            agent: { ...(existing.agent || {}), ...(patch.agent || {}) },
          })
        : existing.agent,
    rag_mode:
      patch.rag_mode !== undefined
        ? normalizeSkillRagMode(patch.rag_mode)
        : existing.rag_mode,
    knowledge_domains:
      patch.knowledge_domains !== undefined
        ? parseSkillKnowledgeDomains(patch.knowledge_domains)
        : existing.knowledge_domains,
    connectors: existing.connectors,
    connector_policy: existing.connector_policy,
    connectors_override: Boolean(existing.connectors_override),
    credentials_source: existing.credentials_source,
  };

  if (patch.credentials_source !== undefined) {
    next.credentials_source =
      patch.credentials_source === null
        ? undefined
        : normalizeSkillCredentialsSource(patch.credentials_source) ||
          undefined;
  }

  const connectorPatchTouched =
    patch.connectors !== undefined ||
    patch.connector_policy !== undefined ||
    patch.connectors_override !== undefined;

  if (connectorPatchTouched) {
    if (patch.connectors_override === false) {
      // 恢复包/指引声明：清运营覆盖，从 instructions 等回退解析
      next.connectors_override = false;
      next.connector_policy = resolveSkillConnectorPolicy({
        connector_policy: undefined,
        instructions: next.instructions,
        description: next.description,
      });
      next.connectors = resolveSkillConnectors({
        connectors: undefined,
        connector_policy: next.connector_policy,
        instructions: next.instructions,
        description: next.description,
        tools: next.tools,
      });
      if (!next.connectors.length) next.connectors = undefined;
    } else {
      if (patch.connectors !== undefined) {
        next.connectors = normalizeSkillConnectors(patch.connectors);
      }
      if (patch.connector_policy !== undefined) {
        next.connector_policy =
          patch.connector_policy === null
            ? undefined
            : normalizeSkillConnectorPolicy(patch.connector_policy) ||
              undefined;
      }
      // 手改绑定 → 标记覆盖，避免种子/包同步冲掉
      next.connectors_override =
        patch.connectors_override === true ||
        patch.connectors !== undefined ||
        patch.connector_policy !== undefined
          ? true
          : Boolean(existing.connectors_override);
      // 保证扁平列表覆盖 policy 中的 id
      const union = resolveSkillConnectors({
        connectors: next.connectors,
        connector_policy: next.connector_policy,
        instructions: next.instructions,
        description: next.description,
        tools: next.tools,
      });
      next.connectors = union.length ? union : undefined;
    }
  }

  // 兼容旧 PATCH 字段
  if (patch.require_confirm_close !== undefined) {
    next.tools = next.tools.map((t) =>
      t.id === 'counter_order_close'
        ? { ...t, require_confirm: Boolean(patch.require_confirm_close) }
        : t
    );
  }
  if (patch.require_confirm_refund !== undefined) {
    next.tools = next.tools.map((t) =>
      t.id === 'refund_create'
        ? { ...t, require_confirm: Boolean(patch.require_confirm_refund) }
        : t
    );
  }

  return saveSkillDefinition(next);
}

export async function createAssembledSkill(input: {
  id: string;
  displayName: string;
  description?: string;
  category?: string;
  provider?: string;
  tools?: SkillToolDefinition[];
  enabled?: boolean;
  max_amount_fen?: number;
}): Promise<SkillDefinition> {
  const id = input.id.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64);
  if (!id) throw new Error('Skill id 无效');
  const map = await ensureSeeded();
  if (map[id]) throw new Error('Skill id 已存在');

  const def = emptyAssembledSkill({
    id,
    displayName: input.displayName.trim() || id,
    description: input.description,
    category: skillCategoryForStorage(input.category) || undefined,
    provider: skillProviderForStorage(input.provider) || undefined,
  });
  if (input.tools) def.tools = input.tools;
  if (input.enabled !== undefined) def.enabled = Boolean(input.enabled);
  if (input.max_amount_fen !== undefined) {
    def.max_amount_fen = clampAmount(input.max_amount_fen, 100);
  }
  def.help_suggestions = def.tools.map((t) => t.label);
  return saveSkillDefinition(def);
}

/** 删除工具页分类：匹配该分类的 Skill 置空（仅出现在「全部」） */
export async function clearSkillCategory(
  category: string
): Promise<{ cleared: number }> {
  const label = normalizeSkillCategory(category);
  if (!label) return { cleared: 0 };
  const map = await ensureSeeded();
  let cleared = 0;
  for (const id of Object.keys(map)) {
    const cur = map[id];
    if (!cur) continue;
    if (normalizeSkillCategory(cur.category) !== label) continue;
    map[id] = { ...cur, category: '' };
    cleared += 1;
  }
  if (cleared > 0) await writeRawMap(map);
  return { cleared };
}

/** 重命名工具页分类 */
export async function renameSkillCategory(
  fromRaw: string,
  toRaw: string
): Promise<{ renamed: number }> {
  const from = normalizeSkillCategory(fromRaw);
  const to = normalizeSkillCategory(toRaw);
  if (!from || !to) throw new Error('分类名称无效');
  if (from === to) return { renamed: 0 };
  const map = await ensureSeeded();
  for (const id of Object.keys(map)) {
    const cur = map[id];
    if (!cur) continue;
    if (normalizeSkillCategory(cur.category) === to) {
      throw new Error(`分类「${to}」已有技能占用，请先合并或换名`);
    }
  }
  let renamed = 0;
  for (const id of Object.keys(map)) {
    const cur = map[id];
    if (!cur) continue;
    if (normalizeSkillCategory(cur.category) !== from) continue;
    map[id] = { ...cur, category: to };
    renamed += 1;
  }
  if (renamed > 0) await writeRawMap(map);
  return { renamed };
}

/** 当前已挂载的分类名 */
export async function listUsedSkillCategories(): Promise<string[]> {
  const counts = await countUsedSkillCategories();
  return [...counts.keys()].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/** 各分类挂载数量 */
export async function countUsedSkillCategories(): Promise<Map<string, number>> {
  const map = await ensureSeeded();
  const counts = new Map<string, number>();
  for (const def of Object.values(map)) {
    const label = normalizeSkillCategory(def?.category);
    if (!label) continue;
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return counts;
}

export async function deleteSkillDefinition(skillId: string): Promise<boolean> {
  const map = await ensureSeeded();
  const def = map[skillId];
  if (!def) return false;
  // 写入墓碑（含 artifact/template 系统预置），避免 ensureSeeded 再次种回
  markSkillRemoved(skillId);
  delete map[skillId];
  await writeRawMap(map);
  await deleteSkillPackage(skillId);
  return true;
}

/** 代码/仓库种子里已知、且已在墓碑中的 Skill */
export async function listRestorableSkillSeeds(): Promise<
  Array<{ id: string; displayName: string }>
> {
  await ensureSeeded();
  const removed = [...storeRemovedIds];
  if (removed.length === 0) return [];
  const catalog = listBuiltinSkillSeedCatalog();
  return catalog.filter((row) => removed.includes(row.id));
}

/**
 * 从预置种子恢复已移除的 Skill：清墓碑后再次 ensureSeeded。
 */
export async function restoreSkillDefinition(
  skillId: string
): Promise<SkillDefinition | null> {
  const catalog = listBuiltinSkillSeedCatalog();
  if (!catalog.some((row) => row.id === skillId)) {
    throw new Error('该 id 不是系统预置 Skill，无法从种子恢复');
  }
  // 先读库对齐墓碑，再清除并落盘，最后 ensureSeeded 种回
  const map = await ensureSeeded();
  clearSkillRemoved(skillId);
  await writeRawMap(map);
  const next = await ensureSeeded();
  return next[skillId] || null;
}

/** 内置种子一览（用于恢复列表；与 ensureSeeded 覆盖范围对齐） */
function listBuiltinSkillSeedCatalog(): Array<{ id: string; displayName: string }> {
  return [
    seedCounterCheckoutDefinition(),
    seedLakalaOpenInvokeDefinition(),
    seedReconDownloadCenterDefinition(),
    seedLakalaScanpayDefinition(),
    seedLakalaSettleDefinition(),
    seedLakalaSplitDefinition(),
    seedLedgerOrderSplitDefinition(),
    seedLedgerBalanceSplitDefinition(),
    seedLedgerOnboardingDefinition(),
    seedSpreadsheetHtmlReportDefinition(),
    seedSpreadsheetQaDefinition(),
    seedSpreadsheetCompareReportDefinition(),
    seedLinkReaderDefinition(),
    seedMerchantDueDiligenceDefinition(),
    seedMerchantLicenseOcrDefinition(),
    seedChannelAlipayDemoDefinition(),
    seedChannelUnionpayDemoDefinition(),
    seedMerchantRiskScreenDefinition(),
    seedYeepayYopGuideDefinition(),
    seedSpecialIndustryPreReviewDefinition(),
    seedLakalaNotifyVerifyDefinition(),
  ].map((def) => ({ id: def.id, displayName: def.displayName }));
}

function parseParamExample(example: unknown): unknown {
  if (example == null || example === '') return undefined;
  if (typeof example !== 'string') return example;
  const t = example.trim();
  if (
    (t.startsWith('{') && t.endsWith('}')) ||
    (t.startsWith('[') && t.endsWith(']'))
  ) {
    try {
      return JSON.parse(t);
    } catch {
      /* keep string */
    }
  }
  return example;
}

/**
 * 默认工具参数策略：从已上架 API 加入 Skill 时。
 * 必填字段优先：调试凭证 / 自动生成 / 文档 example 固定值；
 * 仅会话串联类字段才落到 context。
 */
export function defaultToolFromApi(api: {
  api_id: string;
  name: string;
  request_params?: Array<{
    name: string;
    required?: boolean;
    example?: string;
    type?: string;
  }>;
}): SkillToolDefinition {
  const params: SkillToolDefinition['params'] = {
    merchant_no: { type: 'debug' },
  };
  const omit = new Set(['vpos_id']);
  for (const p of api.request_params || []) {
    if (!p?.name || omit.has(p.name)) continue;
    if (p.name === 'merchant_no' || p.name === 'term_no') {
      params[p.name] = { type: 'debug' };
      continue;
    }
    if (p.name === 'out_order_no') {
      params[p.name] = { type: 'generate', generate: 'out_order_no' };
      continue;
    }
    if (p.name === 'out_trade_no') {
      params[p.name] = { type: 'generate', generate: 'out_trade_no' };
      continue;
    }
    if (p.name === 'out_refund_no') {
      params[p.name] = { type: 'generate', generate: 'out_refund_no' };
      continue;
    }
    if (p.name === 'order_efficient_time') {
      params[p.name] = { type: 'generate', generate: 'order_efficient_time' };
      continue;
    }
    if (p.name === 'total_amount' || p.name === 'refund_amount') {
      params[p.name] = { type: 'generate', generate: 'total_amount_default' };
      continue;
    }
    if (!p.required) continue;

    const exampleVal = parseParamExample(p.example);
    if (exampleVal !== undefined) {
      params[p.name] = { type: 'fixed', value: exampleVal };
      continue;
    }
    // 无 example 时的测试友好兜底（扫码主扫等）
    if (p.name === 'account_type') {
      params[p.name] = { type: 'fixed', value: 'ALIPAY' };
      continue;
    }
    if (p.name === 'trans_type') {
      params[p.name] = { type: 'fixed', value: '41' };
      continue;
    }
    if (p.name === 'location_info') {
      params[p.name] = {
        type: 'fixed',
        value: { request_ip: '127.0.0.1' },
      };
      continue;
    }
    // 真正依赖会话串联（如 pay_order_no、auth_code）才进 context
    params[p.name] = { type: 'context', contextKey: p.name };
  }

  return {
    id: api.api_id,
    label: api.name || api.api_id,
    api_id: api.api_id,
    side_effect: 'write',
    require_confirm: true,
    triggers: [api.name, api.api_id].filter(Boolean),
    omit_fields: ['vpos_id'],
    params,
    capture: [],
  };
}

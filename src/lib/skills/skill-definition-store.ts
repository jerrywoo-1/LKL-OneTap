/**
 * Skill 定义持久化（system_config.ox_skill_definitions）
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import {
  emptyAssembledSkill,
  parseSkillAgentPolicy,
  resolveSkillAgentPolicy,
  seedCounterCheckoutDefinition,
  seedReconDownloadCenterDefinition,
  seedSpreadsheetHtmlReportDefinition,
  seedSpreadsheetQaDefinition,
  seedSpreadsheetCompareReportDefinition,
  seedLinkReaderDefinition,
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
import { deleteSkillPackage } from '@/lib/skills/skill-package-storage';
import { loadSkillMdInstructions } from '@/lib/skills/load-skill-md-instructions';
import { normalizeComposes } from '@/lib/skills/skill-compose';

const CONFIG_KEY = 'ox_skill_definitions';
/** 兼容旧版运营开关 */
const LEGACY_CONFIG_KEY = 'ox_skills';

type StoredShape = { skills?: Record<string, unknown> };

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
    category: String(o.category || 'custom').trim() || 'custom',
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
        if (parsed.skills && typeof parsed.skills === 'object') {
          return parsed.skills as Record<string, unknown>;
        }
      } catch {
        /* ignore */
      }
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
      [CONFIG_KEY, JSON.stringify({ skills })]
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

async function ensureSeeded(): Promise<Record<string, SkillDefinition>> {
  const raw = await readRawMap();
  const map: Record<string, SkillDefinition> = {};
  for (const [id, val] of Object.entries(raw)) {
    const n = normalizeDefinition(val, id);
    if (n) map[id] = n;
  }

  if (!map['counter-checkout']) {
    let seed = seedCounterCheckoutDefinition();
    seed = await mergeLegacyFlags(seed);
    map['counter-checkout'] = seed;
    await writeRawMap(map);
  } else {
    // 补齐/收敛模板触发词：去掉易误触发的泛词，空则回落种子
    const seed = seedCounterCheckoutDefinition();
    const cur = map['counter-checkout'];
    const deprecatedWeak = new Set([
      '收银台',
      '下单',
      '查询',
      '查一下',
      '查下',
    ]);
    let changed = false;
    const tools = cur.tools.map((t) => {
      const seedTool = seed.tools.find((s) => s.id === t.id);
      let triggers = Array.isArray(t.triggers) ? [...t.triggers] : [];
      const before = triggers.join('\0');
      triggers = triggers.filter((w) => w && !deprecatedWeak.has(w.trim()));
      if (!triggers.length && seedTool?.triggers?.length) {
        triggers = [...seedTool.triggers];
      }
      if (triggers.join('\0') !== before) {
        changed = true;
        return { ...t, triggers };
      }
      return t;
    });
    if (changed) {
      map['counter-checkout'] = { ...cur, tools };
      await writeRawMap(map);
    }
  }

  // 对账 Skill：缺失则写入种子；已有则按 api_path 对齐真实档案 api_id
  {
    const mdInstructions = await loadSkillMdInstructions('recon-download-center');
    if (!map['recon-download-center']) {
      const seed = seedReconDownloadCenterDefinition();
      if (mdInstructions) seed.instructions = mdInstructions;
      const rebound = await rebindToolsApiIdsByPath(seed);
      map['recon-download-center'] = rebound.def;
      await writeRawMap(map);
    } else {
      const cur = map['recon-download-center'];
      const seed = seedReconDownloadCenterDefinition();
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
    if (seed.description && seed.description !== cur.description) {
      next = { ...next, description: seed.description };
      dirty = true;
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
    if (!map['spreadsheet-html-report']) {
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

  return map;
}

async function upsertBuiltinArtifactSeed(
  map: Record<string, SkillDefinition>,
  skillId: string,
  seedFn: () => SkillDefinition
): Promise<void> {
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
  return all
    .filter((s) => s.enabled)
    .map((s) => ({
      id: s.id,
      displayName: s.displayName,
      description: s.description,
      category: s.category,
    }));
}

/** 前台「Skills」对客目录：仅已上架 */
export async function listPublishedSkillCatalog(): Promise<
  Array<
    SkillOption & {
      kind: SkillDefinition['kind'];
      logo?: string;
      toolCount: number;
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
      logo: s.logo || '',
      kind: s.kind,
      toolCount: s.tools.length,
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
  map[normalized.id] = normalized;
  await writeRawMap(map);
  return normalized;
}

export async function patchSkillDefinition(
  skillId: string,
  patch: Partial<SkillDefinition> & {
    require_confirm_close?: boolean;
    require_confirm_refund?: boolean;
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
        ? String(patch.category).trim() || existing.category
        : existing.category,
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
  };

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
    category: input.category,
  });
  if (input.tools) def.tools = input.tools;
  if (input.enabled !== undefined) def.enabled = Boolean(input.enabled);
  if (input.max_amount_fen !== undefined) {
    def.max_amount_fen = clampAmount(input.max_amount_fen, 100);
  }
  def.help_suggestions = def.tools.map((t) => t.label);
  return saveSkillDefinition(def);
}

export async function deleteSkillDefinition(skillId: string): Promise<boolean> {
  const map = await ensureSeeded();
  const def = map[skillId];
  if (!def) return false;
  if (def.kind === 'template' || def.kind === 'artifact') {
    throw new Error('系统预置 Skill 不可删除，可停用');
  }
  delete map[skillId];
  await writeRawMap(map);
  await deleteSkillPackage(skillId);
  return true;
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

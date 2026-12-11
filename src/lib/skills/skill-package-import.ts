/**
 * Skill 包导入：解析 zip → SkillDefinition
 * - 编排类：skill.yaml + connectors + tools（过渡期 api_id = lakala-open 逻辑 tool）
 * - 指导类：仅 SKILL.md（agentskills.io）或空 tools
 * 规范见 docs/skill-package-spec-v0.1.md
 */
import { createHash } from 'crypto';
import JSZip from 'jszip';
import { isLakalaOpenConnectorId } from '@/lib/connectors/lakala-open';
import {
  emptyAssembledSkill,
  isLakalaHttpToolProjection,
  normalizeSkillConnectorPolicy,
  normalizeSkillCredentialsSource,
  parseSkillConnectorsManifest,
  parseSkillAgentPolicy,
  resolveSkillConnectors,
  type SkillDefinition,
  type SkillParamSource,
  type SkillToolDefinition,
} from '@/lib/skills/skill-definition';
import {
  normalizeSkillRagMode,
  parseSkillKnowledgeDomains,
  type SkillRagMode,
} from '@/lib/skills/guidance-rag-policy';
import {
  getSkillDefinition,
  saveSkillDefinition,
} from '@/lib/skills/skill-definition-store';
import { listActiveOrdered } from '@/storage/repositories/lkl-api-config';
import {
  buildFileTreeFromZipBuffer,
  saveSkillPackage,
  type SkillPackageFileNode,
} from '@/lib/skills/skill-package-storage';
import {
  skillCategoryForStorage,
  skillProviderForStorage,
} from '@/lib/skills/skill-category';

const MAX_ZIP_BYTES = 2 * 1024 * 1024;
const SPEC_VERSION = '0.1';
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

export type SkillPackageIssue = {
  level: 'error' | 'warning';
  code: string;
  message: string;
};

export type SkillPackagePreview = {
  definition: SkillDefinition;
  package_hash: string;
  issues: SkillPackageIssue[];
  /** 是否已存在同 id */
  exists: boolean;
  /** dry-run 是否可通过（无 error） */
  ok: boolean;
  /** 包内文件树（预览 / 详情页） */
  files?: SkillPackageFileNode[];
};

/** 极简 YAML 子集解析（map / list / 标量 / 注释），满足 Skill 包清单 */
export function parseLooseYaml(text: string): unknown {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  const peekIndent = (line: string) => {
    const m = line.match(/^ */);
    return m ? m[0].length : 0;
  };

  const stripComment = (line: string) => {
    let inSingle = false;
    let inDouble = false;
    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      else if (ch === '"' && !inSingle) inDouble = !inDouble;
      else if (ch === '#' && !inSingle && !inDouble) {
        return line.slice(0, c).trimEnd();
      }
    }
    return line;
  };

  /** 解析极简 flow map：`{ type: debug }` / `{ type: fixed, value: ALIPAY }` */
  const parseFlowMap = (raw: string): Record<string, unknown> | null => {
    const s = raw.trim();
    if (!s.startsWith('{') || !s.endsWith('}')) return null;
    const inner = s.slice(1, -1).trim();
    if (!inner) return {};
    const out: Record<string, unknown> = {};
    // 按顶层逗号切分（不处理嵌套 flow）
    const parts: string[] = [];
    let buf = '';
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    for (let c = 0; c < inner.length; c++) {
      const ch = inner[c];
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      else if (ch === '"' && !inSingle) inDouble = !inDouble;
      else if (!inSingle && !inDouble) {
        if (ch === '{' || ch === '[') depth++;
        else if (ch === '}' || ch === ']') depth = Math.max(0, depth - 1);
        else if (ch === ',' && depth === 0) {
          parts.push(buf);
          buf = '';
          continue;
        }
      }
      buf += ch;
    }
    if (buf.trim()) parts.push(buf);
    for (const part of parts) {
      const colon = part.indexOf(':');
      if (colon < 0) continue;
      const key = part.slice(0, colon).trim();
      const val = part.slice(colon + 1).trim();
      if (!key) continue;
      out[key] = parseScalar(val);
    }
    return out;
  };

  const parseScalar = (raw: string): unknown => {
    const s = raw.trim();
    if (!s || s === 'null' || s === '~') return null;
    if (s === 'true' || s === 'True') return true;
    if (s === 'false' || s === 'False') return false;
    if (
      (s.startsWith('"') && s.endsWith('"')) ||
      (s.startsWith("'") && s.endsWith("'"))
    ) {
      return s.slice(1, -1);
    }
    if (s.startsWith('{') && s.endsWith('}')) {
      const flow = parseFlowMap(s);
      if (flow) return flow;
    }
    if (/^-?\d+$/.test(s)) return Number(s);
    if (/^-?\d+\.\d+$/.test(s)) return Number(s);
    return s;
  };

  const parseBlock = (minIndent: number): unknown => {
    while (i < lines.length) {
      const raw = lines[i];
      const trimmed = stripComment(raw);
      if (!trimmed.trim()) {
        i++;
        continue;
      }
      const indent = peekIndent(trimmed);
      if (indent < minIndent) break;

      if (trimmed.trimStart().startsWith('- ')) {
        const arr: unknown[] = [];
        while (i < lines.length) {
          const row = stripComment(lines[i]);
          if (!row.trim()) {
            i++;
            continue;
          }
          const ind = peekIndent(row);
          if (ind < minIndent) break;
          const body = row.trim();
          if (!body.startsWith('- ')) break;
          i++;
          const rest = body.slice(2).trim();
          if (!rest) {
            arr.push(parseBlock(ind + 2));
          } else if (rest.includes(':') && !rest.startsWith('{')) {
            const colon = rest.indexOf(':');
            const key = rest.slice(0, colon).trim();
            const val = rest.slice(colon + 1).trim();
            const obj: Record<string, unknown> = {};
            if (!val) {
              obj[key] = parseBlock(ind + 2);
            } else {
              obj[key] = parseScalar(val);
              const nested = parseBlock(ind + 2);
              if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
                Object.assign(obj, nested);
              }
            }
            arr.push(obj);
          } else {
            arr.push(parseScalar(rest));
          }
        }
        return arr;
      }

      const obj: Record<string, unknown> = {};
      while (i < lines.length) {
        const row = stripComment(lines[i]);
        if (!row.trim()) {
          i++;
          continue;
        }
        const ind = peekIndent(row);
        if (ind < minIndent) break;
        const body = row.trim();
        if (body.startsWith('- ')) break;
        const colon = body.indexOf(':');
        if (colon < 0) {
          i++;
          continue;
        }
        const key = body.slice(0, colon).trim();
        const val = body.slice(colon + 1).trim();
        i++;
        if (!val) {
          obj[key] = parseBlock(ind + 2);
        } else {
          obj[key] = parseScalar(val);
        }
      }
      return obj;
    }
    return null;
  };

  return parseBlock(0);
}

function parseManifestText(text: string, filename: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) throw new Error(`${filename} 为空`);
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed);
  }
  return parseLooseYaml(trimmed);
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function clampAmount(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(10000, Math.max(1, Math.floor(n)));
}

function mapParamSource(raw: unknown): SkillParamSource | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const type = String(o.type || 'fixed');
  if (
    type !== 'fixed' &&
    type !== 'debug' &&
    type !== 'generate' &&
    type !== 'context' &&
    type !== 'omit'
  ) {
    return null;
  }
  const allowed = [
    'out_order_no',
    'out_trade_no',
    'out_refund_no',
    'order_efficient_time',
    'total_amount_default',
    'today_yyyymmdd',
    'biz_serial',
  ] as const;
  const generate =
    typeof o.generate === 'string' &&
    (allowed as readonly string[]).includes(o.generate)
      ? (o.generate as (typeof allowed)[number])
      : undefined;
  return {
    type,
    value: o.value,
    contextKey: typeof o.contextKey === 'string' ? o.contextKey : undefined,
    generate,
    asArray: o.asArray === true || o.as_array === true ? true : undefined,
    optional: o.optional === true ? true : undefined,
    any_of_group:
      typeof o.any_of_group === 'string' && o.any_of_group.trim()
        ? o.any_of_group.trim().slice(0, 64)
        : typeof o.anyOfGroup === 'string' && o.anyOfGroup.trim()
          ? o.anyOfGroup.trim().slice(0, 64)
          : undefined,
  };
}

/** Spec params 或旧版 inject/defaults/prefer_context → SkillToolDefinition.params */
function buildParamsFromToolRaw(tool: Record<string, unknown>): Record<
  string,
  SkillParamSource
> {
  const params: Record<string, SkillParamSource> = {};

  const paramsRaw = asRecord(tool.params);
  if (paramsRaw) {
    for (const [k, v] of Object.entries(paramsRaw)) {
      const key = k.trim().replace(/[\s-]+/g, '_');
      if (!key) continue;
      const mapped = mapParamSource(v);
      if (mapped) params[key] = mapped;
    }
  }

  const inject = Array.isArray(tool.inject_from_debug_settings)
    ? tool.inject_from_debug_settings.map((x) => String(x).trim()).filter(Boolean)
    : [];
  for (const k of inject) {
    if (!params[k]) params[k] = { type: 'debug' };
  }

  const prefer = Array.isArray(tool.prefer_context)
    ? tool.prefer_context.map((x) => String(x).trim()).filter(Boolean)
    : [];
  for (const k of prefer) {
    if (!params[k]) params[k] = { type: 'context', contextKey: k };
  }

  const defaults = asRecord(tool.defaults);
  if (defaults) {
    for (const [k, v] of Object.entries(defaults)) {
      const key = k.trim().replace(/[\s-]+/g, '_');
      if (!key || params[key]) continue;
      if (key === 'total_amount' || key === 'refund_amount') {
        params[key] = { type: 'generate', generate: 'total_amount_default' };
      } else if (
        key === 'out_order_no' ||
        key === 'out_trade_no' ||
        key === 'out_refund_no' ||
        key === 'order_efficient_time'
      ) {
        params[key] = {
          type: 'generate',
          generate: key as SkillParamSource['generate'],
        };
      } else {
        params[key] = { type: 'fixed', value: v };
      }
    }
  }

  return params;
}

function mapTool(raw: unknown, issues: SkillPackageIssue[]): SkillToolDefinition | null {
  const o = asRecord(raw);
  if (!o) return null;
  const id = String(o.id || o.name || '').trim();
  const api_id = String(o.api_id || '').trim();
  if (!id || !api_id) {
    issues.push({
      level: 'error',
      code: 'tool_incomplete',
      message: '工具缺少 id/name 或 api_id',
    });
    return null;
  }

  const capture = Array.isArray(o.capture)
    ? o.capture.map((x) => String(x))
    : Array.isArray(o.capture_to_context)
      ? o.capture_to_context.map((x) => String(x))
      : undefined;

  const omit = Array.isArray(o.omit_fields)
    ? o.omit_fields.map((x) => String(x))
    : undefined;

  const executorRaw = String(o.executor || '').trim();
  const executor =
    executorRaw === 'platform_debug' ||
    executorRaw === 'file_loader' ||
    executorRaw === 'mcp'
      ? (executorRaw as SkillToolDefinition['executor'])
      : undefined;

  return {
    id,
    label: String(o.label || o.name || id).trim(),
    api_id,
    api_path:
      typeof o.api_path === 'string' && o.api_path.trim()
        ? o.api_path.trim()
        : typeof o.path === 'string' && o.path.trim()
          ? o.path.trim()
          : undefined,
    executor,
    side_effect: o.side_effect === 'read' ? 'read' : 'write',
    require_confirm: Boolean(o.require_confirm),
    triggers: Array.isArray(o.triggers)
      ? o.triggers.map((x) => String(x).trim()).filter(Boolean)
      : undefined,
    omit_fields: omit,
    params: buildParamsFromToolRaw(o),
    capture,
  };
}

function extractHelpFromDedicatedSection(md: string): string[] {
  const lines = md.split('\n');
  const headingRes = [
    /^#{1,3}\s*快捷建议\s*$/i,
    /^#{1,3}\s*示例问题\s*$/i,
    /^#{1,3}\s*help\s+suggestions?\s*$/i,
    /^#{1,3}\s*quick\s+suggestions?\s*$/i,
    /^#{1,3}\s*suggestions?\s*$/i,
    /^#{1,3}\s*example\s+prompts?\s*$/i,
  ];
  let inSection = false;
  const out: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^#{1,3}\s+/.test(trimmed)) {
      inSection = headingRes.some((re) => re.test(trimmed));
      continue;
    }
    if (!inSection) continue;
    if (!trimmed) continue;
    const m = trimmed.match(/^(?:[-*]|\d+[.)])\s+(.+)$/);
    if (!m) continue;
    const text = cleanSuggestionText(m[1]);
    if (text) out.push(text);
    if (out.length >= 6) break;
  }
  return normalizeHelpSuggestions(out);
}

function parseHelpSuggestionsField(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s).trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(/\n|[,，;；]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function parseHelpFromSkillMdFrontmatter(fm: Record<string, unknown>): string[] {
  for (const key of ['help_suggestions', 'suggestions', 'helpSuggestions']) {
    const items = parseHelpSuggestionsField(fm[key]);
    if (items.length) return normalizeHelpSuggestions(items);
  }
  const meta = asRecord(fm.metadata);
  if (meta) {
    for (const key of ['help_suggestions', 'suggestions']) {
      const items = parseHelpSuggestionsField(meta[key]);
      if (items.length) return normalizeHelpSuggestions(items);
    }
  }
  return [];
}

function cleanSuggestionText(raw: string): string {
  return raw
    .replace(/^[`「'"]|[`」'"]$/g, '')
    .replace(/\*\*/g, '')
    .trim()
    .slice(0, 120);
}

/** 过滤 Agent 规则/约束类文案，避免误当用户快捷话术 */
function isUserFacingSuggestion(text: string): boolean {
  if (/^[❌✅⚠️✔✘⛔]/.test(text)) return false;
  if (
    /^(不要|必须|禁止|不得|严禁|务必|请勿|不能|不可|Do not|Must not|Never|Always|Don't|Cannot)/i.test(
      text
    )
  ) {
    return false;
  }
  if (/^L\d+[\s:：]/i.test(text)) return false;
  if (/^(规则|约束|注意|禁止事项)[:：]/i.test(text)) return false;
  return text.length >= 4;
}

function normalizeHelpSuggestions(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const s = cleanSuggestionText(item);
    if (!s || !isUserFacingSuggestion(s)) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= 6) break;
  }
  return out;
}

function defaultHelpSuggestion(displayName: string): string[] {
  return [`按「${displayName}」的指引协助我`];
}

/**
 * 导入时解析 help_suggestions：
 * 1. skill.yaml / manifest 显式字段
 * 2. SKILL.md frontmatter（help_suggestions / suggestions）
 * 3. SKILL.md 专用章节（## 快捷建议 等）
 * 4. 编排类：工具 label
 * 5. 默认单条话术
 *
 * 不再从正文任意列表项自动抽取（避免 Agent 规则误当快捷选项）。
 */
function resolveImportedHelpSuggestions(opts: {
  manifestHelp?: unknown;
  skillMd?: string;
  parsed?: ReturnType<typeof parseSkillMdDocument>;
  displayName: string;
  tools: SkillToolDefinition[];
}): string[] {
  const fromManifest = parseHelpSuggestionsField(opts.manifestHelp);
  if (fromManifest.length) return normalizeHelpSuggestions(fromManifest);

  let parsed = opts.parsed;
  if (!parsed && opts.skillMd) {
    parsed = parseSkillMdDocument(opts.skillMd);
  }
  if (opts.skillMd) {
    const fmMatch = opts.skillMd.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (fmMatch) {
      const fm = asRecord(parseLooseYaml(fmMatch[1])) || {};
      const fromFm = parseHelpFromSkillMdFrontmatter(fm);
      if (fromFm.length) return fromFm;
    }
  }
  if (parsed?.body) {
    const fromSection = extractHelpFromDedicatedSection(parsed.body);
    if (fromSection.length) return fromSection;
  }

  if (opts.tools.length) {
    return normalizeHelpSuggestions(opts.tools.map((t) => t.label));
  }

  return defaultHelpSuggestion(opts.displayName);
}

function parseSkillRagFields(
  root: Record<string, unknown>,
  fm?: Record<string, unknown> | null
): { rag_mode?: SkillRagMode; knowledge_domains?: SkillDefinition['knowledge_domains'] } {
  const meta = fm ? asRecord(fm.metadata) : null;
  const ragRaw =
    root.rag_mode ??
    fm?.rag_mode ??
    meta?.rag_mode ??
    root.ragMode ??
    fm?.ragMode;
  const domainsRaw =
    root.knowledge_domains ??
    fm?.knowledge_domains ??
    meta?.knowledge_domains ??
    root.knowledgeDomains ??
    fm?.knowledgeDomains;

  const out: {
    rag_mode?: SkillRagMode;
    knowledge_domains?: SkillDefinition['knowledge_domains'];
  } = {};
  if (ragRaw != null && String(ragRaw).trim()) {
    out.rag_mode = normalizeSkillRagMode(ragRaw);
  }
  const domains = parseSkillKnowledgeDomains(domainsRaw);
  if (domains?.length) out.knowledge_domains = domains;
  return out;
}

const GUIDANCE_PROFILES = new Set([
  'agent_guidance',
  'guidance',
  'agent_skills',
  'instruction',
]);

const MAX_INSTRUCTIONS_CHARS = 20000;

export function parseSkillMdDocument(md: string): {
  name?: string;
  description?: string;
  body: string;
  metadata: Record<string, string>;
} {
  const text = md.replace(/^\uFEFF/, '');
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) {
    return { body: text.trim(), metadata: {} };
  }
  const fm = asRecord(parseLooseYaml(m[1])) || {};
  const metadata: Record<string, string> = {};
  const metaRaw = asRecord(fm.metadata);
  if (metaRaw) {
    for (const [k, v] of Object.entries(metaRaw)) {
      if (v != null && typeof v !== 'object') metadata[k] = String(v);
    }
  }
  return {
    name: typeof fm.name === 'string' ? fm.name.trim() : undefined,
    description:
      typeof fm.description === 'string' ? fm.description.trim() : undefined,
    body: m[2].trim(),
    metadata,
  };
}

function toSkillId(raw: string): string {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return s;
}

function firstHeading(md: string): string | undefined {
  const m = md.match(/^#\s+(.+)$/m);
  return m ? m[1].trim().slice(0, 80) : undefined;
}

function collectReferenceMarkdown(
  files: Map<string, Uint8Array>
): string {
  /** 仅抽取短参考，避免 references 体积把 system_config 撑爆 */
  const BUDGET = 6000;
  const parts: string[] = [];
  let used = 0;
  const entries = [...files.entries()]
    .filter(([p]) => {
      const lower = p.toLowerCase();
      return (
        (lower.includes('/references/') || lower.startsWith('references/')) &&
        lower.endsWith('.md')
      );
    })
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, 6);
  for (const [path, data] of entries) {
    if (used >= BUDGET) break;
    const text = Buffer.from(data).toString('utf8').trim();
    if (!text) continue;
    const name = path.split('/').pop() || path;
    const remain = BUDGET - used;
    const slice = text.slice(0, Math.min(2000, remain));
    const block = `## 参考：${name}\n\n${slice}${text.length > slice.length ? '\n…（已截断）' : ''}`;
    parts.push(block);
    used += block.length;
  }
  return parts.join('\n\n');
}

function buildInstructions(
  parts: Array<string | undefined>,
  issues?: SkillPackageIssue[]
): string | undefined {
  const raw = parts
    .map((p) => (p || '').trim())
    .filter(Boolean)
    .join('\n\n---\n\n');
  if (!raw) return undefined;
  if (raw.length > MAX_INSTRUCTIONS_CHARS) {
    issues?.push({
      level: 'warning',
      code: 'instructions_truncated',
      message: `指引正文过长，已截断至 ${MAX_INSTRUCTIONS_CHARS} 字符入库（对话仍会注入截断后内容）`,
    });
  }
  return raw.slice(0, MAX_INSTRUCTIONS_CHARS);
}

/** 仅 SKILL.md（agentskills.io）→ 指导类 SkillDefinition */
export function mapSkillMdOnlyToDefinition(
  skillMd: string,
  options?: {
    packageHash?: string;
    referencesMd?: string;
    fallbackId?: string;
  }
): { definition: SkillDefinition; issues: SkillPackageIssue[] } {
  const issues: SkillPackageIssue[] = [];
  const parsed = parseSkillMdDocument(skillMd);
  let id =
    toSkillId(parsed.name || '') ||
    toSkillId(options?.fallbackId || '') ||
    toSkillId(firstHeading(parsed.body) || '');
  if (!ID_RE.test(id) && options?.packageHash) {
    id = `skill-${options.packageHash.slice(0, 12)}`;
  }
  if (!ID_RE.test(id)) {
    issues.push({
      level: 'error',
      code: 'id_invalid',
      message:
        '无法得到合法 id：请在 SKILL.md frontmatter 提供英文 name，或将包放在英文目录名下',
    });
  }

  const description = (
    parsed.description ||
    parsed.body
      .split('\n')
      .find((l) => l.trim() && !l.startsWith('#'))
      ?.trim() ||
    ''
  ).slice(0, 1024);

  if (!description) {
    issues.push({
      level: 'warning',
      code: 'description_empty',
      message: '缺少 description，建议在 SKILL.md frontmatter 填写',
    });
  }

  const displayName = (
    firstHeading(parsed.body) ||
    parsed.name ||
    id ||
    'imported-skill'
  ).slice(0, 80);

  const help = resolveImportedHelpSuggestions({
    skillMd,
    parsed,
    displayName,
    tools: [],
  });

  const fmMatch = skillMd.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = fmMatch ? asRecord(parseLooseYaml(fmMatch[1])) : null;
  const ragFields = parseSkillRagFields({}, fm);

  const instructions = buildInstructions(
    [parsed.body, options?.referencesMd],
    issues
  );

  issues.push({
    level: 'warning',
    code: 'guidance_only',
    message:
      '已识别为 Agent Skills（SKILL.md）指导类包：无 API 工具，对话时注入指引；不支持 Invoke 调接口',
  });

  const version =
    parsed.metadata.version ||
    parsed.metadata.Version ||
    undefined;

  const definition: SkillDefinition = {
    ...emptyAssembledSkill({
      id: id || 'invalid',
      displayName,
      description: description || displayName,
      category: '',
    }),
    source: 'imported_package',
    version: version?.slice(0, 32),
    package_hash: options?.packageHash,
    instructions,
    rag_mode: ragFields.rag_mode ?? 'on_demand',
    knowledge_domains: ragFields.knowledge_domains,
    enabled: false,
    published: false,
    tools: [],
    help_suggestions: help,
  };

  return { definition, issues };
}

export function mapManifestToDefinition(
  manifest: unknown,
  options?: { skillMd?: string; packageHash?: string; referencesMd?: string }
): { definition: SkillDefinition; issues: SkillPackageIssue[] } {
  const issues: SkillPackageIssue[] = [];
  const root = asRecord(manifest);
  if (!root) {
    issues.push({
      level: 'error',
      code: 'manifest_invalid',
      message: '清单根节点必须是对象',
    });
    return {
      definition: emptyAssembledSkill({ id: 'invalid', displayName: 'invalid' }),
      issues,
    };
  }

  const specVersion = String(root.spec_version || SPEC_VERSION).trim();
  if (specVersion && specVersion !== SPEC_VERSION) {
    issues.push({
      level: 'warning',
      code: 'spec_version',
      message: `spec_version=${specVersion}，当前实现按 ${SPEC_VERSION} 解析`,
    });
  }

  const profile = String(root.profile || '').trim() || 'api_orchestration';
  const isGuidanceProfile = GUIDANCE_PROFILES.has(profile);
  if (profile !== 'api_orchestration' && !isGuidanceProfile) {
    issues.push({
      level: 'error',
      code: 'profile_unsupported',
      message: `不支持的 profile=${profile}（允许 api_orchestration / agent_guidance）`,
    });
  }

  const id = String(root.id || '').trim();
  if (!ID_RE.test(id)) {
    issues.push({
      level: 'error',
      code: 'id_invalid',
      message: 'id 须为字母数字与 _-，长度 1–64',
    });
  }

  const runtime = asRecord(root.runtime) || {};
  const env = String(runtime.env || 'test').trim();
  if (env !== 'test') {
    issues.push({
      level: 'error',
      code: 'env_forbidden',
      message: '一期仅允许 runtime.env=test',
    });
  }
  const executor = String(runtime.executor || 'platform_debug').trim();
  const toolsRaw = Array.isArray(root.tools) ? root.tools : [];
  const allowEmptyTools = isGuidanceProfile || toolsRaw.length === 0;
  const connectorsParsed = parseSkillConnectorsManifest(root.connectors);
  const connectorsFromManifest = connectorsParsed.connectors;
  const connectorPolicyFromManifest =
    normalizeSkillConnectorPolicy(root.connector_policy) ||
    connectorsParsed.connector_policy;

  if (
    !allowEmptyTools &&
    executor !== 'platform_debug' &&
    executor !== 'mcp'
  ) {
    issues.push({
      level: 'error',
      code: 'executor_unsupported',
      message:
        '编排类允许 runtime.executor=platform_debug（lakala-open HTTP 过渡）或 mcp',
    });
  }
  if (
    allowEmptyTools &&
    executor &&
    executor !== 'platform_debug' &&
    executor !== 'mcp' &&
    executor !== 'none'
  ) {
    issues.push({
      level: 'warning',
      code: 'executor_ignored',
      message: `指导类包忽略 executor=${executor}`,
    });
  }

  if (toolsRaw.length === 0) {
    issues.push({
      level: 'warning',
      code: 'guidance_only',
      message:
        '未配置 tools：将作为指导类 Skill（可声明 connectors 走 MCP；否则仅注入指引）',
    });
  }

  const tools = isGuidanceProfile
    ? []
    : (toolsRaw
        .map((t) => mapTool(t, issues))
        .filter(Boolean) as SkillToolDefinition[]);

  if (isGuidanceProfile && toolsRaw.length > 0) {
    issues.push({
      level: 'warning',
      code: 'tools_ignored',
      message: 'profile=agent_guidance 时忽略 tools 配置',
    });
  }

  // runtime.require_confirm_for → 工具 require_confirm
  const confirmFor = Array.isArray(runtime.require_confirm_for)
    ? runtime.require_confirm_for.map((x) => String(x).trim())
    : [];
  for (const t of tools) {
    if (confirmFor.includes(t.id) || confirmFor.includes(t.api_id)) {
      t.require_confirm = true;
    }
  }

  const skillParsed = options?.skillMd
    ? parseSkillMdDocument(options.skillMd)
    : null;

  const displayName = String(
    root.display_name || root.displayName || skillParsed?.name || id || 'imported'
  ).trim();

  const help = resolveImportedHelpSuggestions({
    manifestHelp: root.help_suggestions,
    skillMd: options?.skillMd,
    parsed: skillParsed ?? undefined,
    displayName,
    tools,
  });

  const fmMatch = options?.skillMd?.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = fmMatch ? asRecord(parseLooseYaml(fmMatch[1])) : null;
  const ragFields = parseSkillRagFields(root, fm);

  const description = String(
    root.description ||
      skillParsed?.description ||
      (skillParsed?.body
        ? skillParsed.body
            .split('\n')
            .find((l) => l.trim() && !l.startsWith('#'))
            ?.trim() || ''
        : '')
  ).trim();

  const instructions = buildInstructions(
    [
      skillParsed?.body ||
        (options?.skillMd
          ? options.skillMd.replace(/^---[\s\S]*?---\s*/, '').trim()
          : ''),
      options?.referencesMd,
      typeof root.instructions === 'string' ? root.instructions : undefined,
    ],
    issues
  );

  if (!tools.length && !instructions && !description) {
    issues.push({
      level: 'error',
      code: 'guidance_empty',
      message: '指导类包需要 SKILL.md 正文或 description',
    });
  }

  const definitionDraft: SkillDefinition = {
    ...emptyAssembledSkill({
      id: id || 'invalid',
      displayName,
      description: description || displayName,
      category: skillCategoryForStorage(
        typeof root.category === 'string' ? root.category : ''
      ),
      provider: skillProviderForStorage(
        typeof root.provider === 'string'
          ? root.provider
          : typeof root.vendor === 'string'
            ? root.vendor
            : ''
      ),
    }),
    source: 'imported_package',
    version: String(root.version || '').trim().slice(0, 32) || undefined,
    package_hash: options?.packageHash,
    instructions,
    connectors: connectorsFromManifest,
    connector_policy: connectorPolicyFromManifest,
    rag_mode:
      tools.length === 0 ? ragFields.rag_mode ?? 'on_demand' : ragFields.rag_mode,
    knowledge_domains: ragFields.knowledge_domains,
    agent: parseSkillAgentPolicy(root.agent),
    enabled: false,
    published: false,
    credentials_source: normalizeSkillCredentialsSource(
      runtime.credentials_source
    ),
    max_amount_fen: clampAmount(runtime.max_amount_fen, 100),
    tools,
    help_suggestions: help,
  };

  const resolvedConnectors = resolveSkillConnectors(definitionDraft);
  if (resolvedConnectors.length) {
    definitionDraft.connectors = resolvedConnectors;
  }

  const hasApiTools = tools.some((t) => isLakalaHttpToolProjection(t));
  const hasLakalaConnector = (connectorsFromManifest || []).some((id) =>
    isLakalaOpenConnectorId(id)
  );
  if (hasApiTools && !hasLakalaConnector) {
    issues.push({
      level: 'warning',
      code: 'connectors_recommended',
      message:
        '含开放平台 HTTP 工具依赖连接器 lakala-open（已自动补全）；测/产由对话意图 + 凭证组合 env 决定。',
    });
  }

  return { definition: definitionDraft, issues };
}

async function readZipEntries(
  buffer: Buffer
): Promise<Map<string, Uint8Array>> {
  if (buffer.byteLength > MAX_ZIP_BYTES) {
    throw new Error(`包大小超过限制（≤${MAX_ZIP_BYTES / 1024 / 1024}MB）`);
  }
  const zip = await JSZip.loadAsync(buffer);
  const files = new Map<string, Uint8Array>();
  const names = Object.keys(zip.files);
  for (const name of names) {
    const entry = zip.files[name];
    if (!entry || entry.dir) continue;
    const normalized = name.replace(/\\/g, '/').replace(/^\/+/, '');
    if (normalized.includes('..')) {
      throw new Error('包内路径非法（含 ..）');
    }
    const data = await entry.async('uint8array');
    files.set(normalized, data);
  }
  return files;
}

function pickManifestFile(
  files: Map<string, Uint8Array>
): { path: string; text: string } | null {
  const candidates = [
    'skill.yaml',
    'skill.yml',
    'skill.json',
    'manifest.yaml',
    'manifest.yml',
  ];
  const entries = [...files.entries()];
  for (const name of candidates) {
    const hit = entries.find(
      ([p]) => p === name || p.endsWith(`/${name}`)
    );
    if (hit) {
      return { path: hit[0], text: Buffer.from(hit[1]).toString('utf8') };
    }
  }
  return null;
}

function pickSkillMdEntry(
  files: Map<string, Uint8Array>
): { path: string; text: string } | null {
  const hit = [...files.entries()].find(
    ([p]) =>
      p === 'SKILL.md' ||
      p.endsWith('/SKILL.md') ||
      p.toLowerCase() === 'skill.md' ||
      p.toLowerCase().endsWith('/skill.md')
  );
  return hit
    ? { path: hit[0], text: Buffer.from(hit[1]).toString('utf8') }
    : null;
}

function pickSkillMd(files: Map<string, Uint8Array>): string | undefined {
  return pickSkillMdEntry(files)?.text;
}

function folderHintFromPath(path: string): string | undefined {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length >= 2) {
    return parts[parts.length - 2];
  }
  return undefined;
}

export async function previewSkillPackage(
  buffer: Buffer
): Promise<SkillPackagePreview> {
  const package_hash = createHash('sha256').update(buffer).digest('hex');
  const files = await readZipEntries(buffer);
  const skillMdEntry = pickSkillMdEntry(files);
  const skillMd = skillMdEntry?.text;
  const referencesMd = collectReferenceMarkdown(files);
  const manifestFile = pickManifestFile(files);

  let definition: SkillDefinition;
  let issues: SkillPackageIssue[];

  if (!manifestFile) {
    if (!skillMd) {
      return {
        definition: emptyAssembledSkill({
          id: 'invalid',
          displayName: 'invalid',
        }),
        package_hash,
        issues: [
          {
            level: 'error',
            code: 'manifest_missing',
            message:
              '缺少 skill.yaml / skill.json，或符合 agentskills.io 的 SKILL.md',
          },
        ],
        exists: false,
        ok: false,
      };
    }
    const mapped = mapSkillMdOnlyToDefinition(skillMd, {
      packageHash: package_hash,
      referencesMd,
      fallbackId: skillMdEntry
        ? folderHintFromPath(skillMdEntry.path)
        : undefined,
    });
    definition = mapped.definition;
    issues = mapped.issues;
  } else {
    let manifest: unknown;
    try {
      manifest = parseManifestText(manifestFile.text, manifestFile.path);
    } catch (e) {
      return {
        definition: emptyAssembledSkill({
          id: 'invalid',
          displayName: 'invalid',
        }),
        package_hash,
        issues: [
          {
            level: 'error',
            code: 'manifest_parse',
            message: e instanceof Error ? e.message : '清单解析失败',
          },
        ],
        exists: false,
        ok: false,
      };
    }

    const mapped = mapManifestToDefinition(manifest, {
      skillMd,
      packageHash: package_hash,
      referencesMd,
    });
    definition = mapped.definition;
    issues = mapped.issues;
  }

  // 校验 tools.api_id：平台能力 / 连接器逻辑 tool 不必在本地档案上架
  if (definition.tools.length > 0) {
    const rows = await listActiveOrdered({ includeDrafts: false });
    const published = new Set(rows.map((r) => r.api_id));
    const connectorIds = resolveSkillConnectors(definition);
    const hasLakalaOpen = connectorIds.some((id) => isLakalaOpenConnectorId(id));
    for (const t of definition.tools) {
      const apiId = String(t.api_id || '').trim();
      if (!apiId) continue;
      // file_loader / mcp：非开放平台档案
      if (t.executor === 'file_loader' || t.executor === 'mcp') continue;
      if (published.has(apiId)) continue;
      // 已声明 lakala-open 的 HTTP 投影：api_id 是连接器逻辑键，按 api_path 出站
      if (hasLakalaOpen && isLakalaHttpToolProjection(t)) {
        issues.push({
          level: 'warning',
          code: 'api_projection_not_in_local_catalog',
          message: `api_id「${apiId}」未在本地档案上架（将经 lakala-open 出站，可继续导入）`,
        });
        continue;
      }
      issues.push({
        level: 'error',
        code: 'api_not_published',
        message: `api_id「${apiId}」未上架或不存在`,
      });
    }
  }

  const existing = definition.id
    ? await getSkillDefinition(definition.id)
    : null;
  if (existing?.kind === 'template' || existing?.kind === 'artifact') {
    issues.push({
      level: 'error',
      code: 'id_reserved',
      message: `id「${definition.id}」为系统预置 Skill，不可覆盖`,
    });
  }

  const ok = !issues.some((x) => x.level === 'error');
  let fileTree: SkillPackageFileNode[] | undefined;
  try {
    fileTree = await buildFileTreeFromZipBuffer(buffer);
  } catch {
    fileTree = undefined;
  }
  return {
    definition,
    package_hash,
    issues,
    exists: Boolean(existing),
    ok,
    files: fileTree,
  };
}

export async function commitSkillPackage(
  buffer: Buffer
): Promise<SkillPackagePreview & { saved: SkillDefinition | null }> {
  const preview = await previewSkillPackage(buffer);
  if (!preview.ok) {
    return { ...preview, saved: null };
  }
  const existing = await getSkillDefinition(preview.definition.id);
  const toSave: SkillDefinition = {
    ...preview.definition,
    // 覆盖时保留运营开关与上架状态
    enabled: existing?.enabled ?? false,
    published: existing?.published ?? false,
    published_at: existing?.published_at,
    logo: existing?.logo || preview.definition.logo || '',
    // 运营手改过连接器绑定时，重传包不冲掉绑定
    ...(existing?.connectors_override
      ? {
          connectors: existing.connectors,
          connector_policy: existing.connector_policy,
          connectors_override: true,
        }
      : { connectors_override: false }),
  };
  const saved = await saveSkillDefinition(toSave);
  try {
    await saveSkillPackage(saved.id, buffer);
  } catch (e) {
    console.error('[skill-package-import] save zip failed:', e);
  }
  return { ...preview, definition: saved, saved };
}

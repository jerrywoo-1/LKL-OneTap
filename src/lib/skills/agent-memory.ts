/**
 * 通用 Agent Memory：与具体业务无关。
 * slots 来自 Skill 工具声明的 context/capture；recentTools 为近期执行摘要。
 */
import { extractContextHintsFromMessage } from '@/lib/skills/parse-skill-input';
import type { SkillDefinition, SkillToolDefinition } from '@/lib/skills/skill-definition';
import type { SkillContext, SkillToolResult } from '@/lib/skills/types';
import {
  activateSessionArtifact,
  findSessionArtifact,
  formatArtifactsCatalog,
  readSessionArtifacts,
  writeSessionArtifacts,
} from '@/lib/skills/session-artifacts';
import {
  isReconSpreadsheetUrl,
  recoverReconFileName,
  recoverReconSpreadsheetUrl,
} from '@/lib/skills/recon-file-url';
import {
  isValidReportPublicUrl,
  normalizeUploadPath,
} from '@/lib/skills/report-public-url';

const MAX_RECENT_TOOLS = 12;

export type AgentMemoryToolEvent = {
  at: string;
  toolId: string;
  label?: string;
  ok: boolean;
  code?: string;
  error?: string;
  /** 本步新写入的 context 键 */
  producedKeys?: string[];
};

export type AgentMemory = {
  slots: Record<string, string>;
  recentTools: AgentMemoryToolEvent[];
};

export function emptyAgentMemory(): AgentMemory {
  return { slots: {}, recentTools: [] };
}

/** 从 Skill 工具声明收集可记忆的 context / capture 键 */
export function listMemoryKeysFromSkill(def: SkillDefinition): string[] {
  const keys = new Set<string>();
  for (const tool of def.tools || []) {
    for (const [rawName, source] of Object.entries(tool.params || {})) {
      if (source.type === 'context') {
        keys.add(source.contextKey || rawName);
      }
    }
    for (const c of tool.capture || []) {
      if (c?.trim()) keys.add(c.trim());
    }
  }
  return [...keys];
}

export function readAgentMemory(ctx: SkillContext | null | undefined): AgentMemory {
  const bag = ctx as Record<string, unknown> | null | undefined;
  const raw = bag?.agentMemory;
  if (!raw || typeof raw !== 'object') return emptyAgentMemory();
  const o = raw as Record<string, unknown>;
  const slots: Record<string, string> = {};
  if (o.slots && typeof o.slots === 'object') {
    for (const [k, v] of Object.entries(o.slots as Record<string, unknown>)) {
      if (v == null || v === '') continue;
      slots[k] = String(v).slice(0, 2000);
    }
  }
  const recentTools = Array.isArray(o.recentTools)
    ? (o.recentTools as AgentMemoryToolEvent[]).slice(-MAX_RECENT_TOOLS)
    : [];
  return { slots, recentTools };
}

export function writeAgentMemory(
  ctx: SkillContext,
  memory: AgentMemory
): SkillContext {
  return {
    ...ctx,
    agentMemory: {
      slots: { ...memory.slots },
      recentTools: memory.recentTools.slice(-MAX_RECENT_TOOLS),
    },
  } as SkillContext;
}

/** 把 context 上已有业务字段同步进 slots（通用键集合） */
export function syncContextFieldsIntoMemory(
  ctx: SkillContext,
  def: SkillDefinition
): SkillContext {
  const keys = listMemoryKeysFromSkill(def);
  const mem = readAgentMemory(ctx);
  const bag = ctx as Record<string, unknown>;
  for (const key of keys) {
    const v = bag[key];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      mem.slots[key] = String(v).slice(0, 2000);
    }
  }
  return writeAgentMemory(ctx, mem);
}

/** Memory.slots → context 顶层（续跑时避免只记 slots 丢了 taskId） */
export function hydrateContextFromMemory(
  ctx: SkillContext,
  def: SkillDefinition
): SkillContext {
  const keys = listMemoryKeysFromSkill(def);
  const mem = readAgentMemory(ctx);
  const next: SkillContext = { ...ctx };
  const bag = next as Record<string, unknown>;
  for (const key of keys) {
    const cur = bag[key];
    if (cur !== undefined && cur !== null && cur !== '') continue;
    const slot = mem.slots[key];
    if (slot == null || slot === '') continue;
    if (key === 'filePublicUrl') {
      const recovered = recoverReconSpreadsheetUrl(slot);
      if (recovered && isReconSpreadsheetUrl(recovered)) bag[key] = recovered;
      continue;
    }
    if (key === 'fileName') {
      bag[key] = recoverReconFileName(slot) || slot;
      continue;
    }
    if (key === 'reportPublicUrl') {
      if (isValidReportPublicUrl(slot)) bag[key] = normalizeUploadPath(slot);
      continue;
    }
    bag[key] = slot;
  }
  // 顶层已有假 html 也纠偏
  if (typeof bag.filePublicUrl === 'string') {
    const recovered = recoverReconSpreadsheetUrl(bag.filePublicUrl);
    if (recovered && isReconSpreadsheetUrl(recovered)) {
      bag.filePublicUrl = recovered;
    }
  }
  if (typeof bag.fileName === 'string') {
    bag.fileName = recoverReconFileName(bag.fileName) || bag.fileName;
  }
  return next;
}

/**
 * 从用户话术抽取槽位：遍历工具 context 声明做配置驱动解析。
 */
export function extractSlotsFromUserMessage(
  def: SkillDefinition,
  message: string
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const tool of def.tools || []) {
    const hints = extractContextHintsFromMessage(tool, message);
    Object.assign(out, hints);
  }
  return out;
}

/** 合并槽位到 context + memory */
export function mergeSlotsIntoContext(
  ctx: SkillContext,
  slots: Record<string, string>
): SkillContext {
  if (!Object.keys(slots).length) return ctx;
  let next: SkillContext = { ...ctx };
  const bag = next as Record<string, unknown>;
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(slots)) {
    if (!k || v === '') continue;
    let nextVal = v;
    if (k === 'filePublicUrl') {
      const recovered = recoverReconSpreadsheetUrl(v);
      if (
        !recovered ||
        (v.includes('/uploads/recon/') && !isReconSpreadsheetUrl(recovered))
      ) {
        continue; // 拒绝模型把 xlsx 改写成假 html
      }
      nextVal = recovered;
    } else if (k === 'fileName') {
      nextVal = recoverReconFileName(v) || v;
    } else if (k === 'reportPublicUrl') {
      if (!isValidReportPublicUrl(v)) continue;
      nextVal = normalizeUploadPath(v);
    }
    bag[k] = nextVal;
    cleaned[k] = nextVal;
  }
  const mem = readAgentMemory(next);
  Object.assign(mem.slots, cleaned);
  return writeAgentMemory(next, mem);
}

export function recordToolResultInMemory(options: {
  ctx: SkillContext;
  def: SkillDefinition;
  tool: SkillToolDefinition;
  result: SkillToolResult;
}): SkillContext {
  const { def, tool, result } = options;
  let ctx = syncContextFieldsIntoMemory(options.ctx, def);
  const mem = readAgentMemory(ctx);
  const producedKeys: string[] = [];
  const bag = ctx as Record<string, unknown>;
  for (const key of tool.capture || []) {
    if (bag[key] != null && bag[key] !== '') {
      producedKeys.push(key);
      mem.slots[key] = String(bag[key]).slice(0, 2000);
    }
  }
  mem.recentTools = [
    ...mem.recentTools,
    {
      at: new Date().toISOString(),
      toolId: tool.id,
      label: tool.label,
      ok: result.ok,
      code: result.code,
      error: result.error || result.msg,
      producedKeys,
    },
  ].slice(-MAX_RECENT_TOOLS);
  return writeAgentMemory(ctx, mem);
}

/** 供规划器阅读的 Memory 文本（无业务硬编码） */
export function formatMemoryForPlanner(
  def: SkillDefinition,
  ctx: SkillContext | null | undefined
): string {
  const mem = readAgentMemory(ctx);
  const keys = listMemoryKeysFromSkill(def);
  const bag = (ctx || {}) as Record<string, unknown>;
  const slotLines: string[] = [];
  for (const key of keys) {
    const v = mem.slots[key] ?? bag[key];
    if (v === undefined || v === null || v === '') continue;
    const s = String(v);
    // 脱敏长密钥类字段
    if (/secret|token|password|private/i.test(key) && s.length > 12) {
      slotLines.push(`- ${key}=***`);
    } else {
      slotLines.push(`- ${key}=${s.slice(0, 120)}`);
    }
  }
  const toolLines = mem.recentTools.slice(-6).map((t) => {
    const status = t.ok ? 'ok' : 'fail';
    const extra = t.ok
      ? (t.producedKeys || []).slice(0, 4).join(',')
      : (t.error || t.code || '').slice(0, 80);
    return `- ${t.toolId} [${status}] ${extra}`;
  });

  const job = ctx?.job;
  const jobLine = job
    ? `job.status=${job.status} cursor=${job.cursor}/${job.steps.length} goal=${String(job.goal || '').slice(0, 80)}`
    : 'job=none';

  const catalog = formatArtifactsCatalog(ctx);

  return [
    '【会话 Memory】',
    jobLine,
    slotLines.length ? `已有槽位：\n${slotLines.join('\n')}` : '已有槽位：（空）',
    catalog || '产物登记：（空）',
    toolLines.length
      ? `最近工具：\n${toolLines.join('\n')}`
      : '最近工具：（无）',
  ].join('\n');
}

/** 意图分类专用：只保留决策相关槽位，避免塞满工具目录 */
const INTENT_MEMORY_KEYS = new Set([
  'taskId',
  'taskType',
  'startDate',
  'endDate',
  'filePath',
  'filePublicUrl',
  'fileName',
  'status',
]);

export function formatMemoryForIntent(
  def: SkillDefinition,
  ctx: SkillContext | null | undefined
): string {
  const mem = readAgentMemory(ctx);
  const bag = (ctx || {}) as Record<string, unknown>;
  const lines: string[] = [];
  for (const key of INTENT_MEMORY_KEYS) {
    const v = mem.slots[key] ?? bag[key];
    if (v === undefined || v === null || v === '') continue;
    lines.push(`- ${key}=${String(v).slice(0, 80)}`);
  }
  const job = ctx?.job;
  const jobLine = job
    ? `job=${job.status} cursor=${job.cursor}/${job.steps.length}`
    : 'job=none';
  const recent = mem.recentTools
    .slice(-2)
    .map((t) => `${t.toolId}:${t.ok ? 'ok' : 'fail'}`)
    .join(', ');
  return [
    '【会话要点】',
    jobLine,
    lines.length ? lines.join('\n') : '槽位：（空）',
    recent ? `近工具：${recent}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** 规划紧凑重试：只列工具 id，减少噪音 */
export function formatToolIdsForPlanner(def: SkillDefinition): string {
  const ids = (def.tools || []).map((t) => t.id).filter(Boolean);
  return ids.length ? `可选工具 id：${ids.join(', ')}` : '可选工具 id：（无）';
}

/** 工具目录：给规划器，含所需 context / 产出 */
export function formatToolCatalogForPlanner(def: SkillDefinition): string {
  return (def.tools || [])
    .map((t) => {
      const needCtx = Object.entries(t.params || {})
        .filter(([, s]) => s.type === 'context')
        .map(([n, s]) => s.contextKey || n);
      const caps = t.capture || [];
      return [
        `- id=${t.id}`,
        `label=${t.label}`,
        `side=${t.side_effect}`,
        `confirm=${t.require_confirm ? 'yes' : 'no'}`,
        needCtx.length ? `needs_context=[${needCtx.join(',')}]` : 'needs_context=[]',
        caps.length ? `produces=[${caps.slice(0, 8).join(',')}]` : 'produces=[]',
        t.executor && t.executor !== 'platform_debug'
          ? `executor=${t.executor}`
          : null,
      ]
        .filter(Boolean)
        .join(' ');
    })
    .join('\n');
}

/** 明确要「新生成/申请」对账交付（勿走 Memory 回放） */
export function messageWantsNewDelivery(message: string): boolean {
  const t = message.trim();
  if (!t) return false;
  // 「再查/查一下 + 昨天/明细/账单」也是新交付，不是查任务进度
  if (
    /(?:再)?查(?:询|一下|下)?/.test(t) &&
    /(?:昨天|今日|今天|前天|上月|本月|\d{1,2}\s*月|账单|对账|汇总|明细|TRAN_)/i.test(t)
  ) {
    return true;
  }
  return (
    /生成|申请|重新申请|再申请|再生成|重新生成|拉一份|导出一份|重新拉|获取|下载|给我/.test(
      t
    ) && /对账|对账单|账单|汇总|明细|TRAN_|下载中心|任务/i.test(t)
  );
}

/** 用户是否在要「已交付产物」（下载/打开刚生成的文件） */
export function messageWantsExistingArtifact(message: string): boolean {
  const t = message.trim();
  if (!t) return false;
  // 「生成7月…并打开预览」是新交付，不是回放
  if (messageWantsNewDelivery(t)) return false;
  return (
    /把.*(?:文件|账单|表格|excel|xlsx)|(?:文件|账单|表格).*(?:给我|发我|给我看)|给我.*(?:文件|账单|下载)|下载(?:一下|这个|刚才|刚刚)?(?:的)?(?:文件|账单)?|刚才(?:的|生成的)?(?:文件|账单)|刚刚(?:生成的)?(?:文件|账单)|再打开预览|再预览一下|文件在哪|账单在哪|把预览打开|打开\d{1,2}月账单|打开.*账单|账单数据给我/i.test(
      t
    ) || /^(下载|预览|文件|给我|打开预览)$/i.test(t)
  );
}

/**
 * Memory / 产物登记已有文件时回放交付。
 * @param force 为 true 时跳过话术启发式（由意图分类器决定）
 */
export function tryServeArtifactFromMemory(options: {
  message: string;
  context: SkillContext | null | undefined;
  skillLabel?: string;
  force?: boolean;
}): {
  content: string;
  context: SkillContext;
  chatPreview?: {
    type: 'spreadsheet';
    title: string;
    url: string;
  };
  steps: string[];
  suggestions?: string[];
} | null {
  if (!options.force && !messageWantsExistingArtifact(options.message)) {
    return null;
  }
  if (!options.force && messageWantsNewDelivery(options.message)) {
    return null;
  }
  let ctx = { ...(options.context || {}) } as SkillContext;
  const bag = ctx as Record<string, unknown>;
  const mem = readAgentMemory(ctx);

  let wanted: { startDate?: string; endDate?: string } = {};
  try {
    const { parseBillDatesFromText } = require('@/lib/skills/parse-skill-input') as {
      parseBillDatesFromText: (m: string) => {
        startDate?: string;
        endDate?: string;
      };
    };
    wanted = parseBillDatesFromText(options.message);
  } catch {
    /* ignore */
  }

  // 1) 优先从会话产物登记按区间取回
  if (wanted.startDate) {
    const hit = findSessionArtifact({
      ctx,
      startDate: wanted.startDate,
      endDate: wanted.endDate,
      kind: 'spreadsheet',
    });
    if (hit) {
      ctx = activateSessionArtifact(ctx, hit);
      const catalog = formatArtifactsCatalog(ctx);
      const range =
        hit.startDate && hit.endDate && hit.startDate !== hit.endDate
          ? `${hit.startDate}–${hit.endDate}`
          : hit.startDate || '';
      const title = hit.fileName || '对账文件';
      const size = hit.fileSize != null ? String(hit.fileSize) : '';
      return {
        content: [
          '## 交付回放',
          '',
          range
            ? `已从本会话产物登记取回 **${range}** 账单${size ? `（${size} 字节）` : ''}。`
            : `已从本会话产物登记取回文件${size ? `（${size} 字节）` : ''}。`,
          '点击下方卡片可打开预览。',
          '',
          `[${title}](${hit.filePublicUrl})`,
          catalog ? `\n${catalog}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        context: ctx,
        chatPreview: {
          type: 'spreadsheet',
          title,
          url: hit.filePublicUrl,
        },
        steps: [
          options.skillLabel
            ? `产物登记回放：${options.skillLabel}`
            : '产物登记回放',
          range ? `区间=${range}` : '区间=未标',
          `filePublicUrl=${hit.filePublicUrl}`,
        ],
      };
    }
    // 指定了月份但登记里没有 → 不拿「最近一份」冒充
    if (readSessionArtifacts(ctx).some((a) => a.kind === 'spreadsheet')) {
      const catalog = formatArtifactsCatalog(ctx);
      const rangeLabel =
        wanted.endDate && wanted.endDate !== wanted.startDate
          ? `${wanted.startDate}–${wanted.endDate}`
          : wanted.startDate;
      return {
        content: [
          '## 未找到该区间交付',
          '',
          `本会话产物登记中没有 **${rangeLabel}** 的账单文件。`,
          catalog ? `\n${catalog}` : '',
          '',
          '可重新「生成该月对账单并打开预览」，或打开上方已登记的其它月份。',
        ]
          .filter(Boolean)
          .join('\n'),
        context: ctx,
        steps: [
          '产物登记：指定区间未命中',
          `wanted=${wanted.startDate}`,
        ],
        suggestions: [
          `生成${Number(String(wanted.startDate).slice(4, 6))}月对账单并打开预览`,
          ...readSessionArtifacts(ctx)
            .filter((a) => a.startDate)
            .slice(-3)
            .reverse()
            .map((a) => `打开${Number(String(a.startDate).slice(4, 6))}月账单`),
        ],
      };
    }
  }

  // 2) 回退：当前工作槽位 / memory 最近一份（无指定区间，或指定区间且登记为空）
  const urlRaw = recoverReconSpreadsheetUrl(
    (typeof bag.filePublicUrl === 'string' && bag.filePublicUrl.trim()) ||
      (typeof mem.slots.filePublicUrl === 'string' &&
        mem.slots.filePublicUrl.trim()) ||
      ''
  );
  if (!urlRaw || !isReconSpreadsheetUrl(urlRaw)) {
    // 登记里有但未指定区间 → 回放最近一份
    const latest = findSessionArtifact({ ctx, kind: 'spreadsheet' });
    if (latest) {
      ctx = activateSessionArtifact(ctx, latest);
      const title = latest.fileName || '对账文件';
      const catalog = formatArtifactsCatalog(ctx);
      return {
        content: [
          '## 交付回放',
          '',
          `会话产物登记中最近一份${
            latest.startDate ? `（${latest.startDate}）` : ''
          }，点击下方卡片可打开预览。`,
          '',
          `[${title}](${latest.filePublicUrl})`,
          catalog ? `\n${catalog}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        context: ctx,
        chatPreview: {
          type: 'spreadsheet',
          title,
          url: latest.filePublicUrl,
        },
        steps: [
          '产物登记回放：最近一份',
          `filePublicUrl=${latest.filePublicUrl}`,
        ],
      };
    }
    return null;
  }

  // 话术账单日与会话已有区间不一致 → 不是同一份产物
  const haveStart = String(bag.startDate || mem.slots.startDate || '').trim();
  const haveEnd = String(bag.endDate || mem.slots.endDate || '').trim();
  if (
    wanted.startDate &&
    haveStart &&
    wanted.startDate !== haveStart
  ) {
    return null;
  }
  if (wanted.endDate && haveEnd && wanted.endDate !== haveEnd) {
    return null;
  }
  if (wanted.startDate && !haveStart) return null;

  const title =
    recoverReconFileName(
      (typeof bag.fileName === 'string' && bag.fileName.trim()) ||
        (typeof mem.slots.fileName === 'string' && mem.slots.fileName.trim()) ||
        ''
    ) || '对账文件';
  const size =
    bag.fileSize != null
      ? String(bag.fileSize)
      : mem.slots.fileSize
        ? String(mem.slots.fileSize)
        : '';
  const catalog = formatArtifactsCatalog(ctx);

  // 写回纠偏后的路径，避免后续预览再踩假 html
  bag.filePublicUrl = urlRaw;
  if (title && title !== '对账文件') bag.fileName = title;

  return {
    content: [
      '## 交付回放',
      '',
      `会话中已有文件${size ? `（${size} 字节）` : ''}，点击下方卡片可打开预览。`,
      '',
      `[${title}](${urlRaw})`,
      catalog ? `\n${catalog}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    context: ctx,
    chatPreview: {
      type: 'spreadsheet',
      title,
      url: urlRaw,
    },
    steps: [
      options.skillLabel
        ? `Memory 交付回放：${options.skillLabel}`
        : 'Memory 交付回放',
      `filePublicUrl=${urlRaw}`,
    ],
  };
}

/** 新账单区间 / 新申请时清掉当前工作槽位；保留 artifacts 登记 */
export function clearDeliveryArtifactsFromContext(
  ctx: SkillContext
): SkillContext {
  const preserved = readSessionArtifacts(ctx);
  const next = { ...ctx } as SkillContext & Record<string, unknown>;
  for (const k of [
    'taskId',
    'filePath',
    'fileName',
    'filePublicUrl',
    'fileLocalPath',
    'fileSize',
    'filePreview',
    'reportPublicUrl',
    'reportFileName',
    'reportTitle',
    'reportRowCount',
    'securityToken',
    'accessKeyId',
    'accessKeySecret',
    'bucketName',
    'endPoint',
    'regionId',
    'requestId',
  ]) {
    delete next[k];
  }
  const mem = readAgentMemory(next);
  for (const k of Object.keys(mem.slots)) {
    if (
      /^(taskId|filePath|fileName|filePublicUrl|fileLocalPath|fileSize|reportPublicUrl|reportFileName|reportTitle|reportRowCount|securityToken|accessKey|bucketName|endPoint|regionId|requestId)/i.test(
        k
      )
    ) {
      delete mem.slots[k];
    }
  }
  const withMem = writeAgentMemory(next, mem);
  return writeSessionArtifacts(withMem, preserved);
}

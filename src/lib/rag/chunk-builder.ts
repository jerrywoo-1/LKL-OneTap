import { createHash } from 'crypto';
import type { LklApiConfigRow } from '@/storage/repositories/lkl-api-config';
import { categoryDisplayName } from '@/lib/rag/product-aliases';

function asArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

type ParamLike = {
  name?: string;
  type?: string;
  required?: boolean;
  description?: string;
  example?: unknown;
  children?: unknown;
};

function formatExampleValue(example: unknown): string {
  if (example === null || example === undefined) return '';
  if (typeof example === 'string') return example.trim();
  if (typeof example === 'number' || typeof example === 'boolean') {
    return String(example);
  }
  try {
    return JSON.stringify(example);
  } catch {
    return String(example);
  }
}

function formatParamLines(items: unknown[], indent = 0, max = 200): string[] {
  const pad = '  '.repeat(indent);
  const lines: string[] = [];
  for (const item of items) {
    if (lines.length >= max) {
      lines.push(`${pad}- …（参数过多，已截断）`);
      break;
    }
    const p = item as ParamLike;
    const name = String(p.name || '').trim();
    if (!name) continue;
    const req = p.required ? '必填' : '选填';
    const type = p.type ? String(p.type) : '';
    const desc = p.description ? String(p.description) : '';
    const exampleText = formatExampleValue(p.example);
    const exampleSuffix = exampleText ? ` 示例: ${exampleText}` : '';
    lines.push(
      `${pad}- \`${name}\`${type ? ` (${type})` : ''} [${req}] ${desc}${exampleSuffix}`.replace(
        /\s+$/,
        ''
      )
    );
    const children = asArray(p.children);
    if (children.length > 0) {
      lines.push(...formatParamLines(children, indent + 1, max - lines.length));
    }
  }
  return lines;
}

function formatParams(raw: unknown, label: string): string {
  const items = asArray(raw);
  if (items.length === 0) return '';
  const body = formatParamLines(items).join('\n');
  return body ? `## ${label}\n${body}` : '';
}

/** 从参数树拼一份请求示例 JSON（仅含带 example 或可递归的子对象） */
function buildRequestExampleObject(
  items: unknown[],
  depth = 0
): Record<string, unknown> | null {
  if (depth > 6) return null;
  const out: Record<string, unknown> = {};
  let filled = false;
  for (const item of items) {
    const p = item as ParamLike;
    const name = String(p.name || '').trim();
    if (!name) continue;
    const children = asArray(p.children);
    if (children.length > 0) {
      const childObj = buildRequestExampleObject(children, depth + 1);
      if (childObj && Object.keys(childObj).length > 0) {
        out[name] = childObj;
        filled = true;
        continue;
      }
    }
    if (p.example !== undefined && p.example !== null && p.example !== '') {
      out[name] = p.example;
      filled = true;
    }
  }
  return filled ? out : null;
}

function formatJsonExampleSection(label: string, value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length === 0) {
    return '';
  }
  if (typeof value === 'string' && !value.trim()) return '';
  let body: string;
  try {
    body =
      typeof value === 'string'
        ? (() => {
            try {
              return JSON.stringify(JSON.parse(value), null, 2);
            } catch {
              return value.trim();
            }
          })()
        : JSON.stringify(value, null, 2);
  } catch {
    return '';
  }
  if (!body) return '';
  return `## ${label}\n\`\`\`json\n${body}\n\`\`\``;
}

function formatNotes(raw: unknown): string {
  const notes = asArray(raw).map((n) => String(n).trim()).filter(Boolean);
  if (notes.length === 0) return '';
  return `## 注意事项与使用说明\n${notes.map((n) => `- ${n}`).join('\n')}`;
}

function formatErrors(raw: unknown): string {
  const items = asArray(raw);
  if (items.length === 0) return '';
  const lines = items.slice(0, 60).map((item) => {
    const e = item as { code?: string; message?: string; solution?: string };
    const code = String(e.code || '').trim();
    const message = String(e.message || '').trim();
    const solution = String(e.solution || '').trim();
    if (!code && !message) return '';
    return `- ${code}${message ? `: ${message}` : ''}${solution ? `；处理：${solution}` : ''}`;
  });
  const body = lines.filter(Boolean).join('\n');
  return body ? `## 错误码\n${body}` : '';
}

export function hashContent(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

/** api_config source_ref 去掉历史多分片后缀 */
export function apiConfigBaseId(sourceRef: string | null | undefined): string {
  const ref = String(sourceRef || '').trim();
  if (!ref) return '';
  const i = ref.indexOf('#');
  return i >= 0 ? ref.slice(0, i) : ref;
}

/**
 * 一 API 一条知识（便于管理）。
 * 正文用 ## 分节，检索时再虚拟分节打分，不落库多行。
 * 含字段 example / 响应示例时会写入「请求示例」「响应示例」；
 * 已入库旧块需重新从 API 档案同步/重建知识，新字段才会进检索。
 */
export function buildChunkFromApiConfig(row: LklApiConfigRow): {
  source_id: string;
  title: string;
  content: string;
  keywords: string;
  content_hash: string;
} {
  const apiId = String(row.api_id || '').trim();
  const name = String(row.name || '').trim();
  const method = String(row.method || '').trim();
  const path = String(row.path || '').trim();
  const category = String(row.category || '').trim();
  const description = String(row.description || '').trim();
  const docUrl = String(row.doc_url || '').trim();

  const categoryLabel = categoryDisplayName(category);
  const overview = [
    '## 概览',
    `API ID: ${apiId}`,
    `名称: ${name}`,
    category
      ? `分类: ${categoryLabel}${categoryLabel !== category ? `（${category}）` : ''}`
      : '',
    method ? `方法: ${method}` : '',
    path ? `路径: ${path}` : '',
    description ? `简介: ${description}` : '',
    docUrl ? `官方文档: ${docUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const requestExampleFromParams = buildRequestExampleObject(
    asArray(row.request_params)
  );

  const parts = [
    overview,
    formatParams(row.request_params, '请求参数'),
    formatJsonExampleSection('请求示例', requestExampleFromParams),
    formatParams(row.response_fields, '响应字段'),
    formatJsonExampleSection('响应示例', row.response_example),
    formatErrors(row.error_codes),
    formatNotes(row.notes),
  ].filter(Boolean);

  const content = parts.join('\n\n');
  const keywords = [
    apiId,
    name,
    method,
    path,
    category,
    categoryLabel,
    '请求参数',
    '请求示例',
    '响应示例',
    '使用说明',
  ]
    .filter(Boolean)
    .join(' ');

  return {
    source_id: apiId,
    title: name || apiId,
    content,
    keywords,
    content_hash: hashContent(content),
  };
}

/** 按 ## 标题拆成虚拟检索段（不落库） */
export function splitKnowledgeSections(
  content: string
): Array<{ label: string; text: string }> {
  const trimmed = content.trim();
  if (!trimmed) return [];

  const parts = trimmed.split(/\n(?=##\s+)/);
  const sections: Array<{ label: string; text: string }> = [];
  for (const part of parts) {
    const m = part.match(/^##\s+(.+?)(?:\n|$)/);
    const label = m?.[1]?.trim() || '正文';
    const text = part.trim();
    if (text.length >= 20) sections.push({ label, text });
  }
  if (sections.length === 0) {
    sections.push({ label: '正文', text: trimmed });
  }
  return sections;
}

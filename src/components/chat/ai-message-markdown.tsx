'use client';

import React, { useCallback, useMemo } from 'react';
import { CodeBlock } from '@/components/ui/code-block';
import { CollapsibleContentBlock } from '@/components/chat/collapsible-content-block';
import { ChatPreviewLinkCard } from '@/components/chat/chat-preview-link-card';
import { mapMarkdownCodeLanguage } from '@/lib/chat-markdown-language';
import { restoreCollapsedMarkdown } from '@/lib/restore-collapsed-markdown';
import { demoteExcessiveBold } from '@/lib/demote-excessive-bold';
import {
  resolvePreviewCard,
  resolveSkillFilenameCard,
  type ChatPreviewCardModel,
} from '@/lib/chat-preview-card-meta';
import { useChatPreviewOptional } from '@/contexts/chat-preview-context';
import {
  isWorkbuddyHostedUrl,
  resolveSkillHtmlFromCatalog,
} from '@/lib/skills/package-html-link';
import { prettyPrintJsonFenceBody } from '@/lib/pretty-print-json-fence';
import { cn } from '@/lib/utils';

type AiMessageMarkdownProps = {
  content: string;
  /** 流式输出中：未闭合的代码块以预览样式展示 */
  isStreaming?: boolean;
  className?: string;
};

const URL_ANCHOR_CLASS =
  'text-primary underline underline-offset-2 break-all hover:decoration-2';

function isReferenceHeader(line: string): boolean {
  return /^参考[：:]\s*/.test(line.trim());
}

/** 历史气泡：上游 HTML/CSS 错误页曾整段写入，渲染前收成短提示 */
function scrubLeakedHttpHtmlBodies(text: string): string {
  return text.replace(
    /(HTTP\s+\d{3})\s*:\s*((?:<!doctype[\s\S]{0,2400})|(?:[\s\S]{0,80}[\.#][a-zA-Z][\w-]*\s*\{[\s\S]{30,2400}?))(?=\n(?:###|任务进度|步骤失败|改道|操作失败|改道失败)|$)/gi,
    '$1（上游 HTML 错误页已省略）'
  );
}

/**
 * 把粘在正文同行的 ```lang{...}``` 拆成标准围栏（开闭各自独占一行），
 * 以便 parseMarkdownToElements 能进 CodeBlock。
 */
export function expandInlineCodeFences(text: string): string {
  if (!text.includes('```')) return text;
  let out = '';
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('```', i);
    if (open < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, open);
    const afterOpen = open + 3;
    const close = text.indexOf('```', afterOpen);
    if (close < 0) {
      out += text.slice(open);
      break;
    }

    let langEnd = afterOpen;
    while (langEnd < close && /[a-zA-Z0-9_+-]/.test(text[langEnd]!)) {
      langEnd += 1;
    }
    const lang = text.slice(afterOpen, langEnd);
    let body = text.slice(langEnd, close);
    // 标准围栏常见：lang 后紧跟换行；粘连围栏常见：lang 后直接是 { 或内容
    if (body.startsWith('\r\n')) body = body.slice(2);
    else if (body.startsWith('\n')) body = body.slice(1);
    else body = body.replace(/^\s+/, '');

    const leadNl = out.length > 0 && !out.endsWith('\n') ? '\n' : '';
    const bodyNl = body.endsWith('\n') ? '' : '\n';
    const afterClose = close + 3;
    const trailNl =
      afterClose < text.length && text[afterClose] !== '\n' && text[afterClose] !== '\r'
        ? '\n'
        : '';

    out += `${leadNl}\`\`\`${lang}\n${body}${bodyNl}\`\`\`${trailNl}`;
    i = afterClose;
  }
  return out;
}

/** 把粘在段末的「参考：」拆成独立块，便于收成脚注 */
function normalizeReferenceBlocks(text: string): string {
  let t = text
    .replace(/([^\n\s])([ \t]*)(参考[：:])(\s*)$/gm, '$1\n\n$3$4')
    .replace(/([。！？；.!?;])([ \t]*)(参考[：:])(\s*)\n/g, '$1\n\n$3$4\n');
  // 段末「。参考：[a](u)[b](u)」→ 正文 / 参考行（链接之间补分隔）
  t = t.replace(
    /([^\n]*?)([。！？.!?]?)[ \t]*(参考[：:])[ \t]*((\[[^\]]+\]\([^)]+\)\s*){1,})$/gm,
    (_m, head: string, punct: string, label: string, links: string) => {
      const body = `${head}${punct || ''}`.trimEnd();
      const joined = links
        .trim()
        .replace(/\)\s*\[/g, ') · [')
        .trim();
      return body ? `${body}\n\n${label}${joined}` : `${label}${joined}`;
    }
  );
  return t;
}

function renderReferenceFooter(
  key: number,
  refBodies: string[],
  parseInlineFn: (line: string) => React.ReactNode
): React.ReactNode {
  return (
    <div
      key={key}
      className="mt-3 border-t border-border/50 pt-2 text-[12px] leading-snug text-muted-foreground"
    >
      <span className="mr-1.5 font-medium text-muted-foreground/75">参考</span>
      <span className="inline">
        {refBodies.map((body, idx) => (
          <React.Fragment key={idx}>
            {idx > 0 ? (
              <span className="mx-1 text-muted-foreground/40" aria-hidden>
                ·
              </span>
            ) : null}
            <span
              className={cn(
                '[&_a]:text-[12px] [&_a]:font-normal [&_a]:leading-snug [&_a]:break-words',
                '[&_a]:underline [&_a]:decoration-primary/30 [&_a]:underline-offset-2',
                '[&_a]:hover:decoration-primary/70'
              )}
            >
              {parseInlineFn(body)}
            </span>
          </React.Fragment>
        ))}
      </span>
    </div>
  );
}

function stripReferencePrefix(line: string): string {
  return line.trim().replace(/^参考[：:]\s*/, '');
}

function looksLikeReferenceBullet(line: string): boolean {
  const m = line.trim().match(/^[-*]\s+(.+)$/);
  if (!m) return false;
  const body = m[1].trim();
  if (!body || body === '-') return false;
  return true;
}

/** 参考块续行：链接 / 短标题；避免吞掉后面正文段落 */
function looksLikeReferenceContinuation(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (isReferenceHeader(t)) return true;
  if (looksLikeReferenceBullet(t)) return true;
  if (/^\[[^\]]+\]\([^)]*\)?/.test(t) || /^https?:\/\//i.test(t)) return true;
  if (/^#{1,3}\s/.test(t) || /^```/.test(t) || /^>/.test(t)) return false;
  if (/[。！？；]$/.test(t)) return false;
  // 避免把下一条消息头像字母等噪声收进来
  if (/^[A-Za-z0-9]$/.test(t)) return false;
  return t.length > 0 && t.length <= 96;
}

/** 拼回被换行打断的 Markdown 链接：`[文](http…` + `/path)` */
function joinBrokenMdLinks(parts: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    let cur = parts[i].trim();
    while (
      i + 1 < parts.length &&
      /\[[^\]]+\]\([^)]*$/.test(cur) &&
      !/\)\s*$/.test(cur)
    ) {
      i += 1;
      cur = `${cur}${parts[i].trim()}`;
    }
    // 历史消息偶发缺协议：`[原文](o.lakala.com/...)` → 补 https://
    cur = cur.replace(
      /\]\((?!https?:\/\/|skill:\/\/|\/)((?:[\w-]+\.)+[\w.-]+\/[^)\s]*)\)/gi,
      '](https://$1)'
    );
    if (cur) out.push(cur);
  }
  return out;
}

/** 表格：超过此数据行数则默认折叠 */
const TABLE_COLLAPSE_ROWS = 6;
/** 表格收起时预览行数 */
const TABLE_PREVIEW_ROWS = 5;
/** 代码：超过此行数则默认折叠（流式中不折叠） */
const CODE_COLLAPSE_LINES = 24;

type InlineParseContext = {
  origin: string;
  skillId: string | null;
  packageHtmlPath: string | null;
  skillHtmlCatalog: import('@/lib/skills/package-html-link').SkillHtmlCatalogEntry[];
  seenCardIds: Set<string>;
  onOpenCard: (model: ChatPreviewCardModel) => void;
};

function isSkillOrLocalHtmlHref(href: string): boolean {
  const t = href.trim();
  if (/^skill:\/\//i.test(t)) return true;
  if (/\.html?(?:\?.*)?$/i.test(t.split('/').pop() || '')) return true;
  return false;
}

function resolveHtmlPreviewCard(
  href: string,
  label: string | undefined,
  ctx: InlineParseContext
): ChatPreviewCardModel | null {
  const fromCatalog = resolveSkillHtmlFromCatalog(
    ctx.skillHtmlCatalog || [],
    href,
    ctx.skillId
  );
  if (fromCatalog) {
    return resolvePreviewCard(`skill://${fromCatalog.path}`, {
      origin: ctx.origin,
      skillId: fromCatalog.skillId,
      label: label || fromCatalog.path.split('/').pop() || '体验页',
    });
  }
  if (ctx.skillId) {
    return resolvePreviewCard(
      href.startsWith('skill://') ? href : `skill://${href.replace(/^\/+/, '')}`,
      {
        origin: ctx.origin,
        skillId: ctx.skillId,
        label,
      }
    );
  }
  return null;
}

function localizeWorkbenchCard(
  model: ChatPreviewCardModel | null,
  href: string | undefined,
  ctx: InlineParseContext
): ChatPreviewCardModel | null {
  const target = href || model?.href || '';
  if (!ctx.skillId || !ctx.packageHtmlPath || !isWorkbuddyHostedUrl(target)) {
    return model;
  }
  return resolvePreviewCard(`skill://${ctx.packageHtmlPath}`, {
    origin: ctx.origin,
    skillId: ctx.skillId,
    label: ctx.packageHtmlPath.split('/').pop() || '体验页',
  });
}

/** 锚点可见文案：优先使用 Markdown 链接文字，否则显示 URL 原文 */
function anchorHtml(url: string, label?: string): string {
  const href = url.replace(/"/g, '&quot;');
  const visible = (label?.trim() || url)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="${URL_ANCHOR_CLASS}">${visible}</a>`;
}

function formatInlineTextHtml(text: string): string {
  let html = text;
  // 先保护行内 code，避免 TRAN_SUM_DATE 被 _(…)_ 斜体规则吃掉下划线
  const codeSlots: string[] = [];
  html = html.replace(/`([^`]+)`/g, (_, code: string) => {
    const i = codeSlots.length;
    codeSlots.push(code);
    return `\u0000CODE${i}\u0000`;
  });
  /* 加粗视觉降权：保留语义标记，字重贴近正文，避免满屏黑字 */
  html = html.replace(
    /\*\*(.+?)\*\*/g,
    '<strong class="font-normal text-foreground">$1</strong>'
  );
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
  // 仅处理「单词边界外」的斜体，避免枚举值 TRAN_SUM_DATE
  html = html.replace(/(^|[^A-Za-z0-9])_([^_\n]+?)_([^A-Za-z0-9]|$)/g, '$1<em>$2</em>$3');
  html = html.replace(/\u0000CODE(\d+)\u0000/g, (_, n: string) => {
    const code = codeSlots[Number(n)] || '';
    const safe = code
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return `<code class="rounded bg-muted/80 px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">${safe}</code>`;
  });
  return html;
}

function pushTextNode(nodes: React.ReactNode[], text: string, key: string) {
  if (!text) return;
  nodes.push(
    <span
      key={key}
      dangerouslySetInnerHTML={{ __html: formatInlineTextHtml(text) }}
    />
  );
}

function renderCompactPreviewLink(
  model: ChatPreviewCardModel,
  onOpen: (model: ChatPreviewCardModel) => void,
  key: string
) {
  return (
    <button
      key={key}
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpen(model);
      }}
      className={cn(URL_ANCHOR_CLASS, 'cursor-pointer bg-transparent p-0 text-left')}
    >
      {model.title}
    </button>
  );
}

/**
 * 行内解析：可预览链接 / Skill 文件 / 外部网址 → 小卡片（同消息去重）
 */
function parseInline(line: string, ctx: InlineParseContext): React.ReactNode {
  const nodes: React.ReactNode[] = [];
  // 顺序：MD 链接（含 skill://、相对 html）→ 反引号 URL → 反引号 html → 裸 URL
  const pattern =
    /\[([^\]]*)\]\((skill:\/\/[^)\s]+|https?:\/\/[^)\s]+|\/uploads\/[^)\s]+|[^)\s]+\.(?:html|htm)(?:\?[^)\s]*)?)\)|`((?:https?:\/\/|\/uploads\/)[^`\n]+)`|`([^`]+\.(?:html|htm)(?:\?[^`]*)?)`|(https?:\/\/[^\s<>"'`]+|\/uploads\/[^\s<>"'`]+)/gi;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let part = 0;

  const emitCardOrLink = (
    model: ChatPreviewCardModel | null,
    fallbackHref?: string,
    fallbackLabel?: string
  ) => {
    if (model) {
      if (!ctx.seenCardIds.has(model.id)) {
        ctx.seenCardIds.add(model.id);
        nodes.push(
          <ChatPreviewLinkCard
            key={`card-${part++}`}
            model={model}
            onOpen={ctx.onOpenCard}
          />
        );
      } else {
        nodes.push(renderCompactPreviewLink(model, ctx.onOpenCard, `lnk-${part++}`));
      }
      return;
    }
    if (fallbackHref) {
      nodes.push(
        <span
          key={`a-${part++}`}
          dangerouslySetInnerHTML={{
            __html: anchorHtml(fallbackHref, fallbackLabel),
          }}
        />
      );
    }
  };

  const stripUrlTrailing = (raw: string) => {
    let href = raw;
    let trailing = '';
    while (href.length > 0 && /[.,;:!?)]$/.test(href)) {
      trailing = href.slice(-1) + trailing;
      href = href.slice(0, -1);
    }
    return { href, trailing };
  };

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      pushTextNode(nodes, line.slice(lastIndex, match.index), `t-${part++}`);
    }

    const mdLabel = match[1];
    const mdHref = match[2];
    const backtickUrl = match[3];
    const backtickFile = match[4];
    const bareUrl = match[5];

    if (mdHref) {
      const { href, trailing } = stripUrlTrailing(mdHref);
      let model = localizeWorkbenchCard(
        resolvePreviewCard(href, {
          origin: ctx.origin,
          skillId: ctx.skillId,
          label: mdLabel,
        }),
        href,
        ctx
      );
      if (!model && isSkillOrLocalHtmlHref(href)) {
        model = resolveHtmlPreviewCard(href, mdLabel, ctx);
      }
      // 切勿把 skill:// 交给 <a href>，系统会报「无法打开 URL」
      if (model) {
        emitCardOrLink(model);
      } else if (isSkillOrLocalHtmlHref(href)) {
        const fallback = resolveHtmlPreviewCard(
          ctx.packageHtmlPath || href,
          mdLabel || href.split('/').pop(),
          ctx
        );
        if (fallback) emitCardOrLink(fallback);
        else {
          nodes.push(
            renderCompactPreviewLink(
              {
                id: `pending-html-${href}`,
                title: mdLabel || href.split('/').pop() || '体验页',
                subtitle: '包内页面',
                href: href.startsWith('skill://') ? href : `skill://${href}`,
                variant: 'skill-package',
              },
              ctx.onOpenCard,
              `lnk-${part++}`
            )
          );
        }
      } else {
        emitCardOrLink(null, href, mdLabel);
      }
      if (trailing) pushTextNode(nodes, trailing, `tr-${part++}`);
    } else if (backtickUrl) {
      const { href, trailing } = stripUrlTrailing(backtickUrl);
      const model = localizeWorkbenchCard(
        resolvePreviewCard(href, {
          origin: ctx.origin,
          skillId: ctx.skillId,
        }),
        href,
        ctx
      );
      emitCardOrLink(model, href);
      if (trailing) pushTextNode(nodes, trailing, `tr-${part++}`);
    } else if (backtickFile) {
      const model =
        resolveHtmlPreviewCard(backtickFile, backtickFile, ctx) ||
        resolveSkillFilenameCard(backtickFile, ctx.skillId);
      if (model) {
        emitCardOrLink(model);
      } else {
        nodes.push(
          renderCompactPreviewLink(
            {
              id: `pending-html-${backtickFile}`,
              title: backtickFile.split('/').pop() || backtickFile,
              subtitle: '包内页面',
              href: `skill://${backtickFile.replace(/^\/+/, '')}`,
              variant: 'skill-package',
            },
            ctx.onOpenCard,
            `lnk-${part++}`
          )
        );
      }
    } else if (bareUrl) {
      const { href, trailing } = stripUrlTrailing(bareUrl);
      const model = localizeWorkbenchCard(
        resolvePreviewCard(href, {
          origin: ctx.origin,
          skillId: ctx.skillId,
        }),
        href,
        ctx
      );
      if (model) emitCardOrLink(model);
      else if (!/^skill:\/\//i.test(href)) emitCardOrLink(null, href);
      if (trailing) pushTextNode(nodes, trailing, `tr-${part++}`);
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < line.length) {
    pushTextNode(nodes, line.slice(lastIndex), `t-${part++}`);
  }

  if (nodes.length === 0) {
    return <span dangerouslySetInnerHTML={{ __html: formatInlineTextHtml(line) }} />;
  }
  if (nodes.length === 1) return nodes[0];
  return <>{nodes}</>;
}

function inlineHasCard(node: React.ReactNode): boolean {
  if (!React.isValidElement(node)) return false;
  if (node.type === ChatPreviewLinkCard) return true;
  const kids = (node.props as { children?: React.ReactNode })?.children;
  if (kids == null) return false;
  return React.Children.toArray(kids).some(inlineHasCard);
}

type ParsedListItem = {
  text: string;
  children: string[];
};

function isMarkdownSeparatorRow(row: string): boolean {
  const cells = row
    .split('|')
    .map((c) => c.trim())
    .filter(Boolean);
  if (cells.length === 0) return false;
  return cells.every((c) => /^:?-{1,}:?$/.test(c));
}

/** 是否像表格行（含管道分隔，弱格式也收） */
function looksLikeTableRow(line: string): boolean {
  const t = line.trim();
  if (!t.includes('|')) return false;
  // 单独的 ||| 或全空单元格：不当表，避免画出空竖线墙
  const parts = t.split('|').map((p) => p.trim());
  const nonempty = parts.filter(Boolean);
  if (nonempty.length < 2) return false;
  if (nonempty.every((c) => /^:?-{1,}:?$/.test(c))) return true;
  // 至少有一个非分隔、非空内容
  return nonempty.some((c) => !/^:?-{1,}:?$/.test(c));
}

function parseTableRow(row: string): string[] {
  const trimmed = row.trim();
  let parts = trimmed.split('|');
  if (trimmed.startsWith('|')) parts = parts.slice(1);
  if (trimmed.endsWith('|')) parts = parts.slice(0, -1);
  return parts.map((c) => c.trim());
}

function rowHasContent(cells: string[]): boolean {
  return cells.some((c) => String(c || '').trim().length > 0);
}

function normalizeTableRows(rawRows: string[]): {
  headerCells: string[];
  dataRows: string[][];
} {
  if (rawRows.length === 0) return { headerCells: [], dataRows: [] };
  const rawHeader = parseTableRow(rawRows[0]);
  let bodyStart = 1;
  if (rawRows.length > 1 && isMarkdownSeparatorRow(rawRows[1])) {
    bodyStart = 2;
  }
  const rawBody = rawRows
    .slice(bodyStart)
    .filter((r) => !isMarkdownSeparatorRow(r))
    .map((row) => parseTableRow(row))
    .filter((cells) => rowHasContent(cells));

  const colCount = Math.max(
    rawHeader.length,
    ...rawBody.map((r) => r.length),
    0
  );
  if (colCount === 0) return { headerCells: [], dataRows: [] };

  const pad = (cells: string[]) => {
    const next = cells.slice(0, colCount);
    while (next.length < colCount) next.push('');
    return next;
  };

  const headerPadded = pad(rawHeader);
  const bodyPadded = rawBody.map(pad);

  const keepCols: number[] = [];
  for (let i = 0; i < colCount; i++) {
    if (headerPadded[i]?.trim() || bodyPadded.some((r) => r[i]?.trim())) {
      keepCols.push(i);
    }
  }
  if (keepCols.length === 0) return { headerCells: [], dataRows: [] };

  return {
    headerCells: keepCols.map((i) => headerPadded[i] || ''),
    dataRows: bodyPadded.map((row) => keepCols.map((i) => row[i] || '')),
  };
}

function renderTableElement(
  reactKey: string | number,
  headerCells: string[],
  dataRows: string[][],
  parseInlineFn: (line: string) => React.ReactNode,
  options: { collapse: boolean; defaultOpen: boolean }
) {
  const colCount = Math.max(headerCells.length, 1);
  /** 列多时给单元格保底宽度并允许横滑，避免 table-fixed 把字挤成一字一行 */
  const wide = colCount >= 3;
  const cellClass =
    'min-w-0 px-3 py-2.5 align-top text-[12px] leading-relaxed break-words [overflow-wrap:anywhere] whitespace-normal';

  const renderTable = (rows: string[][], scrollable: boolean) => (
    <div
      className={cn(
        'max-w-full overflow-x-auto',
        scrollable && 'max-h-[min(320px,50vh)] overflow-y-auto'
      )}
    >
      <table
        className={cn(
          'w-full border-collapse',
          wide ? 'min-w-[36rem] table-auto' : 'table-fixed'
        )}
      >
        <thead className={cn('bg-muted/40', scrollable && 'sticky top-0 z-[1]')}>
          <tr>
            {headerCells.map((cell, i) => (
              <th
                key={i}
                className={cn(
                  cellClass,
                  'border-b border-border/40 text-left font-medium text-foreground/85',
                  wide && 'min-w-[9rem] max-w-[18rem]'
                )}
              >
                {parseInlineFn(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-border/25 last:border-b-0">
              {row.map((cell, j) => (
                <td
                  key={j}
                  className={cn(
                    cellClass,
                    'text-foreground/90',
                    wide && 'min-w-[9rem] max-w-[18rem]'
                  )}
                >
                  {parseInlineFn(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  if (!options.collapse) {
    return (
      <div
        key={reactKey}
        className="my-4 max-w-full overflow-hidden rounded-xl border border-border/40 bg-background"
      >
        {renderTable(dataRows, dataRows.length > TABLE_COLLAPSE_ROWS)}
      </div>
    );
  }

  const previewRows = dataRows.slice(0, TABLE_PREVIEW_ROWS);
  return (
    <CollapsibleContentBlock
      key={reactKey}
      summary={`参数表 · ${dataRows.length} 行`}
      defaultOpen={options.defaultOpen}
      preview={renderTable(previewRows, false)}
    >
      {renderTable(dataRows, true)}
    </CollapsibleContentBlock>
  );
}

function renderChatCodeBlock(
  reactKey: string | number,
  code: string,
  lang: string,
  options?: { streaming?: boolean }
) {
  const streaming = Boolean(options?.streaming);
  // 仅闭合围栏做 JSON 美化；流式未闭合保持原文，避免边生成边抖动
  const displayCode = streaming ? code : prettyPrintJsonFenceBody(code, lang);
  const { language, title } = mapMarkdownCodeLanguage(lang);
  const lineCount = Math.max(1, displayCode.split('\n').length);
  const charCount = displayCode.length;
  const blockTitle = streaming ? `${title} · 生成中…` : title;
  const block = (
    <CodeBlock
      code={displayCode}
      language={language}
      title={blockTitle}
      className="w-full"
    />
  );

  if (streaming || lineCount < CODE_COLLAPSE_LINES || charCount < 800) {
    return (
      <div key={reactKey} className="my-4 w-full min-w-0 max-w-full">
        {block}
      </div>
    );
  }

  return (
    <CollapsibleContentBlock
      key={reactKey}
      summary={`${title} · ${lineCount} 行`}
      defaultOpen={false}
    >
      {block}
    </CollapsibleContentBlock>
  );
}

function parseMarkdownToElements(
  text: string,
  isStreaming: boolean,
  inlineCtx: InlineParseContext
): React.ReactNode[] {
  const lines = text.split('\n');
  const elements: React.ReactNode[] = [];
  let inCodeBlock = false;
  let codeBlockContent: string[] = [];
  let codeBlockLang = '';
  let listItems: ParsedListItem[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let listBlankPending = false;
  let tableRows: string[] = [];
  let key = 0;

  const parseInlineFn = (line: string) => parseInline(line, inlineCtx);

  const flushList = () => {
    listBlankPending = false;
    if (listItems.length > 0 && listType) {
      const ListTag = listType;
      elements.push(
        <ListTag
          key={key++}
          className={cn(
            listType === 'ul' ? 'list-disc' : 'list-decimal',
            'mb-3.5 ml-5 space-y-1.5'
          )}
        >
          {listItems.map((item, i) => (
            <li key={i} className="leading-[1.7]">
              {parseInlineFn(item.text)}
              {item.children.length > 0 ? (
                <ul className="mt-1.5 list-disc space-y-1 pl-5">
                  {item.children.map((child, j) => (
                    <li key={j} className="leading-[1.7]">
                      {parseInlineFn(child)}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ListTag>
      );
      listItems = [];
    }
    listType = null;
  };

  const flushTable = () => {
    if (tableRows.length === 0) {
      return;
    }
    const { headerCells, dataRows } = normalizeTableRows(tableRows);
    // 有效表：有表头且至少一行有内容的数据；否则退回普通段落，避免空竖线墙
    if (
      headerCells.length >= 2 &&
      dataRows.length > 0 &&
      rowHasContent(headerCells)
    ) {
      const collapse = dataRows.length >= TABLE_COLLAPSE_ROWS;
      elements.push(
        renderTableElement(
          `tbl-${key++}-${isStreaming ? 'live' : 'done'}`,
          headerCells,
          dataRows,
          parseInlineFn,
          {
            collapse,
            defaultOpen: isStreaming,
          }
        )
      );
    } else {
      for (const row of tableRows) {
        if (isMarkdownSeparatorRow(row)) continue;
        pushParagraph(row.replace(/^\||\|$/g, '').replace(/\|/g, ' · '));
      }
    }
    tableRows = [];
  };

  const flushCodeBlock = (streaming = false) => {
    if (!inCodeBlock) return;
    if (codeBlockContent.length > 0 || streaming) {
      elements.push(
        renderChatCodeBlock(
          `code-${key++}-${streaming ? 'live' : 'done'}`,
          codeBlockContent.join('\n'),
          codeBlockLang,
          {
            streaming,
          }
        )
      );
    }
    codeBlockContent = [];
    codeBlockLang = '';
    inCodeBlock = false;
  };

  const pushParagraph = (line: string) => {
    const contentNode = parseInlineFn(line);
    if (inlineHasCard(contentNode)) {
      elements.push(
        <div key={key++} className="mb-3.5 leading-[1.7] last:mb-0">
          {contentNode}
        </div>
      );
    } else {
      elements.push(
        <p key={key++} className="mb-3.5 leading-[1.7] last:mb-0">
          {contentNode}
        </p>
      );
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith('```')) {
      if (inCodeBlock) {
        flushCodeBlock(false);
      } else {
        flushList();
        flushTable();
        inCodeBlock = true;
        codeBlockLang = line.slice(3).trim();
      }
      continue;
    }

    if (inCodeBlock) {
      codeBlockContent.push(line);
      continue;
    }

    if (line.trim() === '') {
      if (listType) {
        listBlankPending = true;
      } else if (tableRows.length > 0) {
        flushTable();
      }
      continue;
    }

    const nestedUlMatch = line.match(/^[ \t]{2,}[-*]\s+(.+)$/);
    if (nestedUlMatch && listType && listItems.length > 0) {
      listBlankPending = false;
      listItems[listItems.length - 1].children.push(nestedUlMatch[1]);
      continue;
    }

    // 误伤分隔线：`- --` / `* ---` 当 hr，避免画出「• --」
    if (/^[-*]\s*-{2,}$/.test(line.trim()) || /^(-{2,}|\*{3,})$/.test(line.trim())) {
      flushList();
      flushTable();
      elements.push(<hr key={key++} className="my-4 border-border" />);
      continue;
    }

    const ulMatch = line.match(/^[-*]\s+(.+)$/);
    const olMatch = line.match(/^(\d+)\.\s+(.+)$/);

    if (ulMatch || olMatch) {
      listBlankPending = false;
    } else if (listBlankPending) {
      flushList();
    }

    if (looksLikeTableRow(line)) {
      flushList();
      tableRows.push(line.trim());
      continue;
    }
    if (tableRows.length > 0) {
      flushTable();
    }

    // 允许 ##标题（无空格）；restore 通常已补空格
    const headingMatch = line.match(/^(#{1,3})(?:\s+|(?=[^\s#]))(.+)$/);
    if (headingMatch) {
      flushList();
      const level = headingMatch[1].length as 1 | 2 | 3;
      const headingText = headingMatch[2].trim();
      const headingProps = {
        className: {
          1: 'mb-2.5 mt-5 text-[15px] font-semibold leading-snug text-foreground first:mt-0',
          2: 'mb-2 mt-4 text-[14px] font-semibold leading-snug text-foreground first:mt-0',
          3: 'mb-2 mt-3.5 text-[14px] font-medium leading-snug text-foreground/90 first:mt-0',
        }[level],
      };
      const headingContent = parseInlineFn(headingText);

      if (level === 1) {
        elements.push(
          <h1 key={key++} {...headingProps}>
            {headingContent}
          </h1>
        );
      } else if (level === 2) {
        elements.push(
          <h2 key={key++} {...headingProps}>
            {headingContent}
          </h2>
        );
      } else {
        elements.push(
          <h3 key={key++} {...headingProps}>
            {headingContent}
          </h3>
        );
      }
      continue;
    }

    if (ulMatch) {
      // 空/占位内容不当列表项
      if (!ulMatch[1].trim() || /^-+$/.test(ulMatch[1].trim())) {
        flushList();
        elements.push(<hr key={key++} className="my-4 border-border" />);
        continue;
      }
      if (listType === 'ol' && listItems.length > 0) {
        listItems[listItems.length - 1].children.push(ulMatch[1]);
        continue;
      }
      if (listType !== 'ul') {
        flushList();
        listType = 'ul';
      }
      listItems.push({ text: ulMatch[1], children: [] });
      continue;
    }

    if (olMatch) {
      if (listType !== 'ol') {
        flushList();
        listType = 'ol';
      }
      listItems.push({ text: olMatch[2], children: [] });
      continue;
    }

    if (line.startsWith('> ')) {
      flushList();
      elements.push(
        <blockquote
          key={key++}
          className="my-3.5 border-l-2 border-border pl-3.5 text-muted-foreground"
        >
          {parseInlineFn(line.slice(2))}
        </blockquote>
      );
      continue;
    }

    if (line.match(/^-{3,}$/) || line.match(/^\*{3,}$/)) {
      flushList();
      elements.push(<hr key={key++} className="my-4 border-border" />);
      continue;
    }

    // 文末引用：收成紧凑脚注，避免每条「参考：」占正文行高
    if (isReferenceHeader(line)) {
      flushList();
      const rawParts: string[] = [];
      const pushRaw = (raw: string) => {
        const cleaned = raw.replace(/^[-*]\s+/, '').trim();
        if (!cleaned || cleaned === '-') return;
        for (const part of cleaned.split(/\s*·\s*/)) {
          const t = part.trim();
          if (t) rawParts.push(t);
        }
      };
      pushRaw(stripReferencePrefix(line));
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (!next.trim()) {
          const after = lines[i + 2]?.trim() || '';
          if (looksLikeReferenceContinuation(after)) {
            i += 1;
            continue;
          }
          break;
        }
        if (!looksLikeReferenceContinuation(next)) break;
        i += 1;
        pushRaw(
          isReferenceHeader(next)
            ? stripReferencePrefix(next)
            : next.trim().replace(/^[-*]\s+/, '')
        );
      }
      const refBodies = joinBrokenMdLinks(rawParts).filter(
        (body, idx, arr) => body && arr.indexOf(body) === idx
      );
      if (refBodies.length === 0) {
        // 空「参考：」不单独占位
        continue;
      }
      elements.push(renderReferenceFooter(key++, refBodies, parseInlineFn));
      continue;
    }

    flushList();
    pushParagraph(line);
  }

  if (inCodeBlock) {
    flushCodeBlock(isStreaming);
  }

  flushList();
  flushTable();

  return elements;
}

export function AiMessageMarkdown({
  content,
  isStreaming = false,
  className,
}: AiMessageMarkdownProps) {
  const preview = useChatPreviewOptional();
  const skillId = preview?.activeSkillId ?? null;
  const packageHtmlPath = preview?.packageHtmlPath ?? null;
  const skillHtmlCatalog = preview?.skillHtmlCatalog ?? [];
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost';

  const handleOpenCard = useCallback(
    (model: ChatPreviewCardModel) => {
      if (model.previewItem && preview) {
        preview.open(model.previewItem);
        return;
      }
      if (preview?.tryOpenUrl(model.href)) return;
      const href = model.href || '';
      // 禁止把 skill:// 丢给系统协议
      if (/^skill:\/\//i.test(href) || isSkillOrLocalHtmlHref(href)) {
        return;
      }
      if (href) {
        window.open(href, '_blank', 'noopener,noreferrer');
      }
    },
    [preview]
  );

  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!preview) return;
      const anchor = (event.target as HTMLElement).closest('a');
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#')) return;
      if (preview.tryOpenUrl(href) || isSkillOrLocalHtmlHref(href)) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    [preview]
  );

  const elements = useMemo(() => {
    if (!content.trim()) return null;
    const seenCardIds = new Set<string>();
    // 流式中不恢复，避免边生成边抖动；完成后修复塌缩换行
    // 流式中也做结构修复，避免标题/表格整段粘连到结束才突然重排
    const source = expandInlineCodeFences(
      normalizeReferenceBlocks(
        scrubLeakedHttpHtmlBodies(
          demoteExcessiveBold(restoreCollapsedMarkdown(content))
        )
      )
    );
    return parseMarkdownToElements(source, isStreaming, {
      origin,
      skillId,
      packageHtmlPath,
      skillHtmlCatalog,
      seenCardIds,
      onOpenCard: handleOpenCard,
    });
  }, [
    content,
    isStreaming,
    origin,
    skillId,
    packageHtmlPath,
    skillHtmlCatalog,
    handleOpenCard,
  ]);

  if (!elements) return null;

  return (
    <div
      role="presentation"
      onClick={handleClick}
      className={cn(
        'min-w-0 max-w-full text-[14px] leading-[1.7] text-foreground/90 [overflow-wrap:anywhere]',
        '[&_a]:break-all [&_a]:cursor-pointer [&_h1]:break-words [&_h2]:break-words [&_h3]:break-words',
        '[&_li]:break-words [&_p]:break-words',
        '[&_strong]:font-normal [&_strong]:text-foreground',
        '[&_table]:w-full [&_th]:min-w-0 [&_td]:min-w-0 [&_th]:whitespace-normal [&_td]:whitespace-normal',
        preview && '[&_a]:hover:text-primary/80',
        className
      )}
    >
      {elements}
    </div>
  );
}

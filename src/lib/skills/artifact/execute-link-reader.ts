/**
 * 产物型 Skill「链接读取」：fetch_link_content（只读抓取，不入库）
 */
import type { SkillToolDefinition } from '@/lib/skills/skill-definition';
import type { SkillContext, SkillToolResult } from '@/lib/skills/types';
import { applyCaptureToContext } from '@/lib/skills/build-tool-params';
import { fetchUrlAsKnowledge } from '@/lib/rag/url-fetch';
import { recordSkillInvocation } from '@/lib/skills/skill-invocation-log';
import { LINK_READER_SKILL_ID } from '@/lib/skills/constants';

const MAX_CAPTURE = 12000;

export { LINK_READER_SKILL_ID };

export function isLinkReaderTool(tool: SkillToolDefinition): boolean {
  return tool.id === 'fetch_link_content' || tool.api_id === 'fetch_link_content';
}

function ctxVal(ctx: SkillContext, key: string): unknown {
  return (ctx as Record<string, unknown>)[key];
}

function pickUrl(context: SkillContext, overrides?: Record<string, unknown>): string | null {
  const candidates = [
    overrides?.url,
    overrides?.linkUrl,
    ctxVal(context, 'linkUrl'),
    ctxVal(context, 'url'),
    ctxVal(context, 'targetUrl'),
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && /^https?:\/\//i.test(c.trim())) {
      return c.trim();
    }
  }
  // 从最近用户目标里抠 URL
  const goal =
    overrides?.__userMessage ||
    overrides?.lastUserMessage ||
    ctxVal(context, 'goal') ||
    ctxVal(context, 'lastUserMessage');
  if (typeof goal === 'string') {
    const m = goal.match(/https?:\/\/[^\s<>"']+/i);
    if (m) return m[0].replace(/[),.]+$/, '');
  }
  return null;
}

export async function executeLinkReaderTool(params: {
  skillId: string;
  tool: SkillToolDefinition;
  context: SkillContext;
  overrides?: Record<string, unknown>;
}): Promise<{ result: SkillToolResult; context: SkillContext }> {
  const { skillId, tool, overrides } = params;
  let context = params.context;
  const url = pickUrl(context, overrides);
  if (!url) {
    void recordSkillInvocation({
      skillId,
      toolName: tool.id,
      apiId: tool.api_id || tool.id,
      ok: false,
      code: 'LINK_READER_NO_URL',
    });
    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: false,
        code: 'LINK_READER_NO_URL',
        error: '缺少可抓取的 http(s) 链接。请提供完整 URL。',
      },
      context,
    };
  }

  try {
    const fetched = await fetchUrlAsKnowledge(url);
    const content = (fetched.content || '').slice(0, MAX_CAPTURE);
    const respData: Record<string, unknown> = {
      linkUrl: fetched.url || url,
      linkTitle: fetched.title || '',
      linkContent: content,
      linkContentLength: (fetched.content || '').length,
    };

    void recordSkillInvocation({
      skillId,
      toolName: tool.id,
      apiId: tool.api_id || tool.id,
      ok: true,
      code: '000000',
    });

    context = applyCaptureToContext(context, tool.capture, respData);

    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: true,
        code: '000000',
        msg: '链接正文已抓取，请据此回答；禁止编造未出现的条款',
        summary: {
          linkUrl: respData.linkUrl,
          linkTitle: respData.linkTitle,
          linkContentLength: respData.linkContentLength,
          linkContentPreview: content.slice(0, 2000),
        },
      },
      context,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    void recordSkillInvocation({
      skillId,
      toolName: tool.id,
      apiId: tool.api_id || tool.id,
      ok: false,
      code: 'LINK_READER_FAILED',
    });
    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: false,
        code: 'LINK_READER_FAILED',
        error: `读取链接失败：${message}`,
      },
      context,
    };
  }
}

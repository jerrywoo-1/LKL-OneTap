import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import {
  createAssembledSkill,
  defaultToolFromApi,
  deleteSkillDefinition,
  getSkillDefinition,
  listEnabledSkillOptions,
  listPublishedSkillCatalog,
  listSkillDefinitions,
  patchSkillDefinition,
} from '@/lib/skills/skill-definition-store';
import {
  listSkillInvocationsPaged,
  skillInvocationStats,
} from '@/lib/skills/skill-invocation-log';
import { agentRunDeliveryStats } from '@/lib/skills/agent-run-store';
import { tryRunSkillTool } from '@/lib/skills/run-assembled-skill';
import type { SkillParamSource, SkillToolDefinition } from '@/lib/skills/skill-definition';

const paramSourceSchema = z.object({
  type: z.enum(['fixed', 'debug', 'generate', 'context', 'omit']),
  value: z.unknown().optional(),
  contextKey: z.string().optional(),
  generate: z
    .enum([
      'out_order_no',
      'out_trade_no',
      'out_refund_no',
      'order_efficient_time',
      'total_amount_default',
    ])
    .optional(),
});

const toolSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  api_id: z.string().min(1),
  side_effect: z.enum(['read', 'write']),
  require_confirm: z.boolean(),
  triggers: z.array(z.string()).optional(),
  omit_fields: z.array(z.string()).optional(),
  params: z.record(z.string(), paramSourceSchema),
  capture: z.array(z.string()).optional(),
});

const patchSchema = z.object({
  skillId: z.string().min(1),
  enabled: z.boolean().optional(),
  published: z.boolean().optional(),
  max_amount_fen: z.number().int().min(1).max(10000).optional(),
  require_confirm_close: z.boolean().optional(),
  require_confirm_refund: z.boolean().optional(),
  displayName: z.string().optional(),
  description: z.string().optional(),
  logo: z.string().max(512).optional(),
  help_suggestions: z.array(z.string()).optional(),
  instructions: z.string().max(20000).optional(),
  tools: z.array(toolSchema).optional(),
  agent: z
    .object({
      replan_every_turn: z.boolean().optional(),
      prefer_llm_plan: z.boolean().optional(),
      allow_heuristic_fallback: z.boolean().optional(),
    })
    .optional(),
});

const createSchema = z.object({
  id: z.string().min(1).max(64),
  displayName: z.string().min(1).max(128),
  description: z.string().optional(),
  category: z.string().optional(),
  enabled: z.boolean().optional(),
  max_amount_fen: z.number().int().min(1).max(10000).optional(),
  apiIds: z.array(z.string()).optional(),
});

const trySchema = z.object({
  skillId: z.string().min(1),
  toolId: z.string().min(1),
  overrides: z.record(z.string(), z.unknown()).optional(),
  context: z.record(z.string(), z.unknown()).optional(),
});

export async function GET(request: NextRequest) {
  const manage = request.nextUrl.searchParams.get('manage') === '1';
  const catalog = request.nextUrl.searchParams.get('catalog') === '1';

  if (catalog) {
    try {
      const data = await listPublishedSkillCatalog();
      return NextResponse.json({ success: true, data });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '加载 Skill 目录失败';
      return NextResponse.json({ success: false, message: msg }, { status: 500 });
    }
  }

  if (!manage) {
    try {
      const data = await listEnabledSkillOptions();
      return NextResponse.json({ success: true, data });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '加载 Skill 失败';
      return NextResponse.json({ success: false, message: msg }, { status: 500 });
    }
  }

  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const section = request.nextUrl.searchParams.get('section');
    const page = Number(request.nextUrl.searchParams.get('page') || '1');
    const pageSize = Number(request.nextUrl.searchParams.get('pageSize') || '20');
    const skillIdFilter =
      request.nextUrl.searchParams.get('skillId')?.trim() || undefined;

    if (section === 'invocations') {
      const paged = await listSkillInvocationsPaged({
        skillId: skillIdFilter,
        page: Number.isFinite(page) ? page : 1,
        pageSize: Number.isFinite(pageSize) ? pageSize : 20,
      });
      return NextResponse.json({
        success: true,
        data: {
          items: paged.items,
          recent: paged.items,
          total: paged.total,
          page: paged.page,
          pageSize: paged.pageSize,
        },
      });
    }

    const skills = await listSkillDefinitions();
    const withStats = await Promise.all(
      skills.map(async (s) => {
        const close = s.tools.find((t) => t.id === 'counter_order_close');
        const refund = s.tools.find((t) => t.id === 'refund_create');
        return {
          id: s.id,
          displayName: s.displayName,
          description: s.description,
          category: s.category,
          kind: s.kind,
          template: s.template,
          source:
            s.source ||
            (s.kind === 'template' || s.kind === 'artifact'
              ? 'builtin_template'
              : 'platform_assembled'),
          version: s.version || null,
          package_hash: s.package_hash || null,
          config: {
            enabled: s.enabled,
            published: Boolean(s.published),
            published_at: s.published_at || null,
            env: 'test' as const,
            max_amount_fen: s.max_amount_fen,
            require_confirm_close: Boolean(close?.require_confirm),
            require_confirm_refund: Boolean(refund?.require_confirm),
          },
          tools: s.tools.map((t) => ({
            name: t.label,
            api_id: t.api_id,
            id: t.id,
            require_confirm: t.require_confirm,
            side_effect: t.side_effect,
          })),
          definition: s,
          stats: {
            ...(await skillInvocationStats(s.id)),
            delivery: await agentRunDeliveryStats(s.id),
          },
        };
      })
    );
    const paged = await listSkillInvocationsPaged({
      page: 1,
      pageSize: 20,
    });
    return NextResponse.json({
      success: true,
      data: {
        skills: withStats,
        recent: paged.items,
        total: paged.total,
        page: paged.page,
        pageSize: paged.pageSize,
      },
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : '加载 Skill 管理数据失败';
    return NextResponse.json({ success: false, message: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const body = await request.json();
    const action = typeof body.action === 'string' ? body.action : 'create';

    if (action === 'try') {
      const parsed = trySchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { success: false, message: '试跑参数无效' },
          { status: 400 }
        );
      }
      const def = await getSkillDefinition(parsed.data.skillId);
      if (!def) {
        return NextResponse.json({ success: false, message: 'Skill 不存在' }, { status: 404 });
      }
      const out = await tryRunSkillTool({
        definition: def,
        toolId: parsed.data.toolId,
        overrides: parsed.data.overrides,
        context: (parsed.data.context || {}) as never,
      });
      return NextResponse.json({
        success: true,
        data: {
          ok: out.result.ok,
          result: out.result,
          requestParams: out.requestParams,
          context: out.context,
        },
      });
    }

    if (action === 'delete') {
      const skillId = typeof body.skillId === 'string' ? body.skillId : '';
      if (!skillId) {
        return NextResponse.json({ success: false, message: '缺少 skillId' }, { status: 400 });
      }
      try {
        await deleteSkillDefinition(skillId);
        return NextResponse.json({ success: true });
      } catch (e) {
        const msg = e instanceof Error ? e.message : '删除失败';
        return NextResponse.json({ success: false, message: msg }, { status: 400 });
      }
    }

    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '创建参数无效', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    let tools: SkillToolDefinition[] | undefined;
    if (parsed.data.apiIds?.length) {
      const { listActiveOrdered } = await import(
        '@/storage/repositories/lkl-api-config'
      );
      const rows = await listActiveOrdered({ includeDrafts: false });
      const byId = new Map(rows.map((r) => [r.api_id, r]));
      tools = [];
      for (const apiId of parsed.data.apiIds) {
        const row = byId.get(apiId);
        if (!row) continue;
        let request_params: Array<{
          name: string;
          required?: boolean;
          example?: string;
          type?: string;
        }> = [];
        try {
          const raw = row.request_params;
          const parsed =
            typeof raw === 'string' ? JSON.parse(raw) : (raw as never) || [];
          request_params = Array.isArray(parsed)
            ? parsed.map((p: Record<string, unknown>) => ({
                name: String(p?.name || ''),
                required: Boolean(p?.required),
                example:
                  p?.example != null && p.example !== ''
                    ? String(p.example)
                    : undefined,
                type: p?.type != null ? String(p.type) : undefined,
              }))
            : [];
        } catch {
          request_params = [];
        }
        tools.push(
          defaultToolFromApi({
            api_id: row.api_id,
            name: row.name,
            request_params,
          })
        );
      }
    }

    const def = await createAssembledSkill({
      id: parsed.data.id,
      displayName: parsed.data.displayName,
      description: parsed.data.description,
      category: parsed.data.category,
      enabled: parsed.data.enabled,
      max_amount_fen: parsed.data.max_amount_fen,
      tools,
    });
    return NextResponse.json({ success: true, data: def });
  } catch (error) {
    const msg = error instanceof Error ? error.message : '操作失败';
    return NextResponse.json({ success: false, message: msg }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '参数无效', details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const { skillId, tools, ...rest } = parsed.data;
    const patch: Parameters<typeof patchSkillDefinition>[1] = { ...rest };
    if (tools) {
      patch.tools = tools.map((t) => ({
        ...t,
        params: t.params as Record<string, SkillParamSource>,
      }));
    }
    const item = await patchSkillDefinition(skillId, patch);
    if (!item) {
      return NextResponse.json({ success: false, message: 'Skill 不存在' }, { status: 404 });
    }
    return NextResponse.json({ success: true, data: item });
  } catch (error) {
    const msg = error instanceof Error ? error.message : '保存失败';
    return NextResponse.json({ success: false, message: msg }, { status: 500 });
  }
}

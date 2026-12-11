import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser, requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import {
  deleteSkillDefinition,
  getSkillDefinition,
  listEnabledSkillOptions,
  listPublishedSkillCatalog,
  listRestorableSkillSeeds,
  listSkillDefinitions,
  patchSkillDefinition,
  restoreSkillDefinition,
} from '@/lib/skills/skill-definition-store';
import { filterByAgentSkillScope } from '@/lib/ai-agent-skill-scope';
import { resolveAgentSkillScopeForChannel } from '@/lib/ai-agent-skill-scope-server';
import { listEnabledSkillIdsForUser } from '@/lib/skills/user-enable-store';
import {
  listSkillInvocationsPaged,
  skillInvocationStats,
} from '@/lib/skills/skill-invocation-log';
import { agentRunDeliveryStats } from '@/lib/skills/agent-run-store';
import { tryRunSkillTool } from '@/lib/skills/run-assembled-skill';
import { skillPackageExists } from '@/lib/skills/skill-package-storage';

const paramSourceSchema = z.object({
  type: z.enum(['fixed', 'debug', 'generate', 'context', 'omit']),
  value: z.unknown().optional(),
  contextKey: z.string().optional(),
  asArray: z.boolean().optional(),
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
  api_path: z.string().optional(),
  executor: z.enum(['platform_debug', 'file_loader', 'mcp']).optional(),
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
  category: z.union([z.string().max(32), z.null()]).optional(),
  provider: z.union([z.string().max(64), z.null()]).optional(),
  logo: z.string().max(512).optional(),
  help_suggestions: z.array(z.string()).optional(),
  instructions: z.string().max(20000).optional(),
  tools: z.array(toolSchema).optional(),
  /** 连接器绑定（运营可覆盖包声明） */
  connectors: z.array(z.string().min(1).max(64)).max(32).optional(),
  connector_policy: z
    .object({
      require_all: z.array(z.string().min(1).max(64)).max(32).optional(),
      require_any: z.array(z.string().min(1).max(64)).max(32).optional(),
    })
    .nullable()
    .optional(),
  /** false = 清除运营覆盖，恢复包/指引声明 */
  connectors_override: z.boolean().optional(),
  /** 出站凭证：用户连接器组合 / 平台体验参数 */
  credentials_source: z.enum(['user_default', 'experience']).nullable().optional(),
  agent: z
    .object({
      replan_every_turn: z.boolean().optional(),
      prefer_llm_plan: z.boolean().optional(),
      allow_heuristic_fallback: z.boolean().optional(),
    })
    .optional(),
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
      let data = await listEnabledSkillOptions();
      const authUser = await getCurrentUser();
      if (authUser?.userId) {
        const enabledIds = await listEnabledSkillIdsForUser(authUser.userId);
        data = data.filter((item) => enabledIds.has(item.id));
      } else {
        data = [];
      }
      const channelCode =
        request.nextUrl.searchParams.get('channel_code')?.trim() ||
        request.nextUrl.searchParams.get('agent_id')?.trim() ||
        '';
      if (channelCode) {
        const scope = await resolveAgentSkillScopeForChannel(channelCode);
        data = filterByAgentSkillScope(data, scope);
      }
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
        const has_package = await skillPackageExists(s.id);
        return {
          id: s.id,
          displayName: s.displayName,
          description: s.description,
          category: s.category,
          provider: s.provider || '',
          kind: s.kind,
          template: s.template,
          source:
            s.source ||
            (s.kind === 'template' || s.kind === 'artifact'
              ? 'builtin_template'
              : has_package
                ? 'imported_package'
                : 'platform_assembled'),
          version: s.version || null,
          package_hash: s.package_hash || null,
          has_package,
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
    const restorable = await listRestorableSkillSeeds();
    return NextResponse.json({
      success: true,
      data: {
        skills: withStats,
        recent: paged.items,
        total: paged.total,
        page: paged.page,
        pageSize: paged.pageSize,
        restorable,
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
        return NextResponse.json({
          success: true,
          message: '已移除（不会自动种回；系统预置可稍后恢复）',
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : '移除失败';
        return NextResponse.json({ success: false, message: msg }, { status: 400 });
      }
    }

    if (action === 'restore') {
      const skillId = typeof body.skillId === 'string' ? body.skillId : '';
      if (!skillId) {
        return NextResponse.json({ success: false, message: '缺少 skillId' }, { status: 400 });
      }
      try {
        const restored = await restoreSkillDefinition(skillId);
        if (!restored) {
          return NextResponse.json(
            { success: false, message: '恢复失败：种子未写入' },
            { status: 400 }
          );
        }
        return NextResponse.json({
          success: true,
          data: restored,
          message: '已从预置恢复',
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : '恢复失败';
        return NextResponse.json({ success: false, message: msg }, { status: 400 });
      }
    }

    // 已废弃：勾选 API 组装。统一走标准 Skill 包（上传 zip / 仓库 skills/{id}）
    return NextResponse.json(
      {
        success: false,
        message:
          '已停用「勾选 API 组装」。请上传标准 Skill 包（skill.yaml + connectors），拉卡拉等通道仅为连接器之一。',
        code: 'ASSEMBLE_REMOVED',
      },
      { status: 410 }
    );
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
    const { skillId, tools, category, provider, ...rest } = parsed.data;
    const existing = await getSkillDefinition(skillId);
    if (!existing) {
      return NextResponse.json(
        { success: false, message: 'Skill 不存在' },
        { status: 404 }
      );
    }
    const isPackageSkill =
      existing.source === 'imported_package' ||
      (await skillPackageExists(skillId));
    // 标准包 tools 以 skill.yaml 为准；仅遗留无包组装允许运营写回 tools
    const allowToolsPatch = Boolean(tools) && !isPackageSkill;
    const patch: Parameters<typeof patchSkillDefinition>[1] = {
      ...rest,
      ...(category !== undefined ? { category: category ?? '' } : {}),
      ...(provider !== undefined ? { provider: provider ?? '' } : {}),
      ...(allowToolsPatch && tools
        ? {
            tools: tools.map((t) => {
              const prev = existing.tools.find((x) => x.id === t.id);
              return {
                ...(prev || {}),
                ...t,
                params: t.params,
              };
            }),
          }
        : {}),
    };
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

/**
 * Skill Open MCP：把已上架 Skill 能力暴露为 MCP Tools。
 * 与 /api/v1/skills/* 共用 chat / invoke / confirm 运行时。
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { chatPublishedSkill } from '@/lib/skills/chat-skill-open';
import {
  confirmPublishedSkill,
  invokePublishedSkill,
} from '@/lib/skills/invoke-skill-open';
import {
  listEntitlementsForApp,
  type SkillApp,
} from '@/lib/skills/skill-apps-store';
import {
  getSkillDefinition,
  listPublishedSkillCatalog,
} from '@/lib/skills/skill-definition-store';

function jsonToolResult(data: unknown, isError = false) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
    isError,
  };
}

async function listEntitledCatalog(app: SkillApp) {
  const [catalog, ents] = await Promise.all([
    listPublishedSkillCatalog(),
    listEntitlementsForApp(app.id),
  ]);
  const entitled = new Set(ents.map((e) => e.skill_id));
  return catalog.filter((s) => entitled.has(s.id));
}

/** 向 MCP Server 注册 Skill 工具（app 由请求鉴权闭包传入） */
export function registerSkillMcpTools(server: McpServer, app: SkillApp): void {
  server.registerTool(
    'skills_list',
    {
      title: '列出已开通 Skill',
      description:
        '列出当前 API Key 应用已开通且已上架的 Skill（含工具摘要）。调用 skill_chat 前可先查看。',
      inputSchema: z.object({}),
    },
    async () => {
      try {
        const data = await listEntitledCatalog(app);
        return jsonToolResult({ success: true, data });
      } catch (error) {
        const message = error instanceof Error ? error.message : '列出失败';
        return jsonToolResult({ success: false, code: 'INTERNAL', message }, true);
      }
    }
  );

  server.registerTool(
    'skill_get',
    {
      title: 'Skill 详情',
      description: '查看某个已开通 Skill 的工具列表、触发词与副作用说明。',
      inputSchema: z.object({
        skill_id: z.string().min(1).describe('Skill ID，如 counter-checkout'),
      }),
    },
    async ({ skill_id }) => {
      try {
        const ents = await listEntitlementsForApp(app.id);
        if (!ents.some((e) => e.skill_id === skill_id)) {
          return jsonToolResult(
            {
              success: false,
              code: 'SKILL_NOT_FOUND',
              message: '未开通该 Skill 或 Skill 不存在',
            },
            true
          );
        }
        const def = await getSkillDefinition(skill_id);
        if (!def?.published) {
          return jsonToolResult(
            {
              success: false,
              code: 'SKILL_NOT_FOUND',
              message: 'Skill 未上架或不可用',
            },
            true
          );
        }
        return jsonToolResult({
          success: true,
          data: {
            id: def.id,
            displayName: def.displayName,
            description: def.description,
            category: def.category,
            kind: def.kind,
            max_amount_fen: def.max_amount_fen,
            help_suggestions: def.help_suggestions || [],
            tools: def.tools.map((t) => ({
              id: t.id,
              label: t.label,
              api_id: t.api_id,
              side_effect: t.side_effect,
              require_confirm: t.require_confirm,
              triggers: t.triggers || [],
            })),
          },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : '查询失败';
        return jsonToolResult({ success: false, code: 'INTERNAL', message }, true);
      }
    }
  );

  server.registerTool(
    'skill_chat',
    {
      title: '会话式调用 Skill',
      description:
        '主推工具。用自然语言调用已开通 Skill（选工具、组参、多轮上下文）。' +
        '多轮请带回上一轮返回的 session_id；写操作若 status=needs_confirm，同一 session 再发 message「确认」。' +
        '建议先 dry_run=true 核对 request_params。',
      inputSchema: z.object({
        message: z
          .string()
          .min(1)
          .describe('自然语言，如「帮我下一笔 0.55 元测试单」或「确认」'),
        session_id: z
          .string()
          .min(1)
          .optional()
          .describe('多轮会话 ID；不传则服务端新建并在结果中返回'),
        skill_id: z
          .string()
          .min(1)
          .optional()
          .describe('开通多个 Skill 时可限定；不传则自动路由'),
        dry_run: z
          .boolean()
          .optional()
          .describe('true 时只组参、不真正调用开放平台'),
      }),
    },
    async ({ message, session_id, skill_id, dry_run }) => {
      try {
        const result = await chatPublishedSkill({
          app,
          body: {
            message,
            session_id,
            skill_id,
            dry_run,
          },
          via: 'mcp',
        });
        const isError = result.status === 'error' && !result.success;
        return jsonToolResult(result, isError);
      } catch (error) {
        const msg = error instanceof Error ? error.message : '调用失败';
        return jsonToolResult({ success: false, code: 'INTERNAL', message: msg }, true);
      }
    }
  );

  server.registerTool(
    'skill_invoke',
    {
      title: '确定式调用 Skill',
      description:
        '高级工具。自行指定 skill_id，可选 tool_id / params 覆盖。多数场景优先 skill_chat。',
      inputSchema: z.object({
        skill_id: z.string().min(1),
        tool_id: z.string().min(1).optional(),
        input: z.string().optional().describe('自然语言，用于弱匹配工具与抽参'),
        params: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('显式业务参数，覆盖自然语言解析'),
        dry_run: z.boolean().optional(),
        session_id: z.string().optional(),
      }),
    },
    async ({ skill_id, tool_id, input, params, dry_run, session_id }) => {
      try {
        const result = await invokePublishedSkill({
          app,
          skillId: skill_id,
          body: {
            tool_id,
            input,
            params,
            dry_run,
            session_id,
          },
          via: 'mcp',
        });
        const isError = result.status === 'error' && !result.success;
        return jsonToolResult(result, isError);
      } catch (error) {
        const msg = error instanceof Error ? error.message : '调用失败';
        return jsonToolResult({ success: false, code: 'INTERNAL', message: msg }, true);
      }
    }
  );

  server.registerTool(
    'skill_confirm',
    {
      title: '确认写操作',
      description:
        '高级：用上一轮 pending.confirm_token 确认执行。会话式场景可继续用 skill_chat 发「确认」。',
      inputSchema: z.object({
        confirm_token: z.string().min(1),
        skill_id: z.string().min(1).optional(),
      }),
    },
    async ({ confirm_token, skill_id }) => {
      try {
        const result = await confirmPublishedSkill({
          app,
          confirmToken: confirm_token,
          skillId: skill_id,
          via: 'mcp',
        });
        const isError = result.status === 'error' && !result.success;
        return jsonToolResult(result, isError);
      } catch (error) {
        const msg = error instanceof Error ? error.message : '确认失败';
        return jsonToolResult({ success: false, code: 'INTERNAL', message: msg }, true);
      }
    }
  );
}

import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth-middleware';
import {
  getDefaultAiChannel,
  listAgentsForRole,
  toPublicAgentOption,
} from '@/lib/ai-channel-db';
import {
  getDefaultModelProviderId,
  listModelProviders,
  parseAllowedModelProviderIds,
} from '@/lib/ai-model-provider-store';
import { publicErrorMessage } from '@/lib/api-error-response';
import type { UserRole } from '@/types/auth';

/** 返回当前用户角色可用的 Agent 选项（不含密钥） */
export async function GET(request: NextRequest) {
  try {
    const channelType = request.nextUrl.searchParams.get('channel_type') || 'home_ai';
    const authUser = await getCurrentUser();
    const role = (authUser?.role ?? 'visitor') as UserRole;

    const rows = await listAgentsForRole(channelType, role);
    const allModels = await listModelProviders();
    const modelMap = new Map(allModels.map((m) => [m.id, m]));

    let enabledExpertIds: Set<string> | null = null;
    if (authUser?.userId) {
      const { listEnabledExpertIdsForUser } = await import(
        '@/lib/agents/user-enable-store'
      );
      enabledExpertIds = await listEnabledExpertIdsForUser(authUser.userId);
    }

    const visibleRows = rows.filter((row) => {
      if (row.provider !== 'openai_rag') return true;
      if (!enabledExpertIds) return false;
      return enabledExpertIds.has(row.channel_code);
    });

    const enabled = visibleRows.map((row) => {
      const base = toPublicAgentOption(row);
      if (row.provider !== 'openai_rag') {
        return {
          ...base,
          models: [] as Array<{
            id: string;
            name: string;
            chat_model: string;
            vendor?: string;
            logo_url?: string;
          }>,
          default_model_provider_id: null as string | null,
        };
      }
      const allowedIds = parseAllowedModelProviderIds(row.config_values);
      const defaultId = getDefaultModelProviderId(row.config_values);
      const models = allowedIds
        .map((id) => modelMap.get(id))
        .filter((m): m is NonNullable<typeof m> => Boolean(m?.enabled))
        .map((m) => ({
          id: m.id,
          name: m.name,
          chat_model: m.chat_model,
          vendor: m.vendor,
          logo_url: m.logo_url || '',
        }));
      return {
        ...base,
        models,
        default_model_provider_id: defaultId || models[0]?.id || null,
      };
    });

    const def = await getDefaultAiChannel(channelType, role);
    const defaultCode =
      def?.channel_code ??
      enabled.find((o) => o.is_default)?.channel_code ??
      enabled[0]?.channel_code ??
      null;

    return NextResponse.json({
      success: true,
      data: enabled,
      defaultCode,
    });
  } catch (error) {
    console.error('[ai-channel/options GET]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '获取 Agent 列表失败') },
      { status: 500 }
    );
  }
}

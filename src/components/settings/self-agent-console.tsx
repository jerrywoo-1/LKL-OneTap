'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  MessageSquare,
  Settings,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { AiAgentConfigPanel } from '@/components/settings/ai-agent-config-panel';
import { ModelProviderPanel } from '@/components/settings/model-provider-panel';
import { RagKnowledgePanel } from '@/components/settings/rag-knowledge-panel';
import { AgentRagHealthPanel } from '@/components/settings/agent-rag-health-panel';
import { AgentQualityPanel } from '@/components/settings/agent-quality-panel';
import { AgentSkillPanel } from '@/components/settings/agent-skill-panel';
import { SkillDetailPanel } from '@/components/settings/skill-detail-panel';
import { AgentPipelineDocPanel } from '@/components/settings/agent-pipeline-doc-panel';
import { ExperienceConfigPanel } from '@/components/settings/experience-config-panel';
import { ConnectorAdminPanel } from '@/components/settings/connector-admin-panel';
import { IsvAdminPanel } from '@/components/settings/isv-admin-panel';
import { apiPath } from '@/lib/app-base-path';

export type SelfAgentSection =
  | 'agent'
  | 'model'
  | 'knowledge'
  | 'skill'
  | 'experience'
  | 'connector'
  | 'isv'
  | 'quality'
  | 'health'
  | 'pipeline';

/** @deprecated 使用 SelfAgentSection */
export type SelfAgentTab = SelfAgentSection;

/**
 * AI 开放平台运营侧栏分区：Agent 配置 → 运维。
 * 开发者系统设置仅使用「渠道」；模型/知识/Skill 等只在 /ai/admin。
 */
export const SELF_AGENT_SECTIONS: Array<{
  key: SelfAgentSection;
  label: string;
  group: 'agent' | 'ops';
  groupLabel: string;
  groupHint: string;
}> = [
  {
    key: 'agent',
    label: '场景专家（SubAgent）',
    group: 'agent',
    groupLabel: 'Agent 配置',
    groupHint: '场景专家、技能、连接器、ISV、会话模型与体验参数',
  },
  {
    key: 'skill',
    label: '技能（Skills）',
    group: 'agent',
    groupLabel: 'Agent 配置',
    groupHint: '场景专家、技能、连接器、ISV、会话模型与体验参数',
  },
  {
    key: 'connector',
    label: '连接器（MCP Server）',
    group: 'agent',
    groupLabel: 'Agent 配置',
    groupHint: '场景专家、技能、连接器、ISV、会话模型与体验参数',
  },
  {
    key: 'isv',
    label: 'ISV（提供商）',
    group: 'agent',
    groupLabel: 'Agent 配置',
    groupHint: '场景专家、技能、连接器、ISV、会话模型与体验参数',
  },
  {
    key: 'model',
    label: '会话模型',
    group: 'agent',
    groupLabel: 'Agent 配置',
    groupHint: '场景专家、技能、连接器、ISV、会话模型与体验参数',
  },
  {
    key: 'experience',
    label: '体验参数配置',
    group: 'agent',
    groupLabel: 'Agent 配置',
    groupHint: '场景专家、技能、连接器、ISV、会话模型与体验参数',
  },
  {
    key: 'health',
    label: '健康与诊断',
    group: 'ops',
    groupLabel: '运维',
    groupHint: '健康诊断、质检、知识与检索原理',
  },
  {
    key: 'quality',
    label: '质量管控',
    group: 'ops',
    groupLabel: '运维',
    groupHint: '健康诊断、质检、知识与检索原理',
  },
  {
    key: 'knowledge',
    label: '知识与检索',
    group: 'ops',
    groupLabel: '运维',
    groupHint: '健康诊断、质检、知识与检索原理',
  },
  {
    key: 'pipeline',
    label: '检索原理说明',
    group: 'ops',
    groupLabel: '运维',
    groupHint: '健康诊断、质检、知识与检索原理',
  },
];

export function isSelfAgentSection(
  value: string | null | undefined
): value is SelfAgentSection {
  return SELF_AGENT_SECTIONS.some((s) => s.key === value);
}

/** 运营深链（非渠道） */
export function isAiOpsSection(
  value: string | null | undefined
): value is Exclude<SelfAgentSection, 'agent'> {
  return isSelfAgentSection(value) && value !== 'agent';
}

export const AI_ADMIN_DEFAULT_SECTION: SelfAgentSection = 'agent';

export function buildAiAdminHref(
  section: SelfAgentSection = AI_ADMIN_DEFAULT_SECTION
): string {
  return `/ai/admin/${section}`;
}

/** 裸路径 /ai/admin（无 section），应重定向到默认分区 */
export function isBareAiAdminPath(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean);
  return parts.length === 2 && parts[0] === 'ai' && parts[1] === 'admin';
}

export function buildAiAdminSkillHref(skillId: string): string {
  return `/ai/admin/skill/${encodeURIComponent(skillId)}`;
}

export function parseAdminSkillIdFromPath(pathname: string): string | null {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] === 'ai' && parts[1] === 'admin' && parts[2] === 'skill' && parts[3]) {
    try {
      return decodeURIComponent(parts[3]);
    } catch {
      return parts[3];
    }
  }
  return null;
}

export function adminSectionFromPath(pathname: string): SelfAgentSection {
  const parts = pathname.split('/').filter(Boolean);
  const raw = parts[2];
  if (raw === 'skill') return 'skill';
  if (isSelfAgentSection(raw)) return raw;
  return AI_ADMIN_DEFAULT_SECTION;
}

type Props = {
  activeSection: SelfAgentSection;
  onNavigate: (section: SelfAgentSection) => void;
  /** /ai/admin/skill/:id 详情页 */
  skillDetailId?: string | null;
  onOpenSkillDetail?: (skillId: string) => void;
  onCloseSkillDetail?: () => void;
  needsInit?: boolean;
  initializing?: boolean;
  onInit?: () => void;
  /**
   * settings：开发者系统设置，仅渠道配置
   * workbench：AI 开放平台运营台，完整分区
   */
  surface?: 'settings' | 'workbench';
};

const SECTION_META: Record<
  SelfAgentSection,
  { title: string; description: string }
> = {
  agent: {
    title: 'Agent 渠道',
    description:
      '扣子 / 拉卡拉填写连接凭证；OxAgent 仅启用与角色可见性。Ox 本体配置在 OneTap「OxAgent」维护。',
  },
  model: {
    title: '会话模型',
    description:
      'OxAgent 对话连接（回答、改写/重排）。向量在「知识与检索」；外部渠道不使用本页。',
  },
  knowledge: {
    title: '知识与检索',
    description:
      'Ox 知识条目、向量与检索。API 档案发布后投影至此。',
  },
  skill: {
    title: '技能（Skills）',
    description: '组装与启停；对客上架见工具 → 技能。',
  },
  experience: {
    title: '体验参数配置',
    description:
      '技能试跑 / Playground 用沙箱商户与签名材料，不对客暴露。',
  },
  connector: {
    title: '连接器（MCP Server）',
    description:
      '上架连接器目录。用户在「工具 → 连接器」开通并填写密钥；新增仅支持远程 MCP。',
  },
  isv: {
    title: 'ISV（提供商）',
    description:
      '维护 ISV 名称、简称、Logo、站点。技能与连接器的「提供商」从此列表选择。',
  },
  quality: {
    title: '质量管控',
    description: 'Ox 会话质检（与「使用记录」独立）。',
  },
  health: {
    title: '健康与诊断',
    description: '知识覆盖与检索诊断（不生成回答）。',
  },
  pipeline: {
    title: '检索原理说明',
    description: 'Ox 检索/回复/路由实现说明（只读）。',
  },
};

export function SelfAgentConsole({
  activeSection,
  onNavigate,
  skillDetailId,
  onOpenSkillDetail,
  onCloseSkillDetail,
  needsInit,
  initializing,
  onInit,
  surface = 'settings',
}: Props) {
  const [hasOxAgent, setHasOxAgent] = useState<boolean | null>(null);
  const effectiveSection =
    surface === 'settings' ? 'agent' : activeSection;
  const meta =
    surface === 'workbench' && effectiveSection === 'agent'
      ? {
          title: '场景专家（SubAgent）',
          description:
            '创建与维护本平台场景专家 / SubAgent（模型白名单、人设、启用）。扣子 / 拉卡拉等外部渠道在「系统设置 → Agent 渠道」配置。',
        }
      : SECTION_META[effectiveSection];

  const refreshOxPresence = useCallback(async () => {
    try {
      const res = await fetch(apiPath('/api/ai-channel?channel_type=home_ai'));
      const data = await res.json();
      if (!data.success || !Array.isArray(data.data)) {
        setHasOxAgent(false);
        return;
      }
      setHasOxAgent(
        data.data.some(
          (c: { provider?: string; is_enabled?: boolean }) =>
            c.provider === 'openai_rag' && c.is_enabled
        )
      );
    } catch {
      setHasOxAgent(null);
    }
  }, []);

  useEffect(() => {
    void refreshOxPresence();
  }, [refreshOxPresence, effectiveSection]);

  return (
    <div className="space-y-6">
      {needsInit && (
        <Card className="border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950">
          <CardContent className="pt-6">
            <div className="flex items-start gap-3">
              <Settings className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
              <div className="flex-1">
                <p className="mb-2 text-sm font-medium text-blue-700 dark:text-blue-300">
                  需要初始化 Agent 配置表
                </p>
                <Button onClick={onInit} disabled={initializing} size="sm">
                  {initializing ? (
                    <div className="h-4 w-4 animate-spin rounded-full border-b-2 border-white" />
                  ) : (
                    '初始化配置表'
                  )}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {surface === 'workbench' &&
      !(effectiveSection === 'skill' && skillDetailId) ? (
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900 dark:text-slate-100">
            <Bot className="h-5 w-5" />
            {meta.title}
          </h2>
          <p className="mt-1 text-sm text-slate-500">{meta.description}</p>
        </div>
      ) : null}

      {surface === 'workbench' && effectiveSection === 'quality' ? (
        <AgentQualityPanel />
      ) : null}

      {surface === 'workbench' && effectiveSection === 'knowledge' ? (
        <div className="space-y-4">
          {hasOxAgent === false ? (
            <Card className="border-amber-200 bg-amber-50/80 dark:border-amber-900 dark:bg-amber-950/30">
              <CardContent className="space-y-3 pt-6">
                <p className="text-sm text-amber-900 dark:text-amber-100">
                  尚未启用 OxAgent。请先在「OxAgent」中新建并启用，再维护知识与检索配置。
                </p>
                <Button size="sm" onClick={() => onNavigate('agent')}>
                  去配置 OxAgent
                </Button>
              </CardContent>
            </Card>
          ) : null}
          <RagKnowledgePanel />
        </div>
      ) : null}

      {surface === 'workbench' && effectiveSection === 'skill' ? (
        <div className="space-y-4">
          {hasOxAgent === false ? (
            <Card className="border-amber-200 bg-amber-50/80 dark:border-amber-900 dark:bg-amber-950/30">
              <CardContent className="space-y-3 pt-6">
                <p className="text-sm text-amber-900 dark:text-amber-100">
                  尚未启用 OxAgent。Skills 仅挂在 OxAgent
                  对话中，请先在「OxAgent」中启用。
                </p>
                <Button size="sm" onClick={() => onNavigate('agent')}>
                  去配置 OxAgent
                </Button>
              </CardContent>
            </Card>
          ) : null}
          {skillDetailId ? (
            <SkillDetailPanel
              skillId={skillDetailId}
              onBack={() => onCloseSkillDetail?.()}
            />
          ) : (
            <AgentSkillPanel onOpenSkillDetail={onOpenSkillDetail} />
          )}
        </div>
      ) : null}

      {surface === 'workbench' && effectiveSection === 'experience' ? (
        <ExperienceConfigPanel />
      ) : null}

      {surface === 'workbench' && effectiveSection === 'connector' ? (
        <ConnectorAdminPanel />
      ) : null}

      {surface === 'workbench' && effectiveSection === 'isv' ? (
        <IsvAdminPanel />
      ) : null}

      {surface === 'workbench' && effectiveSection === 'health' ? (
        <AgentRagHealthPanel
          onGoKnowledge={() => onNavigate('knowledge')}
          onGoAgent={() => onNavigate('agent')}
          onGoQuality={() => onNavigate('quality')}
          onGoPipeline={() => onNavigate('pipeline')}
        />
      ) : null}

      {surface === 'workbench' && effectiveSection === 'pipeline' ? (
        <AgentPipelineDocPanel
          onGoHealth={() => onNavigate('health')}
          onGoQuality={() => onNavigate('quality')}
        />
      ) : null}

      {surface === 'workbench' && effectiveSection === 'model' ? (
        <ModelProviderPanel />
      ) : null}

      {effectiveSection === 'agent' ? (
        <AiAgentConfigPanel
          channelType="home_ai"
          title={surface === 'settings' ? 'Agent 渠道' : '场景专家（SubAgent）'}
          description={
            surface === 'settings'
              ? '扣子 / 拉卡拉 / OneTap Ox（Open API）。调用 OneTap 请填 oxak_ Key，不要在此运营场景专家本体。可移除（不会自动种回），系统种子可「从预置恢复」；仅临时隐藏请用禁用。'
              : '仅管理本平台场景专家 / SubAgent（人设、模型、知识、技能）。外部系统用 Open API 渠道调用。可移除（不会自动种回），系统种子可「从预置恢复」；仅临时隐藏请用禁用。'
          }
          icon={
            <MessageSquare className="h-5 w-5 text-blue-600 dark:text-blue-400" />
          }
          allowedProviders={
            surface === 'workbench'
              ? ['openai_rag']
              : ['coze', 'lakala', 'ox_open']
          }
          createLabel={
            surface === 'workbench' ? '新建场景专家' : '新建渠道'
          }
        />
      ) : null}
    </div>
  );
}

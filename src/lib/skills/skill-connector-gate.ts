/**
 * Skill 执行前：校验声明的连接器已开通且可用。
 * MCP-first：缺连接器则引导开通，不再静默走裸网关。
 * 支持 connector_policy（require_all / require_any）；缺省对 connectors 全部 AND。
 */
import {
  getConnectorCatalog,
  listConnectorCatalog,
} from '@/lib/connectors/catalog-store';
import { getConnectorAccount } from '@/lib/connectors/store';
import type { ConnectorAccountPublic } from '@/lib/connectors/types';
import {
  LAKALA_OPEN_ID,
  LAKALA_OPEN_PROD_ID,
  LAKALA_OPEN_TEST_ID,
  listLakalaOpenConnectorIds,
} from '@/lib/connectors/lakala-open';
import {
  isLakalaHttpToolProjection,
  resolveSkillConnectorPolicy,
  resolveSkillConnectors,
  unmetConnectorIdsForPolicy,
  type SkillDefinition,
  type SkillToolDefinition,
} from '@/lib/skills/skill-definition';

export type SkillConnectorGateResult = {
  ok: boolean;
  /** 需要但未就绪的连接器展示名 */
  missing: string[];
  /** 用户可读说明（失败时） */
  message: string | null;
  /** 解析后的连接器 id（扁平候选） */
  connectorIds: string[];
};

function connectorLabel(id: string, name?: string | null): string {
  return name?.trim() || id;
}

function isLakalaReady(account: ConnectorAccountPublic | null): boolean {
  if (!account) return false;
  if (!account.enabled) return false;
  if (!account.configured) return false;
  const profiles = account.lakalaProfiles || [];
  if (!profiles.length) return account.configured;
  // 环境拆分后列表已按连接器 env 过滤：默认就绪或任一就绪即可
  return (
    profiles.some((p) => p.is_default && p.ready) ||
    profiles.some((p) => p.ready)
  );
}

function isMcpReady(account: ConnectorAccountPublic | null): boolean {
  if (!account?.enabled) return false;
  if (!account.configured) return false;
  return true;
}

/** 单个连接器是否对当前用户可用 */
export async function isConnectorReadyForUser(
  ownerUserId: string,
  connectorId: string
): Promise<{ ready: boolean; label: string; reason?: string }> {
  const catalog = await getConnectorCatalog(connectorId);
  const label = connectorLabel(connectorId, catalog?.name);
  if (!catalog) {
    return { ready: false, label, reason: '目录不存在' };
  }
  if (!catalog.isPublished) {
    return { ready: false, label, reason: '未上架' };
  }
  const account = await getConnectorAccount(ownerUserId, connectorId);
  if (catalog.adapter === 'lakala_credentials') {
    if (isLakalaReady(account)) return { ready: true, label };
    // 兼容：旧 test/prod 拆分连接器已开通时，统一连接器也算就绪
    if (connectorId === LAKALA_OPEN_ID) {
      for (const alt of [LAKALA_OPEN_TEST_ID, LAKALA_OPEN_PROD_ID] as const) {
        const altAccount = await getConnectorAccount(ownerUserId, alt);
        if (isLakalaReady(altAccount)) return { ready: true, label };
      }
    }
    return {
      ready: false,
      label,
      reason: account?.probeMessage || '请开通并配置凭证组合',
    };
  }
  if (isMcpReady(account)) return { ready: true, label };
  return {
    ready: false,
    label,
    reason: account?.probeMessage || '请开通并填写鉴权字段',
  };
}

/**
 * 校验 Skill 声明的连接器。
 * - 有 connector_policy：require_all 全要 + require_any 至少一个
 * - 无 policy：connectors 全部就绪（AND）
 * - 无 ownerUserId 时返回失败并引导登录
 */
export async function assertSkillConnectorsReady(params: {
  def: Pick<
    SkillDefinition,
    | 'connectors'
    | 'connector_policy'
    | 'instructions'
    | 'description'
    | 'tools'
    | 'id'
    | 'displayName'
  >;
  ownerUserId?: string | null;
  /** 额外必须的连接器（如手写强制 lakala-open） */
  extraConnectorIds?: string[];
}): Promise<SkillConnectorGateResult> {
  const ids = [
    ...resolveSkillConnectors(params.def),
    ...(params.extraConnectorIds || []),
  ];
  const connectorIds = [
    ...new Set(ids.map((x) => x.trim().toLowerCase()).filter(Boolean)),
  ];
  const policy = resolveSkillConnectorPolicy(params.def);
  const extraNormalized = (params.extraConnectorIds || [])
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  const effectivePolicy = policy
    ? {
        require_all: [
          ...new Set([...(policy.require_all || []), ...extraNormalized]),
        ],
        require_any: policy.require_any,
      }
    : extraNormalized.length
      ? { require_all: extraNormalized, require_any: undefined }
      : undefined;

  if (!connectorIds.length && !effectivePolicy?.require_all?.length) {
    return { ok: true, missing: [], message: null, connectorIds };
  }

  if (!params.ownerUserId) {
    return {
      ok: false,
      missing: connectorIds,
      connectorIds,
      message:
        '此 Skill 需要已登录账号并开通对应连接器。请登录后到「工具 → 连接器」配置。',
    };
  }

  const readyMap = new Map<string, { ready: boolean; label: string; reason?: string }>();
  const checkIds = [
    ...new Set([
      ...connectorIds,
      ...(effectivePolicy?.require_all || []),
      ...(effectivePolicy?.require_any || []),
    ]),
  ];
  for (const id of checkIds) {
    readyMap.set(id, await isConnectorReadyForUser(params.ownerUserId, id));
  }

  const unmetIds = unmetConnectorIdsForPolicy({
    connectorIds,
    policy: effectivePolicy,
    isReady: (id) => Boolean(readyMap.get(id)?.ready),
  });

  if (!unmetIds.length) {
    return { ok: true, missing: [], message: null, connectorIds };
  }

  const missing = unmetIds.map(
    (id) => readyMap.get(id)?.label || connectorLabel(id)
  );
  const details = unmetIds.map((id) => {
    const r = readyMap.get(id);
    return `${r?.label || id}（${r?.reason || '未就绪'}）`;
  });

  const anyGroup = effectivePolicy?.require_any || [];
  const anyUnmet =
    anyGroup.length > 0 &&
    anyGroup.every((id) => !readyMap.get(id)?.ready) &&
    anyGroup.some((id) => unmetIds.includes(id));
  const anyLabels = anyGroup.map(
    (id) => readyMap.get(id)?.label || connectorLabel(id)
  );

  const linkIds = unmetIds.length ? unmetIds : connectorIds;
  const links = linkIds.map((id) => `「工具 → 连接器 → ${id}」`).join(' / ');
  const skillName = params.def.displayName || params.def.id || 'Skill';
  return {
    ok: false,
    missing,
    connectorIds,
    message: [
      `「${skillName}」依赖的连接器尚未就绪，无法出站执行。`,
      anyUnmet
        ? `以下连接器请至少开通其一：${anyLabels.join(' / ')}。`
        : null,
      `请到 ${links} 开通并完成配置后再试。`,
      details.length ? `详情：${details.join('；')}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

/**
 * platform_debug（拉卡拉 HTTP 适配）门闩：
 * - 工具非 file_loader/mcp 且带 api_id → 必须声明 lakala-open
 * - 用户侧统一连接器须就绪（测/产由意图 + 凭证组合 env）
 */
export async function assertLakalaHttpToolAllowed(params: {
  skillId: string;
  def: Pick<
    SkillDefinition,
    | 'connectors'
    | 'connector_policy'
    | 'instructions'
    | 'description'
    | 'tools'
    | 'id'
    | 'displayName'
  > | null;
  tool: SkillToolDefinition;
  ownerUserId?: string | null;
}): Promise<{ ok: boolean; error: string | null }> {
  if (!isLakalaHttpToolProjection(params.tool)) {
    return { ok: true, error: null };
  }

  const def =
    params.def ||
    ({
      id: params.skillId,
      displayName: params.skillId,
      tools: [params.tool],
    } as SkillDefinition);

  const connectors = resolveSkillConnectors({
    ...def,
    tools: def.tools?.length ? def.tools : [params.tool],
  });

  if (!listLakalaOpenConnectorIds(connectors).length) {
    return {
      ok: false,
      error:
        `工具 ${params.tool.id} 走开放平台 HTTP，但 Skill 未声明连接器 lakala-open。请在 skill.yaml 增加 connectors: [lakala-open]。`,
    };
  }

  const gate = await assertSkillConnectorsReady({
    def: { ...def, connectors },
    ownerUserId: params.ownerUserId,
  });
  if (!gate.ok) {
    return { ok: false, error: gate.message };
  }
  return { ok: true, error: null };
}

/** 列出目录中已发布连接器 id→name，供前端展示 */
export async function mapConnectorNames(
  ids: string[]
): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const catalog = await listConnectorCatalog({ publishedOnly: true });
  const out: Record<string, string> = {};
  for (const id of ids) {
    const row = catalog.find((c) => c.id === id);
    out[id] = row?.name || id;
  }
  return out;
}

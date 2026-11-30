/**
 * 拉卡拉开放平台：统一连接器 lakala-open。
 * - Skill 只声明本连接器
 * - 测/产由对话意图选择，再取对应 gateway_env 的凭证组合
 * - lakala-open-test / prod：历史拆分 id，解析时并回 lakala-open
 */

export const LAKALA_OPEN_ID = 'lakala-open';
export const LAKALA_OPEN_TEST_ID = 'lakala-open-test';
export const LAKALA_OPEN_PROD_ID = 'lakala-open-prod';
/** @deprecated 使用 LAKALA_OPEN_ID */
export const LAKALA_OPEN_LEGACY_ID = LAKALA_OPEN_ID;

export const LAKALA_OPEN_CONNECTOR_IDS = [
  LAKALA_OPEN_ID,
  LAKALA_OPEN_TEST_ID,
  LAKALA_OPEN_PROD_ID,
] as const;

export type LakalaOpenConnectorId = (typeof LAKALA_OPEN_CONNECTOR_IDS)[number];
export type LakalaGatewayEnv = 'test' | 'prod';

const LAKALA_CRED_ENV_KEY = 'onetap.lakala.credEnv';

export function isLakalaOpenConnectorId(
  id: string | null | undefined
): id is LakalaOpenConnectorId {
  const s = String(id || '')
    .trim()
    .toLowerCase();
  return (LAKALA_OPEN_CONNECTOR_IDS as readonly string[]).includes(s);
}

/** 统一连接器不锁环境；历史 test/prod id 仍可解析出 env（兼容旧开通） */
export function resolveLakalaConnectorGatewayEnv(
  connectorId: string | null | undefined
): LakalaGatewayEnv | null {
  const id = String(connectorId || '')
    .trim()
    .toLowerCase();
  if (id === LAKALA_OPEN_TEST_ID) return 'test';
  if (id === LAKALA_OPEN_PROD_ID) return 'prod';
  return null;
}

export function listLakalaOpenConnectorIds(
  connectorIds: string[] | null | undefined
): string[] {
  if ((connectorIds || []).some((id) => isLakalaOpenConnectorId(id))) {
    return [LAKALA_OPEN_ID];
  }
  return [];
}

export function detectLakalaEnvIntent(
  message: string | null | undefined
): LakalaGatewayEnv | null {
  const text = String(message || '');
  if (!text.trim()) return null;
  if (
    /生产|正式|线上|prod(?:uction)?|\blive\b/i.test(text) &&
    !/非生产|不是生产|别用生产|不要生产/.test(text)
  ) {
    return 'prod';
  }
  if (/测试|体验|沙箱|联调|test(?:ing)?|sandbox/i.test(text)) {
    return 'test';
  }
  return null;
}

export type LakalaConnectorPick = {
  connectorId: typeof LAKALA_OPEN_ID;
  gatewayEnv: LakalaGatewayEnv;
};

/**
 * Skill 声明了拉卡拉连接器时选出站面。
 * 仅根据话术意图；无意图时返回 test 占位，调用方再用连接器偏好覆盖。
 */
export function pickLakalaOpenConnectorForTurn(options: {
  skillConnectors?: string[] | null;
  message?: string | null;
}): LakalaConnectorPick | null {
  if (!listLakalaOpenConnectorIds(options.skillConnectors).length) {
    return null;
  }
  const intent = detectLakalaEnvIntent(options.message);
  return {
    connectorId: LAKALA_OPEN_ID,
    gatewayEnv: intent || 'test',
  };
}

export function pickLakalaOpenConnectorId(
  connectorIds: string[] | null | undefined
): string | null {
  return listLakalaOpenConnectorIds(connectorIds)[0] || null;
}

/** test/prod → 统一 lakala-open */
export function migrateLegacyLakalaOpenConnectors(ids: string[]): string[] {
  return [
    ...new Set(
      ids
        .map((raw) => {
          const id = String(raw || '')
            .trim()
            .toLowerCase();
          if (!id) return '';
          return isLakalaOpenConnectorId(id) ? LAKALA_OPEN_ID : id;
        })
        .filter(Boolean)
    ),
  ];
}

export function ensureDefaultLakalaOpenConnector(ids: string[]): string[] {
  const mapped = migrateLegacyLakalaOpenConnectors(ids);
  if (mapped.some((id) => isLakalaOpenConnectorId(id))) return mapped;
  return [...mapped, LAKALA_OPEN_ID];
}

export function excludeLakalaOpenConnectors(ids: string[]): string[] {
  return ids.filter((id) => !isLakalaOpenConnectorId(id));
}

/** 连接器凭证页：记住当前编辑的网关环境 */
export function readLakalaCredEnvPreference(): LakalaGatewayEnv {
  if (typeof window === 'undefined') return 'test';
  try {
    return window.localStorage.getItem(LAKALA_CRED_ENV_KEY) === 'prod'
      ? 'prod'
      : 'test';
  } catch {
    return 'test';
  }
}

export function writeLakalaCredEnvPreference(env: LakalaGatewayEnv): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAKALA_CRED_ENV_KEY, env);
  } catch {
    /* ignore */
  }
}

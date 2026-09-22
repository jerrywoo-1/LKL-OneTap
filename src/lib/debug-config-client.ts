import type { EnvironmentConfig } from '@/lib/config-context';

/** 与 /api/appid-config 返回项一致（不含私钥） */
export type PublicDebugConfig = {
  id: number;
  name: string;
  appid: string;
  serial_no: string;
  merchant_no: string;
  term_no: string;
  is_default: boolean;
  is_enabled: boolean;
  remark: string | null;
};

/** 从已启用列表中解析应使用的配置：已选 ID（仍有效）→ 管理员默认 → 第一项 */
export function pickActiveDebugConfig(
  list: PublicDebugConfig[],
  current: Pick<EnvironmentConfig, 'selectedConfigId'>
): PublicDebugConfig | null {
  if (list.length === 0) return null;

  if (current.selectedConfigId != null) {
    const byId = list.find((c) => c.id === current.selectedConfigId);
    if (byId) return byId;
  }

  return list.find((c) => c.is_default) ?? list[0];
}

export function environmentConfigFromPublic(c: PublicDebugConfig): EnvironmentConfig {
  return {
    selectedConfigId: c.id,
    appId: c.appid,
    serialNo: c.serial_no,
    merchantNo: c.merchant_no,
    vposId: c.term_no ?? '',
    sm4Key: '',
    privateKey: '',
  };
}

export function debugConfigNeedsSync(
  current: EnvironmentConfig,
  active: PublicDebugConfig
): boolean {
  return (
    current.selectedConfigId !== active.id ||
    current.appId !== active.appid ||
    current.serialNo !== active.serial_no ||
    current.merchantNo !== active.merchant_no ||
    (current.vposId ?? '') !== (active.term_no ?? '')
  );
}

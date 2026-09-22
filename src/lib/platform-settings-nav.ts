/** 开发者平台「设置」二级分区 */

export const SETTINGS_SECTION_KEYS = [
  'usage-records',
  'user-management',
  'menu-config',
  'self-agent',
  'debug-config',
] as const;

export type SettingsSectionKey = (typeof SETTINGS_SECTION_KEYS)[number];

export function isSettingsSectionKey(
  value: string | null | undefined
): value is SettingsSectionKey {
  return SETTINGS_SECTION_KEYS.includes(value as SettingsSectionKey);
}

export function normalizeSettingsSection(
  value: string | null | undefined
): SettingsSectionKey {
  if (isSettingsSectionKey(value)) return value;
  return 'usage-records';
}

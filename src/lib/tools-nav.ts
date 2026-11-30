/**
 * 「工具」一级菜单：专家、技能、连接器。
 * 凭证页挂在开放平台连接器下，不再占一级菜单。
 */
import {
  credentialSectionFromPath,
  isCredentialSectionKey,
  type CredentialSectionKey,
} from '@/lib/credentials/types';
import { isLakalaOpenConnectorId } from '@/lib/connectors/lakala-open';
import {
  isConnectorId,
  type ConnectorId,
} from '@/lib/connectors/types';

export type ToolSection = 'experts' | 'skills' | 'connectors';

export type ToolLocation = {
  section: ToolSection;
  /** 连接器目录时为空；进入某一张卡片后才有值 */
  connectorId: ConnectorId | null;
  credentialSection: CredentialSectionKey | null;
};

const EMPTY: ToolLocation = {
  section: 'experts',
  connectorId: null,
  credentialSection: null,
};

function partsOf(pathname: string): string[] {
  return pathname.split('/').filter(Boolean);
}

export function buildToolHref(location: ToolLocation): string {
  if (location.section === 'experts') return '/ai/tools/experts';
  if (location.section === 'skills') return '/ai/tools/skills';
  if (!location.connectorId) return '/ai/tools/connectors';
  if (
    isLakalaOpenConnectorId(location.connectorId) &&
    location.credentialSection
  ) {
    return `/ai/tools/connectors/${location.connectorId}/${location.credentialSection}`;
  }
  return `/ai/tools/connectors/${location.connectorId}`;
}

export function isCanonicalToolPath(pathname: string): boolean {
  return partsOf(pathname)[1] === 'tools';
}

/** 新路径和旧的市场 / 凭证 / 连接器路径都解析到工具。对不上则返回 null。 */
export function parseToolPath(pathname: string): ToolLocation | null {
  const parts = partsOf(pathname);
  if (parts[0] !== 'ai') return null;
  const head = parts[1];

  if (head === 'tools') {
    if (parts[2] === 'skills') return { ...EMPTY, section: 'skills' };
    if (parts[2] === 'connectors') {
      const connectorId = isConnectorId(parts[3]) ? parts[3] : null;
      const credentialRaw = parts[4];
      const credentialSection =
        isLakalaOpenConnectorId(connectorId) &&
        isCredentialSectionKey(credentialRaw)
          ? credentialRaw
          : null;
      return { section: 'connectors', connectorId, credentialSection };
    }
    return { ...EMPTY, section: 'experts' };
  }

  if (head === 'market') {
    return {
      ...EMPTY,
      section: parts[2] === 'agents' ? 'experts' : 'skills',
    };
  }

  if (head === 'connectors') {
    return {
      section: 'connectors',
      connectorId: isConnectorId(parts[2]) ? parts[2] : null,
      credentialSection: null,
    };
  }

  if (head === 'credentials') {
    return {
      section: 'connectors',
      connectorId: 'lakala-open',
      credentialSection: credentialSectionFromPath(pathname),
    };
  }

  if (head === 'agents' && (!parts[2] || parts[2] === 'catalog')) {
    return { ...EMPTY, section: 'experts' };
  }
  if (head === 'skills' && (!parts[2] || parts[2] === 'catalog')) {
    return { ...EMPTY, section: 'skills' };
  }

  return null;
}

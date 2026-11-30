import path from 'path';

export const CONNECTOR_LOGO_UPLOAD_DIR = path.join(
  process.cwd(),
  'public/uploads/connectors'
);

export const CONNECTOR_LOGO_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
} as const;

export type ConnectorLogoExt = keyof typeof CONNECTOR_LOGO_MIME;

/** 仅允许 {connector-id}.ext */
export function parseConnectorLogoFilename(
  filename: string
): { connectorId: string; ext: ConnectorLogoExt } | null {
  const base = path.basename(filename);
  if (base !== filename || base.includes('..')) return null;
  const m = base.match(/^([a-z][a-z0-9-]{1,62})\.(png|jpg|jpeg|webp|svg)$/i);
  if (!m) return null;
  const ext = m[2].toLowerCase() as ConnectorLogoExt;
  if (!(ext in CONNECTOR_LOGO_MIME)) return null;
  return { connectorId: m[1], ext };
}

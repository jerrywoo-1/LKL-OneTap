import path from 'path';

export const AGENT_AVATAR_UPLOAD_DIR = path.join(
  process.cwd(),
  'public/uploads/agents'
);

export const AGENT_AVATAR_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
} as const;

export type AgentAvatarExt = keyof typeof AGENT_AVATAR_MIME;

/** 仅允许 {channel_code}.ext，防止路径穿越 */
export function parseAgentAvatarFilename(
  filename: string
): { channelCode: string; ext: AgentAvatarExt } | null {
  const base = path.basename(filename);
  if (base !== filename || base.includes('..')) return null;
  const m = base.match(/^([a-z][a-z0-9_]*)\.(png|jpg|jpeg|webp|svg)$/i);
  if (!m) return null;
  const ext = m[2].toLowerCase() as AgentAvatarExt;
  if (!(ext in AGENT_AVATAR_MIME)) return null;
  return { channelCode: m[1], ext };
}

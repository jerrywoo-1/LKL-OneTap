import path from 'path';
import {
  AGENT_AVATAR_MIME,
  AGENT_AVATAR_UPLOAD_DIR,
  parseAgentAvatarFilename,
} from '@/lib/agent-avatar-storage';

export function resolveAgentAvatarFile(
  filename: string
): { filePath: string; mime: string } | null {
  const parsed = parseAgentAvatarFilename(filename);
  if (!parsed) return null;
  const base = path.basename(filename);
  return {
    filePath: path.join(AGENT_AVATAR_UPLOAD_DIR, base),
    mime: AGENT_AVATAR_MIME[parsed.ext],
  };
}

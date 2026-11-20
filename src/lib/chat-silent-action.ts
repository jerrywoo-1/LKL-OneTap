/** 点击确认条/任务按钮时不在对话里展示用户气泡 */

const SILENT_EXACT = new Set([
  '确认',
  '取消',
  '继续',
  '自动继续',
  '确认执行',
  '打开上次交付',
  '打开上次对账文件',
]);

/** 同一任务内的续跑/再查：不新增用户轮次，原地更新助手气泡 */
const SILENT_TASK_CONTINUATION = new Set([
  '再查一次',
  '再查一次任务状态',
  '查一下刚才的对账下载任务',
  '获取对账文件下载凭证',
  '下载凭证',
  '拿文件凭证',
  '加载对账文件',
  '拉取文件并打开预览',
  '打开对账单',
  '预览对账单',
  '拉取对账单',
  '打开上次交付',
  '打开上次对账文件',
]);

export function isSilentChatAction(
  text: string,
  opts?: { inSkillTask?: boolean }
): boolean {
  const t = text.trim();
  if (!t) return false;
  if (SILENT_EXACT.has(t)) return true;
  if (opts?.inSkillTask && SILENT_TASK_CONTINUATION.has(t)) return true;
  return false;
}

/** 静默操作应覆盖上一条助手回复，而不是再开一轮 */
export function shouldReplaceLastAssistant(text: string): boolean {
  const t = text.trim();
  return SILENT_EXACT.has(t) || SILENT_TASK_CONTINUATION.has(t);
}

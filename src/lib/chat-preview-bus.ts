/**
 * Skill 等外层组件与 ChatPreviewProvider 之间的轻量桥接（避免 hook 跨 Provider 边界）。
 */
import type { ChatPreviewItem } from '@/lib/chat-preview-types';

type OpenListener = (item: ChatPreviewItem) => void;
type CloseListener = () => void;
type PresenceListener = (open: boolean) => void;

let openListener: OpenListener | null = null;
let closeListener: CloseListener | null = null;
let previewOpen = false;
const presenceListeners = new Set<PresenceListener>();

function notifyPresence(open: boolean): void {
  previewOpen = open;
  for (const fn of presenceListeners) {
    try {
      fn(open);
    } catch {
      /* ignore subscriber errors */
    }
  }
}

export function setChatPreviewOpenListener(next: OpenListener | null): void {
  openListener = next;
}

export function setChatPreviewCloseListener(next: CloseListener | null): void {
  closeListener = next;
}

/** 订阅右侧预览是否打开（会话列表弹性收起用） */
export function subscribeChatPreviewOpen(
  listener: PresenceListener
): () => void {
  presenceListeners.add(listener);
  listener(previewOpen);
  return () => {
    presenceListeners.delete(listener);
  };
}

export function requestOpenChatPreview(item: ChatPreviewItem): boolean {
  if (!openListener) return false;
  openListener(item);
  notifyPresence(true);
  return true;
}

/** 切换/新开会话时关闭右侧预览 */
export function requestCloseChatPreview(): boolean {
  if (!closeListener) return false;
  closeListener();
  notifyPresence(false);
  return true;
}

/** Provider 内 open/close 时同步存在性（与 request* 共用） */
export function syncChatPreviewPresence(open: boolean): void {
  notifyPresence(open);
}

'use client';

import { ChatPreviewPane } from '@/components/chat/chat-preview-pane';
import {
  ChatPreviewProvider,
  useChatPreview,
} from '@/contexts/chat-preview-context';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

const CHAT_MIN_WIDTH = 100;
/** 打开预览时会话区默认安全宽（够排下输入区工具条）；拖拽仍可收到 CHAT_MIN_WIDTH */
const CHAT_SAFE_OPEN_WIDTH = 420;
const PREVIEW_MIN_WIDTH = 280;
const PREVIEW_DEFAULT_WIDTH = 520;
const RESIZE_HANDLE_WIDTH = 6;
/** 用户浏览器中已存的键名，不可改 */
const PREVIEW_WIDTH_STORAGE_KEY = 'labao-chat-preview-width';

function readStoredPreviewWidth(): number {
  if (typeof window === 'undefined') return PREVIEW_DEFAULT_WIDTH;
  const raw = localStorage.getItem(PREVIEW_WIDTH_STORAGE_KEY);
  const n = raw ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n <= 0) return PREVIEW_DEFAULT_WIDTH;
  return Math.max(PREVIEW_MIN_WIDTH, n);
}

function gridColumns(previewPx: number): string {
  return `minmax(${CHAT_MIN_WIDTH}px, 1fr) ${RESIZE_HANDLE_WIDTH}px ${Math.round(previewPx)}px`;
}

/** 打开预览时：在记住的预览宽与「会话安全宽」之间取舍 */
function previewWidthLeavingSafeChat(
  containerW: number,
  preferredPreview: number
): number {
  const maxForSafeChat = containerW - CHAT_SAFE_OPEN_WIDTH - RESIZE_HANDLE_WIDTH;
  const maxByMinChat = containerW - CHAT_MIN_WIDTH - RESIZE_HANDLE_WIDTH;
  const hardMax = Math.max(0, maxByMinChat);
  if (maxForSafeChat < PREVIEW_MIN_WIDTH) {
    // 总宽不够安全会话宽：尽量留给会话，预览可压到下限
    const min = Math.min(PREVIEW_MIN_WIDTH, hardMax);
    return Math.min(hardMax, Math.max(min, preferredPreview));
  }
  // 预览不超过「留给会话安全宽」后的剩余；也不小于预览下限
  return Math.min(
    hardMax,
    Math.max(PREVIEW_MIN_WIDTH, Math.min(preferredPreview, maxForSafeChat))
  );
}

function PreviewResizeHandle({
  handleRef,
  onResizeStart,
}: {
  handleRef: React.RefObject<HTMLDivElement | null>;
  onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  return (
    <div
      ref={handleRef}
      role="separator"
      aria-orientation="vertical"
      aria-label="调整预览区宽度"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        onResizeStart(event);
      }}
      className="relative z-20 w-full cursor-col-resize touch-none select-none bg-border/60 hover:bg-primary/30 active:bg-primary/40"
    >
      <div className="absolute inset-y-0 -left-2 -right-2" />
    </div>
  );
}

export function ChatPreviewLayoutInner({ children }: { children: ReactNode }) {
  const { item, close } = useChatPreview();
  const [mobile, setMobile] = useState(false);
  const [previewWidth, setPreviewWidth] = useState(PREVIEW_DEFAULT_WIDTH);
  const [dragging, setDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const previewWidthRef = useRef(PREVIEW_DEFAULT_WIDTH);
  const draggingRef = useRef(false);
  /** 上一帧是否有桌面预览：用于区分「刚打开」与「已打开后拖拽/换文件」 */
  const hadDesktopPreviewRef = useRef(false);

  const clampPreviewWidth = useCallback((next: number) => {
    const container = containerRef.current;
    const containerW =
      container != null
        ? container.getBoundingClientRect().width
        : PREVIEW_DEFAULT_WIDTH + CHAT_MIN_WIDTH + RESIZE_HANDLE_WIDTH;
    const maxByChat = Math.max(
      0,
      containerW - CHAT_MIN_WIDTH - RESIZE_HANDLE_WIDTH
    );
    const min = Math.min(PREVIEW_MIN_WIDTH, maxByChat);
    return Math.min(maxByChat, Math.max(min, next));
  }, []);

  const applyPreviewWidth = useCallback((width: number) => {
    const clamped = clampPreviewWidth(width);
    previewWidthRef.current = clamped;
    const container = containerRef.current;
    if (container) {
      container.style.gridTemplateColumns = gridColumns(clamped);
    }
    return clamped;
  }, [clampPreviewWidth]);

  useEffect(() => {
    const w = readStoredPreviewWidth();
    previewWidthRef.current = w;
    setPreviewWidth(w);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const sync = () => setMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const showDesktopPreview = Boolean(item) && !mobile;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (!showDesktopPreview) {
      hadDesktopPreviewRef.current = false;
      container.style.gridTemplateColumns = '1fr';
      return;
    }

    const preferred = previewWidthRef.current;
    const opening = !hadDesktopPreviewRef.current;
    hadDesktopPreviewRef.current = true;

    const next = opening
      ? previewWidthLeavingSafeChat(
          container.getBoundingClientRect().width,
          preferred
        )
      : clampPreviewWidth(preferred);

    previewWidthRef.current = next;
    container.style.gridTemplateColumns = gridColumns(next);
    setPreviewWidth(next);
  }, [showDesktopPreview, item?.id, clampPreviewWidth]);

  const handleResizeStart = useCallback(
    (_event: ReactPointerEvent<HTMLDivElement>) => {
      const handleEl = handleRef.current;
      if (!handleEl) return;

      draggingRef.current = true;
      setDragging(true);
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'col-resize';

      const onMove = (ev: PointerEvent) => {
        if (!draggingRef.current || !containerRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();
        applyPreviewWidth(rect.right - ev.clientX);
      };

      const onUp = (ev: PointerEvent) => {
        draggingRef.current = false;
        setDragging(false);
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
        try {
          handleEl.releasePointerCapture(ev.pointerId);
        } catch {
          /* already released */
        }
        handleEl.removeEventListener('pointermove', onMove);
        handleEl.removeEventListener('pointerup', onUp);
        handleEl.removeEventListener('pointercancel', onUp);

        const finalWidth = Math.round(previewWidthRef.current);
        setPreviewWidth(finalWidth);
        localStorage.setItem(PREVIEW_WIDTH_STORAGE_KEY, String(finalWidth));
      };

      handleEl.addEventListener('pointermove', onMove);
      handleEl.addEventListener('pointerup', onUp);
      handleEl.addEventListener('pointercancel', onUp);
    },
    [applyPreviewWidth]
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (draggingRef.current) return;
      if (!item || mobile) return;
      // 窗口变化：只按拖拽下限 clamp，不强制拉回安全宽（避免覆盖用户拖窄）
      const next = applyPreviewWidth(previewWidthRef.current);
      setPreviewWidth((prev) => (prev === next ? prev : next));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [item, mobile, applyPreviewWidth]);

  return (
    <>
      <div
        ref={containerRef}
        className="grid h-full min-h-0 w-full min-w-0 overflow-hidden"
        style={{
          gridTemplateColumns: showDesktopPreview
            ? gridColumns(previewWidth)
            : '1fr',
        }}
      >
        <div className="flex min-h-0 min-w-0 flex-col overflow-hidden">
          {children}
        </div>
        {showDesktopPreview && item ? (
          <>
            <PreviewResizeHandle
              handleRef={handleRef}
              onResizeStart={handleResizeStart}
            />
            <aside
              className={cn(
                'flex min-h-0 min-w-0 flex-col overflow-hidden border-l border-border bg-card',
                dragging && 'pointer-events-none'
              )}
            >
              <ChatPreviewPane
                item={item}
                onClose={close}
                className="h-full min-h-0"
              />
            </aside>
          </>
        ) : null}
      </div>

      {item && mobile ? (
        <Sheet open onOpenChange={(open) => !open && close()}>
          <SheetContent
            side="right"
            className="flex w-full flex-col p-0 sm:max-w-lg"
          >
            <SheetHeader className="sr-only">
              <SheetTitle>{item.title}</SheetTitle>
            </SheetHeader>
            <ChatPreviewPane
              item={item}
              onClose={close}
              className="h-full min-h-0"
            />
          </SheetContent>
        </Sheet>
      ) : null}
    </>
  );
}

/** OneTap / 智能助手：会话主栏 + 右侧预览分栏 */
export function ChatWithPreviewLayout({
  children,
  activeSkillId = null,
  packageHtmlPath = null,
  skillHtmlCatalog = [],
}: {
  children: ReactNode;
  activeSkillId?: string | null;
  packageHtmlPath?: string | null;
  skillHtmlCatalog?: import('@/lib/skills/package-html-link').SkillHtmlCatalogEntry[];
}) {
  return (
    <ChatPreviewProvider
      activeSkillId={activeSkillId}
      packageHtmlPath={packageHtmlPath}
      skillHtmlCatalog={skillHtmlCatalog}
    >
      <ChatPreviewLayoutInner>{children}</ChatPreviewLayoutInner>
    </ChatPreviewProvider>
  );
}

export { useChatPreview, useChatPreviewOptional } from '@/contexts/chat-preview-context';

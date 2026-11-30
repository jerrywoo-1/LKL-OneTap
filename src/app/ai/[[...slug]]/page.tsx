import { AiOpenPlatformWorkbench } from '@/components/platform/ai-open-platform-workbench';

/**
 * 独立 AI 开放平台工作台（/ai、/ai/admin）。
 * 不再用 Suspense 包整页：工作台用 History/router 改二级 URL 时，
 * Next 16.1 会对 useSearchParams 误触发整页 fallback，造成二次刷新感。
 */
export default function AiPlatformPage() {
  return <AiOpenPlatformWorkbench />;
}

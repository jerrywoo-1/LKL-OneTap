import { Suspense } from 'react';
import { Loader2 } from 'lucide-react';
import { AiOpenPlatformWorkbench } from '@/components/platform/ai-open-platform-workbench';

function Loading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
    </div>
  );
}

/** 独立 AI 开放平台工作台（/ai、/ai/admin） */
export default function AiPlatformPage() {
  return (
    <Suspense fallback={<Loading />}>
      <AiOpenPlatformWorkbench />
    </Suspense>
  );
}

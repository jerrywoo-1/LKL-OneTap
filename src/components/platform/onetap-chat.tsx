'use client';

import { QuickStartChat } from '@/components/quick-start-chat';

/**
 * AI 开放平台「OneTap」会话入口。
 * 复用开发者对话壳与 smart-chat，会话落独立表 ai_chat_*。
 */
export function OneTapChat() {
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
      <QuickStartChat
        variant="onetap"
        workspace="onetap"
        apiDocuments={[]}
        onGotoApi={() => undefined}
        onGotoScenario={() => undefined}
        onGotoApiCategory={() => undefined}
      />
    </div>
  );
}

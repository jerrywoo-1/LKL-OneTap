import type { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth-middleware';
import { getVisitorIdFromRequest } from '@/lib/visitor-id';

export type ChatOwnerType = 'visitor' | 'user';

export interface ChatOwner {
  ownerType: ChatOwnerType;
  ownerId: string;
}

/** 已登录用 user_id，否则用 visitor_id */
export async function resolveChatOwner(request: NextRequest): Promise<ChatOwner | null> {
  const user = await getCurrentUser();
  if (user) {
    return { ownerType: 'user', ownerId: user.userId };
  }

  const visitorId = getVisitorIdFromRequest(request);
  if (visitorId) {
    return { ownerType: 'visitor', ownerId: visitorId };
  }

  return null;
}

import { NextResponse } from 'next/server';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { agentRunDeliveryStats } from '@/lib/skills/agent-run-store';

/** GET /api/ox-agent/runs — 交付统计（管理端） */
export async function GET() {
  try {
    await requireAdmin();
    const delivery = await agentRunDeliveryStats();
    return NextResponse.json({ success: true, data: { delivery } });
  } catch (error) {
    return handleAuthError(error);
  }
}

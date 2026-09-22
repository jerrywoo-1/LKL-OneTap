import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import {
  createAgentApp,
  createAgentAppKey,
  listAgentAppsByOwner,
  listKeysForAgentApp,
} from '@/lib/agents/agent-apps-store';

const createSchema = z.object({
  name: z.string().min(1).max(128),
  create_key: z.boolean().optional(),
});

/** 我的 OxAgent Open 应用：列表 / 创建 */
export async function GET() {
  try {
    const user = await requireAuth();
    const apps = await listAgentAppsByOwner(user.userId);
    const withKeys = await Promise.all(
      apps.map(async (app) => ({
        ...app,
        keys: await listKeysForAgentApp(app.id),
      }))
    );
    return NextResponse.json({ success: true, data: withKeys });
  } catch (error) {
    return handleAuthError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await request.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '参数无效', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const app = await createAgentApp({
      ownerUserId: user.userId,
      name: parsed.data.name,
    });

    let plaintextKey: string | null = null;
    let keyMeta = null;
    if (parsed.data.create_key !== false) {
      const created = await createAgentAppKey({ appId: app.id, name: '默认' });
      plaintextKey = created.plaintext;
      keyMeta = created.key;
    }

    return NextResponse.json({
      success: true,
      data: {
        app,
        api_key: plaintextKey,
        key: keyMeta,
        warning: plaintextKey
          ? '请立即保存 API Key，关闭后将无法再次查看明文'
          : undefined,
      },
    });
  } catch (error) {
    const auth = handleAuthError(error);
    if (auth.status !== 500) return auth;
    const msg = error instanceof Error ? error.message : '创建失败';
    return NextResponse.json({ success: false, message: msg }, { status: 500 });
  }
}

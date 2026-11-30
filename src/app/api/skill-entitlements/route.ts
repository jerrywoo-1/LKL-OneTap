import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import {
  disableSkillForApp,
  enableSkillForApp,
  getSkillAppById,
  listEntitlementsForApp,
  listEntitlementsForOwner,
} from '@/lib/skills/skill-apps-store';
import { getSkillDefinition } from '@/lib/skills/skill-definition-store';
import { isUserSkillEnabled } from '@/lib/skills/user-enable-store';

/** GET 当前用户已开通列表；?appId= 则按应用筛选 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth();
    const appIdRaw = request.nextUrl.searchParams.get('appId');
    if (appIdRaw) {
      const appId = Number(appIdRaw);
      if (!Number.isFinite(appId)) {
        return NextResponse.json({ success: false, message: '无效 appId' }, { status: 400 });
      }
      const app = await getSkillAppById(appId);
      if (!app || app.owner_user_id !== user.userId) {
        return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
      }
      const items = await listEntitlementsForApp(appId);
      return NextResponse.json({ success: true, data: items });
    }
    const items = await listEntitlementsForOwner(user.userId);
    return NextResponse.json({ success: true, data: items });
  } catch (error) {
    return handleAuthError(error);
  }
}

const enableSchema = z.object({
  app_id: z.number().int().positive(),
  skill_id: z.string().min(1).max(64),
});

/** POST 开通：{ app_id, skill_id } */
export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await request.json();
    const parsed = enableSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, message: '参数无效' }, { status: 400 });
    }

    const app = await getSkillAppById(parsed.data.app_id);
    if (!app || app.owner_user_id !== user.userId) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    if (app.status !== 'active') {
      return NextResponse.json({ success: false, message: '应用已停用' }, { status: 400 });
    }

    const def = await getSkillDefinition(parsed.data.skill_id);
    if (!def || !def.published) {
      return NextResponse.json(
        { success: false, message: 'Skill 不存在或未上架' },
        { status: 404 }
      );
    }
    if (!(await isUserSkillEnabled(user.userId, def.id))) {
      return NextResponse.json(
        {
          success: false,
          message: '请先在「工具 → 技能」为当前账号开通该技能，再授权给应用',
        },
        { status: 400 }
      );
    }

    const item = await enableSkillForApp({
      appId: app.id,
      skillId: def.id,
    });
    return NextResponse.json({ success: true, data: item, message: '已授权给应用' });
  } catch (error) {
    return handleAuthError(error);
  }
}

/** DELETE ?appId=&skillId= 关闭开通 */
export async function DELETE(request: NextRequest) {
  try {
    const user = await requireAuth();
    const appId = Number(request.nextUrl.searchParams.get('appId'));
    const skillId = request.nextUrl.searchParams.get('skillId')?.trim() || '';
    if (!Number.isFinite(appId) || !skillId) {
      return NextResponse.json({ success: false, message: '参数无效' }, { status: 400 });
    }
    const app = await getSkillAppById(appId);
    if (!app || app.owner_user_id !== user.userId) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    const ok = await disableSkillForApp({ appId, skillId });
    if (!ok) {
      return NextResponse.json(
        { success: false, message: '未开通或已关闭' },
        { status: 404 }
      );
    }
    return NextResponse.json({ success: true, message: '已关闭' });
  } catch (error) {
    return handleAuthError(error);
  }
}

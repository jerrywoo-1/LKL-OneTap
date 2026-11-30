import { NextRequest, NextResponse } from 'next/server';
import { handleAuthError, requireAuth } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { getSkillDefinition } from '@/lib/skills/skill-definition-store';
import {
  getUserSkillAccount,
  setUserSkillEnabled,
} from '@/lib/skills/user-enable-store';

export const runtime = 'nodejs';

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireAuth();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    const def = await getSkillDefinition(id);
    if (!def || !def.published) {
      return NextResponse.json(
        { success: false, message: '技能不存在或未上架' },
        { status: 404 }
      );
    }
    await setUserSkillEnabled(user.userId, def.id, true);
    const data = await getUserSkillAccount(user.userId, def.id);
    return NextResponse.json({ success: true, data, message: '已开通' });
  } catch (error) {
    console.error('[skills/enable POST]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '开通失败') },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireAuth();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    await setUserSkillEnabled(user.userId, id, false);
    const data = await getUserSkillAccount(user.userId, id);
    return NextResponse.json({ success: true, data, message: '已取消开通' });
  } catch (error) {
    console.error('[skills/enable DELETE]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '取消开通失败') },
      { status: 500 }
    );
  }
}

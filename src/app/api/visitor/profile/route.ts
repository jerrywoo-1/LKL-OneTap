import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth-middleware';
import { getVisitorIdFromRequest } from '@/lib/visitor-id';
import { getUserById, updateUser, getUserByUsername } from '@/data/users';
import { visitorUsernameSchema, formatValidationErrors } from '@/lib/validation-schemas';
import { publicErrorMessage } from '@/lib/api-error-response';

/** 访客修改自己的显示名称 */
export async function PATCH(request: NextRequest) {
  try {
    const authUser = await getCurrentUser();
    if (authUser) {
      return NextResponse.json(
        { success: false, message: '已登录平台账号，请使用用户管理修改名称' },
        { status: 400 }
      );
    }

    const visitorId = getVisitorIdFromRequest(request);
    if (!visitorId) {
      return NextResponse.json({ success: false, message: '未识别访客身份' }, { status: 401 });
    }

    const body = await request.json();
    const validation = visitorUsernameSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { success: false, message: '输入验证失败: ' + formatValidationErrors(validation.error) },
        { status: 400 }
      );
    }

    const existing = await getUserById(visitorId);
    if (!existing || existing.role !== 'visitor') {
      return NextResponse.json({ success: false, message: '访客用户不存在' }, { status: 404 });
    }

    if (validation.data.username !== existing.username) {
      const conflict = await getUserByUsername(validation.data.username);
      if (conflict && conflict.id !== visitorId) {
        return NextResponse.json({ success: false, message: '该名称已被占用' }, { status: 400 });
      }
    }

    const updatedUser = await updateUser(visitorId, { username: validation.data.username });
    if (!updatedUser) {
      return NextResponse.json({ success: false, message: '更新失败' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      data: updatedUser,
      message: '访客名称已更新',
    });
  } catch (error) {
    console.error('[visitor/profile PATCH]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '更新访客名称失败') },
      { status: 500 }
    );
  }
}

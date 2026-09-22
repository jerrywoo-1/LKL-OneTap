import { NextRequest, NextResponse } from 'next/server';
import { getUserById, updateUser, deleteUser, getUserByUsername } from '@/data/users';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import {
  userUpdateSchema,
  visitorUsernameSchema,
  formatValidationErrors,
} from '@/lib/validation-schemas';
import { hashPassword, validatePasswordStrength } from '@/lib/password-utils';
import { setMustChangePassword } from '@/lib/login-security';

// GET - 获取单个用户（仅管理员）
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const { id } = await params;
    const user = await getUserById(id);
    
    if (!user) {
      return NextResponse.json({
        success: false,
        message: '用户不存在',
      }, { status: 404 });
    }
    
    const { password: _, ...userWithoutPassword } = user;
    
    return NextResponse.json({
      success: true,
      data: userWithoutPassword,
    });
  } catch (error) {
    return NextResponse.json({
      success: false,
      message: '获取用户信息失败',
    }, { status: 500 });
  }
}

// PUT - 更新用户（仅管理员）
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const { id } = await params;
    const body = await request.json();
    const existing = await getUserById(id);

    if (!existing) {
      return NextResponse.json({
        success: false,
        message: '用户不存在',
      }, { status: 404 });
    }

    if (existing.role === 'visitor') {
      const validation = visitorUsernameSchema.safeParse(body);
      if (!validation.success) {
        return NextResponse.json({
          success: false,
          message: '输入验证失败: ' + formatValidationErrors(validation.error),
        }, { status: 400 });
      }

      if (validation.data.username !== existing.username) {
        const conflict = await getUserByUsername(validation.data.username);
        if (conflict && conflict.id !== id) {
          return NextResponse.json({
            success: false,
            message: '用户名已存在',
          }, { status: 400 });
        }
      }

      const updatedUser = await updateUser(id, { username: validation.data.username });
      return NextResponse.json({
        success: true,
        data: updatedUser,
        message: '访客用户名更新成功',
      });
    }

    const validation = userUpdateSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json({
        success: false,
        message: '输入验证失败: ' + formatValidationErrors(validation.error),
      }, { status: 400 });
    }

    const patch: Parameters<typeof updateUser>[1] = {};
    const data = validation.data;
    if (data.username !== undefined) patch.username = data.username;
    if (data.email !== undefined) patch.email = data.email;
    if (data.role !== undefined) patch.role = data.role;

    if (data.password) {
      const passwordValidation = validatePasswordStrength(data.password);
      if (!passwordValidation.valid) {
        return NextResponse.json({
          success: false,
          message: passwordValidation.message,
        }, { status: 400 });
      }
      patch.password = await hashPassword(data.password);
      await setMustChangePassword(id, true);
    }

    if (patch.username && patch.username !== existing.username) {
      const conflict = await getUserByUsername(patch.username);
      if (conflict && conflict.id !== id) {
        return NextResponse.json({
          success: false,
          message: '用户名已存在',
        }, { status: 400 });
      }
    }

    const updatedUser = await updateUser(id, patch);
    
    return NextResponse.json({
      success: true,
      data: updatedUser,
      message: '用户更新成功',
    });
  } catch (error) {
    return NextResponse.json({
      success: false,
      message: '更新用户失败',
    }, { status: 500 });
  }
}

// DELETE - 删除用户（仅管理员）
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const { id } = await params;
    
    const user = await getUserById(id);
    if (user?.role === 'admin') {
      return NextResponse.json({
        success: false,
        message: '不能删除管理员账号',
      }, { status: 403 });
    }
    
    const success = await deleteUser(id);
    
    if (!success) {
      return NextResponse.json({
        success: false,
        message: '用户不存在',
      }, { status: 404 });
    }
    
    return NextResponse.json({
      success: true,
      message: '用户删除成功',
    });
  } catch (error) {
    return NextResponse.json({
      success: false,
      message: '删除用户失败',
    }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { getAiChannelByCode } from '@/lib/ai-channel-db';
import { isSecretConfigKey } from '@/lib/secret-mask';
import { insertSecurityAuditLog } from '@/lib/login-security';
import { checkRateLimit, rateLimitExceededResponse, getClientIp } from '@/lib/rate-limit';
import { z } from 'zod';
import { formatValidationErrors } from '@/lib/validation-schemas';

const revealSchema = z.object({
  channel_code: z.string().min(1),
  field: z.string().min(1),
});

function getClientIP(request: NextRequest): string | undefined {
  const ip = getClientIp(request);
  return ip === 'unknown' ? undefined : ip;
}

/**
 * 按需查看 AI 渠道敏感字段明文，并写入审计日志（不记录明文）
 */
export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin();

    const rateLimit = checkRateLimit({
      request,
      key: `api:ai-channel:reveal:${admin.userId}`,
      limit: 20,
      windowMs: 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitExceededResponse(rateLimit.retryAfterSeconds);
    }

    const body = await request.json();
    const validation = revealSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message: '输入验证失败: ' + formatValidationErrors(validation.error),
        },
        { status: 400 }
      );
    }

    const { channel_code, field } = validation.data;
    if (!isSecretConfigKey(field)) {
      return NextResponse.json(
        { success: false, message: '该字段不是敏感凭证，请直接从列表查看' },
        { status: 400 }
      );
    }

    const channel = await getAiChannelByCode(channel_code);
    if (!channel) {
      return NextResponse.json(
        { success: false, message: '渠道不存在' },
        { status: 404 }
      );
    }

    const raw = channel.config_values?.[field];
    if (raw == null || String(raw).trim() === '') {
      await insertSecurityAuditLog({
        userId: admin.userId,
        userName: admin.username,
        activityType: 'reveal_secret',
        apiName: '查看AI密钥',
        success: false,
        ip: getClientIP(request),
        userAgent: request.headers.get('user-agent') || undefined,
        activityData: { channel_code, field },
        errorMessage: '字段未配置',
      });
      return NextResponse.json(
        { success: false, message: '该字段尚未配置' },
        { status: 404 }
      );
    }

    await insertSecurityAuditLog({
      userId: admin.userId,
      userName: admin.username,
      activityType: 'reveal_secret',
      apiName: '查看AI密钥',
      success: true,
      ip: getClientIP(request),
      userAgent: request.headers.get('user-agent') || undefined,
      activityData: {
        channel_code,
        field,
        // 不记录明文
      },
    });

    return NextResponse.json({
      success: true,
      data: {
        channel_code,
        field,
        value: String(raw),
      },
    });
  } catch (error) {
    return handleAuthError(error);
  }
}

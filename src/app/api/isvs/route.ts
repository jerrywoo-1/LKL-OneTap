import { NextResponse } from 'next/server';
import { publicErrorMessage } from '@/lib/api-error-response';
import { listIsvs } from '@/lib/isv/store';

export const runtime = 'nodejs';

/** 启用中的 ISV 列表：技能/连接器提供商下拉与展示解析 */
export async function GET() {
  try {
    const data = await listIsvs({ enabledOnly: true });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('[isvs GET]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '加载 ISV 失败') },
      { status: 500 }
    );
  }
}

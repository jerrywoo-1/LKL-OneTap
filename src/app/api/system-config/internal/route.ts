import { NextRequest, NextResponse } from 'next/server';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';

// 内部接口：获取 LLM 配置（供后端调用，不对外暴露）
export async function GET(request: NextRequest) {
  try {
    // 验证内部调用（通过 header 或其他方式）
    const authHeader = request.headers.get('x-internal-auth');
    if (authHeader !== 'internal-service') {
      return NextResponse.json({
        success: false,
        message: '无权访问',
      }, { status: 403 });
    }

    const configs: Record<string, string | null> = {};

    const conn = await getMysqlConnection();
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT config_key, config_value FROM system_config WHERE config_key IN (?, ?, ?, ?, ?)',
      ['LLM_PROVIDER', 'LLM_MODEL', 'LLM_API_KEY', 'LLM_BASE_URL', 'LLM_TEMPERATURE']
    );
    conn.release();

    rows.forEach((row) => {
      configs[row.config_key] = row.config_value as string | null;
    });

    return NextResponse.json({
      success: true,
      data: configs,
    });
  } catch (error) {
    console.error('获取 LLM 配置失败:', error);
    return NextResponse.json({
      success: false,
      message: '获取 LLM 配置失败',
    }, { status: 500 });
  }
}

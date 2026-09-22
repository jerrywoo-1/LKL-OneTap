import { NextRequest, NextResponse } from 'next/server';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';

// 配置项类型
interface SystemConfig extends RowDataPacket {
  id: number;
  config_key: string;
  config_value: string | null;
  config_type: string;
  description: string;
  is_encrypted: boolean;
  created_at: string;
  updated_at: string;
}

// 默认配置项
const DEFAULT_CONFIGS = [
  { config_key: 'LLM_PROVIDER', config_value: 'coze', config_type: 'text', description: 'LLM 服务提供商: coze, doubao, deepseek, openai', is_encrypted: false },
  { config_key: 'LLM_MODEL', config_value: 'doubao-seed-2-0-lite-260215', config_type: 'text', description: '使用的模型 ID', is_encrypted: false },
  { config_key: 'LLM_API_KEY', config_value: null, config_type: 'password', description: 'LLM API 密钥', is_encrypted: true },
  { config_key: 'LLM_BASE_URL', config_value: null, config_type: 'text', description: 'LLM API 基础地址（可选）', is_encrypted: false },
  { config_key: 'LLM_TEMPERATURE', config_value: '0.7', config_type: 'text', description: '模型温度参数 (0-2)', is_encrypted: false },
];

// 初始化系统配置表
async function initSystemConfigTable(): Promise<{ success: boolean; message: string }> {
  try {
    const conn = await getMysqlConnection();

    await conn.execute(`
        CREATE TABLE IF NOT EXISTS system_config (
          id INT AUTO_INCREMENT PRIMARY KEY,
          config_key VARCHAR(100) NOT NULL UNIQUE COMMENT '配置键',
          config_value TEXT COMMENT '配置值',
          config_type VARCHAR(50) DEFAULT 'text' COMMENT '配置类型: text, password, json',
          description VARCHAR(255) COMMENT '配置描述',
          is_encrypted BOOLEAN DEFAULT FALSE COMMENT '是否加密存储',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_config_key (config_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='系统配置表'
      `);

    for (const config of DEFAULT_CONFIGS) {
      await conn.execute(
        `INSERT INTO system_config (config_key, config_value, config_type, description, is_encrypted) 
           VALUES (?, ?, ?, ?, ?) 
           ON DUPLICATE KEY UPDATE updated_at = NOW()`,
        [config.config_key, config.config_value, config.config_type, config.description, config.is_encrypted]
      );
    }

    conn.release();
    return { success: true, message: '系统配置表初始化成功' };
  } catch (error) {
    console.error('初始化系统配置表失败:', error);
    return { success: false, message: `初始化失败: ${error instanceof Error ? error.message : '未知错误'}` };
  }
}

// 获取所有配置（仅管理员）
export async function GET() {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const conn = await getMysqlConnection();
    const [rows] = await conn.execute<SystemConfig[]>(
      'SELECT id, config_key, config_value, config_type, description, is_encrypted, created_at, updated_at FROM system_config ORDER BY id'
    );
    conn.release();
    const configs = rows;

    // 对加密字段进行脱敏处理
    const sanitizedConfigs = configs.map(config => ({
      ...config,
      config_value: config.is_encrypted && config.config_value 
        ? '******' 
        : config.config_value,
    }));

    return NextResponse.json({
      success: true,
      data: sanitizedConfigs,
    });
  } catch (error) {
    console.error('获取系统配置失败:', error);
    // 返回默认配置结构，让前端可以展示
    return NextResponse.json({
      success: true,
      data: DEFAULT_CONFIGS.map((config, index) => ({
        ...config,
        id: index + 1,
        config_value: config.is_encrypted && config.config_value ? '******' : config.config_value,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })),
      needsInit: true,
    });
  }
}

// 初始化配置表（仅管理员）
export async function PUT() {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  const result = await initSystemConfigTable();
  
  if (result.success) {
    return NextResponse.json({
      success: true,
      message: result.message,
    });
  } else {
    return NextResponse.json({
      success: false,
      message: result.message,
    }, { status: 500 });
  }
}

// 更新配置（仅管理员）
export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const body = await request.json();
    const { config_key, config_value } = body;

    if (!config_key) {
      return NextResponse.json({
        success: false,
        message: '配置键不能为空',
      }, { status: 400 });
    }

    // 空值表示清除配置
    const value = config_value === '' ? null : config_value;

    const conn = await getMysqlConnection();
    await conn.execute(
      'UPDATE system_config SET config_value = ?, updated_at = NOW() WHERE config_key = ?',
      [value, config_key]
    );
    conn.release();

    return NextResponse.json({
      success: true,
      message: '配置更新成功',
    });
  } catch (error) {
    console.error('更新系统配置失败:', error);
    return NextResponse.json({
      success: false,
      message: '更新系统配置失败',
    }, { status: 500 });
  }
}

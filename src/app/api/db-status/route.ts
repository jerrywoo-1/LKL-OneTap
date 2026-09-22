import { NextResponse } from 'next/server';
import { staticApiConfigs, apiCategories } from '@/data/static-api-config';
import { checkDatabaseConnection } from '@/storage/database/mysql-client';

export async function GET() {
  // 检查数据库连接
  const dbStatus = await checkDatabaseConnection();

  const result = {
    timestamp: new Date().toISOString(),
    database: {
      type: dbStatus.type,
      connected: dbStatus.connected,
      error: dbStatus.error,
    },
    environment: {
      node_env: process.env.NODE_ENV,
      has_mysql: !!(
        (process.env.DB_HOST || process.env.MYSQL_HOST) &&
        (process.env.DB_USER || process.env.MYSQL_USER)
      ),
      db_host: dbStatus.host,
      db_name: dbStatus.database,
    },
    tables: dbStatus.tables,
    api_configs: {
      total: staticApiConfigs.length,
      by_category: {} as Record<string, number>,
      with_params: 0,
      without_params: [] as string[],
    },
    categories: apiCategories.map(c => c.id),
  };

  // 统计静态数据
  const categoryCount: Record<string, number> = {};
  
  staticApiConfigs.forEach((config) => {
    if (!categoryCount[config.category]) {
      categoryCount[config.category] = 0;
    }
    categoryCount[config.category]++;

    const paramCount = config.request_params?.length || 0;
    if (paramCount > 0) {
      result.api_configs.with_params++;
    } else {
      result.api_configs.without_params.push(config.api_id);
    }
  });

  result.api_configs.by_category = categoryCount;

  return NextResponse.json(result, { status: 200 });
}

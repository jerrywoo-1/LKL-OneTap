import type { PoolConnection } from 'mysql2/promise';

/**
 * 渠道展示文案的唯一来源（与 DB 中 channel_code 对应）。
 * 用于：初始化种子数据、修复因连接字符集错误导致的乱码。
 */
export const AI_CHANNEL_LABEL_DEFAULTS: ReadonlyArray<{
  channel_code: string;
  channel_name: string;
  remark: string;
}> = [
  {
    channel_code: 'local_ai',
    channel_name: '本地AI助手',
    remark: '使用coze-coding-dev-sdk调用豆包大模型，沙箱环境无需配置API Key',
  },
  {
    channel_code: 'coze_bot',
    channel_name: '扣子Bot',
    remark: '备用方案：通过扣子平台的Bot ID调用',
  },
  {
    channel_code: 'lakala_ai',
    channel_name: '拉卡拉AI客服',
    remark: '文档页专用的拉卡拉官方AI客服',
  },
];

/** 将渠道名称与简介恢复为代码约定值（管理端未开放修改这两项时的安全修复） */
export async function syncAiChannelLabels(conn: PoolConnection): Promise<void> {
  for (const row of AI_CHANNEL_LABEL_DEFAULTS) {
    await conn.execute(
      'UPDATE ai_channel_config SET channel_name = ?, remark = ? WHERE channel_code = ?',
      [row.channel_name, row.remark, row.channel_code]
    );
  }
}

let labelsSyncedThisProcess = false;

/** 每个 Node 进程至多同步一次，避免乱码修复任务重复占用写入（重启或热更新后会再次同步） */
export async function syncAiChannelLabelsOnce(conn: PoolConnection): Promise<void> {
  if (labelsSyncedThisProcess) {
    return;
  }
  await syncAiChannelLabels(conn);
  labelsSyncedThisProcess = true;
}

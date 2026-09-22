import type { RowDataPacket } from 'mysql2';
import { getMysqlConnection } from '@/storage/database/mysql-client';

let feedbackColumnsReady: boolean | null = null;
let feedbackColumnsPromise: Promise<boolean> | null = null;

/** 检测并补齐反馈字段（进程内仅执行一次），返回是否可用 */
export async function ensureActivityLogFeedbackColumns(): Promise<boolean> {
  if (feedbackColumnsReady === true) return true;
  if (feedbackColumnsReady === false) return false;

  if (!feedbackColumnsPromise) {
    feedbackColumnsPromise = (async () => {
      const conn = await getMysqlConnection();
      try {
        const [cols] = await conn.execute<RowDataPacket[]>(
          `SELECT COLUMN_NAME FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_activity_logs'
             AND COLUMN_NAME IN ('user_feedback', 'feedback_content')`
        );
        const existing = new Set(cols.map((r) => String(r.COLUMN_NAME)));

        if (!existing.has('user_feedback')) {
          await conn.execute(
            `ALTER TABLE user_activity_logs
             ADD COLUMN user_feedback VARCHAR(20) NULL COMMENT '用户反馈：有用/无用' AFTER ai_response`
          );
        }
        if (!existing.has('feedback_content')) {
          await conn.execute(
            `ALTER TABLE user_activity_logs
             ADD COLUMN feedback_content VARCHAR(500) NULL COMMENT '反馈内容' AFTER user_feedback`
          );
        }
        feedbackColumnsReady = true;
        return true;
      } catch (err) {
        console.warn('[activity-logs-db] 反馈字段迁移失败:', err);
        const [cols] = await conn.execute<RowDataPacket[]>(
          `SELECT COLUMN_NAME FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_activity_logs'
             AND COLUMN_NAME IN ('user_feedback', 'feedback_content')`
        );
        const ok = cols.length >= 2;
        feedbackColumnsReady = ok;
        return ok;
      } finally {
        conn.release();
      }
    })().finally(() => {
      feedbackColumnsPromise = null;
    });
  }

  return feedbackColumnsPromise;
}

export function feedbackSelectSql(hasFeedback: boolean): string {
  return hasFeedback
    ? 'user_feedback, feedback_content'
    : 'NULL AS user_feedback, NULL AS feedback_content';
}

let clientEnvColumnsReady: boolean | null = null;
let clientEnvColumnsPromise: Promise<boolean> | null = null;

/** 检测并补齐 UA 解析字段（进程内仅执行一次） */
export async function ensureActivityLogClientEnvColumns(): Promise<boolean> {
  if (clientEnvColumnsReady === true) return true;
  if (clientEnvColumnsReady === false) return false;

  if (!clientEnvColumnsPromise) {
    clientEnvColumnsPromise = (async () => {
      const conn = await getMysqlConnection();
      try {
        const [cols] = await conn.execute<RowDataPacket[]>(
          `SELECT COLUMN_NAME FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_activity_logs'
             AND COLUMN_NAME IN ('client_browser', 'client_os', 'client_device', 'is_wechat')`
        );
        const existing = new Set(cols.map((r) => String(r.COLUMN_NAME)));

        if (!existing.has('client_browser')) {
          await conn.execute(
            `ALTER TABLE user_activity_logs
             ADD COLUMN client_browser VARCHAR(80) NULL COMMENT '解析：浏览器' AFTER user_agent`
          );
        }
        if (!existing.has('client_os')) {
          await conn.execute(
            `ALTER TABLE user_activity_logs
             ADD COLUMN client_os VARCHAR(80) NULL COMMENT '解析：操作系统' AFTER client_browser`
          );
        }
        if (!existing.has('client_device')) {
          await conn.execute(
            `ALTER TABLE user_activity_logs
             ADD COLUMN client_device VARCHAR(16) NULL COMMENT 'desktop/mobile/tablet/bot' AFTER client_os`
          );
        }
        if (!existing.has('is_wechat')) {
          await conn.execute(
            `ALTER TABLE user_activity_logs
             ADD COLUMN is_wechat TINYINT(1) NULL DEFAULT 0 COMMENT '是否微信内置浏览器' AFTER client_device`
          );
        }
        clientEnvColumnsReady = true;
        return true;
      } catch (err) {
        console.warn('[activity-logs-db] client_env 迁移失败:', err);
        const [cols] = await conn.execute<RowDataPacket[]>(
          `SELECT COLUMN_NAME FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_activity_logs'
             AND COLUMN_NAME IN ('client_browser', 'client_os', 'client_device', 'is_wechat')`
        );
        const ok = cols.length >= 4;
        clientEnvColumnsReady = ok;
        return ok;
      } finally {
        conn.release();
      }
    })().finally(() => {
      clientEnvColumnsPromise = null;
    });
  }

  return clientEnvColumnsPromise;
}

export function clientEnvSelectSql(hasClientEnv: boolean): string {
  return hasClientEnv
    ? 'client_browser, client_os, client_device, is_wechat'
    : 'NULL AS client_browser, NULL AS client_os, NULL AS client_device, NULL AS is_wechat';
}

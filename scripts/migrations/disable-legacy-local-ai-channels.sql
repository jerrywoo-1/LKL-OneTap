-- 下线遗留 local_ai / coze_bot 默认渠道（对话与文档解析改由「AI与模型配置」中的扣子 Agent）
-- 执行后请在系统设置新建扣子智能体并设为默认

UPDATE ai_channel_config
SET is_enabled = 0, is_default = 0, updated_at = NOW()
WHERE channel_code IN ('local_ai', 'coze_bot');

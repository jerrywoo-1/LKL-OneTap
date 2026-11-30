-- OneTap 会话：持久化 Skill 上下文（含 pending 待确认状态）
-- USE `lkl-developer`;

ALTER TABLE ai_chat_sessions
    ADD COLUMN skill_context JSON NULL COMMENT 'Skill 会话上下文（含 pending）' AFTER external_session_id;

ALTER TABLE ai_chat_sessions
    ADD COLUMN selected_skill_id VARCHAR(64) NULL COMMENT '当前选中的 Skill id' AFTER skill_context;

SELECT 'ai_chat_sessions skill_context 迁移完成' AS message;

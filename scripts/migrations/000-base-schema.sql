-- =============================================
-- LKL-OneTap 独立数据库：基础表
-- MySQL 8.0.13+，执行前先 USE 目标库（如 lkl_onetap）
--
-- 这些表应用不会自动创建（历史上由开发者平台建表）；
-- 其余 ox_* / ai_chat_* / rag_* / system_config 等表由应用首次访问时自动创建。
-- 不含任何默认账号，管理员用 `pnpm create-admin` 创建。
-- =============================================

CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(36) PRIMARY KEY DEFAULT (UUID()),
    username VARCHAR(50) NOT NULL UNIQUE,
    email VARCHAR(100) NULL UNIQUE,
    password VARCHAR(255) NULL,
    failed_login_attempts INT NOT NULL DEFAULT 0 COMMENT '连续登录失败次数',
    locked_until TIMESTAMP NULL COMMENT '账户锁定截止时间',
    must_change_password TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否强制改密',
    password_changed_at TIMESTAMP NULL COMMENT '最近改密时间',
    role VARCHAR(20) NOT NULL DEFAULT 'developer',
    avatar VARCHAR(255),
    last_seen_at TIMESTAMP NULL,
    user_agent VARCHAR(512) NULL,
    ip_address VARCHAR(45) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_username (username),
    INDEX idx_email (email),
    INDEX idx_role (role),
    INDEX idx_last_seen (last_seen_at)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_activity_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id VARCHAR(36) NULL,
    username VARCHAR(50),
    activity_type VARCHAR(50) NOT NULL,
    api_id VARCHAR(64),
    api_name VARCHAR(128),
    service_channel VARCHAR(50),
    request_params JSON,
    response_status INT,
    response_time INT,
    is_success BOOLEAN,
    error_message TEXT,
    consultation_content TEXT,
    ai_response TEXT,
    ip_address VARCHAR(50),
    user_agent VARCHAR(500),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_user_id (user_id),
    INDEX idx_activity_type (activity_type),
    INDEX idx_created_at (created_at),
    INDEX idx_api_id (api_id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lkl_appid (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(128) NOT NULL,
    appid VARCHAR(64) NOT NULL,
    serial_no VARCHAR(64) NOT NULL,
    merchant_no VARCHAR(64) NOT NULL,
    term_no VARCHAR(64) NOT NULL,
    private_key TEXT,
    sm4_key VARCHAR(128),
    environment VARCHAR(16) NOT NULL DEFAULT 'test',
    is_default BOOLEAN DEFAULT FALSE NOT NULL,
    is_enabled TINYINT(1) NOT NULL DEFAULT 1 COMMENT '是否对普通用户可选',
    remark TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_appid (appid),
    INDEX idx_is_default (is_default),
    INDEX idx_is_enabled (is_enabled),
    INDEX idx_merchant_no (merchant_no)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lkl_api_config (
    id INT AUTO_INCREMENT PRIMARY KEY,
    api_id VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(128) NOT NULL,
    description TEXT,
    method VARCHAR(16) NOT NULL,
    path VARCHAR(256) NOT NULL,
    category VARCHAR(64) NOT NULL,
    tags JSON,
    request_params JSON,
    param_groups JSON,
    response_fields JSON,
    response_example JSON,
    error_codes JSON,
    notes JSON,
    is_active BOOLEAN DEFAULT TRUE NOT NULL,
    publish_status VARCHAR(16) NOT NULL DEFAULT 'published',
    sm4_encrypt TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1=请求体做 SM4 全报文加密',
    sort_order INT DEFAULT 0 NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    doc_url VARCHAR(512),
    test_url VARCHAR(512) NULL COMMENT '测试环境完整请求地址',
    prod_url VARCHAR(512) NULL COMMENT '生产环境完整请求地址',
    INDEX idx_api_id (api_id),
    INDEX idx_category (category),
    INDEX idx_is_active (is_active)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_sessions (
    id VARCHAR(36) PRIMARY KEY DEFAULT (UUID()),
    owner_type VARCHAR(16) NOT NULL DEFAULT 'visitor',
    owner_id VARCHAR(36) NOT NULL,
    title VARCHAR(200) NOT NULL DEFAULT '新对话',
    channel VARCHAR(50) NOT NULL DEFAULT 'quick-start',
    external_session_id VARCHAR(128) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_chat_owner (owner_type, owner_id),
    INDEX idx_chat_updated (updated_at)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_messages (
    id VARCHAR(36) PRIMARY KEY DEFAULT (UUID()),
    session_id VARCHAR(36) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    role VARCHAR(16) NOT NULL,
    content MEDIUMTEXT NOT NULL,
    images JSON NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_chat_msg_session (session_id),
    INDEX idx_chat_msg_session_sort (session_id, sort_order),
    INDEX idx_chat_msg_created (created_at),
    CONSTRAINT fk_chat_messages_session
        FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Agent 配置：应用只会补列，不会自动建表；provider / allowed_roles / avatar_url / tag_color 由应用补齐
CREATE TABLE IF NOT EXISTS ai_channel_config (
    id INT AUTO_INCREMENT PRIMARY KEY,
    channel_code VARCHAR(50) NOT NULL UNIQUE COMMENT '渠道编码',
    channel_name VARCHAR(100) NOT NULL COMMENT '渠道名称',
    channel_type VARCHAR(50) NOT NULL COMMENT '渠道类型',
    provider VARCHAR(20) NOT NULL DEFAULT 'coze' COMMENT '提供方: coze | lakala',
    allowed_roles JSON NULL COMMENT '允许使用的角色列表',
    is_enabled TINYINT(1) DEFAULT 0 COMMENT '是否启用',
    is_default TINYINT(1) DEFAULT 0 COMMENT '是否默认渠道',
    priority INT DEFAULT 0 COMMENT '优先级',
    config_values JSON COMMENT '配置参数值',
    remark VARCHAR(500) COMMENT '备注说明',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_channel_type (channel_type),
    INDEX idx_enabled (is_enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='AI渠道配置表';

SELECT 'LKL-OneTap 基础表创建完成' AS message;

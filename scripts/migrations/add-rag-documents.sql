-- 自建 RAG 知识条目（支持手工 CRUD；API 档案为可选来源）
CREATE TABLE IF NOT EXISTS rag_documents (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(256) NOT NULL DEFAULT '' COMMENT '标题',
  content MEDIUMTEXT NOT NULL COMMENT '正文',
  source_type VARCHAR(32) NOT NULL DEFAULT 'manual' COMMENT 'manual|api_config',
  source_ref VARCHAR(64) NULL COMMENT '来源引用（如 api_id）',
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  content_hash VARCHAR(64) NOT NULL DEFAULT '',
  keywords TEXT NULL,
  embedding_json MEDIUMTEXT NULL,
  embedding_model VARCHAR(128) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_rag_doc_source (source_type, source_ref),
  INDEX idx_rag_doc_enabled (is_enabled),
  INDEX idx_rag_doc_updated (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='自建RAG知识条目';

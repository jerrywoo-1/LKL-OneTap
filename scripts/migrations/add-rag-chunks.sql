-- 自建 RAG：API 文档切块与向量索引
CREATE TABLE IF NOT EXISTS rag_chunks (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  source_type VARCHAR(32) NOT NULL DEFAULT 'api_config' COMMENT '来源类型',
  source_id VARCHAR(64) NOT NULL COMMENT '来源 ID（如 api_id）',
  title VARCHAR(256) NOT NULL DEFAULT '' COMMENT '标题',
  content MEDIUMTEXT NOT NULL COMMENT '切块正文',
  content_hash VARCHAR(64) NOT NULL DEFAULT '' COMMENT '内容哈希，用于增量跳过',
  keywords TEXT NULL COMMENT '关键词辅助检索',
  embedding_json MEDIUMTEXT NULL COMMENT 'embedding 向量 JSON 数组',
  embedding_model VARCHAR(128) NULL COMMENT '生成向量所用模型',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_source_chunk (source_type, source_id),
  INDEX idx_source_type (source_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='自建RAG知识切块';

-- OneTap 知识域：逻辑分区（两项目架构，见 docs/two-platform-architecture.md）
-- api-doc = 开发者平台 API 档案投影；ops-sop / recon 等仅 OneTap 运营维护

ALTER TABLE rag_documents
  ADD COLUMN knowledge_domain VARCHAR(32) NOT NULL DEFAULT 'general'
  COMMENT '知识域：api-doc|onboarding|ops-sop|recon|general'
  AFTER source_ref;

CREATE INDEX idx_rag_doc_domain ON rag_documents (knowledge_domain, is_enabled);

UPDATE rag_documents
SET knowledge_domain = 'api-doc'
WHERE source_type = 'api_config';

UPDATE rag_documents
SET knowledge_domain = 'onboarding'
WHERE source_type = 'url' AND (knowledge_domain = '' OR knowledge_domain = 'general');

SELECT 'rag_documents.knowledge_domain 迁移完成' AS message;

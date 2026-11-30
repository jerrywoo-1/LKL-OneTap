-- ISV（独立软件商 / 提供商）主数据：技能与连接器的「提供商」从此表选择
CREATE TABLE IF NOT EXISTS ox_isv (
  id VARCHAR(64) PRIMARY KEY COMMENT 'slug，如 lakala',
  name VARCHAR(128) NOT NULL COMMENT '全称',
  short_name VARCHAR(64) NOT NULL COMMENT '简称（写入 skill/connector.provider）',
  logo_url VARCHAR(512) NULL,
  site_url VARCHAR(512) NULL,
  remark VARCHAR(512) NULL,
  sort_order INT NOT NULL DEFAULT 100,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_isv_enabled_sort (is_enabled, sort_order),
  INDEX idx_isv_short_name (short_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

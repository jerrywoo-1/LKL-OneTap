#!/bin/bash
# 从测试环境导出「平台配置」，用于初始化生产独立库。说明见 docs/deployment.md §9。
#
#   SRC_DB_HOST=... SRC_DB_PORT=3306 SRC_DB_USER=... SRC_DB_NAME=... \
#     bash scripts/export-config.sh [输出目录]
#
# 密码交互输入（mysqldump -p），不写进命令行。
# 产物含模型 API Key 等明文配置，按机密文件管理，导入后删除。
set -Eeuo pipefail

: "${SRC_DB_HOST:?需要 SRC_DB_HOST}"
: "${SRC_DB_USER:?需要 SRC_DB_USER}"
: "${SRC_DB_NAME:?需要 SRC_DB_NAME}"
SRC_DB_PORT="${SRC_DB_PORT:-3306}"
OUT_DIR="${1:-./onetap-export-$(date +%Y%m%d%H%M%S)}"

# OneTap 使用的全部表（只导结构）
ALL_TABLES=(
  users user_activity_logs lkl_appid lkl_api_config chat_sessions chat_messages
  system_config ai_channel_config platform_menu_visibility
  lkl_business_scenario lkl_api_product_items ox_isv ox_experience_configs
  ox_connector_catalog ox_connector_accounts
  ox_credential_assets ox_credential_profiles ox_credential_field_schemas
  ox_skill_user_enables ox_agent_user_enables
  ox_skill_apps ox_skill_app_keys ox_skill_app_entitlements ox_skill_confirm_tokens
  ox_skill_open_sessions ox_skill_open_invocations ox_skill_invocations
  ox_agent_apps ox_agent_app_keys ox_agent_app_entitlements
  ox_agent_open_sessions ox_agent_open_invocations ox_agent_runs ox_agent_quality_turns
  ai_chat_sessions ai_chat_messages
  rag_documents rag_chunks
)

# 平台配置（导数据）。不含账号、拉卡拉凭证、开放接口 Key、会话与日志
CONFIG_TABLES=(
  system_config ai_channel_config platform_menu_visibility
  lkl_business_scenario lkl_api_product_items lkl_api_config
  ox_isv ox_connector_catalog ox_credential_field_schemas
  rag_documents rag_chunks
)

# 源库里实际存在的表（未用过的功能可能还没建表）
read -r -s -p "源库密码: " SRC_DB_PASSWORD
echo
export MYSQL_PWD="$SRC_DB_PASSWORD"
MYSQL_ARGS=(-h "$SRC_DB_HOST" -P "$SRC_DB_PORT" -u "$SRC_DB_USER")

existing=$(mysql "${MYSQL_ARGS[@]}" -N -e \
  "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = '$SRC_DB_NAME'")
schema_tables=()
for t in "${ALL_TABLES[@]}"; do
  if grep -qx "$t" <<<"$existing"; then schema_tables+=("$t"); fi
done
data_tables=()
for t in "${CONFIG_TABLES[@]}"; do
  if grep -qx "$t" <<<"$existing"; then data_tables+=("$t"); fi
done

mkdir -p "$OUT_DIR"
# 不带 DROP TABLE：只能导入空库，误导入已上线的库会因表已存在而中止
DUMP_OPTS=(--single-transaction --skip-lock-tables --skip-add-drop-table --set-gtid-purged=OFF --default-character-set=utf8mb4)

echo "导出表结构（${#schema_tables[@]} 张）..."
mysqldump "${MYSQL_ARGS[@]}" "${DUMP_OPTS[@]}" --no-data \
  "$SRC_DB_NAME" "${schema_tables[@]}" > "$OUT_DIR/01-schema.sql"

echo "导出配置数据（${#data_tables[@]} 张）..."
mysqldump "${MYSQL_ARGS[@]}" "${DUMP_OPTS[@]}" --no-create-info --complete-insert \
  "$SRC_DB_NAME" "${data_tables[@]}" > "$OUT_DIR/02-config-data.sql"
unset MYSQL_PWD

echo "打包上传文件..."
upload_dirs=()
for d in public/uploads/skills public/uploads/connectors public/uploads/agents public/uploads/isv uploads/skill-packages; do
  [[ -d "$d" ]] && upload_dirs+=("$d")
done
if ((${#upload_dirs[@]})); then
  tar czf "$OUT_DIR/03-uploads.tar.gz" "${upload_dirs[@]}"
fi

chmod 600 "$OUT_DIR"/*
echo "完成：$OUT_DIR"
ls -l "$OUT_DIR"

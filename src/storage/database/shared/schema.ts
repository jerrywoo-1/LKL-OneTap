import { pgTable, serial, timestamp, index, varchar, text, boolean, unique, jsonb, integer } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"

// ==================== 系统表（请勿修改） ====================

export const healthCheck = pgTable("health_check", {
	id: serial().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow(),
});

// ==================== 业务表 ====================

// 用户表
export const users = pgTable("users", {
	id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
	username: varchar("username", { length: 50 }).notNull().unique(),
	email: varchar("email", { length: 100 }),
	password: varchar("password", { length: 255 }),
	role: varchar("role", { length: 20 }).notNull().default('developer'),
	avatar: varchar("avatar", { length: 255 }),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: 'string' }),
	userAgent: varchar("user_agent", { length: 512 }),
	ipAddress: varchar("ip_address", { length: 45 }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("users_username_idx").on(table.username),
	index("users_email_idx").on(table.email),
	index("users_role_idx").on(table.role),
]);

export const lklAppid = pgTable("lkl_appid", {
	id: serial().primaryKey().notNull(),
	name: varchar({ length: 128 }).notNull(),
	appid: varchar({ length: 64 }).notNull(),
	serialNo: varchar("serial_no", { length: 64 }).notNull(),
	merchantNo: varchar("merchant_no", { length: 64 }).notNull(),
	termNo: varchar("term_no", { length: 64 }).notNull(),
	privateKey: text("private_key"),
	sm4Key: varchar("sm4_key", { length: 128 }),
	isDefault: boolean("is_default").default(false).notNull(),
	isEnabled: boolean("is_enabled").default(true).notNull(),
	remark: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("lkl_appid_appid_idx").using("btree", table.appid.asc().nullsLast().op("text_ops")),
	index("lkl_appid_is_default_idx").using("btree", table.isDefault.asc().nullsLast().op("bool_ops")),
	index("lkl_appid_merchant_no_idx").using("btree", table.merchantNo.asc().nullsLast().op("text_ops")),
]);

export const lklApiConfig = pgTable("lkl_api_config", {
	id: serial().primaryKey().notNull(),
	apiId: varchar("api_id", { length: 64 }).notNull(),
	name: varchar({ length: 128 }).notNull(),
	description: text(),
	method: varchar({ length: 16 }).notNull(),
	path: varchar({ length: 256 }).notNull(),
	category: varchar({ length: 64 }).notNull(),
	tags: jsonb(),
	requestParams: jsonb("request_params"),
	paramGroups: jsonb("param_groups"),
	responseFields: jsonb("response_fields"),
	responseExample: jsonb("response_example"),
	errorCodes: jsonb("error_codes"),
	notes: jsonb(),
	isActive: boolean("is_active").default(true).notNull(),
	sortOrder: integer("sort_order").default(0).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }),
	docUrl: varchar("doc_url", { length: 512 }),
}, (table) => [
	index("lkl_api_config_api_id_idx").using("btree", table.apiId.asc().nullsLast().op("text_ops")),
	index("lkl_api_config_category_idx").using("btree", table.category.asc().nullsLast().op("text_ops")),
	index("lkl_api_config_is_active_idx").using("btree", table.isActive.asc().nullsLast().op("bool_ops")),
	unique("lkl_api_config_api_id_unique").on(table.apiId),
]);

/**
 * lkl_business_scenario — 业务场景配置
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { BusinessScenario, ScenarioStep } from '@/data/business-scenarios';
import type { RowDataPacket } from 'mysql2';

let tableReady = false;
let tableMigration: Promise<void> | null = null;
let iconColumnWide = false;

async function ensureScenarioIconColumnWidth(conn: Awaited<ReturnType<typeof getMysqlConnection>>): Promise<void> {
  if (iconColumnWide) return;
  const [cols] = await conn.execute<RowDataPacket[]>(
    `SELECT CHARACTER_MAXIMUM_LENGTH AS max_len FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'lkl_business_scenario'
       AND COLUMN_NAME = 'icon'`
  );
  const maxLen = Number(cols[0]?.max_len ?? 16);
  if (maxLen < 512) {
    await conn.execute(
      `ALTER TABLE lkl_business_scenario
       MODIFY COLUMN icon VARCHAR(512) NOT NULL DEFAULT '📋'`
    );
  }
  iconColumnWide = true;
}

export type ScenarioPublishStatus = 'draft' | 'published';

export interface BusinessScenarioRow extends RowDataPacket {
  id: number;
  scenario_id: string;
  name: string;
  icon: string;
  description: string | null;
  use_case: string | null;
  category: string;
  sort_order: number;
  flow_diagram: string | null;
  prerequisites: string | unknown[] | null;
  common_issues: string | unknown[] | null;
  steps: string | unknown[] | null;
  publish_status: string;
  is_active: number;
  created_at: Date;
  updated_at: Date;
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (raw == null) return [];
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseSteps(raw: unknown): ScenarioStep[] {
  return parseJsonArray<ScenarioStep>(raw);
}

export function mapRowToBusinessScenario(row: BusinessScenarioRow): BusinessScenario {
  const publishStatus =
    (row.publish_status ?? 'published') === 'draft' ? 'draft' : 'published';
  return {
    id: row.scenario_id,
    name: row.name,
    icon: row.icon || '📋',
    description: row.description ?? '',
    use_case: row.use_case ?? '',
    category: row.category as BusinessScenario['category'],
    steps: parseSteps(row.steps),
    flow_diagram: row.flow_diagram ?? undefined,
    prerequisites: parseJsonArray<string>(row.prerequisites),
    common_issues: parseJsonArray<{ question: string; answer: string }>(row.common_issues),
    sortOrder: row.sort_order > 0 ? row.sort_order : undefined,
    publishStatus,
  };
}

async function ensureBusinessScenarioTable(): Promise<void> {
  if (tableReady) return;
  if (tableMigration) {
    await tableMigration;
    return;
  }

  tableMigration = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS lkl_business_scenario (
          id INT AUTO_INCREMENT PRIMARY KEY,
          scenario_id VARCHAR(64) NOT NULL,
          name VARCHAR(200) NOT NULL,
          icon VARCHAR(512) NOT NULL DEFAULT '📋',
          description TEXT,
          use_case VARCHAR(500),
          category VARCHAR(32) NOT NULL DEFAULT 'business',
          sort_order INT NOT NULL DEFAULT 0,
          flow_diagram TEXT,
          prerequisites JSON,
          common_issues JSON,
          steps JSON NOT NULL,
          publish_status VARCHAR(16) NOT NULL DEFAULT 'published',
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_scenario_id (scenario_id),
          INDEX idx_category_sort (category, sort_order),
          INDEX idx_active_publish (is_active, publish_status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await ensureScenarioIconColumnWidth(conn);
      tableReady = true;
    } finally {
      conn.release();
    }
  })();

  await tableMigration;
}

export async function listBusinessScenarios(options?: {
  includeDrafts?: boolean;
}): Promise<BusinessScenarioRow[]> {
  await ensureBusinessScenarioTable();
  const conn = await getMysqlConnection();
  try {
    const includeDrafts = options?.includeDrafts ?? false;
    const [rows] = await conn.execute<BusinessScenarioRow[]>(
      includeDrafts
        ? `SELECT * FROM lkl_business_scenario WHERE is_active = 1
           ORDER BY category ASC, sort_order ASC, id ASC`
        : `SELECT * FROM lkl_business_scenario WHERE is_active = 1
           AND COALESCE(publish_status, 'published') = 'published'
           ORDER BY category ASC, sort_order ASC, id ASC`
    );
    return rows;
  } finally {
    conn.release();
  }
}

export async function getBusinessScenarioByScenarioId(
  scenarioId: string
): Promise<BusinessScenarioRow | null> {
  await ensureBusinessScenarioTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<BusinessScenarioRow[]>(
      'SELECT * FROM lkl_business_scenario WHERE scenario_id = ? AND is_active = 1 LIMIT 1',
      [scenarioId]
    );
    return rows[0] ?? null;
  } finally {
    conn.release();
  }
}

export async function findBusinessScenarioRow(
  scenarioId: string
): Promise<BusinessScenarioRow | null> {
  await ensureBusinessScenarioTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<BusinessScenarioRow[]>(
      'SELECT * FROM lkl_business_scenario WHERE scenario_id = ? LIMIT 1',
      [scenarioId]
    );
    return rows[0] ?? null;
  } finally {
    conn.release();
  }
}

export async function listInactiveScenarioIds(): Promise<Set<string>> {
  await ensureBusinessScenarioTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT scenario_id FROM lkl_business_scenario WHERE is_active = 0'
    );
    return new Set(rows.map((r) => String(r.scenario_id)));
  } finally {
    conn.release();
  }
}

export async function deactivateBusinessScenario(scenarioId: string): Promise<boolean> {
  await ensureBusinessScenarioTable();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute(
      `UPDATE lkl_business_scenario SET is_active = 0, updated_at = NOW()
       WHERE scenario_id = ? AND is_active = 1`,
      [scenarioId]
    );
    return (result as { affectedRows?: number }).affectedRows !== 0;
  } finally {
    conn.release();
  }
}

export async function upsertBusinessScenario(params: {
  scenario_id: string;
  name: string;
  icon?: string;
  description?: string;
  use_case?: string;
  category: string;
  sort_order?: number;
  flow_diagram?: string;
  prerequisites?: string[];
  common_issues?: { question: string; answer: string }[];
  steps: ScenarioStep[];
  publish_status?: ScenarioPublishStatus;
  is_active?: number;
}): Promise<void> {
  await ensureBusinessScenarioTable();
  const conn = await getMysqlConnection();
  try {
    await ensureScenarioIconColumnWidth(conn);
    const stepsForDb = params.steps.map((step) => ({
      step_id: step.step_id,
      name: step.name,
      description: step.description,
      api_id: step.api_id?.trim() ?? '',
      is_required: step.is_required,
      tips: step.tips,
      next_step_condition: step.next_step_condition,
    }));

    await conn.execute(
      `INSERT INTO lkl_business_scenario (
        scenario_id, name, icon, description, use_case, category, sort_order,
        flow_diagram, prerequisites, common_issues, steps, publish_status, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        icon = VALUES(icon),
        description = VALUES(description),
        use_case = VALUES(use_case),
        category = VALUES(category),
        sort_order = VALUES(sort_order),
        flow_diagram = VALUES(flow_diagram),
        prerequisites = VALUES(prerequisites),
        common_issues = VALUES(common_issues),
        steps = VALUES(steps),
        publish_status = VALUES(publish_status),
        is_active = VALUES(is_active),
        updated_at = NOW()`,
      [
        params.scenario_id,
        params.name,
        params.icon ?? '📋',
        params.description ?? '',
        params.use_case ?? '',
        params.category,
        params.sort_order ?? 0,
        params.flow_diagram ?? null,
        JSON.stringify(params.prerequisites ?? []),
        JSON.stringify(params.common_issues ?? []),
        JSON.stringify(stepsForDb),
        params.publish_status ?? 'published',
        params.is_active ?? 1,
      ]
    );
  } finally {
    conn.release();
  }
}

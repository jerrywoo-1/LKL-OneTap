/**
 * 开放应用（主流形态）：一个应用同时挂 Skill 与 OxAgent 运行时。
 * 对内仍分别落 ox_skill_apps / ox_agent_apps，对外以统一 bundle 呈现。
 */
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import {
  createAgentApp,
  createAgentAppKey,
  deleteAgentApp,
  getAgentAppById,
  listAgentAppsByOwner,
  listKeysForAgentApp,
  updateAgentApp,
  type AgentApp,
  type AgentAppKey,
} from '@/lib/agents/agent-apps-store';
import {
  createSkillApp,
  createSkillAppKey,
  deleteSkillApp,
  getSkillAppById,
  listKeysForApp,
  listSkillAppsByOwner,
  updateSkillApp,
  type SkillApp,
  type SkillAppKey,
} from '@/lib/skills/skill-apps-store';

export type OpenAppStatus = 'active' | 'disabled';

export type OpenAppBundle = {
  id: number;
  name: string;
  status: OpenAppStatus;
  skill_app_id: number;
  agent_app_id: number;
  skill_app: SkillApp;
  agent_app: AgentApp;
  skill_keys: SkillAppKey[];
  agent_keys: AgentAppKey[];
  created_at: string;
  updated_at: string;
};

/** 尚未纳入统一应用的存量 Skill / Agent 应用 */
export type OpenAppLegacy = {
  kind: 'skill' | 'agent';
  app: SkillApp | AgentApp;
  keys: Array<SkillAppKey | AgentAppKey>;
};

let ensurePromise: Promise<void> | null = null;

function formatTs(raw: unknown): string {
  if (raw instanceof Date) {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${raw.getFullYear()}-${p(raw.getMonth() + 1)}-${p(raw.getDate())} ${p(raw.getHours())}:${p(raw.getMinutes())}:${p(raw.getSeconds())}`;
  }
  const s = String(raw || '');
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return formatTs(d);
  }
  return s.replace('T', ' ').slice(0, 19);
}

export async function ensureOpenAppTables(): Promise<void> {
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_open_apps (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          owner_user_id VARCHAR(36) NOT NULL,
          name VARCHAR(128) NOT NULL,
          skill_app_id BIGINT NOT NULL,
          agent_app_id BIGINT NOT NULL,
          status VARCHAR(16) NOT NULL DEFAULT 'active',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_skill_app (skill_app_id),
          UNIQUE KEY uk_agent_app (agent_app_id),
          INDEX idx_owner (owner_user_id),
          INDEX idx_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    } finally {
      conn.release();
    }
  })();
  return ensurePromise;
}

async function hydrateBundle(row: RowDataPacket): Promise<OpenAppBundle | null> {
  const skillApp = await getSkillAppById(Number(row.skill_app_id));
  const agentApp = await getAgentAppById(Number(row.agent_app_id));
  if (!skillApp || !agentApp) return null;
  const [skill_keys, agent_keys] = await Promise.all([
    listKeysForApp(skillApp.id),
    listKeysForAgentApp(agentApp.id),
  ]);
  return {
    id: Number(row.id),
    name: String(row.name || skillApp.name),
    status: row.status === 'disabled' ? 'disabled' : 'active',
    skill_app_id: skillApp.id,
    agent_app_id: agentApp.id,
    skill_app: skillApp,
    agent_app: agentApp,
    skill_keys,
    agent_keys,
    created_at: formatTs(row.created_at),
    updated_at: formatTs(row.updated_at),
  };
}

export async function listOpenAppBundles(
  ownerUserId: string
): Promise<{ bundles: OpenAppBundle[]; legacy: OpenAppLegacy[] }> {
  await ensureOpenAppTables();
  const conn = await getMysqlConnection();
  let rows: RowDataPacket[] = [];
  try {
    const [found] = await conn.execute<RowDataPacket[]>(
      `SELECT * FROM ox_open_apps WHERE owner_user_id = ? ORDER BY id DESC`,
      [ownerUserId]
    );
    rows = found || [];
  } finally {
    conn.release();
  }

  const bundles: OpenAppBundle[] = [];
  const linkedSkill = new Set<number>();
  const linkedAgent = new Set<number>();
  for (const row of rows) {
    const bundle = await hydrateBundle(row);
    if (!bundle) continue;
    bundles.push(bundle);
    linkedSkill.add(bundle.skill_app_id);
    linkedAgent.add(bundle.agent_app_id);
  }

  const [skillApps, agentApps] = await Promise.all([
    listSkillAppsByOwner(ownerUserId),
    listAgentAppsByOwner(ownerUserId),
  ]);

  const legacy: OpenAppLegacy[] = [];
  for (const app of skillApps) {
    if (linkedSkill.has(app.id)) continue;
    if (app.status !== 'active') continue;
    legacy.push({
      kind: 'skill',
      app,
      keys: await listKeysForApp(app.id),
    });
  }
  for (const app of agentApps) {
    if (linkedAgent.has(app.id)) continue;
    if (app.status !== 'active') continue;
    legacy.push({
      kind: 'agent',
      app,
      keys: await listKeysForAgentApp(app.id),
    });
  }

  return { bundles, legacy };
}

export async function getOpenAppBundle(
  id: number,
  ownerUserId: string
): Promise<OpenAppBundle | null> {
  await ensureOpenAppTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT * FROM ox_open_apps WHERE id = ? AND owner_user_id = ? LIMIT 1`,
      [id, ownerUserId]
    );
    const row = rows[0];
    if (!row) return null;
    return hydrateBundle(row);
  } finally {
    conn.release();
  }
}

export async function createOpenAppBundle(input: {
  ownerUserId: string;
  name: string;
  defaultCredentialProfileId?: number | null;
  createKeys?: boolean;
}): Promise<{
  bundle: OpenAppBundle;
  skill_api_key: string | null;
  agent_api_key: string | null;
}> {
  await ensureOpenAppTables();
  const name = input.name.trim().slice(0, 128);
  if (!name) throw new Error('请填写应用名称');

  const skillApp = await createSkillApp({
    ownerUserId: input.ownerUserId,
    name,
    defaultCredentialProfileId: input.defaultCredentialProfileId ?? null,
  });
  const agentApp = await createAgentApp({
    ownerUserId: input.ownerUserId,
    name,
  });

  let skill_api_key: string | null = null;
  let agent_api_key: string | null = null;
  if (input.createKeys !== false) {
    const sk = await createSkillAppKey({ appId: skillApp.id, name: '默认' });
    const ak = await createAgentAppKey({ appId: agentApp.id, name: '默认' });
    skill_api_key = sk.plaintext;
    agent_api_key = ak.plaintext;
  }

  const conn = await getMysqlConnection();
  let insertId = 0;
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `INSERT INTO ox_open_apps (owner_user_id, name, skill_app_id, agent_app_id, status)
       VALUES (?, ?, ?, ?, 'active')`,
      [input.ownerUserId, name, skillApp.id, agentApp.id]
    );
    insertId = Number(result.insertId);
  } finally {
    conn.release();
  }

  const bundle = await getOpenAppBundle(insertId, input.ownerUserId);
  if (!bundle) throw new Error('创建开放应用失败');
  return { bundle, skill_api_key, agent_api_key };
}

export async function updateOpenAppBundle(
  id: number,
  ownerUserId: string,
  patch: {
    name?: string;
    status?: OpenAppStatus;
    defaultCredentialProfileId?: number | null;
  }
): Promise<OpenAppBundle | null> {
  const existing = await getOpenAppBundle(id, ownerUserId);
  if (!existing) return null;

  const name =
    patch.name !== undefined ? patch.name.trim().slice(0, 128) : existing.name;
  const status = patch.status ?? existing.status;

  await updateSkillApp(existing.skill_app_id, ownerUserId, {
    name,
    status,
    ...(patch.defaultCredentialProfileId !== undefined
      ? { defaultCredentialProfileId: patch.defaultCredentialProfileId }
      : {}),
  });
  await updateAgentApp(existing.agent_app_id, ownerUserId, { name, status });

  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE ox_open_apps SET name = ?, status = ? WHERE id = ? AND owner_user_id = ?`,
      [name, status, id, ownerUserId]
    );
  } finally {
    conn.release();
  }
  return getOpenAppBundle(id, ownerUserId);
}

export async function disableOpenAppBundle(
  id: number,
  ownerUserId: string
): Promise<boolean> {
  const updated = await updateOpenAppBundle(id, ownerUserId, {
    status: 'disabled',
  });
  if (!updated) return false;
  await deleteSkillApp(updated.skill_app_id, ownerUserId);
  await deleteAgentApp(updated.agent_app_id, ownerUserId);
  return true;
}

/** 把已有 Skill + Agent 应用绑成统一开放应用（存量升级） */
export async function linkLegacyPair(input: {
  ownerUserId: string;
  name: string;
  skillAppId: number;
  agentAppId: number;
}): Promise<OpenAppBundle> {
  await ensureOpenAppTables();
  const skill = await getSkillAppById(input.skillAppId);
  const agent = await getAgentAppById(input.agentAppId);
  if (!skill || skill.owner_user_id !== input.ownerUserId) {
    throw new Error('Skill 应用不存在');
  }
  if (!agent || agent.owner_user_id !== input.ownerUserId) {
    throw new Error('Agent 应用不存在');
  }

  const name = (input.name || skill.name || agent.name).trim().slice(0, 128);
  const conn = await getMysqlConnection();
  let insertId = 0;
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `INSERT INTO ox_open_apps (owner_user_id, name, skill_app_id, agent_app_id, status)
       VALUES (?, ?, ?, ?, 'active')`,
      [input.ownerUserId, name, skill.id, agent.id]
    );
    insertId = Number(result.insertId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '绑定失败';
    if (/Duplicate/i.test(msg)) {
      throw new Error('该应用已绑定到其他开放应用');
    }
    throw err instanceof Error ? err : new Error(msg);
  } finally {
    conn.release();
  }

  const bundle = await getOpenAppBundle(insertId, input.ownerUserId);
  if (!bundle) throw new Error('绑定失败');
  return bundle;
}

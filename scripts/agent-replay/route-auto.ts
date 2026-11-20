/**
 * Auto 路由离线验证（真实 Skill 列表 + 无模型凭证 → 走启发式降级）。
 * 用法：node --env-file=.env.local --import tsx scripts/agent-replay/route-auto.ts
 */
import { routeSkillForMessage } from '@/lib/skills/route-skill-auto';
import type { RagProviderConfig } from '@/lib/rag/types';

const cfg = {
  api_key: '',
  base_url: '',
  chat_model: '',
} as unknown as RagProviderConfig;

const cases: Array<{ name: string; message: string; context?: Record<string, unknown> }> = [
  { name: '账单+html / 空会话', message: '帮我生成2026年9月的账单，并生成html' },
  {
    name: '账单+html / 已有8月文件',
    message: '帮我生成2026年9月的账单，并生成html',
    context: {
      filePublicUrl: '/uploads/recon/202608.xlsx',
      startDate: '20260801',
      endDate: '20260831',
    },
  },
  {
    name: '账单+html / 已有同区间文件',
    message: '帮我生成2026年9月的账单，并生成html',
    context: {
      filePublicUrl: '/uploads/recon/202609.xlsx',
      startDate: '20260901',
      endDate: '20260930',
    },
  },
  {
    name: '只给已有文件出报告',
    message: '根据刚才的文件生成 HTML 报告',
    context: { filePublicUrl: '/uploads/recon/202609.xlsx' },
  },
  {
    name: '已有文件 → 分析总结',
    message: '能帮我根据这份账单数据，做一下分析总结吗？',
    context: { filePublicUrl: '/uploads/recon/202609.xlsx' },
  },
  { name: '无文件 → 分析账单', message: '帮我分析一下9月账单' },
  { name: '下载一个链接（非账单）', message: '帮我下载这个链接的内容' },
];

async function main() {
  const timer = setTimeout(() => {
    console.log('TIMEOUT after 20s');
    process.exit(2);
  }, 20000);
  for (const c of cases) {
    const r = await routeSkillForMessage({
      message: c.message,
      context: c.context,
      config: cfg,
    });
    console.log(
      c.name.padEnd(24, ' '),
      '→',
      r.skillId || '(none/RAG)',
      '|',
      r.method,
      '|',
      r.reason
    );
  }
  clearTimeout(timer);
  process.exit(0);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});

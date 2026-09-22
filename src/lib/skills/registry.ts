import { AUTO_SKILL_ID, NONE_SKILL_ID } from '@/lib/skills/constants';
import type { SkillOption } from '@/lib/skills/types';

// 可发现 Skill 目录（与 skills/ 下各包 manifest 对齐，供前端选择器使用）
const SKILL_CATALOG: SkillOption[] = [
  {
    id: 'counter-checkout',
    displayName: '收银台闭环',
    description: '下单、查支付、关单、退款、查退款（测试环境，复用默认调试参数）',
    category: 'counter',
  },
  {
    id: 'recon-download-center',
    displayName: '财务对账（下载中心）',
    description:
      '请求生成对账单、查询任务状态（配置驱动；档案 api_id + 凭证别名）',
    category: 'recon',
  },
  {
    id: 'spreadsheet-html-report',
    displayName: '表格 HTML 报告',
    description:
      '产物型：将会话中已落地的表格生成可视化 HTML 报告（与对账编排解耦）',
    category: 'artifact',
  },
  {
    id: 'spreadsheet-qa',
    displayName: '表格问答',
    description: '平台标配：基于已落地表格做画像分析并回答汇总类问题',
    category: 'artifact',
  },
  {
    id: 'spreadsheet-compare-report',
    displayName: '表格对比报告',
    description: '平台标配：对比两份表格并生成差异 HTML 报告',
    category: 'artifact',
  },
  {
    id: 'link-reader',
    displayName: '链接读取',
    description: '平台标配：只读抓取网页/开放文档正文',
    category: 'artifact',
  },
];

export function listSkills(): SkillOption[] {
  return SKILL_CATALOG.map((s) => ({ ...s }));
}

export function getSkillOption(skillId: string | null | undefined): SkillOption | null {
  if (!skillId || skillId === NONE_SKILL_ID || skillId === AUTO_SKILL_ID) return null;
  return SKILL_CATALOG.find((s) => s.id === skillId) ?? null;
}

export function isKnownSkillId(skillId: string | null | undefined): boolean {
  return Boolean(getSkillOption(skillId));
}

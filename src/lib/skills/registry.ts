import { AUTO_SKILL_ID, NONE_SKILL_ID } from '@/lib/skills/constants';
import type { SkillOption } from '@/lib/skills/types';

// 可发现 Skill 目录（与 skills/ 下各包 manifest 对齐，供前端选择器使用）
const SKILL_CATALOG: SkillOption[] = [
  {
    id: 'counter-checkout',
    displayName: '聚合收银台全流程',
    description: '产品组：收银台下单、查支付、关单、退款（lakala-open）',
    category: '收单收银',
    provider: '拉卡拉',
    connectors: ['lakala-open'],
  },
  {
    id: 'lakala-scanpay',
    displayName: '聚合扫码',
    description: '产品组：主扫、被扫、查单、关单、撤销、退款（lakala-open）',
    category: '收单收银',
    provider: '拉卡拉',
    connectors: ['lakala-open'],
  },
  {
    id: 'recon-download-center',
    displayName: '财务对账（下载中心）',
    description: '产品组：申请/查询对账 → OSS → 文件预览（lakala-open）',
    category: '对账结算',
    provider: '拉卡拉',
    connectors: ['lakala-open'],
  },
  {
    id: 'lakala-settle',
    displayName: '结算账单',
    description: '结算类下载中心任务（STL_*），经lakala-open交付',
    category: '对账结算',
    provider: '拉卡拉',
    connectors: ['lakala-open'],
  },
  {
    id: 'lakala-split',
    displayName: '分账账单',
    description: '分账类下载中心任务（SEP_*），经lakala-open交付',
    category: '对账结算',
    provider: '拉卡拉',
    connectors: ['lakala-open'],
  },
  {
    id: 'spreadsheet-html-report',
    displayName: '表格 HTML 报告',
    description:
      '产物型：将会话中已落地的表格生成可视化 HTML 报告（与对账编排解耦）',
    category: '产物交付',
    provider: 'OneTap',
  },
  {
    id: 'spreadsheet-qa',
    displayName: '表格问答',
    description: '平台标配：基于已落地表格做画像分析并回答汇总类问题',
    category: '产物交付',
    provider: 'OneTap',
  },
  {
    id: 'spreadsheet-compare-report',
    displayName: '表格对比报告',
    description: '平台标配：对比两份表格并生成差异 HTML 报告',
    category: '产物交付',
    provider: 'OneTap',
  },
  {
    id: 'link-reader',
    displayName: '链接读取',
    description: '平台标配：只读抓取网页/开放文档正文',
    category: '产物交付',
    provider: 'OneTap',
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

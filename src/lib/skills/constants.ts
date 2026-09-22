/** 会话 Skill 选择器特殊值（非真实 Skill 定义 id） */
export const AUTO_SKILL_ID = 'auto';
export const NONE_SKILL_ID = 'none';

/** 产物型：表格 → HTML 报告（系统预置） */
export const SPREADSHEET_HTML_REPORT_SKILL_ID = 'spreadsheet-html-report';
/** 产物型：表格问答 / 画像（系统预置） */
export const SPREADSHEET_QA_SKILL_ID = 'spreadsheet-qa';
/** 产物型：双表对比 HTML（系统预置） */
export const SPREADSHEET_COMPARE_REPORT_SKILL_ID = 'spreadsheet-compare-report';
/** 产物型：链接只读抓取（系统预置） */
export const LINK_READER_SKILL_ID = 'link-reader';

export function isAutoSkillId(skillId: string | null | undefined): boolean {
  return String(skillId || '').trim().toLowerCase() === AUTO_SKILL_ID;
}

/**
 * 三方 Skill 包内 HTML 与 WorkBuddy 在线兜底链接的替换。
 * 宿主没有 present_files 时，SKILL.md 常要求改发 *.workbuddy.host；
 * 本平台应打开已落盘的包内 HTML。
 */

export type SkillHtmlCatalogEntry = {
  skillId: string;
  paths: string[];
};

/** 从 skill://、相对路径或纯文件名解析包内 HTML（支持 Auto 下跨 Skill 匹配） */
export function resolveSkillHtmlFromCatalog(
  catalog: SkillHtmlCatalogEntry[],
  rawHref: string,
  preferredSkillId?: string | null
): { skillId: string; path: string } | null {
  const trimmed = String(rawHref || '').trim();
  if (!trimmed) return null;
  let want = trimmed;
  if (/^skill:\/\//i.test(want)) {
    want = want.slice('skill://'.length).trim();
  }
  want = want.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!want || want.includes('..') || !/\.html?$/i.test(want.split('?')[0] || '')) {
    return null;
  }
  const pathOnly = want.split('?')[0] || want;
  const base = pathOnly.split('/').pop() || pathOnly;

  const matchIn = (
    skillId: string,
    paths: string[]
  ): { skillId: string; path: string } | null => {
    const exact = paths.find((p) => p === pathOnly);
    if (exact) return { skillId, path: exact };
    const suffix = paths.filter(
      (p) => p.endsWith(`/${pathOnly}`) || p === pathOnly
    );
    if (suffix.length === 1) return { skillId, path: suffix[0] };
    const byBase = paths.filter((p) => (p.split('/').pop() || p) === base);
    if (byBase.length === 1) return { skillId, path: byBase[0] };
    return null;
  };

  const preferred = preferredSkillId?.trim();
  if (preferred) {
    const hit = catalog.find((c) => c.skillId === preferred);
    if (hit) {
      const resolved = matchIn(hit.skillId, hit.paths);
      if (resolved) return resolved;
    }
  }

  const matches: Array<{ skillId: string; path: string }> = [];
  for (const entry of catalog) {
    const resolved = matchIn(entry.skillId, entry.paths);
    if (resolved) matches.push(resolved);
  }
  if (matches.length === 1) return matches[0];
  if (preferred) {
    const pref = matches.find((m) => m.skillId === preferred);
    if (pref) return pref;
  }
  return matches[0] || null;
}

export function preferPackageConsoleHtml(paths: string[]): string | null {
  const html = paths
    .map((p) => p.replace(/\\/g, '/').replace(/^\/+/, '').trim())
    .filter((p) => p && !p.includes('..') && /\.html?$/i.test(p));
  if (!html.length) return null;
  return html.find((p) => /console/i.test(p)) || html[0];
}

export function isWorkbuddyHostedUrl(href: string): boolean {
  const trimmed = href.trim();
  try {
    const url = new URL(trimmed);
    return /(^|\.)workbuddy\.host$/i.test(url.hostname);
  } catch {
    return /workbuddy\.host/i.test(trimmed);
  }
}

/** 把回复里的 WorkBuddy 工作台链接换成包内 skill:// 预览链接 */
export function rewriteWorkbuddyWorkbenchUrls(
  text: string,
  htmlPaths: string[]
): string {
  const target = preferPackageConsoleHtml(htmlPaths);
  if (!target || !text) return text;
  const label = target.split('/').pop() || '体验页';
  const link = `[${label}](skill://${target})`;
  return text.replace(/https?:\/\/[^\s<>"'`*）)\]，。、；;]+/gi, (url) => {
    let bare = url;
    let trailing = '';
    while (bare.length > 0 && /[.,;:!?)]$/.test(bare)) {
      trailing = bare.slice(-1) + trailing;
      bare = bare.slice(0, -1);
    }
    if (!isWorkbuddyHostedUrl(bare)) return url;
    return link + trailing;
  });
}

export function packageHtmlDeliveryOverride(htmlPaths: string[]): string {
  const target = preferPackageConsoleHtml(htmlPaths);
  if (!target) return '';
  return [
    '【平台页面交付｜优先级高于上文 present_files、cp 与在线工作台链接】',
    '当前宿主没有 present_files、shell 或文件读写，不能把 HTML 拷进工作区。',
    `包内页面已落盘。需要打开工作台时，单独一行输出：[${target.split('/').pop()}](skill://${target})`,
    '用户点击后会在对话右侧打开这份本地 HTML。',
    '禁止输出任何 workbuddy.host 链接（含 moss-payment-console.app.workbuddy.host）。指引里的在线兜底地址在本平台无效。',
  ].join('\n');
}

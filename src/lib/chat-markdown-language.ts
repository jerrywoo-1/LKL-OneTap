export type ChatCodeLanguage = 'json' | 'text' | 'http';

const LANG_LABELS: Record<string, string> = {
  javascript: 'JavaScript',
  js: 'JavaScript',
  typescript: 'TypeScript',
  ts: 'TypeScript',
  java: 'Java',
  python: 'Python',
  py: 'Python',
  bash: 'Bash',
  sh: 'Shell',
  shell: 'Shell',
  sql: 'SQL',
  xml: 'XML',
  html: 'HTML',
  css: 'CSS',
  yaml: 'YAML',
  yml: 'YAML',
  go: 'Go',
  rust: 'Rust',
  php: 'PHP',
  curl: 'cURL',
  json: 'JSON',
  http: 'HTTP',
};

/** 将 Markdown 围栏语言标识映射为 CodeBlock 支持的 language + 展示标题 */
export function mapMarkdownCodeLanguage(lang: string): {
  language: ChatCodeLanguage;
  title: string;
} {
  const normalized = lang.trim().toLowerCase();
  if (!normalized) {
    return { language: 'text', title: '代码' };
  }
  if (normalized === 'json' || normalized === 'jsonc') {
    return { language: 'json', title: 'JSON' };
  }
  if (normalized === 'http' || normalized === 'https') {
    return { language: 'http', title: 'HTTP' };
  }
  return {
    language: 'text',
    title: LANG_LABELS[normalized] ?? normalized.toUpperCase(),
  };
}

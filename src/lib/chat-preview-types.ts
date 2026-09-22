export type ChatPreviewType =
  | 'link'
  | 'markdown'
  | 'markdown-inline'
  | 'pdf'
  | 'lakala-doc'
  | 'skill-package'
  | 'spreadsheet'
  | 'unsupported';

export type ChatPreviewItem = {
  id: string;
  type: ChatPreviewType;
  title: string;
  /** 远程资源地址（inline 时可为空） */
  url: string;
  /** markdown-inline：直接渲染的正文 */
  markdown?: string;
  /** lakala-doc：开放平台 contentId */
  contentId?: string;
  /** skill-package：包内 HTML */
  skillId?: string;
  packagePath?: string;
};

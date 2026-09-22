'use client';

import { useState, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { 
  Copy, 
  Check, 
  CheckCircle2, 
  XCircle, 
  AlertCircle,
  Globe,
  Code2,
  FileJson,
  FileText,
  Key,
  ArrowRightLeft,
  Shield,
  Clock,
  type LucideIcon
} from 'lucide-react';

// 预设图标映射
export const codeBlockIcons = {
  url: Globe,
  method: ArrowRightLeft,
  headers: FileText,
  body: FileJson,
  code: Code2,
  signature: Key,
  auth: Shield,
  response: FileJson,
  timestamp: Clock,
} as const;

export type CodeBlockIconType = keyof typeof codeBlockIcons;

interface CodeBlockProps {
  code: string;
  language?: 'json' | 'text' | 'http';
  title?: string;
  showLineNumbers?: boolean;
  maxHeight?: string;
  /** 代码区固定高度（并排展示时与 maxHeight 同值可保持容器等高） */
  height?: string;
  className?: string;
  status?: 'success' | 'error' | 'warning' | 'info';
  timestamp?: string;
  /** 图标类型，传入预设名称 */
  icon?: CodeBlockIconType;
  /** 或者直接传入自定义图标组件 */
  iconComponent?: LucideIcon;
}

// JSON语法高亮 - 使用 CSS 变量适配主题
function highlightJSON(code: string): string {
  let escaped = code
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  // 使用 CSS 变量，自动适配浅色/深色主题
  escaped = escaped.replace(
    /"([^"]+)":/g,
    '<span style="color: var(--code-key)">"$1"</span><span style="color: var(--code-colon)">:</span>'
  );

  escaped = escaped.replace(
    /:\s*"([^"]*)"/g,
    '<span style="color: var(--code-colon)">:</span> <span style="color: var(--code-string)">"$1"</span>'
  );

  escaped = escaped.replace(
    /:\s*(-?\d+\.?\d*)/g,
    '<span style="color: var(--code-colon)">:</span> <span style="color: var(--code-number)">$1</span>'
  );

  escaped = escaped.replace(
    /:\s*(true|false|null)/g,
    '<span style="color: var(--code-colon)">:</span> <span style="color: var(--code-boolean)">$1</span>'
  );

  return escaped;
}

// HTTP Headers语法高亮
function highlightHTTP(code: string): string {
  const lines = code.split('\n');
  return lines.map(line => {
    if (line.includes(':')) {
      const [key, ...valueParts] = line.split(':');
      const value = valueParts.join(':').trim();
      return `<span style="color: var(--code-key)">${key}</span>: <span style="color: var(--code-string)">${value}</span>`;
    }
    return line;
  }).join('\n');
}

// 状态配置
const statusConfig = {
  success: { icon: CheckCircle2, color: 'text-green-500', bg: 'bg-green-500/10' },
  error: { icon: XCircle, color: 'text-red-500', bg: 'bg-red-500/10' },
  warning: { icon: AlertCircle, color: 'text-yellow-500', bg: 'bg-yellow-500/10' },
  info: { icon: AlertCircle, color: 'text-blue-500', bg: 'bg-blue-500/10' },
};

// 图标背景色映射 - 浅色/深色适配
const iconBgColors: Record<CodeBlockIconType, { light: string; dark: string }> = {
  url: { light: 'bg-blue-100 text-blue-600', dark: 'bg-blue-500/20 text-blue-400' },
  method: { light: 'bg-purple-100 text-purple-600', dark: 'bg-purple-500/20 text-purple-400' },
  headers: { light: 'bg-amber-100 text-amber-600', dark: 'bg-amber-500/20 text-amber-400' },
  body: { light: 'bg-green-100 text-green-600', dark: 'bg-green-500/20 text-green-400' },
  code: { light: 'bg-cyan-100 text-cyan-600', dark: 'bg-cyan-500/20 text-cyan-400' },
  signature: { light: 'bg-rose-100 text-rose-600', dark: 'bg-rose-500/20 text-rose-400' },
  auth: { light: 'bg-indigo-100 text-indigo-600', dark: 'bg-indigo-500/20 text-indigo-400' },
  response: { light: 'bg-emerald-100 text-emerald-600', dark: 'bg-emerald-500/20 text-emerald-400' },
  timestamp: { light: 'bg-slate-100 text-slate-600', dark: 'bg-slate-500/20 text-slate-400' },
};

export function CodeBlock({
  code = '',
  language = 'json',
  title,
  showLineNumbers = true,
  maxHeight = '400px',
  height,
  className,
  status,
  timestamp,
  icon,
  iconComponent,
}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const safeCode = code ?? '';
  
  const handleCopy = () => {
    navigator.clipboard.writeText(safeCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const lines = safeCode.split('\n');

  const highlightedCode = useMemo(() => {
    if (language === 'json') {
      return highlightJSON(safeCode);
    } else if (language === 'http') {
      return highlightHTTP(safeCode);
    }
    return safeCode.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }, [safeCode, language]);

  // 确定要显示的图标
  const IconComponent = iconComponent || (icon ? codeBlockIcons[icon] : null);

  // 获取图标背景样式
  const getIconBgClass = () => {
    if (!icon) {
      return 'bg-slate-200 text-slate-600 dark:bg-zinc-600/50 dark:text-zinc-400';
    }
    const colors = iconBgColors[icon];
    return `${colors.light} dark:${colors.dark}`;
  };

  const StatusIcon = status ? statusConfig[status].icon : null;

  const codeAreaStyle = height
    ? { height, minHeight: height, maxHeight: height }
    : { maxHeight };

  return (
    <div className={cn(
      "rounded-lg overflow-hidden border flex flex-col",
      // 浅色主题 - 深蓝色背景
      "bg-slate-900 border-slate-700",
      // 深色主题
      "dark:bg-zinc-900 dark:border-zinc-700/50",
      className
    )}>
      {/* Header */}
      <div className={cn(
        "flex items-center justify-between px-4 py-2 border-b",
        // 浅色主题 - 深蓝色头部
        "bg-slate-800 border-slate-700",
        // 深色主题
        "dark:bg-zinc-800/50 dark:border-zinc-700/50"
      )}>
        <div className="flex items-center gap-2.5">
          {/* 类型图标 */}
          {IconComponent && (
            <div className={cn(
              "flex items-center justify-center w-6 h-6 rounded-md",
              getIconBgClass()
            )}>
              <IconComponent className="w-3.5 h-3.5" />
            </div>
          )}
          
          {title && (
            <span className={cn(
              "text-xs font-medium",
              "text-slate-300 dark:text-zinc-300"
            )}>
              {title}
            </span>
          )}

          {status && StatusIcon && (
            <div className={cn(
              "flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs",
              statusConfig[status].bg
            )}>
              <StatusIcon className={cn("w-3.5 h-3.5", statusConfig[status].color)} />
              <span className={statusConfig[status].color}>
                {status === 'success' ? '成功' : status === 'error' ? '错误' : status === 'warning' ? '警告' : '信息'}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          {timestamp && (
            <span className={cn(
              "text-xs font-mono",
              "text-slate-500 dark:text-zinc-500"
            )}>
              {timestamp}
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              "h-6 px-2",
              "text-slate-400 hover:text-slate-200 hover:bg-slate-700/50",
              "dark:text-zinc-400 dark:hover:text-zinc-200 dark:hover:bg-zinc-700/50"
            )}
            onClick={handleCopy}
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 mr-1 text-green-500" />
                <span className="text-xs">已复制</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3 mr-1" />
                <span className="text-xs">复制</span>
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Code Content */}
      <div 
        className={cn(
          "relative overflow-auto font-mono text-sm flex-1 min-h-0",
          "text-slate-300 dark:text-zinc-300"
        )}
        style={codeAreaStyle}
      >
        <table className="w-full">
          <tbody>
            {lines.map((line, index) => (
              <tr 
                key={index}
                className={cn(
                  "transition-colors",
                  "hover:bg-slate-800/50 dark:hover:bg-zinc-800/30"
                )}
              >
                {showLineNumbers && (
                  <td className={cn(
                    "px-4 py-0.5 text-right select-none border-r w-12 align-top",
                    "text-slate-500 border-slate-700",
                    "dark:text-zinc-600 dark:border-zinc-700/30"
                  )}>
                    {index + 1}
                  </td>
                )}
                <td className="px-4 py-0.5 whitespace-pre-wrap break-all">
                  <code 
                    dangerouslySetInnerHTML={{ 
                      __html: language === 'text' ? line.replace(/</g, '&lt;').replace(/>/g, '&gt;') : 
                        highlightedCode.split('\n')[index] || '' 
                    }} 
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

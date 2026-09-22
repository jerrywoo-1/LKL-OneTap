import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ThemeProvider } from '@/components/theme-provider';
import { Toaster } from '@/components/ui/sonner';
import { ConfigProvider } from '@/lib/config-context';
import { AuthProvider } from '@/contexts/auth-context';

export const metadata: Metadata = {
  title: {
    default: '拉宝 · AI 开放平台',
    template: '%s | 拉宝',
  },
  description:
    '拉卡拉 AI 开放平台（拉宝）：Agent / Skill / RAG / MCP / 凭证与作业台。',
  authors: [{ name: '拉宝 AI 开放平台' }],
  robots: {
    index: false,
    follow: false,
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="antialiased overflow-x-hidden">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <AuthProvider>
            <ConfigProvider>
              {children}
              <Toaster richColors position="top-center" closeButton />
            </ConfigProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}

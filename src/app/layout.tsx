import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import { ThemeProvider } from '@/components/theme-provider';
import { Toaster } from '@/components/ui/sonner';
import { ConfigProvider } from '@/lib/config-context';
import { AuthProvider } from '@/contexts/auth-context';

/** 品牌词 OneTap 专用展示字体。文件随仓库发布，构建时不访问 Google Fonts。 */
const fontBrand = localFont({
  src: '../fonts/syne-latin.woff2',
  weight: '500 800',
  variable: '--font-syne',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'OneTap',
    template: '%s | OneTap',
  },
  description:
    'OneTap：Agent / Skill / RAG / MCP / 凭证与作业台。',
  authors: [{ name: 'OneTap' }],
  icons: {
    // 同时提供 ico/png：部分浏览器仍默认请求 favicon.ico；带 v= 避免旧角标缓存
    icon: [
      { url: '/favicon.ico?v=lakala2', sizes: 'any' },
      { url: '/favicon-32.png?v=lakala2', sizes: '32x32', type: 'image/png' },
      { url: '/favicon.png?v=lakala2', type: 'image/png' },
    ],
    shortcut: ['/favicon.ico?v=lakala2'],
    apple: [
      { url: '/apple-touch-icon.png?v=lakala2', sizes: '180x180', type: 'image/png' },
    ],
  },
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
    <html lang="zh-CN" suppressHydrationWarning className={fontBrand.variable}>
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

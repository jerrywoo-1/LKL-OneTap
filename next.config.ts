import type { NextConfig } from 'next';

/** 与 src/lib/app-base-path.ts 一致。未配置时默认 /onetap，根路径部署设为 /。 */
const rawBasePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? '').trim().replace(/\/+$/, '');
if (rawBasePath && !rawBasePath.startsWith('/')) {
  throw new Error('NEXT_PUBLIC_BASE_PATH 必须以 / 开头，例如 /onetap');
}
const appBasePath = rawBasePath === '/' ? '' : rawBasePath || '/onetap';

const cspHeader = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://api.lakala.com https://s2.lakala.com https://test.wsmsd.cn",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/** Skill 包 HTML 体验页：允许同源 iframe 嵌入（会话右侧预览） */
const skillPackageAssetCsp = [
  "default-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self' https:",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/** 产物报告 HTML（/uploads/reports）：右侧预览 iframe + echarts CDN */
const reportHtmlCsp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self' https:",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const nextConfig: NextConfig = {
  // outputFileTracingRoot: path.resolve(__dirname, '../../'),
  basePath: appBasePath,
  /* config options here */
  /**
   * middleware 会克隆请求体；默认 10MB，对话附件（base64）易超限。
   * 对齐附件上限：最多 5×10MB 原文 ≈ 67MB base64，留余量。
   */
  experimental: {
    proxyClientMaxBodySize: '80mb',
  },
  /**
   * MCP SDK 的 ajv 分包在 Webpack 下会误判为「无 exports」。
   * 仅服务端加载，勿打进 bundle。
   */
  serverExternalPackages: [
    '@modelcontextprotocol/server',
    'mcp-handler',
    'ajv',
    'ajv-formats',
  ],
  /** 隐藏 Next.js 默认的 X-Powered-By 响应头，避免暴露框架信息 */
  poweredByHeader: false,
  /** 关闭生产环境浏览器 source map，减轻路径与技术栈在静态资源中的暴露（渗透测试建议） */
  productionBrowserSourceMaps: false,
  allowedDevOrigins: ['*.dev.coze.site'],
  async redirects() {
    const barePaths = ['/ai', '/ai/:path*', '/api/:path*', '/uploads/:path*'];
    return [
      {
        source: '/ai/admin',
        destination: '/ai/admin/skill',
        permanent: false,
      },
      /** 旧入口 /ai/labao（含书签、开发者平台外链）统一跳转 */
      {
        source: '/ai/labao/:path*',
        destination: '/ai/onetap/:path*',
        permanent: true,
      },
      ...(appBasePath
        ? [
            /** 浏览器常请求域名根 /favicon.ico（不含 basePath） */
            {
              source: '/favicon.ico',
              destination: `${appBasePath}/favicon.ico`,
              permanent: false,
              basePath: false as const,
            },
            {
              source: '/',
              destination: appBasePath,
              permanent: false,
              basePath: false as const,
            },
            /** 不带前缀的旧地址（根路径部署时期的书签）补上前缀 */
            ...barePaths.map((source) => ({
              source,
              destination: `${appBasePath}${source}`,
              permanent: false,
              basePath: false as const,
            })),
          ]
        : []),
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: '/uploads/scenarios/:filename',
          destination: '/api/scenarios/icon-file/:filename',
        },
        {
          source: '/uploads/agents/:filename',
          destination: '/api/ai-channel/avatar-file/:filename',
        },
        {
          source: '/uploads/models/:filename',
          destination: '/api/ai-models/logo-file/:filename',
        },
      ],
    };
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: cspHeader },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        source: '/api/skills/:id/package/asset',
        headers: [
          { key: 'Content-Security-Policy', value: skillPackageAssetCsp },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
      {
        source: '/uploads/reports/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: reportHtmlCsp },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'lf-coze-web-cdn.coze.cn',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;

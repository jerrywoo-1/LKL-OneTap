import { NextResponse } from 'next/server';
import { getAiPlatformRuntime } from '@/lib/ai-platform-runtime';

/** 前台读取 AI 开放平台入口/运行时开关（无敏感信息） */
export async function GET() {
  return NextResponse.json({
    success: true,
    data: getAiPlatformRuntime(),
  });
}

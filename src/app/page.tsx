import { redirect } from 'next/navigation';

/** 根路径进入拉宝作业台 */
export default function HomePage() {
  redirect('/ai/labao');
}

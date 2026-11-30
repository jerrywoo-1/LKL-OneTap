import { redirect } from 'next/navigation';

/** 根路径进入 OneTap 作业台 */
export default function HomePage() {
  redirect('/ai/onetap');
}

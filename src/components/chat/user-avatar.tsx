'use client';

import { User } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { User as AuthUser } from '@/types/auth';

const BOX = {
  xs: 'h-5 w-5',
  sm: 'h-8 w-8',
  md: 'h-10 w-10',
} as const;

const TEXT = {
  xs: 'text-[10px]',
  sm: 'text-xs',
  md: 'text-sm',
} as const;

const ICON = {
  xs: 'h-3 w-3',
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
} as const;

const PALETTE = [
  'bg-blue-500',
  'bg-green-500',
  'bg-purple-500',
  'bg-orange-500',
  'bg-pink-500',
  'bg-teal-500',
] as const;

function avatarBgClass(username?: string | null): string {
  if (!username) return 'bg-gray-400';
  return PALETTE[username.charCodeAt(0) % PALETTE.length];
}

function isImageAvatar(avatar?: string | null): boolean {
  if (!avatar?.trim()) return false;
  const v = avatar.trim();
  return (
    v.startsWith('http://') ||
    v.startsWith('https://') ||
    v.startsWith('data:image/') ||
    v.startsWith('/')
  );
}

type UserAvatarProps = {
  user?: Pick<AuthUser, 'username' | 'avatar'> | null;
  size?: keyof typeof BOX;
  className?: string;
  alt?: string;
};

/** 会话/顶栏一致：有头像 URL 用图，否则用户名首字 + 色块 */
export function UserAvatar({
  user,
  size = 'sm',
  className,
  alt,
}: UserAvatarProps) {
  const name = user?.username?.trim() || '';
  const letter = name ? name.charAt(0).toUpperCase() : '';
  const label = alt || name || '用户';

  if (isImageAvatar(user?.avatar)) {
    return (
      <img
        src={user!.avatar!.trim()}
        alt={label}
        className={cn('shrink-0 rounded-full object-cover', BOX[size], className)}
      />
    );
  }

  if (letter) {
    return (
      <div
        className={cn(
          'flex shrink-0 items-center justify-center rounded-full font-medium text-white',
          BOX[size],
          TEXT[size],
          avatarBgClass(name),
          className
        )}
        aria-label={label}
        title={label}
      >
        {letter}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground',
        BOX[size],
        className
      )}
      aria-label={label}
    >
      <User className={ICON[size]} />
    </div>
  );
}

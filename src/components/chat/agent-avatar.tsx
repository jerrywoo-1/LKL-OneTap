'use client';

import { Bot } from 'lucide-react';
import { cn } from '@/lib/utils';
import { agentAvatarImageSrc, isAgentAvatarImage } from '@/lib/agent-avatar';

const BOX = {
  xs: 'h-5 w-5',
  sm: 'h-8 w-8',
  md: 'h-10 w-10',
  lg: 'h-16 w-16',
} as const;

const ICON = {
  xs: 'h-3 w-3',
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
  lg: 'h-8 w-8',
} as const;

type AgentAvatarProps = {
  avatarUrl?: string | null;
  size?: keyof typeof BOX;
  className?: string;
  /** 无自定义图时包裹默认 Bot 的底色 */
  fallbackClassName?: string;
  alt?: string;
};

/** 有自定义头像则展示图片，否则回退默认 Bot */
export function AgentAvatar({
  avatarUrl,
  size = 'sm',
  className,
  fallbackClassName,
  alt = '',
}: AgentAvatarProps) {
  if (isAgentAvatarImage(avatarUrl)) {
    const src = agentAvatarImageSrc(avatarUrl!);
    return (
      <img
        key={src}
        src={src}
        alt={alt}
        className={cn(
          'shrink-0 rounded-full object-cover',
          BOX[size],
          className
        )}
      />
    );
  }

  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full bg-primary/10',
        BOX[size],
        fallbackClassName,
        className
      )}
      aria-hidden
    >
      <Bot className={cn('text-primary', ICON[size])} />
    </div>
  );
}

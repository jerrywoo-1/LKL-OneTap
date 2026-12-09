'use client';

import { Cpu } from 'lucide-react';
import { cn } from '@/lib/utils';
import { resolveModelLogoSrc } from '@/lib/model-logo';

const BOX = {
  xs: 'h-4 w-4',
  sm: 'h-5 w-5',
  md: 'h-8 w-8',
  lg: 'h-10 w-10',
} as const;

type ModelLogoProps = {
  vendor?: string | null;
  logoUrl?: string | null;
  size?: keyof typeof BOX;
  className?: string;
  alt?: string;
};

/** 会话模型 Logo：自定义或厂商默认；失败时回退 Cpu */
export function ModelLogo({
  vendor,
  logoUrl,
  size = 'sm',
  className,
  alt = '',
}: ModelLogoProps) {
  const src = resolveModelLogoSrc({ vendor, logo_url: logoUrl });
  if (!src) {
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground',
          BOX[size],
          className
        )}
      >
        <Cpu className="h-3 w-3" />
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      className={cn(
        'shrink-0 rounded-md object-cover',
        BOX[size],
        className
      )}
    />
  );
}

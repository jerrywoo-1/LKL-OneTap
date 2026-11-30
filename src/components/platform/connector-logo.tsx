'use client';

import { Cable } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  connectorLogoImageSrc,
  isConnectorLogoImage,
} from '@/lib/connectors/logo';

const BOX = {
  sm: 'h-8 w-8',
  md: 'h-10 w-10',
  lg: 'h-12 w-12',
} as const;

const ICON = {
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
  lg: 'h-6 w-6',
} as const;

export function ConnectorLogo({
  logoUrl,
  name,
  size = 'md',
  className,
}: {
  logoUrl?: string | null;
  name?: string;
  size?: keyof typeof BOX;
  className?: string;
}) {
  if (isConnectorLogoImage(logoUrl)) {
    const src = connectorLogoImageSrc(logoUrl!);
    return (
      <img
        key={src}
        src={src}
        alt={name || ''}
        className={cn(
          'shrink-0 rounded-lg border border-border bg-card object-contain p-0.5',
          BOX[size],
          className
        )}
      />
    );
  }

  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary',
        BOX[size],
        className
      )}
      aria-hidden
    >
      <Cable className={ICON[size]} />
    </div>
  );
}

'use client';

import { cn } from '@/lib/utils';
import {
  isSkillLogoImage,
  skillLogoFallbackTone,
  skillLogoImageSrc,
  skillLogoInitial,
} from '@/lib/skill-logo';

type SkillLogoProps = {
  logo?: string | null;
  displayName: string;
  id?: string;
  className?: string;
  /** 外层方块尺寸，默认 h-10 w-10 */
  sizeClassName?: string;
};

/** Skill 市场 / 管理端共用 Logo：有图则显示，否则首字色块 */
export function SkillLogo({
  logo,
  displayName,
  id,
  className,
  sizeClassName = 'h-10 w-10',
}: SkillLogoProps) {
  const seed = id || displayName;
  if (isSkillLogoImage(logo)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={skillLogoImageSrc(logo!)}
        alt=""
        className={cn(
          sizeClassName,
          'shrink-0 rounded-lg object-cover border bg-muted',
          className
        )}
      />
    );
  }
  return (
    <div
      className={cn(
        sizeClassName,
        'shrink-0 rounded-lg flex items-center justify-center text-sm font-semibold border',
        skillLogoFallbackTone(seed),
        className
      )}
      aria-hidden
    >
      {skillLogoInitial(displayName, id)}
    </div>
  );
}

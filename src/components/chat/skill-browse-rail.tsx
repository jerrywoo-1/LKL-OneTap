'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SkillOption } from '@/lib/skills/types';

type SkillBrowseRailProps = {
  taskChipId: string;
  skillOptions: SkillOption[];
  onSelect: (id: string) => void;
  className?: string;
};

/**
 * 空态技能浏览条：隐藏滚动条；桌面悬停时两侧出翻页钮；触控仍可横滑。
 */
export function SkillBrowseRail({
  taskChipId,
  skillOptions,
  onSelect,
  className,
}: SkillBrowseRailProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const updateOverflow = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanLeft(scrollLeft > 2);
    setCanRight(scrollLeft + clientWidth < scrollWidth - 2);
  }, []);

  useEffect(() => {
    updateOverflow();
    const el = scrollerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => updateOverflow());
    ro.observe(el);
    const inner = el.firstElementChild;
    if (inner) ro.observe(inner);
    el.addEventListener('scroll', updateOverflow, { passive: true });
    window.addEventListener('resize', updateOverflow);
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', updateOverflow);
      window.removeEventListener('resize', updateOverflow);
    };
  }, [updateOverflow, skillOptions]);

  const scrollByDir = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({
      left: dir * Math.max(180, Math.floor(el.clientWidth * 0.65)),
      behavior: 'smooth',
    });
  };

  const navBtnClass =
    'absolute top-1/2 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-border/80 bg-background/95 text-foreground shadow-sm backdrop-blur-sm transition-opacity hover:bg-muted';

  /** 精细指针：悬停才显示；粗指针（触控）：溢出时常显，便于点按 */
  const navVisibility =
    'pointer-events-none opacity-0 group-hover/rail:pointer-events-auto group-hover/rail:opacity-100 [@media(pointer:coarse)]:pointer-events-auto [@media(pointer:coarse)]:opacity-100';

  return (
    <div
      className={cn(
        'group/rail relative mb-4 w-full min-w-0 max-w-full',
        className
      )}
    >
      <div
        ref={scrollerRef}
        className="w-full min-w-0 overflow-x-auto overscroll-x-contain [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="mx-auto flex w-max min-w-full items-center justify-center gap-1.5 px-1">
          <button
            type="button"
            onClick={() => onSelect('recommend')}
            className={cn(
              'shrink-0 rounded-full px-3 py-1 text-xs transition-colors',
              taskChipId === 'recommend'
                ? 'bg-foreground text-background'
                : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            推荐
          </button>
          {skillOptions.map((skill) => (
            <button
              key={skill.id}
              type="button"
              onClick={() => onSelect(skill.id)}
              className={cn(
                'shrink-0 rounded-full px-3 py-1 text-xs transition-colors',
                taskChipId === skill.id
                  ? 'bg-foreground text-background'
                  : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              {skill.displayName}
            </button>
          ))}
        </div>
      </div>

      {canLeft ? (
        <button
          type="button"
          aria-label="向左浏览技能"
          onClick={() => scrollByDir(-1)}
          className={cn(navBtnClass, navVisibility, 'left-0')}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
      ) : null}
      {canRight ? (
        <button
          type="button"
          aria-label="向右浏览技能"
          onClick={() => scrollByDir(1)}
          className={cn(navBtnClass, navVisibility, 'right-0')}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}

'use client';

import * as React from 'react';
import { Moon, Sun, Monitor } from 'lucide-react';
import { useTheme } from 'next-themes';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

interface ThemeToggleProps {
  showLabel?: boolean;
  className?: string;
}

export function ThemeToggle({ showLabel = false, className }: ThemeToggleProps) {
  const { setTheme, theme, resolvedTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <button className={cn(
        'rounded-lg flex items-center justify-center transition-colors',
        showLabel 
          ? 'w-16 py-2 flex-col gap-1 hover:bg-muted text-muted-foreground hover:text-foreground' 
          : 'w-12 h-12 hover:bg-muted text-muted-foreground hover:text-foreground',
        className
      )}>
        <Sun className={showLabel ? 'h-5 w-5' : 'h-5 w-5'} />
        {showLabel && <span className="text-xs">主题</span>}
      </button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className={cn(
          'rounded-lg flex items-center justify-center transition-colors',
          showLabel 
            ? 'w-16 py-2 flex-col gap-1 hover:bg-muted text-muted-foreground hover:text-foreground' 
            : 'w-12 h-12 hover:bg-muted text-muted-foreground hover:text-foreground',
          className
        )} title="切换主题">
          {resolvedTheme === 'dark' ? (
            <Moon className={showLabel ? 'h-5 w-5' : 'h-5 w-5'} />
          ) : (
            <Sun className={showLabel ? 'h-5 w-5' : 'h-5 w-5'} />
          )}
          {showLabel && <span className="text-xs">主题</span>}
          {!showLabel && <span className="sr-only">切换主题</span>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="right" className="ml-2">
        <DropdownMenuItem onClick={() => setTheme('light')}>
          <Sun className="mr-2 h-4 w-4" />
          浅色
          {theme === 'light' && <span className="ml-auto text-xs">✓</span>}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme('dark')}>
          <Moon className="mr-2 h-4 w-4" />
          深色
          {theme === 'dark' && <span className="ml-auto text-xs">✓</span>}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme('system')}>
          <Monitor className="mr-2 h-4 w-4" />
          系统
          {theme === 'system' && <span className="ml-auto text-xs">✓</span>}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

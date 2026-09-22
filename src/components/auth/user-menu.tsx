'use client';

import { useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/contexts/auth-context';
import { ROLE_LABELS, type UserRole } from '@/types/auth';
import { LogOut, ChevronDown, LogIn, Pencil } from 'lucide-react';
import { VisitorRenameDialog } from '@/components/auth/visitor-rename-dialog';

interface UserMenuProps {
  onOpenLogin: () => void;
}

export function UserMenu({ onOpenLogin }: UserMenuProps) {
  const { user, isAuthenticated, logout, updateVisitorUsername } = useAuth();
  const [showVisitorRename, setShowVisitorRename] = useState(false);

  const getRoleBadgeVariant = (role: UserRole) => {
    switch (role) {
      case 'admin':
        return 'bg-slate-500/10 text-slate-600 border-slate-300 dark:border-slate-600';
      case 'developer':
        return 'bg-blue-500/10 text-blue-600 border-blue-200 dark:border-blue-800';
      case 'operator':
        return 'bg-green-500/10 text-green-600 border-green-200 dark:border-green-800';
      case 'visitor':
        return 'bg-amber-500/10 text-amber-700 border-amber-200 dark:border-amber-800';
      default:
        return 'bg-gray-500/10 text-gray-600 border-gray-200 dark:border-gray-800';
    }
  };

  const avatarText = user?.username?.charAt(0).toUpperCase() || '游';

  const getAvatarBg = () => {
    if (!user) return 'bg-gray-400';
    const colors = [
      'bg-blue-500',
      'bg-green-500',
      'bg-purple-500',
      'bg-orange-500',
      'bg-pink-500',
      'bg-teal-500',
    ];
    const index = user.username.charCodeAt(0) % colors.length;
    return colors[index];
  };

  const isVisitor = user?.role === 'visitor';

  // 未同步访客信息：仍为游客，点击直接打开登录
  if (!isAuthenticated && !isVisitor) {
    return (
      <button
        type="button"
        onClick={onOpenLogin}
        className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-muted/50 hover:bg-muted transition-colors"
      >
        <div
          className={`w-6 h-6 rounded-full ${getAvatarBg()} flex items-center justify-center text-white text-xs font-medium`}
        >
          {avatarText}
        </div>
        <span className="hidden sm:inline text-sm">游客</span>
        <span className="hidden sm:inline text-xs text-muted-foreground">· 点击登录</span>
        <ChevronDown className="w-3.5 h-3.5 text-muted-foreground hidden sm:block" />
      </button>
    );
  }

  // 访客：下拉菜单（修改名称 / 平台登录）
  if (!isAuthenticated && isVisitor && user) {
    return (
      <>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-muted/50 hover:bg-muted transition-colors"
            >
              <div
                className={`w-6 h-6 rounded-full ${getAvatarBg()} flex items-center justify-center text-white text-xs font-medium`}
              >
                {avatarText}
              </div>
              <span className="hidden sm:inline text-sm max-w-[120px] truncate">{user.username}</span>
              <Badge
                variant="outline"
                className={`hidden sm:flex text-xs shrink-0 ${getRoleBadgeVariant('visitor')}`}
              >
                {ROLE_LABELS.visitor}
              </Badge>
              <ChevronDown className="w-3.5 h-3.5 text-muted-foreground hidden sm:block shrink-0" />
            </button>
          </DropdownMenuTrigger>

          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel className="font-normal">
              <div className="flex flex-col space-y-1">
                <p className="text-sm font-medium leading-none truncate">{user.username}</p>
                <Badge variant="outline" className={`w-fit text-xs ${getRoleBadgeVariant('visitor')}`}>
                  {ROLE_LABELS.visitor}
                </Badge>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setShowVisitorRename(true)}>
              <Pencil className="mr-2 h-4 w-4" />
              <span>修改访客名称</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onOpenLogin}>
              <LogIn className="mr-2 h-4 w-4" />
              <span>平台登录</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <VisitorRenameDialog
          open={showVisitorRename}
          onOpenChange={setShowVisitorRename}
          currentUsername={user.username}
          onSave={updateVisitorUsername}
        />
      </>
    );
  }

  // 已登录平台账号
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-muted/50 hover:bg-muted transition-colors"
          >
            <div
              className={`w-6 h-6 rounded-full ${getAvatarBg()} flex items-center justify-center text-white text-xs font-medium`}
            >
              {avatarText}
            </div>
            <span className="hidden sm:inline text-sm">{user!.username}</span>
            <Badge variant="outline" className={`hidden sm:flex text-xs ${getRoleBadgeVariant(user!.role)}`}>
              {ROLE_LABELS[user!.role]}
            </Badge>
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground hidden sm:block" />
          </button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel className="font-normal">
            <div className="flex flex-col space-y-1">
              <p className="text-sm font-medium leading-none">{user!.username}</p>
              <p className="text-xs leading-none text-muted-foreground">{user!.email || '—'}</p>
              <Badge variant="outline" className={`w-fit mt-2 text-xs ${getRoleBadgeVariant(user!.role)}`}>
                {ROLE_LABELS[user!.role]}
              </Badge>
            </div>
          </DropdownMenuLabel>

          <DropdownMenuSeparator />

          <DropdownMenuItem onClick={logout} className="text-red-600 focus:text-red-600">
            <LogOut className="mr-2 h-4 w-4" />
            <span>退出登录</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

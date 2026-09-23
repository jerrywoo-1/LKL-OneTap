'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/contexts/auth-context';
import type { User, UserRole } from '@/types/auth';
import { ROLE_LABELS } from '@/types/auth';
import {
  Loader2,
  Plus,
  Pencil,
  Trash2,
  Users,
  Shield,
  Code,
  UserCircle,
  Search,
  X,
  Ghost,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatUserIdForDisplay } from '@/lib/user-id';
import { apiPath } from '@/lib/app-base-path';

type UserMgmtTab = 'visitors' | 'members' | 'all';

type UserListScope = 'visitors' | 'members' | 'all';

const TAB_CONFIG: Record<
  UserMgmtTab,
  { scope: UserListScope; pageSize: number; label: string; emptyDefault: string; emptySearch: string }
> = {
  visitors: {
    scope: 'visitors',
    pageSize: 20,
    label: '访客',
    emptyDefault: '暂无访客',
    emptySearch: '没有匹配的访客',
  },
  members: {
    scope: 'members',
    pageSize: 10,
    label: '平台用户',
    emptyDefault: '暂无平台用户',
    emptySearch: '没有匹配的平台用户',
  },
  all: {
    scope: 'all',
    pageSize: 20,
    label: '全部用户',
    emptyDefault: '暂无用户',
    emptySearch: '没有匹配的用户',
  },
};

type UsersPageData = {
  list: User[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

const EMPTY_PAGE: UsersPageData = {
  list: [],
  total: 0,
  page: 1,
  pageSize: 10,
  totalPages: 1,
};

const INITIAL_TAB_PAGES: Record<UserMgmtTab, number> = {
  visitors: 1,
  members: 1,
  all: 1,
};

function initialTabData(): Record<UserMgmtTab, UsersPageData> {
  return {
    visitors: { ...EMPTY_PAGE, pageSize: TAB_CONFIG.visitors.pageSize },
    members: { ...EMPTY_PAGE, pageSize: TAB_CONFIG.members.pageSize },
    all: { ...EMPTY_PAGE, pageSize: TAB_CONFIG.all.pageSize },
  };
}

interface UserStats {
  total: number;
  admins: number;
  developers: number;
  operators: number;
  visitors: number;
}

export interface UserManagementPanelProps {
  /** 为 true 时加载/刷新用户列表 */
  active: boolean;
  /** 嵌入系统设置页时使用 Card 布局 */
  embedded?: boolean;
}

export function UserManagementPanel({ active, embedded = false }: UserManagementPanelProps) {
  const { user: currentUser } = useAuth();
  const [stats, setStats] = useState<UserStats | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [activeTab, setActiveTab] = useState<UserMgmtTab>('visitors');
  const [tabPages, setTabPages] = useState(INITIAL_TAB_PAGES);
  const [tabData, setTabData] = useState(initialTabData);
  const [listLoading, setListLoading] = useState(false);

  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [editForm, setEditForm] = useState({
    username: '',
    email: '',
    password: '',
    role: 'developer' as UserRole,
  });
  const [saving, setSaving] = useState(false);

  const [deletingUser, setDeletingUser] = useState<User | null>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const loadStats = useCallback(async () => {
    try {
      const res = await fetch(apiPath('/api/users?action=stats'), { credentials: 'include' });
      const data = await res.json();
      if (data.success) {
        setStats(data.data);
      }
    } catch (error) {
      console.error('Failed to load user stats:', error);
    }
  }, []);

  const fetchUserPage = useCallback(
    async (
      scope: UserListScope,
      page: number,
      pageSize: number,
      q: string
    ): Promise<UsersPageData | null> => {
      const params = new URLSearchParams({
        scope,
        page: String(page),
        pageSize: String(pageSize),
      });
      if (q) {
        params.set('q', q);
      }
      const res = await fetch(apiPath(`/api/users?${params}`), { credentials: 'include' });
      const json = await res.json();
      if (json.success && json.data?.list) {
        return json.data as UsersPageData;
      }
      return null;
    },
    []
  );

  const lastFetchedSearchRef = useRef<string | null>(null);

  const loadTab = useCallback(
    async (tab: UserMgmtTab, page: number) => {
      const { scope, pageSize } = TAB_CONFIG[tab];
      setListLoading(true);
      try {
        const data = await fetchUserPage(scope, page, pageSize, debouncedSearch);
        if (data) {
          setTabData((prev) => ({ ...prev, [tab]: data }));
          if (data.page !== page) {
            setTabPages((prev) => ({ ...prev, [tab]: data.page }));
          }
        }
      } catch (error) {
        console.error(`Failed to load users (${tab}):`, error);
      } finally {
        setListLoading(false);
      }
    },
    [debouncedSearch, fetchUserPage]
  );

  const refreshAll = useCallback(async () => {
    await Promise.all([loadStats(), loadTab(activeTab, tabPages[activeTab])]);
  }, [loadStats, loadTab, activeTab, tabPages]);

  const setTabPage = (tab: UserMgmtTab, page: number) => {
    setTabPages((prev) => ({ ...prev, [tab]: page }));
  };

  const tabCountLabel = (tab: UserMgmtTab): string | null => {
    if (!stats) return null;
    if (debouncedSearch) return null;
    if (tab === 'visitors') return String(stats.visitors);
    if (tab === 'members') return String(stats.total - stats.visitors);
    return String(stats.total);
  };

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (active) {
      void loadStats();
    }
  }, [active, loadStats]);

  useEffect(() => {
    if (!active) return;
    if (lastFetchedSearchRef.current !== debouncedSearch) {
      lastFetchedSearchRef.current = debouncedSearch;
      setTabPages(INITIAL_TAB_PAGES);
    }
  }, [active, debouncedSearch]);

  useEffect(() => {
    if (!active) return;
    void loadTab(activeTab, tabPages[activeTab]);
  }, [active, activeTab, tabPages, debouncedSearch, loadTab]);

  const copyUserId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
    } catch {
      // ignore
    }
  };

  const handleAddUser = () => {
    setEditingUser(null);
    setSaveError(null);
    setEditForm({
      username: '',
      email: '',
      password: '',
      role: 'developer',
    });
    setShowEditDialog(true);
  };

  const handleEditUser = (user: User) => {
    setEditingUser(user);
    setSaveError(null);
    setEditForm({
      username: user.username,
      email: user.email || '',
      password: '',
      role: user.role,
    });
    setShowEditDialog(true);
  };

  const handleSaveUser = async () => {
    setSaveError(null);
    const username = editForm.username.trim();
    const email = editForm.email.trim();

    if (!username) {
      setSaveError('请输入用户名');
      return;
    }

    if (editingUser?.role === 'visitor') {
      // 访客仅改用户名，下方请求
    } else if (!editingUser) {
      if (!email) {
        setSaveError('请输入邮箱');
        return;
      }
      if (!editForm.password) {
        setSaveError('请输入密码');
        return;
      }
      if (editForm.password.length < 12) {
        setSaveError('密码至少 12 个字符，且须包含大小写字母、数字与特殊字符');
        return;
      }
    } else if (!email) {
      setSaveError('请输入邮箱');
      return;
    }

    setSaving(true);
    try {
      const fetchOpts: RequestInit = {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      };

      if (editingUser) {
        const isVisitor = editingUser.role === 'visitor';
        const res = await fetch(apiPath(`/api/users/${editingUser.id}`), {
          ...fetchOpts,
          method: 'PUT',
          body: JSON.stringify(
            isVisitor
              ? { username }
              : {
                  username,
                  email,
                  role: editForm.role,
                  ...(editForm.password ? { password: editForm.password } : {}),
                }
          ),
        });
        const data = await res.json();
        if (data.success) {
          await refreshAll();
          setShowEditDialog(false);
        } else {
          setSaveError(data.message || '保存失败');
        }
      } else {
        const res = await fetch(apiPath('/api/users'), {
          ...fetchOpts,
          method: 'POST',
          body: JSON.stringify({
            username,
            email,
            password: editForm.password,
            role: editForm.role,
          }),
        });
        const data = await res.json();
        if (data.success) {
          await refreshAll();
          setShowEditDialog(false);
        } else {
          setSaveError(data.message || '创建用户失败');
        }
      }
    } catch (error) {
      console.error('Failed to save user:', error);
      setSaveError('网络错误，请稍后重试');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!deletingUser) return;

    setSaving(true);
    try {
      const res = await fetch(apiPath(`/api/users/${deletingUser.id}`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json();
      if (data.success) {
        await refreshAll();
        setShowDeleteDialog(false);
        setDeletingUser(null);
      }
    } catch (error) {
      console.error('Failed to delete user:', error);
    } finally {
      setSaving(false);
    }
  };

  const getRoleIcon = (role: UserRole) => {
    switch (role) {
      case 'admin':
        return <Shield className="w-4 h-4" />;
      case 'developer':
        return <Code className="w-4 h-4" />;
      case 'visitor':
        return <Ghost className="w-4 h-4" />;
      default:
        return <UserCircle className="w-4 h-4" />;
    }
  };

  const getRoleBadgeVariant = (role: UserRole) => {
    switch (role) {
      case 'admin':
        return 'bg-slate-500/10 text-slate-600 border-slate-300 dark:border-slate-600';
      case 'developer':
        return 'bg-blue-500/10 text-blue-600 border-blue-200 dark:border-blue-800';
      case 'visitor':
        return 'bg-amber-500/10 text-amber-700 border-amber-200 dark:border-amber-800';
      default:
        return 'bg-gray-500/10 text-gray-600 border-gray-200 dark:border-gray-800';
    }
  };

  const getAvatarColor = (role: UserRole) => {
    switch (role) {
      case 'admin':
        return 'bg-slate-500';
      case 'developer':
        return 'bg-blue-500';
      case 'visitor':
        return 'bg-amber-500';
      default:
        return 'bg-gray-400';
    }
  };

  const isEditingVisitor = editingUser?.role === 'visitor';

  const formatDateTime = (value: string | null | undefined) => {
    if (!value) return '—';
    const d = new Date(value.replace(' ', 'T'));
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('zh-CN', { hour12: false });
  };

  const renderUserRows = (list: User[]) =>
    list.map((user) => (
      <TableRow key={user.id} className="group">
        <TableCell>
          <button
            type="button"
            onClick={() => copyUserId(user.id)}
            className="block text-left font-mono text-xs text-muted-foreground hover:text-foreground"
            title={`${user.id}（点击复制）`}
          >
            {formatUserIdForDisplay(user.id, user.role)}
          </button>
        </TableCell>
        <TableCell className="max-w-[160px] font-medium">
          <div className="flex min-w-0 items-center gap-2">
            <div
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-medium text-white',
                getAvatarColor(user.role)
              )}
            >
              {user.username.charAt(0).toUpperCase()}
            </div>
            <span className="truncate" title={user.username}>
              {user.username}
            </span>
            {currentUser?.id === user.id && (
              <Badge variant="outline" className="shrink-0 text-xs">
                当前
              </Badge>
            )}
          </div>
        </TableCell>
        <TableCell
          className="max-w-[200px] truncate text-muted-foreground"
          title={user.email || undefined}
        >
          {user.email || '—'}
        </TableCell>
        <TableCell>
          <Badge
            variant="outline"
            className={cn('gap-1 whitespace-nowrap', getRoleBadgeVariant(user.role))}
          >
            {getRoleIcon(user.role)}
            {ROLE_LABELS[user.role]}
          </Badge>
        </TableCell>
        <TableCell className="text-xs whitespace-nowrap text-muted-foreground">
          {formatDateTime(user.createdAt)}
        </TableCell>
        <TableCell
          className="text-xs whitespace-nowrap text-muted-foreground"
          title={user.userAgent || undefined}
        >
          {formatDateTime(user.lastSeenAt)}
        </TableCell>
        <TableCell className="sticky right-0 z-10 bg-card shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)] group-hover:bg-muted/50">
          <div className="flex items-center justify-start gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0"
              onClick={() => handleEditUser(user)}
            >
              <Pencil className="w-4 h-4" />
            </Button>
            {user.role !== 'admin' && (
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 text-red-600 hover:bg-red-50 hover:text-red-700"
                onClick={() => {
                  setDeletingUser(user);
                  setShowDeleteDialog(true);
                }}
              >
                <Trash2 className="w-4 h-4" />
              </Button>
            )}
          </div>
        </TableCell>
      </TableRow>
    ));

  const renderUserTable = (list: User[], emptyLabel: string) => (
    <Table className="min-w-[880px]">
      <TableHeader>
        <TableRow>
          <TableHead className="w-[96px]">用户 ID</TableHead>
          <TableHead className="min-w-[120px] max-w-[160px]">用户名</TableHead>
          <TableHead className="min-w-[140px] max-w-[200px]">邮箱</TableHead>
          <TableHead className="w-[88px]">角色</TableHead>
          <TableHead className="w-[132px]">创建时间</TableHead>
          <TableHead className="w-[132px]">最后活跃</TableHead>
          <TableHead className="sticky right-0 z-20 w-[88px] text-left shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.12)]">
            操作
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {list.length === 0 ? (
          <TableRow>
            <TableCell colSpan={7} className="py-10 text-center text-sm text-muted-foreground">
              {emptyLabel}
            </TableCell>
          </TableRow>
        ) : (
          renderUserRows(list)
        )}
      </TableBody>
    </Table>
  );

  const renderListPagination = (
    label: string,
    page: number,
    totalPages: number,
    total: number,
    pageSize: number,
    onPageChange: (next: number) => void,
    listLoading: boolean
  ) => (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="text-muted-foreground">
        {label}：共 {total} 条
        {total > 0 ? `，每页 ${pageSize} 条` : ''}
      </span>
      {total > 0 && (
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={page <= 1 || listLoading}
            onClick={() => onPageChange(page - 1)}
          >
            <ChevronLeft className="mr-1 h-4 w-4" />
            上一页
          </Button>
          <span className="px-1 text-muted-foreground">
            第 {page} / {totalPages} 页
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={page >= totalPages || listLoading}
            onClick={() => onPageChange(page + 1)}
          >
            下一页
            <ChevronRight className="ml-1 h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
  );

  const body = (
    <>
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="bg-muted/50 rounded-lg p-3 text-center">
            <div className="text-2xl font-bold text-foreground">{stats.total}</div>
            <div className="text-xs text-muted-foreground">总用户</div>
          </div>
          <div className="bg-slate-500/10 rounded-lg p-3 text-center">
            <div className="text-2xl font-bold text-slate-600">{stats.admins}</div>
            <div className="text-xs text-muted-foreground">管理员</div>
          </div>
          <div className="bg-blue-500/10 rounded-lg p-3 text-center">
            <div className="text-2xl font-bold text-blue-600">{stats.developers}</div>
            <div className="text-xs text-muted-foreground">开发者</div>
          </div>
          <div className="bg-green-500/10 rounded-lg p-3 text-center">
            <div className="text-2xl font-bold text-green-600">{stats.operators}</div>
            <div className="text-xs text-muted-foreground">代运营</div>
          </div>
          <div className="bg-amber-500/10 rounded-lg p-3 text-center col-span-2 sm:col-span-1">
            <div className="text-2xl font-bold text-amber-700">{stats.visitors}</div>
            <div className="text-xs text-muted-foreground">访客</div>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="搜索用户名、邮箱或用户 ID..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <Button onClick={handleAddUser} className="gap-2 shrink-0">
          <Plus className="w-4 h-4" />
          新增用户
        </Button>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as UserMgmtTab)}
        className="min-w-0"
      >
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1 sm:w-fit">
          {(['visitors', 'members', 'all'] as const).map((tab) => {
            const count = tabCountLabel(tab);
            return (
              <TabsTrigger key={tab} value={tab} className="gap-1.5 px-3">
                {tab === 'visitors' && <Ghost className="h-3.5 w-3.5 opacity-80" />}
                {tab === 'members' && <Shield className="h-3.5 w-3.5 opacity-80" />}
                {tab === 'all' && <Users className="h-3.5 w-3.5 opacity-80" />}
                {TAB_CONFIG[tab].label}
                {count != null ? (
                  <span className="text-xs text-muted-foreground tabular-nums">({count})</span>
                ) : null}
              </TabsTrigger>
            );
          })}
        </TabsList>

        {(['visitors', 'members', 'all'] as const).map((tab) => {
          const cfg = TAB_CONFIG[tab];
          const data = tabData[tab];
          const page = tabPages[tab];
          return (
            <TabsContent key={tab} value={tab} className="mt-4 space-y-3 outline-none">
              <p className="text-xs text-muted-foreground">
                {tab === 'visitors' && '由浏览器标识自动创建 · '}
                {tab === 'members' && '管理员 / 开发者 / 代运营 · '}
                {debouncedSearch ? `匹配 ${data.total} 人` : `本页列表共 ${data.total} 人`}
              </p>
              {renderListPagination(
                cfg.label,
                data.page,
                data.totalPages,
                data.total,
                cfg.pageSize,
                (next) => setTabPage(tab, next),
                listLoading && activeTab === tab
              )}
              <div
                className={cn(
                  'relative min-w-0 overflow-auto rounded-md border',
                  tab === 'visitors' && 'max-h-[min(480px,55vh)]'
                )}
              >
                {listLoading && activeTab === tab && (
                  <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/60">
                    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                  </div>
                )}
                {renderUserTable(
                  data.list,
                  debouncedSearch ? cfg.emptySearch : cfg.emptyDefault
                )}
              </div>
            </TabsContent>
          );
        })}
      </Tabs>
    </>
  );

  return (
    <>
      {embedded ? (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              <CardTitle>平台用户管理</CardTitle>
            </div>
            <CardDescription>管理平台注册用户与访客，访客由浏览器标识自动创建</CardDescription>
          </CardHeader>
          <CardContent className="min-w-0 space-y-6">{body}</CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <Users className="w-5 h-5" />
              平台用户管理
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              管理平台注册用户与访客，访客由浏览器标识自动创建
            </p>
          </div>
          {body}
        </div>
      )}

      <Dialog open={showEditDialog} onOpenChange={(open) => {
        setShowEditDialog(open);
        if (!open) setSaveError(null);
      }}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>
              {isEditingVisitor ? '编辑访客用户名' : editingUser ? '编辑用户' : '新增用户'}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {editingUser && (
              <div className="space-y-2">
                <Label>用户 ID</Label>
                <div className="flex items-center gap-2">
                  <Input readOnly value={editingUser.id} className="font-mono text-xs bg-muted/50" />
                  <Button type="button" variant="outline" size="sm" onClick={() => copyUserId(editingUser.id)}>
                    复制
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  系统唯一标识；注册用户 8 位、访客 16 位（与 Cookie 中 visitor_id 一致）；历史访客可能仍为 UUID。
                </p>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="username">用户名</Label>
              <Input
                id="username"
                value={editForm.username}
                onChange={(e) => setEditForm({ ...editForm, username: e.target.value })}
                placeholder="请输入用户名"
              />
            </div>
            {!isEditingVisitor && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="email">邮箱</Label>
                  <Input
                    id="email"
                    type="email"
                    value={editForm.email}
                    onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                    placeholder="请输入邮箱"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="password">
                    密码{' '}
                    {editingUser && <span className="text-muted-foreground text-xs">（留空则不修改）</span>}
                  </Label>
                  <Input
                    id="password"
                    type="password"
                    value={editForm.password}
                    onChange={(e) => setEditForm({ ...editForm, password: e.target.value })}
                    placeholder={
                      editingUser
                        ? '留空则不修改；填写则须≥12位强密码'
                        : '至少12位，含大小写、数字、特殊字符'
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="role">角色</Label>
                  <Select
                    value={editForm.role}
                    onValueChange={(value) => setEditForm({ ...editForm, role: value as UserRole })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="operator">代运营</SelectItem>
                      <SelectItem value="developer">开发者</SelectItem>
                      <SelectItem value="admin">管理员</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
            {isEditingVisitor && (
              <p className="text-xs text-muted-foreground">
                访客由浏览器 Cookie 自动识别创建，仅支持修改显示用户名。登录后将合并会话并移除访客记录。
              </p>
            )}
          </div>
          {saveError && (
            <p className="text-sm text-destructive">{saveError}</p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setShowEditDialog(false)}>
              取消
            </Button>
            <Button onClick={handleSaveUser} disabled={saving}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              保存
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除</AlertDialogTitle>
            <AlertDialogDescription>
              确定要删除用户 <strong>{deletingUser?.username}</strong>
              {deletingUser?.id ? (
                <>
                  {' '}
                  （ID: <code className="text-xs">{deletingUser.id}</code>）
                </>
              ) : null}
              吗？此操作不可恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteUser} className="bg-red-600 hover:bg-red-700">
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

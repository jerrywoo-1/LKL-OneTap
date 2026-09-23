'use client';

import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/auth-context';
import { Loader2, Mail, Lock, Info } from 'lucide-react';
import { apiPath } from '@/lib/app-base-path';

interface LoginDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function LoginDialog({ open, onOpenChange }: LoginDialogProps) {
  const { login, refreshUser } = useAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [step, setStep] = useState<'login' | 'change-password'>('login');
  const [loginForm, setLoginForm] = useState({
    email: '',
    password: '',
  });
  const [changeForm, setChangeForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });

  const resetAll = () => {
    setLoginForm({ email: '', password: '' });
    setChangeForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    setMessage(null);
    setStep('login');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setMessage(null);

    try {
      const result = await login(loginForm.email, loginForm.password);
      if (result.success) {
        if (result.mustChangePassword || result.user?.mustChangePassword) {
          setStep('change-password');
          setChangeForm((p) => ({
            ...p,
            currentPassword: loginForm.password,
          }));
          setMessage({
            type: 'success',
            text: '登录成功。按安全要求请立即设置强密码（至少12位，含大小写、数字与特殊字符）',
          });
        } else {
          setMessage({ type: 'success', text: result.message || '登录成功' });
          setTimeout(() => {
            onOpenChange(false);
            resetAll();
          }, 800);
        }
      } else {
        setMessage({ type: 'error', text: result.message || '登录失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '登录出错，请重试' });
    } finally {
      setIsLoading(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (changeForm.newPassword !== changeForm.confirmPassword) {
      setMessage({ type: 'error', text: '两次输入的新密码不一致' });
      return;
    }
    setIsLoading(true);
    setMessage(null);
    try {
      const res = await fetch(apiPath('/api/auth/change-password'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: changeForm.currentPassword,
          newPassword: changeForm.newPassword,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.message || '修改失败' });
        return;
      }
      await refreshUser?.();
      setMessage({ type: 'success', text: '密码已更新' });
      setTimeout(() => {
        onOpenChange(false);
        resetAll();
      }, 800);
    } catch {
      setMessage({ type: 'error', text: '修改密码失败，请重试' });
    } finally {
      setIsLoading(false);
    }
  };

  const handleDialogClose = () => {
    resetAll();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleDialogClose}>
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle className="text-center text-xl">
            {step === 'login' ? '欢迎来到拉卡拉开发者平台' : '修改密码'}
          </DialogTitle>
          <DialogDescription className="text-center">
            {step === 'login'
              ? '使用注册邮箱登录以使用完整功能'
              : '新密码至少 12 位，须包含大小写字母、数字和特殊字符'}
          </DialogDescription>
        </DialogHeader>

        {step === 'login' ? (
          <form onSubmit={handleLogin} className="space-y-4 mt-4">
            <div className="space-y-2">
              <Label htmlFor="login-email">邮箱</Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  placeholder="请输入注册邮箱"
                  value={loginForm.email}
                  onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
                  className="pl-9"
                  required
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="login-password">密码</Label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="请输入密码"
                  value={loginForm.password}
                  onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                  className="pl-9"
                  required
                />
              </div>
            </div>

            {message && (
              <p
                className={`text-sm ${message.type === 'success' ? 'text-green-600' : 'text-red-500'}`}
              >
                {message.text}
              </p>
            )}

            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              登录
            </Button>

            <div className="flex items-start gap-2 p-3 bg-muted/50 rounded-lg text-sm text-muted-foreground">
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <p>
                系统目前处于内测阶段，注册功能暂未开放。如需体验完整功能，请联系管理员获取测试账号（需提供邮箱）。
              </p>
            </div>
          </form>
        ) : (
          <form onSubmit={handleChangePassword} className="space-y-4 mt-4">
            <div className="space-y-2">
              <Label htmlFor="current-password">当前密码</Label>
              <Input
                id="current-password"
                type="password"
                autoComplete="current-password"
                value={changeForm.currentPassword}
                onChange={(e) =>
                  setChangeForm({ ...changeForm, currentPassword: e.target.value })
                }
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-password">新密码</Label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={changeForm.newPassword}
                onChange={(e) => setChangeForm({ ...changeForm, newPassword: e.target.value })}
                required
                minLength={12}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm-password">确认新密码</Label>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                value={changeForm.confirmPassword}
                onChange={(e) =>
                  setChangeForm({ ...changeForm, confirmPassword: e.target.value })
                }
                required
                minLength={12}
              />
            </div>
            {message && (
              <p
                className={`text-sm ${message.type === 'success' ? 'text-green-600' : 'text-red-500'}`}
              >
                {message.text}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              确认修改
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

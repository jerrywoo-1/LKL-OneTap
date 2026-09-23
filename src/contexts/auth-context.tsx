'use client';

import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type { User, LoginResponse, RegisterRequest, AuthContextType } from '@/types/auth';
import { apiPath } from '@/lib/app-base-path';

async function syncVisitorProfile(): Promise<User | null> {
  try {
    const res = await fetch(apiPath('/api/visitor/sync'), { credentials: 'include' });
    const data = await res.json();
    if (data.success && data.data?.user) {
      return data.data.user as User;
    }
  } catch {
    // ignore
  }
  return null;
}
import { ROLE_LABELS } from '@/types/auth';

// 不再使用 localStorage 存储敏感信息，改用 httpOnly cookie
// 仅保留用户基本显示信息在内存中

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // 初始化时从 cookie 验证登录状态
  useEffect(() => {
    const checkAuth = async () => {
      try {
        // 调用 /api/auth/me 验证 cookie 中的 token
        const res = await fetch(apiPath('/api/auth/me'), { credentials: 'include' });
        const data = await res.json();
        
        if (data.success && data.user) {
          setUser(data.user);
        } else {
          const visitor = await syncVisitorProfile();
          if (visitor) setUser(visitor);
        }
      } catch (error) {
        console.error('Failed to check auth state:', error);
      } finally {
        setIsLoading(false);
      }
    };
    
    checkAuth();
  }, []);

  // 登录
  const login = useCallback(async (email: string, password: string): Promise<LoginResponse> => {
    try {
      const res = await fetch(apiPath('/api/auth/login'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      
      const data = await res.json();
      
      if (data.success) {
        // 设置用户状态到内存（不存储敏感信息到 localStorage）
        setUser(data.user);
        
        const roleLabel = data.user.role in ROLE_LABELS 
          ? ROLE_LABELS[data.user.role as keyof typeof ROLE_LABELS] 
          : '用户';
        
        return {
          success: true,
          user: data.user,
          token: data.token,
          mustChangePassword: Boolean(data.mustChangePassword || data.user?.mustChangePassword),
          code: data.code,
          message: data.mustChangePassword
            ? data.message || '请立即修改密码'
            : `欢迎回来，${data.user.username}！您是${roleLabel}`,
        };
      }
      
      return {
        success: false,
        message: data.message || '邮箱或密码错误',
        code: data.code,
      };
    } catch {
      return {
        success: false,
        message: '登录失败，请重试',
      };
    }
  }, []);

  // 注册
  const register = useCallback(async (data: RegisterRequest): Promise<LoginResponse> => {
    try {
      const res = await fetch(apiPath('/api/users'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      
      const result = await res.json();
      
      if (result.success) {
        // 注册成功后，需要管理员审核或自动登录
        // 这里根据业务逻辑调整
        
        return {
          success: true,
          user: result.data,
          token: result.token,
          message: '注册成功！请使用新账户登录',
        };
      }
      
      return {
        success: false,
        message: result.message || '注册失败',
      };
    } catch {
      return {
        success: false,
        message: '注册失败，请重试',
      };
    }
  }, []);

  // 登出
  const logout = useCallback(async () => {
    try {
      // 调用登出 API 清除 httpOnly cookie
      await fetch(apiPath('/api/auth/logout'), { method: 'POST', credentials: 'include' });
    } catch {
      // 忽略错误
    }
    
    setUser(null);
    const visitor = await syncVisitorProfile();
    if (visitor) setUser(visitor);
  }, []);

  const updateVisitorUsername = useCallback(
    async (username: string) => {
      if (!user || user.role !== 'visitor') {
        return { success: false, message: '当前非访客身份' };
      }
      try {
        const res = await fetch(apiPath('/api/visitor/profile'), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ username }),
        });
        const data = await res.json();
        if (data.success && data.data) {
          setUser(data.data as User);
          return { success: true };
        }
        return { success: false, message: data.message || '保存失败' };
      } catch {
        return { success: false, message: '网络错误，请重试' };
      }
    },
    [user]
  );

  const refreshUser = useCallback(async () => {
    try {
      const res = await fetch(apiPath('/api/auth/me'), { credentials: 'include' });
      const data = await res.json();
      if (data.success && data.user) {
        setUser(data.user);
      }
    } catch {
      // ignore
    }
  }, []);

  const value: AuthContextType = {
    user,
    isAuthenticated: !!user && user.role !== 'visitor',
    isLoading,
    login,
    register,
    logout,
    updateVisitorUsername,
    refreshUser,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

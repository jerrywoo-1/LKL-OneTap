// 用户角色类型
export type UserRole = 'operator' | 'developer' | 'admin' | 'visitor';

// 可登录注册的角色（不含访客）
export type RegisterableUserRole = Exclude<UserRole, 'visitor'>;

// 用户信息
export interface User {
  id: string;
  username: string;
  email: string | null;
  role: UserRole;
  avatar?: string;
  createdAt: string;
  lastSeenAt?: string | null;
  userAgent?: string | null;
  ipAddress?: string | null;
  /** 登录后需强制修改密码 */
  mustChangePassword?: boolean;
}

// 登录请求
export interface LoginRequest {
  email: string;
  password: string;
}

// 登录响应
export interface LoginResponse {
  success: boolean;
  user?: User;
  token?: string;
  message?: string;
  mustChangePassword?: boolean;
  code?: string;
}

// 注册请求
export interface RegisterRequest {
  username: string;
  email: string;
  password: string;
  role?: RegisterableUserRole;
}

// 认证上下文
export interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<LoginResponse>;
  register: (data: RegisterRequest) => Promise<LoginResponse>;
  logout: () => void;
  /** 访客修改显示名称 */
  updateVisitorUsername: (username: string) => Promise<{ success: boolean; message?: string }>;
  /** 刷新当前用户信息（如改密后） */
  refreshUser?: () => Promise<void>;
}

// 角色权限映射
export const ROLE_PERMISSIONS: Record<UserRole, string[]> = {
  visitor: ['view_docs', 'view_api', 'view_scenarios'],
  operator: ['view_docs', 'view_api', 'debug_api', 'view_scenarios'],
  developer: ['view_docs', 'view_api', 'debug_api', 'view_scenarios'],
  admin: ['view_docs', 'view_api', 'debug_api', 'view_scenarios', 'manage_users', 'manage_configs', 'manage_api_docs'],
};

// 角色显示名称
export const ROLE_LABELS: Record<UserRole, string> = {
  visitor: '访客',
  operator: '代运营',
  developer: '开发者',
  admin: '管理员',
};

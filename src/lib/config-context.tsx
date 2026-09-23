'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  pickActiveDebugConfig,
  environmentConfigFromPublic,
  debugConfigNeedsSync,
  type PublicDebugConfig,
} from '@/lib/debug-config-client';
import { apiPath } from '@/lib/app-base-path';

// 环境配置接口
export interface EnvironmentConfig {
  /** 用户选择的调试参数配置 ID（lkl_appid.id），私钥仅服务端持有 */
  selectedConfigId: number | null;
  appId: string;
  serialNo: string;  // 证书序列号
  sm4Key?: string;   // SM4密钥
  merchantNo: string;
  vposId?: string;
  /** @deprecated 私钥不再进入前端，保留字段兼容旧代码 */
  privateKey?: string;
}

// 初始占位（无硬编码商户信息）；启动后从服务端同步管理员默认项
const DEFAULT_CONFIG: EnvironmentConfig = {
  selectedConfigId: null,
  appId: '',
  serialNo: '',
  sm4Key: '',
  merchantNo: '',
  vposId: '',
  privateKey: '',
};

// 本地存储key
const STORAGE_KEY = 'lakala_dev_config';

type StoredEnvironmentConfig = Omit<EnvironmentConfig, 'privateKey'>;

function sanitizeConfigForStorage(config: EnvironmentConfig): StoredEnvironmentConfig {
  return {
    selectedConfigId: config.selectedConfigId,
    appId: config.appId,
    serialNo: config.serialNo,
    sm4Key: config.sm4Key,
    merchantNo: config.merchantNo,
    vposId: config.vposId,
  };
}

// Context类型
interface ConfigContextType {
  config: EnvironmentConfig;
  setConfig: (config: EnvironmentConfig) => void;
  resetConfig: () => void;
}

const ConfigContext = createContext<ConfigContextType | undefined>(undefined);

export function ConfigProvider({ children }: { children: React.ReactNode }) {
  const [config, setConfigState] = useState<EnvironmentConfig>(DEFAULT_CONFIG);
  const [mounted, setMounted] = useState(false);
  
  // 使用 ref 存储待处理的配置更新
  const pendingConfigRef = useRef<EnvironmentConfig | null>(null);
  const serverBootstrapDone = useRef(false);

  // 从localStorage加载配置
  useEffect(() => {
    setMounted(true);
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        setConfigState({
          ...DEFAULT_CONFIG,
          ...parsed,
          selectedConfigId:
            typeof parsed.selectedConfigId === 'number' ? parsed.selectedConfigId : null,
          privateKey: '',
        });
      }
    } catch (e) {
      console.error('Failed to load config:', e);
    }
  }, []);

  // 处理挂载后的待处理配置
  useEffect(() => {
    if (mounted && pendingConfigRef.current) {
      setConfigState(pendingConfigRef.current);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitizeConfigForStorage(pendingConfigRef.current)));
      } catch (e) {
        console.error('Failed to save pending config:', e);
      }
      pendingConfigRef.current = null;
    }
  }, [mounted]);

  // 启动后拉取已启用列表，对新用户或失效选中项应用管理员「默认」配置
  useEffect(() => {
    if (!mounted || serverBootstrapDone.current) return;
    serverBootstrapDone.current = true;

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(apiPath('/api/appid-config'), { credentials: 'include' });
        const data = await res.json().catch(() => ({}));
        if (cancelled || !res.ok || !data?.success) return;

        const list = (data.data || []) as PublicDebugConfig[];
        if (list.length === 0) return;

        setConfigState((current) => {
          const active = pickActiveDebugConfig(list, current);
          if (!active || !debugConfigNeedsSync(current, active)) return current;
          const next = environmentConfigFromPublic(active);
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitizeConfigForStorage(next)));
          } catch (e) {
            console.error('Failed to save bootstrapped config:', e);
          }
          return next;
        });
      } catch (e) {
        console.error('Failed to bootstrap debug config:', e);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [mounted]);

  // 保存配置到localStorage
  const setConfig = useCallback((newConfig: EnvironmentConfig) => {
    if (!mounted) {
      // 如果还没挂载，保存到 ref 中等待挂载后处理
      pendingConfigRef.current = newConfig;
      return;
    }
    
    setConfigState(newConfig);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitizeConfigForStorage(newConfig)));
    } catch (e) {
      console.error('Failed to save config:', e);
    }
  }, [mounted]);

  // 重置配置
  const resetConfig = useCallback(() => {
    setConfigState(DEFAULT_CONFIG);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      console.error('Failed to reset config:', e);
    }
  }, []);

  return (
    <ConfigContext.Provider value={{ config, setConfig, resetConfig }}>
      {children}
    </ConfigContext.Provider>
  );
}

export function useConfig() {
  const context = useContext(ConfigContext);
  if (!context) {
    throw new Error('useConfig must be used within a ConfigProvider');
  }
  return context;
}

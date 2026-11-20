'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AI_AGENT_PROVIDER_META,
  AI_AGENT_PROVIDER_SCHEMAS,
  validateAgentConfig,
  type AiAgentProvider,
  type AiAgentConfigField,
} from '@/lib/ai-agent-providers';
import { AI_AGENT_ASSIGNABLE_ROLES } from '@/lib/ai-agent-access';
import {
  getAgentTagColorClass,
  type AgentTagColorId,
} from '@/lib/agent-tag-colors';
import {
  AgentTagColorPicker,
  normalizeAgentTagColorId,
} from '@/components/settings/agent-tag-color-picker';
import { AgentAvatar } from '@/components/chat/agent-avatar';
import { ROLE_LABELS, type UserRole } from '@/types/auth';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import {
  Bot,
  BookOpen,
  Check,
  Cpu,
  Eye,
  EyeOff,
  ImagePlus,
  KeyRound,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  getDefaultModelProviderId,
  parseAllowedModelProviderIds,
  serializeModelProviderIds,
} from '@/lib/ai-model-provider-ids';
import { isMaskedSecretPlaceholder } from '@/lib/secret-mask';
import { apiPath } from '@/lib/app-base-path';

export type AIChannelConfig = {
  id: number;
  channel_code: string;
  channel_name: string;
  tag_color?: string;
  avatar_url?: string;
  channel_type: string;
  provider: AiAgentProvider;
  allowed_roles: UserRole[] | null;
  is_enabled: boolean;
  is_default: boolean;
  priority: number;
  config_values: Record<string, string | number | boolean>;
  remark: string;
};

function defaultAllowedRoles(): UserRole[] {
  return [...AI_AGENT_ASSIGNABLE_ROLES];
}

function rolesFromChannel(ch: AIChannelConfig): UserRole[] {
  if (ch.allowed_roles && ch.allowed_roles.length > 0) {
    return ch.allowed_roles;
  }
  return defaultAllowedRoles();
}

type ProviderSchemas = Record<AiAgentProvider, { fields: AiAgentConfigField[] }>;

const PROVIDERS: AiAgentProvider[] = ['coze', 'lakala', 'openai_rag', 'ox_open'];

type FormMode = 'create' | 'edit';

type ModelOption = {
  id: string;
  name: string;
  chat_model: string;
  enabled: boolean;
  has_api_key: boolean;
};

type AiAgentConfigPanelProps = {
  channelType: 'home_ai' | 'doc_ai';
  title: string;
  description: string;
  icon?: React.ReactNode;
  /** 限制可管理的提供方；默认全部。运营台 openai_rag；开发者渠道 coze/lakala/ox_open */
  allowedProviders?: AiAgentProvider[];
  /** 新建按钮文案 */
  createLabel?: string;
  /** OxAgent 卡片快捷入口：跳转知识与检索 */
  onManageOxKnowledge?: () => void;
  /** OxAgent：跳转模型配置 */
  onManageModels?: () => void;
  /** OxAgent：跳转 Skill 运营 */
  onManageSkills?: () => void;
};

function emptyConfigForProvider(provider: AiAgentProvider): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of AI_AGENT_PROVIDER_SCHEMAS[provider].fields) {
    out[f.key] = f.type === 'select' && f.options?.[0] ? f.options[0].value : '';
  }
  return out;
}

function configFromChannel(ch: AIChannelConfig): Record<string, string> {
  const base = emptyConfigForProvider(ch.provider);
  for (const f of AI_AGENT_PROVIDER_SCHEMAS[ch.provider].fields) {
    const v = ch.config_values[f.key];
    if (v !== undefined && v !== null) {
      base[f.key] = String(v);
    }
  }
  return base;
}

export function AiAgentConfigPanel({
  channelType,
  title,
  description,
  icon,
  allowedProviders,
  createLabel = '新建 Agent',
  onManageOxKnowledge,
  onManageModels,
  onManageSkills,
}: AiAgentConfigPanelProps) {
  const providerChoices =
    allowedProviders && allowedProviders.length > 0
      ? PROVIDERS.filter((p) => allowedProviders.includes(p))
      : PROVIDERS;
  const defaultProvider = providerChoices[0] ?? 'coze';
  const oxOnly = Boolean(
    allowedProviders?.length === 1 && allowedProviders[0] === 'openai_rag'
  );

  const [channels, setChannels] = useState<AIChannelConfig[]>([]);
  const [schemas, setSchemas] = useState<ProviderSchemas | null>(null);
  const [modelOptions, setModelOptions] = useState<ModelOption[]>([]);
  const [showPassword, setShowPassword] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState<string | null>(null);
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<FormMode>('create');
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [formProvider, setFormProvider] = useState<AiAgentProvider>(defaultProvider);
  const [formName, setFormName] = useState('');
  const [formRemark, setFormRemark] = useState('');
  const [formValues, setFormValues] = useState<Record<string, string>>(() =>
    emptyConfigForProvider(defaultProvider)
  );
  const [formAllowedRoles, setFormAllowedRoles] = useState<UserRole[]>(defaultAllowedRoles);
  const [formTagColor, setFormTagColor] = useState<AgentTagColorId>(normalizeAgentTagColorId('sky'));
  const [formAvatarUrl, setFormAvatarUrl] = useState('');
  /** 新建时先选图，创建成功后再上传 */
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [formError, setFormError] = useState<string | null>(null);


  const loadModels = useCallback(async () => {
    try {
      const res = await fetch(apiPath('/api/ai-models'));
      const data = await res.json();
      if (data.success && Array.isArray(data.data)) {
        setModelOptions(
          data.data.map(
            (m: {
              id: string;
              name: string;
              chat_model: string;
              enabled: boolean;
              has_api_key?: boolean;
            }) => ({
              id: m.id,
              name: m.name,
              chat_model: m.chat_model,
              enabled: m.enabled !== false,
              has_api_key: Boolean(m.has_api_key),
            })
          )
        );
      }
    } catch {
      /* 模型列表失败不阻断 Agent 列表 */
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(apiPath(`/api/ai-channel?channel_type=${channelType}`));
      const data = await res.json();
      if (data.success) {
        setChannels((data.data || []) as AIChannelConfig[]);
        setSchemas(data.providerSchemas || null);
      }
      await loadModels();
    } catch {
      setMessage({ type: 'error', text: '加载配置失败' });
    } finally {
      setLoading(false);
    }
  }, [channelType, loadModels]);

  useEffect(() => {
    load();
  }, [load]);

  const preferredModelId =
    modelOptions.find((m) => m.enabled && m.has_api_key)?.id ||
    modelOptions.find((m) => m.enabled)?.id ||
    '';

  const selectedModelIds = parseAllowedModelProviderIds(formValues);
  const defaultModelId = getDefaultModelProviderId(formValues);
  const enabledModelOptions = modelOptions.filter((m) => m.enabled);

  const applyOxModelSelection = (ids: string[], defaultId?: string) => {
    const unique = [...new Set(ids.filter(Boolean))];
    const nextDefault =
      defaultId && unique.includes(defaultId)
        ? defaultId
        : unique[0] || '';
    setFormValues((prev) => ({
      ...prev,
      model_provider_ids: serializeModelProviderIds(unique),
      default_model_provider_id: nextDefault,
      model_provider_id: nextDefault,
    }));
  };

  const scoped = channels.filter((c) => {
    if (c.channel_type !== channelType) return false;
    if (allowedProviders && allowedProviders.length > 0) {
      return allowedProviders.includes(c.provider);
    }
    return true;
  });

  const openCreateForm = () => {
    setFormMode('create');
    setEditingCode(null);
    setFormProvider(defaultProvider);
    setFormName('');
    setFormRemark('');
    const next = emptyConfigForProvider(defaultProvider);
    if (defaultProvider === 'openai_rag' && preferredModelId) {
      next.model_provider_ids = preferredModelId;
      next.default_model_provider_id = preferredModelId;
      next.model_provider_id = preferredModelId;
    }
    setFormValues(next);
    setFormAllowedRoles(defaultAllowedRoles());
    setFormTagColor(normalizeAgentTagColorId('sky'));
    setFormAvatarUrl('');
    setPendingAvatarFile(null);
    setFormError(null);
    void loadModels();
    setFormOpen(true);
  };

  const openEditForm = (channel: AIChannelConfig) => {
    setFormMode('edit');
    setEditingCode(channel.channel_code);
    setFormProvider(channel.provider);
    setFormName(channel.channel_name);
    setFormRemark(channel.remark || '');
    const values = configFromChannel(channel);
    if (channel.provider === 'openai_rag') {
      let ids = parseAllowedModelProviderIds(channel.config_values);
      let def = getDefaultModelProviderId(channel.config_values);
      if (!ids.length && preferredModelId) {
        ids = [preferredModelId];
        def = preferredModelId;
      }
      values.model_provider_ids = serializeModelProviderIds(ids);
      values.default_model_provider_id = def;
      values.model_provider_id = def;
    }
    setFormValues(values);
    setFormAllowedRoles(rolesFromChannel(channel));
    setFormTagColor(normalizeAgentTagColorId(channel.tag_color));
    setFormAvatarUrl(channel.avatar_url || '');
    setPendingAvatarFile(null);
    setFormError(null);
    void loadModels();
    setFormOpen(true);
  };

  const uploadAvatarForChannel = async (channelCode: string, file: File) => {
    const body = new FormData();
    body.append('file', file);
    body.append('channel_code', channelCode);
    const res = await fetch(apiPath('/api/ai-channel/avatar'), {
      method: 'POST',
      body,
      credentials: 'include',
    });
    const data = await res.json();
    if (!data.success) {
      throw new Error(data.error || data.message || '头像上传失败');
    }
    return String(data.data?.avatar_url || '');
  };

  const onAvatarFileSelected = async (file: File | null) => {
    if (!file) return;
    if (formMode === 'edit' && editingCode) {
      setAvatarUploading(true);
      setFormError(null);
      try {
        const url = await uploadAvatarForChannel(editingCode, file);
        setFormAvatarUrl(url);
        setPendingAvatarFile(null);
        await load();
      } catch (e) {
        setFormError(e instanceof Error ? e.message : '头像上传失败');
      } finally {
        setAvatarUploading(false);
      }
      return;
    }
    setPendingAvatarFile(file);
    setFormAvatarUrl(URL.createObjectURL(file));
  };

  const clearAvatar = async () => {
    if (formMode === 'edit' && editingCode) {
      setAvatarUploading(true);
      setFormError(null);
      try {
        const res = await fetch(apiPath('/api/ai-channel'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            op: 'update_meta',
            channel_code: editingCode,
            avatar_url: '',
          }),
        });
        const data = await res.json();
        if (!data.success) {
          setFormError(data.message || '清除头像失败');
          return;
        }
        setFormAvatarUrl('');
        setPendingAvatarFile(null);
        await load();
      } catch {
        setFormError('清除头像失败');
      } finally {
        setAvatarUploading(false);
      }
      return;
    }
    setFormAvatarUrl('');
    setPendingAvatarFile(null);
  };

  const toggleFormRole = (role: UserRole, checked: boolean) => {
    setFormAllowedRoles((prev) => {
      if (checked) {
        return prev.includes(role) ? prev : [...prev, role];
      }
      return prev.filter((r) => r !== role);
    });
  };

  const onFormProviderChange = (provider: AiAgentProvider) => {
    if (formMode === 'edit') return;
    setFormProvider(provider);
    const next = emptyConfigForProvider(provider);
    if (provider === 'openai_rag' && preferredModelId) {
      next.model_provider_ids = preferredModelId;
      next.default_model_provider_id = preferredModelId;
      next.model_provider_id = preferredModelId;
    }
    setFormValues(next);
  };

  const submitForm = async () => {
    const name = formName.trim();
    if (!name) {
      setFormError('请填写 Agent 名称');
      return;
    }

    if (formAllowedRoles.length === 0) {
      setFormError('请至少选择一个可用角色');
      return;
    }

    let configToSave = { ...formValues };
    if (formProvider === 'openai_rag') {
      const ids = parseAllowedModelProviderIds(configToSave);
      if (!ids.length) {
        setFormError('请至少选择一个可用模型');
        return;
      }
      let def = getDefaultModelProviderId(configToSave);
      if (!def || !ids.includes(def)) def = ids[0];
      configToSave = {
        ...configToSave,
        model_provider_ids: serializeModelProviderIds(ids),
        default_model_provider_id: def,
        model_provider_id: def,
      };
    }

    const err = validateAgentConfig(formProvider, configToSave);
    if (err) {
      setFormError(err);
      return;
    }

    setFormSubmitting(true);
    setFormError(null);
    try {
      if (formMode === 'create') {
        const res = await fetch(apiPath('/api/ai-channel'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            op: 'create',
            provider: formProvider,
            channel_type: channelType,
            channel_name: name,
            remark: formRemark.trim(),
            config_values: configToSave,
            allowed_roles: formAllowedRoles,
            tag_color: formTagColor,
          }),
        });
        const data = await res.json();
        if (!data.success) {
          setFormError(data.message || '创建失败');
          return;
        }
        const createdCode =
          typeof data.data?.channel_code === 'string' ? data.data.channel_code : '';
        if (createdCode && pendingAvatarFile) {
          try {
            await uploadAvatarForChannel(createdCode, pendingAvatarFile);
          } catch (e) {
            setMessage({
              type: 'error',
              text: `Agent 已创建，但头像上传失败：${e instanceof Error ? e.message : '未知错误'}`,
            });
            setFormOpen(false);
            await load();
            return;
          }
        }
        setMessage({ type: 'success', text: 'Agent 已创建' });
      } else if (editingCode) {
        await fetch(apiPath('/api/ai-channel'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            op: 'update_meta',
            channel_code: editingCode,
            channel_name: name,
            remark: formRemark.trim(),
            allowed_roles: formAllowedRoles,
            tag_color: formTagColor,
          }),
        });
        const res = await fetch(apiPath('/api/ai-channel'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channel_code: editingCode,
            config_values: configToSave,
          }),
        });
        const data = await res.json();
        if (!data.success) {
          setFormError(data.message || '保存失败');
          return;
        }
        setMessage({ type: 'success', text: '已保存' });
      }
      setFormOpen(false);
      await load();
    } catch {
      setFormError(formMode === 'create' ? '创建失败' : '保存失败');
    } finally {
      setFormSubmitting(false);
    }
  };

  const deleteAgent = async (channelCode: string) => {
    if (!confirm('确定删除该 Agent？')) return;
    setMessage(null);
    try {
      const res = await fetch(apiPath('/api/ai-channel'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'delete', channel_code: channelCode }),
      });
      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: '已删除' });
        if (editingCode === channelCode) setFormOpen(false);
        await load();
      } else {
        setMessage({ type: 'error', text: data.message || '删除失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '删除失败' });
    }
  };

  const toggleEnabled = async (channelCode: string, enabled: boolean) => {
    setMessage(null);
    await fetch(apiPath('/api/ai-channel'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel_code: channelCode, is_enabled: enabled }),
    });
    await load();
    setMessage({ type: 'success', text: enabled ? '已启用' : '已禁用' });
  };

  const setDefault = async (channelCode: string) => {
    setMessage(null);
    await fetch(apiPath('/api/ai-channel'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel_code: channelCode, is_default: true, is_enabled: true }),
    });
    await load();
    setMessage({ type: 'success', text: '已设为默认 Agent' });
  };

  const testConnection = async (channel: AIChannelConfig) => {
    const err = validateAgentConfig(channel.provider, channel.config_values);
    if (err) {
      setMessage({ type: 'error', text: `无法测试：${err}` });
      return;
    }

    setTesting(channel.channel_code);
    setMessage(null);
    try {
      const res = await fetch(apiPath('/api/ai-channel'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel_code: channel.channel_code,
          config_values: channel.config_values,
        }),
      });
      const data = await res.json();
      setMessage({
        type: data.success ? 'success' : 'error',
        text: data.message || (data.success ? '连接测试成功' : '连接测试失败'),
      });
    } catch {
      setMessage({ type: 'error', text: '连接测试失败' });
    } finally {
      setTesting(null);
    }
  };

  const revealSecret = async (channelCode: string, field: string) => {
    if (!confirm('将记录审计日志。确定查看该密钥明文？')) return;
    setMessage(null);
    try {
      const res = await fetch(apiPath('/api/ai-channel/reveal-secret'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel_code: channelCode, field }),
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.message || '查看失败' });
        return;
      }
      const value = String(data.data?.value || '');
      if (formOpen && editingCode === channelCode) {
        setFormValues((prev) => ({ ...prev, [field]: value }));
        setShowPassword((p) => ({ ...p, [`${channelCode}_${field}`]: true }));
      }
      setMessage({
        type: 'success',
        text: `已加载 ${field}（请尽快保存或关闭，避免长时间展示）`,
      });
    } catch {
      setMessage({ type: 'error', text: '查看密钥失败' });
    }
  };

  const renderConfigFields = (
    provider: AiAgentProvider,
    fieldKeyPrefix: string,
    values: Record<string, string | number | boolean>,
    onChange: (key: string, value: string) => void,
    options?: { channelCode?: string; allowReveal?: boolean }
  ) => {
    const schema = schemas?.[provider] ?? AI_AGENT_PROVIDER_SCHEMAS[provider];
    return schema.fields.map((field) => {
      const selectOptions = field.options || [];
      return (
      <div key={field.key} className="space-y-1.5">
        <label className="text-sm font-medium">
          {field.label}
          {field.required && <span className="text-red-500 ml-1">*</span>}
        </label>
        {field.type === 'textarea' ? (
          <textarea
            value={String(values[field.key] ?? '')}
            onChange={(e) => onChange(field.key, e.target.value)}
            placeholder={field.placeholder}
            rows={field.rows ?? 3}
            className="flex min-h-[72px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            autoComplete="off"
          />
        ) : field.type === 'select' ? (
          <select
            value={String(values[field.key] ?? selectOptions[0]?.value ?? '')}
            onChange={(e) => onChange(field.key, e.target.value)}
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {selectOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        ) : (
        <div className="relative flex gap-1">
          <div className="relative flex-1">
            <Input
              type={
                field.type === 'password' && !showPassword[`${fieldKeyPrefix}_${field.key}`]
                  ? 'password'
                  : field.type === 'number'
                    ? 'number'
                    : 'text'
              }
              value={String(values[field.key] ?? '')}
              onChange={(e) => onChange(field.key, e.target.value)}
              placeholder={
                field.type === 'password' && formMode === 'edit'
                  ? '留空或保持脱敏则不修改'
                  : field.placeholder
              }
              className={field.type === 'password' ? 'pr-10' : ''}
              autoComplete="off"
            />
            {field.type === 'password' && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="absolute right-1 top-1 h-7 w-7 p-0"
                onClick={() =>
                  setShowPassword((p) => ({
                    ...p,
                    [`${fieldKeyPrefix}_${field.key}`]: !p[`${fieldKeyPrefix}_${field.key}`],
                  }))
                }
              >
                {showPassword[`${fieldKeyPrefix}_${field.key}`] ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </Button>
            )}
          </div>
          {field.type === 'password' &&
          options?.allowReveal &&
          options.channelCode &&
          isMaskedSecretPlaceholder(values[field.key]) ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 shrink-0"
              title="查看明文（审计）"
              onClick={() => void revealSecret(options.channelCode!, field.key)}
            >
              <KeyRound className="h-4 w-4" />
            </Button>
          ) : null}
        </div>
        )}
        {field.description && (
          <p className="text-xs text-muted-foreground">{field.description}</p>
        )}
      </div>
      );
    });
  };

  const renderAgentRow = (channel: AIChannelConfig) => {
    const providerMeta = AI_AGENT_PROVIDER_META[channel.provider];
    return (
      <div
        key={channel.channel_code}
        className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <AgentAvatar
            avatarUrl={channel.avatar_url}
            size="md"
            alt={channel.channel_name}
            className="mt-0.5"
          />
          <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">{channel.channel_name}</span>
            <Badge
              variant="outline"
              className={cn(
                'font-normal text-[10px]',
                getAgentTagColorClass(channel.channel_code, channel.tag_color)
              )}
            >
              列表标签
            </Badge>
            <Badge variant="outline" className="font-normal">
              {providerMeta?.label || channel.provider}
            </Badge>
            {channel.is_default && (
              <Badge className="bg-green-500">
                <Check className="h-3 w-3 mr-1" />
                默认
              </Badge>
            )}
            {channel.is_enabled ? (
              <Badge variant="secondary">已启用</Badge>
            ) : (
              <Badge variant="outline">未启用</Badge>
            )}
          </div>
          {channel.remark ? (
            <p className="text-sm text-muted-foreground line-clamp-2">{channel.remark}</p>
          ) : null}
          <div className="flex flex-wrap gap-1 pt-0.5">
            {rolesFromChannel(channel).map((role) => (
              <Badge key={role} variant="outline" className="text-[10px] font-normal">
                {ROLE_LABELS[role]}
              </Badge>
            ))}
          </div>
          <p className="text-[10px] text-muted-foreground font-mono">{channel.channel_code}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          {channel.provider === 'openai_rag' &&
          onManageModels ? (
            <Button size="sm" variant="secondary" onClick={onManageModels}>
              <Cpu className="h-4 w-4 mr-1" />
              会话模型
            </Button>
          ) : null}
          {channel.provider === 'openai_rag' &&
          onManageOxKnowledge ? (
            <Button size="sm" variant="secondary" onClick={onManageOxKnowledge}>
              <BookOpen className="h-4 w-4 mr-1" />
              知识与检索
            </Button>
          ) : null}
          {channel.provider === 'openai_rag' &&
          onManageSkills ? (
            <Button size="sm" variant="secondary" onClick={onManageSkills}>
              <Sparkles className="h-4 w-4 mr-1" />
              Skill
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => openEditForm(channel)}>
            <Pencil className="h-4 w-4 mr-1" />
            编辑
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={testing === channel.channel_code}
            onClick={() => testConnection(channel)}
          >
            <RefreshCw className={cn('h-4 w-4 mr-1', testing === channel.channel_code && 'animate-spin')} />
            测试
          </Button>
          {!channel.is_default && channel.is_enabled && (
            <Button size="sm" variant="outline" onClick={() => setDefault(channel.channel_code)}>
              设为默认
            </Button>
          )}
          <Button
            size="sm"
            variant={channel.is_enabled ? 'outline' : 'default'}
            onClick={() => toggleEnabled(channel.channel_code, !channel.is_enabled)}
          >
            {channel.is_enabled ? '禁用' : '启用'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={() => deleteAgent(channel.channel_code)}
          >
            <Trash2 className="h-4 w-4 mr-1" />
            删除
          </Button>
        </div>
      </div>
    );
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              {icon ?? <Bot className="h-5 w-5 text-primary shrink-0" />}
              <div>
                <CardTitle>{title}</CardTitle>
                {description ? (
                  <CardDescription className="mt-1">{description}</CardDescription>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {providerChoices.length > 0 ? (
                <Button size="sm" onClick={openCreateForm} disabled={loading}>
                  <Plus className="h-4 w-4 mr-1" />
                  {createLabel}
                </Button>
              ) : null}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {message && (
            <p
              className={
                message.type === 'success' ? 'text-sm text-green-600' : 'text-sm text-destructive'
              }
            >
              {message.text}
            </p>
          )}
          {loading ? (
            <p className="text-sm text-muted-foreground py-8 text-center">加载中…</p>
          ) : scoped.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center border border-dashed rounded-lg">
              {oxOnly
                ? `暂无 OxAgent，点击「${createLabel}」进行配置`
                : `暂无 Agent，点击「${createLabel}」进行配置`}
            </p>
          ) : (
            <div className="space-y-2">{scoped.map(renderAgentRow)}</div>
          )}
          <p className="text-xs text-muted-foreground">
            {oxOnly
              ? '此处仅管理 OxAgent 本体。外部调用请用「OneTap Ox（Open API）」渠道填 oxak_。'
              : '选扣子 / 拉卡拉 / OneTap Ox（Open API）。Ox 本体在 OneTap 运营。请保留一个默认且已启用的 Agent。'}
          </p>
        </CardContent>
      </Card>

      <Dialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setFormError(null);
        }}
      >
        <DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {formMode === 'create'
                ? oxOnly
                  ? '新建 OxAgent'
                  : '新建 Agent'
                : oxOnly
                  ? '编辑 OxAgent'
                  : '编辑 Agent'}
            </DialogTitle>
            <DialogDescription>
              {formMode === 'create'
                ? oxOnly
                  ? '配置 OxAgent 名称、模型白名单与人设策略'
                  : '选择提供方并填写连接参数（OneTap Ox 填 oxak_ Key）'
                : oxOnly
                  ? '修改名称、备注、模型白名单与人设（类型固定为 OxAgent）'
                  : '修改名称、备注与连接参数（提供方不可更改）'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1">
            <div className="space-y-2">
              <Label>提供方</Label>
              {formMode === 'create' && providerChoices.length > 1 ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {providerChoices.map((p) => {
                    const meta = AI_AGENT_PROVIDER_META[p];
                    const selected = formProvider === p;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => onFormProviderChange(p)}
                        className={cn(
                          'rounded-lg border p-3 text-left transition-colors',
                          selected
                            ? 'border-primary bg-primary/5 ring-1 ring-primary'
                            : 'border-border hover:bg-muted/50'
                        )}
                      >
                        <div className="flex items-center gap-2 font-medium text-sm">
                          {p === 'coze' ? (
                            <Zap className="h-4 w-4 text-primary" />
                          ) : p === 'openai_rag' ? (
                            <BookOpen className="h-4 w-4 text-primary" />
                          ) : p === 'ox_open' ? (
                            <KeyRound className="h-4 w-4 text-primary" />
                          ) : (
                            <MessageSquare className="h-4 w-4 text-primary" />
                          )}
                          {meta.label}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-sm">
                  {formProvider === 'coze' ? (
                    <Zap className="h-4 w-4 text-primary" />
                  ) : formProvider === 'openai_rag' ? (
                    <BookOpen className="h-4 w-4 text-primary" />
                  ) : formProvider === 'ox_open' ? (
                    <KeyRound className="h-4 w-4 text-primary" />
                  ) : (
                    <MessageSquare className="h-4 w-4 text-primary" />
                  )}
                  {AI_AGENT_PROVIDER_META[formProvider].label}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label>
                名称 <span className="text-red-500">*</span>
              </Label>
              <Input
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="例如：生产环境客服 Bot"
              />
            </div>

            <div className="space-y-2">
              <Label>头像</Label>
              <p className="text-xs text-muted-foreground">
                未设置时使用默认机器人图标。支持 PNG / JPG / WebP / SVG，不超过 512KB。
              </p>
              <div className="flex items-center gap-3">
                <AgentAvatar
                  avatarUrl={formAvatarUrl || undefined}
                  size="lg"
                  alt={formName || 'Agent'}
                />
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      e.target.value = '';
                      void onAvatarFileSelected(f);
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={formSubmitting || avatarUploading}
                    onClick={() => avatarInputRef.current?.click()}
                  >
                    <ImagePlus className="h-4 w-4 mr-1" />
                    {avatarUploading ? '上传中…' : formAvatarUrl ? '更换' : '上传'}
                  </Button>
                  {formAvatarUrl ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={formSubmitting || avatarUploading}
                      onClick={() => void clearAvatar()}
                    >
                      恢复默认
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>备注</Label>
              <Input
                value={formRemark}
                onChange={(e) => setFormRemark(e.target.value)}
                placeholder="可选"
              />
            </div>

            <AgentTagColorPicker
              value={formTagColor}
              onChange={setFormTagColor}
              disabled={formSubmitting}
            />

            <div className="space-y-2">
              <Label>可用角色</Label>
              <p className="text-xs text-muted-foreground">
                仅 admin 可配置；未勾选的角色无法在下拉列表中选择该 Agent
              </p>
              <div className="grid grid-cols-2 gap-2 rounded-md border bg-muted/20 p-3">
                {AI_AGENT_ASSIGNABLE_ROLES.map((role) => (
                  <label
                    key={role}
                    className="flex items-center gap-2 text-sm cursor-pointer"
                  >
                    <Checkbox
                      checked={formAllowedRoles.includes(role)}
                      onCheckedChange={(checked) =>
                        toggleFormRole(role, checked === true)
                      }
                    />
                    {ROLE_LABELS[role]}
                  </label>
                ))}
              </div>
            </div>

            {formProvider === 'openai_rag' && (
              <div className="rounded-md border border-dashed border-primary/30 bg-primary/5 px-3 py-2 text-xs text-muted-foreground space-y-1">
                <p className="font-medium text-foreground">OxAgent</p>
                <p>
                  绑定会话模型白名单；知识库、Skill、检索策略请到运营侧「知识与检索 /
                  Skill」维护。
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {onManageModels ? (
                    <button
                      type="button"
                      className="text-primary underline-offset-2 hover:underline"
                      onClick={onManageModels}
                    >
                      会话模型
                    </button>
                  ) : null}
                  {onManageOxKnowledge ? (
                    <button
                      type="button"
                      className="text-primary underline-offset-2 hover:underline"
                      onClick={onManageOxKnowledge}
                    >
                      知识与检索
                    </button>
                  ) : null}
                  {onManageSkills ? (
                    <button
                      type="button"
                      className="text-primary underline-offset-2 hover:underline"
                      onClick={onManageSkills}
                    >
                      Skill
                    </button>
                  ) : null}
                </div>
              </div>
            )}

            {formProvider === 'openai_rag' && (
              <div className="space-y-3 rounded-md border bg-muted/20 p-3">
                <div className="space-y-1">
                  <Label>可用会话模型（白名单）</Label>
                  <p className="text-xs text-muted-foreground">
                    可多选。会话页仅能在白名单内切换；改写/重排等固定步骤始终使用默认模型。
                    {onManageModels ? (
                      <>
                        {' '}
                        <button
                          type="button"
                          className="text-primary underline-offset-2 hover:underline"
                          onClick={onManageModels}
                        >
                          去配置会话模型
                        </button>
                      </>
                    ) : null}
                  </p>
                </div>
                {enabledModelOptions.length === 0 ? (
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    尚未配置会话模型，请先到「会话模型」页添加。
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {enabledModelOptions.map((m) => {
                      const checked = selectedModelIds.includes(m.id);
                      return (
                        <label
                          key={m.id}
                          className="flex items-start gap-2 rounded-md border bg-background/60 px-2.5 py-2 text-sm cursor-pointer"
                        >
                          <Checkbox
                            className="mt-0.5"
                            checked={checked}
                            disabled={formSubmitting}
                            onCheckedChange={(v) => {
                              const on = v === true;
                              const next = on
                                ? Array.from(new Set([...selectedModelIds, m.id]))
                                : selectedModelIds.filter((id) => id !== m.id);
                              applyOxModelSelection(next, defaultModelId);
                            }}
                          />
                          <span className="min-w-0">
                            <span className="block font-medium leading-tight">{m.name}</span>
                            <span className="block text-xs text-muted-foreground truncate">
                              {m.chat_model}
                              {m.has_api_key ? '' : ' · 未配 Key'}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="ox-default-model">默认会话模型</Label>
                  <Select
                    value={defaultModelId || undefined}
                    onValueChange={(id) => applyOxModelSelection(selectedModelIds, id)}
                    disabled={formSubmitting || selectedModelIds.length === 0}
                  >
                    <SelectTrigger id="ox-default-model">
                      <SelectValue placeholder="从白名单中选一个默认" />
                    </SelectTrigger>
                    <SelectContent>
                      {selectedModelIds.map((id) => {
                        const m = modelOptions.find((x) => x.id === id);
                        if (!m) return null;
                        return (
                          <SelectItem key={id} value={id}>
                            {m.name}（{m.chat_model}）
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    未切换会话模型时使用；并作为改写/重排的固定模型。
                  </p>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label>
                {formProvider === 'openai_rag'
                  ? '人设与策略（可选）'
                  : formProvider === 'ox_open'
                    ? 'Open API 凭证'
                    : '连接参数'}
              </Label>
              {formProvider === 'openai_rag' ? (
                <p className="text-xs text-muted-foreground">
                  不影响知识库原文与字段；可留空，需要时再调语气。
                </p>
              ) : formProvider === 'ox_open' ? (
                <p className="text-xs text-muted-foreground">
                  在 OneTap 创建应用并开通 OxAgent 后，将 oxak_ Key 填到此处；对话走
                  /api/v1/agents/chat。
                </p>
              ) : null}
              <div className="grid grid-cols-1 gap-4 rounded-md border bg-muted/20 p-3">
                {renderConfigFields(
                  formProvider,
                  editingCode || 'form',
                  formValues,
                  (key, value) =>
                    setFormValues((prev) => ({ ...prev, [key]: value })),
                  {
                    channelCode: editingCode || undefined,
                    allowReveal: formMode === 'edit' && Boolean(editingCode),
                  }
                )}
              </div>
            </div>

            {formError && <p className="text-sm text-destructive">{formError}</p>}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button type="button" onClick={submitForm} disabled={formSubmitting}>
              {formSubmitting ? '保存中…' : formMode === 'create' ? '创建' : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function getProviderIcon(provider: AiAgentProvider) {
  if (provider === 'coze') return <Zap className="h-5 w-5" />;
  if (provider === 'openai_rag') return <BookOpen className="h-5 w-5" />;
  if (provider === 'ox_open') return <KeyRound className="h-5 w-5" />;
  return <MessageSquare className="h-5 w-5" />;
}

'use client';

import { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2 } from 'lucide-react';

interface VisitorRenameDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentUsername: string;
  onSave: (username: string) => Promise<{ success: boolean; message?: string }>;
}

export function VisitorRenameDialog({
  open,
  onOpenChange,
  currentUsername,
  onSave,
}: VisitorRenameDialogProps) {
  const [username, setUsername] = useState(currentUsername);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setUsername(currentUsername);
      setError(null);
    }
  }, [open, currentUsername]);

  const handleSave = async () => {
    const trimmed = username.trim();
    if (!trimmed) {
      setError('请输入访客名称');
      return;
    }
    if (trimmed === currentUsername) {
      onOpenChange(false);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const result = await onSave(trimmed);
      if (result.success) {
        onOpenChange(false);
      } else {
        setError(result.message || '保存失败');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>修改访客名称</DialogTitle>
          <DialogDescription asChild>
            <div className="text-sm text-muted-foreground space-y-2 pt-1">
              <p>你当前以<strong className="text-foreground font-medium">访客身份</strong>使用平台。</p>
              <p>
                临时身份保存在浏览器本地（含访客名称、AI 会话记录等）。清除浏览器缓存或 Cookie 后，这些临时数据将全部丢失，且无法恢复。
              </p>
              <p>如需长期保留数据与完整能力，请使用「平台登录」绑定正式账号。</p>
            </div>
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 py-2">
          <Label htmlFor="visitor-display-name">访客名称</Label>
          <Input
            id="visitor-display-name"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="请输入访客名称（1–50 个字符）"
            maxLength={50}
            disabled={saving}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSave();
              }
            }}
          />
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            取消
          </Button>
          <Button type="button" onClick={handleSave} disabled={saving}>
            {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

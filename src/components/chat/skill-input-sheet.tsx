'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  resolveUploadSlots,
  valuesFromUploadedFile,
} from '@/lib/skills/skill-input-request';
import type { SkillUploadSlot, SkillUserRequest } from '@/lib/skills/types';
import { cn } from '@/lib/utils';

export type SkillUserActionSubmit =
  | { kind: 'fill'; values: Record<string, string> }
  | { kind: 'choose'; choiceId: string }
  | { kind: 'upload'; values: Record<string, string> };

export type SkillConfirmPayload = {
  title: string;
  description?: string;
  facts: Array<[string, string]>;
  rawParams?: Record<string, unknown> | null;
};

async function uploadOneFile(file: File): Promise<{
  url: string;
  fileName: string;
  fileSize: number;
}> {
  const body = new FormData();
  body.append('file', file);
  const res = await fetch('/api/chat/skill-upload', {
    method: 'POST',
    body,
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    url?: string;
    fileName?: string;
    fileSize?: number;
    error?: string;
  } | null;
  if (!res.ok || !data?.ok || !data.url) {
    throw new Error(data?.error || '上传失败');
  }
  return {
    url: data.url,
    fileName: data.fileName || file.name,
    fileSize: data.fileSize ?? file.size,
  };
}

function slotGridClass(count: number): string {
  if (count <= 1) return 'grid-cols-1';
  if (count === 2) return 'grid-cols-1 sm:grid-cols-2';
  if (count === 3) return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';
  // 4+：手机 1，平板 2，宽屏最多 3，避免过挤
  return 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3';
}

/**
 * 任务可恢复交互浮层：独立于输入框容器。
 * fill / choose / upload（多槽位）/ confirm。
 */
export function SkillInputSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request?: SkillUserRequest | null;
  confirm?: SkillConfirmPayload | null;
  busy?: boolean;
  onSubmit?: (payload: SkillUserActionSubmit) => void;
  onConfirm?: () => void;
  onCancelConfirm?: () => void;
  className?: string;
}) {
  const {
    open,
    onOpenChange,
    request,
    confirm,
    busy,
    onSubmit,
    onConfirm,
    onCancelConfirm,
    className,
  } = props;
  const fields = request?.fields || [];
  const choices = request?.choices || [];
  const uploadSlots = useMemo(
    () => resolveUploadSlots(request),
    [request]
  );
  const [values, setValues] = useState<Record<string, string>>({});
  const [choiceId, setChoiceId] = useState('');
  const [slotFiles, setSlotFiles] = useState<Record<string, File | null>>({});
  const [activeSlotId, setActiveSlotId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fieldKey = fields.map((field) => field.key).join('\n');
  const choiceKey = choices.map((c) => c.id).join('\n');
  const slotKey = uploadSlots.map((slot) => slot.id).join('\n');

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const field of fields) next[field.key] = '';
    setValues(next);
  }, [fieldKey, fields]);

  useEffect(() => {
    setChoiceId(choices[0]?.id || '');
  }, [choiceKey, choices]);

  useEffect(() => {
    const next: Record<string, File | null> = {};
    for (const slot of uploadSlots) next[slot.id] = null;
    setSlotFiles(next);
    setActiveSlotId(null);
    setUploadError('');
    setUploading(false);
  }, [slotKey, request?.kind]);

  if (!open) return null;

  const isConfirm = Boolean(confirm);
  const isChoose = !isConfirm && request?.kind === 'choose';
  const isFill = !isConfirm && request?.kind === 'fill';
  const isUpload = !isConfirm && request?.kind === 'upload';

  if (isConfirm && !confirm) return null;
  if (isFill && fields.length === 0) return null;
  if (isChoose && choices.length === 0) return null;
  if (isUpload && uploadSlots.length === 0) return null;
  if (!isConfirm && !request) return null;

  const requiredSlots = uploadSlots.filter((slot) => slot.required !== false);
  const filled = isChoose
    ? Boolean(choiceId)
    : isFill
      ? fields.some((field) => values[field.key]?.trim())
      : isUpload
        ? requiredSlots.every((slot) => Boolean(slotFiles[slot.id]))
        : true;

  const title = isConfirm
    ? confirm!.title
    : request!.title ||
      (isChoose
        ? '请选择执行方案'
        : isUpload
          ? '请上传文件后继续'
          : '补齐参数后继续');
  const description = isConfirm
    ? confirm!.description ||
      '确认后会在本任务上继续执行，不会重新开始。'
    : request!.description ||
      (isChoose
        ? `${request!.toolLabel || '当前任务'} 有多种做法，选一个后会在本任务上继续。`
        : isUpload
          ? uploadSlots.length > 1
            ? `${request!.toolLabel || '当前步骤'} 需要 ${uploadSlots.length} 类附件，请按槽位上传。`
            : `${request!.toolLabel || '当前步骤'} 需要文件；上传后会在本任务上续跑。`
          : `${request!.toolLabel || '当前步骤'} 已暂停；填完在本任务上续跑，不会重新开始。`);

  const openSlotPicker = (slot: SkillUploadSlot) => {
    setActiveSlotId(slot.id);
    // 下一帧再点，保证 accept 已切到当前槽
    requestAnimationFrame(() => fileInputRef.current?.click());
  };

  const submitUpload = async () => {
    if (!onSubmit || !request) return;
    const pending = uploadSlots.filter((slot) => slotFiles[slot.id]);
    if (!pending.length) return;
    setUploading(true);
    setUploadError('');
    try {
      const merged: Record<string, string> = {};
      for (const slot of pending) {
        const file = slotFiles[slot.id];
        if (!file) continue;
        const uploaded = await uploadOneFile(file);
        Object.assign(
          merged,
          valuesFromUploadedFile({
            keys: slot.keys,
            url: uploaded.url,
            fileName: uploaded.fileName,
            fileSize: uploaded.fileSize,
          })
        );
      }
      onSubmit({ kind: 'upload', values: merged });
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : '上传失败');
    } finally {
      setUploading(false);
    }
  };

  const activeSlot = uploadSlots.find((slot) => slot.id === activeSlotId);

  return (
    <div
      className={cn(
        'animate-in fade-in-0 slide-in-from-bottom-2 zoom-in-95 rounded-xl border border-border bg-background px-3.5 py-3 shadow-lg ring-1 ring-black/5 duration-200 dark:ring-white/10',
        className
      )}
      role={isConfirm ? 'group' : 'form'}
      aria-label={
        isConfirm
          ? '确认执行'
          : isChoose
            ? '选择执行方案'
            : isUpload
              ? '上传文件'
              : '补齐参数'
      }
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-semibold leading-snug text-foreground">
            {title}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0 text-muted-foreground"
          onClick={() => onOpenChange(false)}
          aria-label="收起"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      {isConfirm ? (
        <div className="space-y-3">
          {confirm!.facts.length > 0 ? (
            <div className="space-y-1.5 rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5">
              {confirm!.facts.map(([label, value]) => (
                <div
                  key={label}
                  className="flex gap-3 text-xs leading-snug"
                >
                  <span className="w-14 shrink-0 text-muted-foreground">
                    {label}
                  </span>
                  <span className="min-w-0 break-words font-medium text-foreground">
                    {value}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
          {confirm!.rawParams &&
          Object.keys(confirm!.rawParams).length > 0 ? (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">
                查看原始参数
              </summary>
              <pre className="mt-1.5 max-h-28 overflow-auto rounded-md border border-border/60 bg-muted/40 p-2 font-mono text-[10px] leading-snug text-foreground/80">
                {JSON.stringify(confirm!.rawParams, null, 2)}
              </pre>
            </details>
          ) : null}
          <div className="flex justify-end gap-2 pt-0.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 text-xs"
              disabled={busy}
              onClick={() => {
                onCancelConfirm?.();
              }}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 text-xs"
              disabled={busy}
              onClick={() => onConfirm?.()}
            >
              确认执行
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!filled || busy || uploading || !onSubmit || !request) return;
            if (request.kind === 'choose') {
              onSubmit({ kind: 'choose', choiceId });
              return;
            }
            if (request.kind === 'upload') {
              void submitUpload();
              return;
            }
            onSubmit({ kind: 'fill', values });
          }}
        >
          {isChoose ? (
            <div className="space-y-2">
              {choices.map((choice) => {
                const selected = choiceId === choice.id;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    disabled={busy || uploading}
                    onClick={() => setChoiceId(choice.id)}
                    className={cn(
                      'flex w-full flex-col items-start gap-0.5 rounded-lg border px-3 py-2.5 text-left transition-colors',
                      selected
                        ? 'border-primary/50 bg-primary/5'
                        : 'border-border/70 bg-background/70 hover:bg-muted/60'
                    )}
                  >
                    <span className="text-sm font-medium leading-snug text-foreground">
                      {choice.label}
                    </span>
                    {choice.description ? (
                      <span className="text-xs leading-relaxed text-muted-foreground">
                        {choice.description}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : isUpload ? (
            <div className="space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                accept={
                  activeSlot?.accept || request?.accept || undefined
                }
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0] || null;
                  const slotId = activeSlotId;
                  if (slotId) {
                    setSlotFiles((prev) => ({ ...prev, [slotId]: file }));
                  }
                  setUploadError('');
                  event.target.value = '';
                }}
              />
              <div
                className={cn('grid gap-2', slotGridClass(uploadSlots.length))}
              >
                {uploadSlots.map((slot) => {
                  const file = slotFiles[slot.id];
                  return (
                    <div
                      key={slot.id}
                      className={cn(
                        'min-w-0 rounded-lg border border-dashed p-2.5 transition-colors',
                        file
                          ? 'border-primary/40 bg-primary/5'
                          : 'border-border/80 bg-muted/15'
                      )}
                    >
                      <div className="mb-1.5 flex items-start justify-between gap-1">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-foreground">
                            {slot.label}
                            {slot.required === false ? (
                              <span className="ml-1 font-normal text-muted-foreground">
                                可选
                              </span>
                            ) : null}
                          </p>
                          {slot.description ? (
                            <p className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                              {slot.description}
                            </p>
                          ) : null}
                        </div>
                        {file ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 shrink-0"
                            disabled={busy || uploading}
                            onClick={() =>
                              setSlotFiles((prev) => ({
                                ...prev,
                                [slot.id]: null,
                              }))
                            }
                            aria-label={`移除${slot.label}`}
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        disabled={busy || uploading}
                        onClick={() => openSlotPicker(slot)}
                        className="flex w-full items-center gap-2 rounded-md border border-border/60 bg-background/80 px-2 py-1.5 text-left hover:bg-muted/40"
                      >
                        <FileUp className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-foreground">
                            {file ? file.name : '选择文件'}
                          </span>
                          <span className="block text-[10px] text-muted-foreground">
                            {file
                              ? `${Math.max(1, Math.round(file.size / 1024))} KB`
                              : '点击上传'}
                          </span>
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
              {uploadError ? (
                <p className="text-xs text-destructive">{uploadError}</p>
              ) : null}
            </div>
          ) : (
            <div
              className={cn(
                'grid gap-3',
                fields.length === 1 ? 'grid-cols-1' : 'sm:grid-cols-2'
              )}
            >
              {fields.map((field) => (
                <div key={field.key} className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor={`skill-input-${field.key}`}
                    className="flex items-baseline gap-1.5 text-xs font-medium text-foreground"
                  >
                    <span>{field.label}</span>
                    <span className="font-mono text-[10px] font-normal tracking-tight text-muted-foreground/70">
                      {field.key}
                    </span>
                  </Label>
                  <Input
                    id={`skill-input-${field.key}`}
                    value={values[field.key] || ''}
                    autoComplete="off"
                    placeholder={field.description || `请输入${field.label}`}
                    className="h-9 text-sm"
                    onChange={(event) =>
                      setValues((prev) => ({
                        ...prev,
                        [field.key]: event.target.value,
                      }))
                    }
                  />
                </div>
              ))}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-0.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 text-xs"
              disabled={busy || uploading}
              onClick={() => onOpenChange(false)}
            >
              稍后
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-8 text-xs"
              disabled={busy || uploading || !filled}
            >
              {uploading ? '上传中…' : '继续'}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

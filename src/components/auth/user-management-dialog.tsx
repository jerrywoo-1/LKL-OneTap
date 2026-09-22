'use client';

import {
  Dialog,
  DialogContent,
} from '@/components/ui/dialog';
import { UserManagementPanel } from '@/components/auth/user-management-panel';

interface UserManagementDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** @deprecated 请使用系统设置中的用户管理；保留供兼容引用 */
export function UserManagementDialog({ open, onOpenChange }: UserManagementDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[800px] max-h-[85vh] overflow-y-auto">
        <UserManagementPanel active={open} />
      </DialogContent>
    </Dialog>
  );
}

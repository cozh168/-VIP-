import { ReactNode } from 'react';
import { useAuthStore } from '../../store/authStore';
import { PermissionKey, hasPermission } from '../../utils/permissions';

export default function PermissionGuard({ permission, children, fallback = null }: { permission: PermissionKey; children: ReactNode; fallback?: ReactNode }) {
  const currentUser = useAuthStore((state) => state.currentUser);
  return hasPermission(currentUser, permission) ? <>{children}</> : <>{fallback}</>;
}

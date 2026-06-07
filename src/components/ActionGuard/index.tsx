import { ReactNode } from 'react';
import { useAuthStore } from '../../store/authStore';
import { Role } from '../../types';
import { PermissionKey, hasPermission } from '../../utils/permissions';

interface ActionGuardProps {
  permission?: PermissionKey;
  roles?: Role[];
  fallback?: ReactNode;
  children: ReactNode;
}

export default function ActionGuard({ permission, roles, fallback = null, children }: ActionGuardProps) {
  const currentUser = useAuthStore((state) => state.currentUser);
  const allowedByPermission = permission ? hasPermission(currentUser, permission) : true;
  const allowedByRole = roles?.length ? Boolean(currentUser && roles.includes(currentUser.role)) : true;
  return allowedByPermission && allowedByRole ? <>{children}</> : <>{fallback}</>;
}

import { ReactNode } from 'react';
import { Typography } from 'antd';
import { useAuthStore } from '../../store/authStore';
import { canViewFinancialField, canViewPaymentLink, canViewStoredValueAndPoints, getFieldPermission, maskPhone } from '../../utils/fieldAccess';

type FieldGuardType = 'phone' | 'birthday' | 'vehiclePlate' | 'storedValue' | 'paymentLink' | 'ticNoteTranscript' | 'familyAnniversary' | 'finance' | 'sensitive';

interface FieldGuardProps {
  type: FieldGuardType;
  value?: string | number;
  fieldKey?: string;
  fallback?: ReactNode;
  children?: ReactNode;
}

function defaultMaskedValue(type: FieldGuardType, value?: string | number) {
  if (value === undefined || value === null) return '-';
  if (type === 'phone') return maskPhone(String(value));
  if (type === 'paymentLink') return '支付链接已脱敏';
  if (type === 'storedValue' || type === 'finance') return '***';
  return '已脱敏';
}

export default function FieldGuard({ type, value, fieldKey, fallback = <Typography.Text type="secondary">无权查看</Typography.Text>, children }: FieldGuardProps) {
  const currentUser = useAuthStore((state) => state.currentUser);
  if (!currentUser) return <>{fallback}</>;

  if (type === 'storedValue' && !canViewStoredValueAndPoints(currentUser)) return <>{fallback}</>;
  if (type === 'finance' && !canViewFinancialField(currentUser)) return <>{fallback}</>;
  if (type === 'paymentLink' && !canViewPaymentLink(currentUser)) return <Typography.Text type="secondary">{defaultMaskedValue(type, value)}</Typography.Text>;

  const policy = getFieldPermission(currentUser.role);
  const fieldAccess = fieldKey && policy ? String(policy[fieldKey as keyof typeof policy] || '') : '';
  if (fieldAccess.includes('不可') || fieldAccess === '隐藏') return <>{fallback}</>;
  if (fieldAccess.includes('脱敏') || fieldAccess === '部分') return <Typography.Text>{defaultMaskedValue(type, value)}</Typography.Text>;

  if (children) return <>{children}</>;
  return <>{value ?? '-'}</>;
}

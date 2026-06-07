import { MembershipStatus } from '../types';

export const allowedMembershipTransitions: Record<MembershipStatus, MembershipStatus[]> = {
  active: ['expiring', 'expired', 'pending_renewal', 'cancelled', 'frozen'],
  expiring: ['active', 'expired', 'pending_renewal', 'renewed', 'cancelled', 'frozen'],
  expired: ['pending_renewal', 'renewed', 'cancelled', 'frozen'],
  pending_renewal: ['renewed', 'active', 'expired', 'cancelled'],
  renewed: ['active', 'expiring', 'cancelled', 'frozen'],
  cancelled: [],
  frozen: ['active', 'cancelled']
};

export function canTransitionMembershipStatus(from: MembershipStatus, to: MembershipStatus) {
  if (from === to) return true;
  return allowedMembershipTransitions[from]?.includes(to) ?? false;
}

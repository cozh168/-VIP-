import { ApiMode } from '../types';

const rawMode = import.meta.env.VITE_APP_MODE;

export const APP_MODE: ApiMode = rawMode === 'production' ? 'production' : 'demo';

export function isDemoMode() {
  return APP_MODE === 'demo';
}

export function isProductionMode() {
  return APP_MODE === 'production';
}

export function getAppModeLabel() {
  return isProductionMode() ? '正式模式' : '演示模式';
}

export function canUseDemoOnlyAction() {
  return isDemoMode();
}

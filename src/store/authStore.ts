import { create } from 'zustand';
import { Role, Store, User } from '../types';
import { authService } from '../services/authService';
import { getStores } from '../services/storeService';

interface AuthState {
  currentUser: User | null;
  stores: Store[];
  currentStoreId?: string;
  initialized: boolean;
  init: () => Promise<void>;
  loginByRole: (role: Role, userId?: string, password?: string) => Promise<User>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<User>;
  logout: () => Promise<void>;
  switchUser: (user: User) => Promise<void>;
  setCurrentStoreId: (storeId?: string) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  currentUser: null,
  stores: [],
  currentStoreId: undefined,
  initialized: false,
  init: async () => {
    const user = await authService.getCurrentUser();
    const storeList = user && !user.mustChangePassword ? await getStores() : [];
    set({ currentUser: user, stores: storeList, currentStoreId: user?.storeId, initialized: true });
  },
  loginByRole: async (role, userId, password) => {
    const user = await authService.login(role, userId, password);
    const storeList = user.mustChangePassword ? [] : await getStores();
    set({ currentUser: user, stores: storeList, currentStoreId: user.storeId });
    return user;
  },
  changePassword: async (currentPassword, newPassword) => {
    const user = await authService.changePassword(currentPassword, newPassword);
    const storeList = await getStores();
    set({ currentUser: user, stores: storeList, currentStoreId: user.storeId });
    return user;
  },
  switchUser: async (user) => {
    const next = await authService.login(user.role, user.id);
    set({ currentUser: next, currentStoreId: next.storeId });
  },
  logout: async () => {
    await authService.logout();
    set({ currentUser: null, currentStoreId: undefined });
  },
  setCurrentStoreId: (storeId) => set({ currentStoreId: storeId })
}));

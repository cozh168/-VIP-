import { mockDB as demoDB, mockSession as demoSession, stores as demoStores, users as demoUsers } from '../mock/data';

// 页面层临时只允许通过该网关读取演示数据，后续逐步替换为 apiClient。
export const mockDB = demoDB;
export const mockSession = demoSession;
export const stores = demoStores;
export const users = demoUsers;

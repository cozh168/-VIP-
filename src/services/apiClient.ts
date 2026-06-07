import { ApiErrorCode, ApiResponse, PageResult } from '../types';

const API_TOKEN_KEY = 'laoyou-vip-api-token';
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

export function shouldUseBackendApi(appMode = import.meta.env.VITE_APP_MODE, apiBaseUrl = API_BASE_URL) {
  return appMode === 'production' || Boolean(apiBaseUrl);
}

export function isBackendApiEnabled() {
  return shouldUseBackendApi();
}

export function getApiToken() {
  if (typeof window === 'undefined') return undefined;
  return window.localStorage.getItem(API_TOKEN_KEY) || undefined;
}

export function setApiToken(token: string) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(API_TOKEN_KEY, token);
}

export function clearApiToken() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(API_TOKEN_KEY);
}

export function createTraceId() {
  return `trace-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function apiSuccess<T>(data: T, message?: string): ApiResponse<T> {
  return {
    success: true,
    data,
    message,
    traceId: createTraceId()
  };
}

export function apiFailure<T>(errorCode: ApiErrorCode, message: string, data: T): ApiResponse<T> {
  return {
    success: false,
    data,
    message,
    errorCode,
    traceId: createTraceId()
  };
}

export class ApiRequestError<T = unknown> extends Error {
  errorCode?: ApiErrorCode;
  traceId: string;
  data?: T;
  httpStatus?: number;

  constructor(response: ApiResponse<T>, httpStatus?: number) {
    super(response.message || '接口调用失败');
    this.name = response.errorCode || 'API_ERROR';
    this.errorCode = response.errorCode;
    this.traceId = response.traceId;
    this.data = response.data;
    this.httpStatus = httpStatus;
  }
}

export async function withApiResponse<T>(handler: () => Promise<T> | T): Promise<ApiResponse<T | null>> {
  try {
    const data = await handler();
    return apiSuccess(data);
  } catch (error) {
    return apiFailure('SERVER_ERROR', error instanceof Error ? error.message : '系统处理失败', null);
  }
}

export async function unwrapApiResponse<T>(response: Promise<ApiResponse<T>> | ApiResponse<T>) {
  const result = await response;
  if (!result.success) {
    throw new ApiRequestError(result);
  }
  return result.data;
}

export function toPageResult<T>(data: T[] | PageResult<T>, page = 1, pageSize = 20): PageResult<T> {
  if (!Array.isArray(data)) return data;
  const currentPage = Math.max(1, Math.floor(Number(page) || 1));
  const currentPageSize = Math.max(1, Math.floor(Number(pageSize) || 20));
  const start = (currentPage - 1) * currentPageSize;
  return {
    list: data.slice(start, start + currentPageSize),
    page: currentPage,
    pageSize: currentPageSize,
    total: data.length
  };
}

export function toList<T>(data: T[] | PageResult<T>) {
  return Array.isArray(data) ? data : data.list;
}

function appendQuery(path: string, query?: object) {
  if (!query) return path;
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    if (value !== undefined && value !== '') params.set(key, String(value));
  });
  const search = params.toString();
  return search ? `${path}${path.includes('?') ? '&' : '?'}${search}` : path;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    query?: object;
    auth?: boolean;
  } = {}
): Promise<ApiResponse<T>> {
  if (!isBackendApiEnabled()) return apiFailure('NOT_IMPLEMENTED', '未配置后端API地址', null as T);
  const url = `${API_BASE_URL}${appendQuery(path, options.query)}`;
  const token = getApiToken();
  try {
    const response = await fetch(url, {
      method: options.method || 'GET',
      headers: {
        'content-type': 'application/json',
        ...(options.auth === false || !token ? {} : { authorization: `Bearer ${token}` })
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
    const text = await response.text();
    let payload: ApiResponse<T>;
    try {
      payload = JSON.parse(text) as ApiResponse<T>;
    } catch {
      return apiFailure('SERVER_ERROR', `HTTP ${response.status} 返回了非JSON响应`, null as T);
    }
    if (!response.ok && payload.success) {
      return apiFailure('SERVER_ERROR', `HTTP ${response.status}`, payload.data);
    }
    return payload;
  } catch (error) {
    return apiFailure('SERVER_ERROR', error instanceof Error ? error.message : '网络请求失败', null as T);
  }
}

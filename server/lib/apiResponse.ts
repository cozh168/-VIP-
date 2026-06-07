import { ServerResponse } from 'node:http';
import { ApiErrorCode, ApiResponse } from '../../src/types';

export function createTraceId() {
  return `srv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function success<T>(data: T, message?: string): ApiResponse<T> {
  return {
    success: true,
    data,
    message,
    traceId: createTraceId()
  };
}

export function failure<T>(errorCode: ApiErrorCode, message: string, data: T): ApiResponse<T> {
  return {
    success: false,
    data,
    message,
    errorCode,
    traceId: createTraceId()
  };
}

export function sendJson<T>(res: ServerResponse, statusCode: number, payload: ApiResponse<T>) {
  res.statusCode = statusCode;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

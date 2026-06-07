import { mockDB, mockSession } from '../mock/data';
import { ApiResponse, Customer, FollowTask, OperationAudit, PageResult, PaymentOrder, QueryParams, User } from '../types';
import { apiFailure, apiSuccess } from './apiClient';

function paginate<T>(list: T[], query: QueryParams = {}): PageResult<T> {
  const page = Number(query.page || 1);
  const pageSize = Number(query.pageSize || 20);
  const start = (page - 1) * pageSize;
  return {
    list: list.slice(start, start + pageSize),
    page,
    pageSize,
    total: list.length
  };
}

function keywordMatch(value: string | undefined, keyword?: string | number | boolean) {
  if (!keyword || typeof keyword !== 'string') return true;
  return value?.includes(keyword.trim()) ?? false;
}

export const mockAdapter = {
  auth: {
    getCurrentUser(): ApiResponse<User | null> {
      return apiSuccess(mockSession.currentUser);
    },
    login(userId: string): ApiResponse<User | null> {
      const user = mockDB.users.find((item) => item.id === userId) || null;
      if (!user) return apiFailure('NOT_FOUND', '用户不存在', null);
      mockSession.currentUser = user;
      return apiSuccess(user);
    },
    logout(): ApiResponse<null> {
      mockSession.currentUser = null;
      return apiSuccess(null);
    }
  },
  customers: {
    list(query: QueryParams = {}): ApiResponse<PageResult<Customer>> {
      let list = [...mockDB.customers];
      if (query.keyword) list = list.filter((item) => keywordMatch(item.name, query.keyword) || keywordMatch(item.phone, query.keyword));
      if (query.storeId) list = list.filter((item) => item.storeId === query.storeId);
      if (query.salesId) list = list.filter((item) => item.salesId === query.salesId);
      return apiSuccess(paginate(list, query));
    },
    detail(customerId: string): ApiResponse<Customer | null> {
      return apiSuccess(mockDB.customers.find((item) => item.id === customerId) || null);
    }
  },
  followTasks: {
    list(query: QueryParams = {}): ApiResponse<PageResult<FollowTask>> {
      let list = [...mockDB.followTasks];
      if (query.storeId) list = list.filter((item) => item.storeId === query.storeId);
      if (query.salesId) list = list.filter((item) => item.assignedSalesId === query.salesId);
      if (query.status) list = list.filter((item) => item.status === query.status);
      return apiSuccess(paginate(list, query));
    }
  },
  payments: {
    list(query: QueryParams = {}): ApiResponse<PageResult<PaymentOrder>> {
      let list = [...mockDB.paymentOrders];
      if (query.storeId) list = list.filter((item) => item.storeId === query.storeId);
      if (query.status) list = list.filter((item) => item.paymentStatus === query.status);
      return apiSuccess(paginate(list, query));
    },
    detail(orderId: string): ApiResponse<PaymentOrder | null> {
      return apiSuccess(mockDB.paymentOrders.find((item) => item.id === orderId) || null);
    }
  },
  audit: {
    list(query: QueryParams = {}): ApiResponse<PageResult<OperationAudit>> {
      let list = [...mockDB.operationAudits];
      if (query.module) list = list.filter((item) => item.module === query.module);
      if (query.result) list = list.filter((item) => item.result === query.result);
      return apiSuccess(paginate(list, query));
    }
  }
};

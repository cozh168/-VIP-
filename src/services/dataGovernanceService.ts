import { DrilldownQuery, GovernedDataExportResult, SensitiveCopyResult, SyncProvider } from '../types';
import { AuditQuery } from './auditService';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { CustomerQuery } from './customerService';

export async function exportVipCustomers(query: CustomerQuery = {}): Promise<GovernedDataExportResult | null> {
  if (!isBackendApiEnabled()) return null;
  return unwrapApiResponse(
    apiRequest<GovernedDataExportResult>('/api/exports/vip-customers', {
      method: 'POST',
      body: query
    })
  );
}

export async function copyPaymentLink(paymentOrderId: string): Promise<SensitiveCopyResult | null> {
  if (!isBackendApiEnabled()) return null;
  return unwrapApiResponse(
    apiRequest<SensitiveCopyResult>(`/api/payments/${paymentOrderId}/copy-link`, {
      method: 'POST'
    })
  );
}

export async function exportAuditRecords(query: AuditQuery = {}): Promise<GovernedDataExportResult | null> {
  if (!isBackendApiEnabled()) return null;
  return unwrapApiResponse(
    apiRequest<GovernedDataExportResult>('/api/exports/audits', {
      method: 'POST',
      body: query
    })
  );
}

export async function exportIntegrationLogs(provider?: SyncProvider): Promise<GovernedDataExportResult | null> {
  if (!isBackendApiEnabled()) return null;
  return unwrapApiResponse(
    apiRequest<GovernedDataExportResult>('/api/exports/integration-logs', {
      method: 'POST',
      body: { provider }
    })
  );
}

export async function exportReportDrilldown(query: DrilldownQuery): Promise<GovernedDataExportResult | null> {
  if (!isBackendApiEnabled()) return null;
  return unwrapApiResponse(
    apiRequest<GovernedDataExportResult>('/api/exports/report-drilldown', {
      method: 'POST',
      body: query
    })
  );
}

export const dataGovernanceService = {
  exportVipCustomers,
  copyPaymentLink,
  exportAuditRecords,
  exportIntegrationLogs,
  exportReportDrilldown
};

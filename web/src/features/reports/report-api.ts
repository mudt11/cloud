import { apiRequest, apiRequestCsv } from '../../shared/api/client';
import type { ReportSummary, ReportSummaryQuery } from '../../shared/api/contracts';

type ReportExportQuery = ReportSummaryQuery & { direction?: 'INCOMING' | 'OUTGOING' };

function reportParams(query: ReportSummaryQuery) {
  const params = new URLSearchParams({ fromDate: query.fromDate, toDate: query.toDate });
  if (query.scope !== undefined) params.set('scope', query.scope);
  if (query.accountId !== undefined) params.set('accountId', query.accountId);
  return params;
}

export function getReportSummary(accessToken: string, query: ReportSummaryQuery) {
  return apiRequest<ReportSummary>('GET', `/api/v1/reports/summary?${reportParams(query)}`, { accessToken });
}

export async function exportReportCsv(accessToken: string, query: ReportExportQuery) {
  const params = reportParams(query);
  if (query.direction !== undefined) params.set('direction', query.direction);

  const response = await apiRequestCsv(`/api/v1/reports/export?${params}`, { accessToken });
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const filename = /(?:^|;)\s*filename="(transactions-[\d-]+\.csv)"(?=\s*(?:;|$))/i.exec(disposition)?.[1]
    ?? `transactions-${query.fromDate}-${query.toDate}.csv`;
  return { filename, blob: await response.blob() };
}

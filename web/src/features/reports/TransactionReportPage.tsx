import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../shared/api/client';
import type { Account, ReportSummary, ReportSummaryQuery } from '../../shared/api/contracts';
import { useRetryAfter } from '../../shared/api/useRetryAfter';
import { formatVnd } from '../../shared/format/format-vnd';
import { useSession } from '../../shared/session/SessionProvider';
import { FormField } from '../../shared/ui/FormField';
import { PageState } from '../../shared/ui/PageState';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { getMyAccount, listAdminAccounts } from '../accounts/account-api';
import { MonthlySpendingChart } from './MonthlySpendingChart';
import { exportReportCsv, getReportSummary } from './report-api';
import './transaction-report.css';

type ReportPeriod = Pick<ReportSummaryQuery, 'fromDate' | 'toDate'>;
type PeriodErrors = Partial<Record<keyof ReportPeriod, string>>;
type ExportDirection = '' | 'INCOMING' | 'OUTGOING';

type AccountView =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'ready'; account: Account }
  | { kind: 'error'; message: string };

type ReportView = { kind: 'ready'; summary: ReportSummary } | { kind: 'error'; message: string };

const countFormatter = new Intl.NumberFormat('vi-VN');
const reportTimestamp = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
  timeStyle: 'short',
});
const dayMs = 86_400_000;
const vietnamOffsetMs = 7 * 3_600_000;

function defaultReportPeriod(today: string): ReportPeriod {
  const start = new Date(Date.parse(`${today}T00:00:00Z`) - 6 * dayMs);
  return { fromDate: start.toISOString().slice(0, 10), toDate: today };
}

function calendarDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0100-01-01') return NaN;
  const date = new Date(`${value}T00:00:00Z`);
  const time = date.getTime();
  return Number.isFinite(time) && date.toISOString().slice(0, 10) === value ? time : NaN;
}

function validateReportPeriod({ fromDate, toDate }: ReportPeriod): PeriodErrors {
  const from = calendarDay(fromDate);
  const to = calendarDay(toDate);
  const errors: PeriodErrors = {};
  if (!Number.isFinite(from)) errors.fromDate = fromDate ? 'Chọn ngày bắt đầu hợp lệ.' : 'Chọn ngày bắt đầu.';
  if (!Number.isFinite(to)) errors.toDate = toDate ? 'Chọn ngày kết thúc hợp lệ.' : 'Chọn ngày kết thúc.';
  if (errors.fromDate || errors.toDate) return errors;
  if (from > to) return { toDate: 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' };
  if (to - from >= 31 * dayMs) return { toDate: 'Chọn kỳ báo cáo tối đa 31 ngày.' };
  return {};
}

function reportDateLabel(value: string) {
  return value.split('-').reverse().join('/');
}

function ReportMetrics({ summary }: { summary: ReportSummary }) {
  const count = (value: number) => countFormatter.format(value);

  return (
    <section className="report-summary" aria-label="Kết quả báo cáo" aria-live="polite">
      <dl className={summary.scope === 'SYSTEM' ? 'report-metrics report-metrics--system' : 'report-metrics'}>
        <div className="report-metric">
          <dt>Giao dịch thành công</dt>
          <dd className="report-metric-value">{count(summary.transactionCount)}</dd>
          {summary.scope === 'ACCOUNT' && <dd className="report-metric-detail">{count(summary.incomingCount)} nhận · {count(summary.outgoingCount)} gửi</dd>}
        </div>
        {summary.scope === 'SYSTEM' ? (
          <div className="report-metric">
            <dt>Doanh số chuyển tiền</dt>
            <dd className="report-metric-value">{formatVnd(summary.transferVolume)}</dd>
          </div>
        ) : <>
          <div className="report-metric">
            <dt>Tổng tiền vào</dt>
            <dd className="report-metric-value report-metric-credit">{formatVnd(summary.totalIncoming)}</dd>
            <dd className="report-metric-detail">{count(summary.incomingCount)} giao dịch</dd>
          </div>
          <div className="report-metric">
            <dt>Tổng tiền ra</dt>
            <dd className="report-metric-value">{formatVnd(summary.totalOutgoing)}</dd>
            <dd className="report-metric-detail">{count(summary.outgoingCount)} giao dịch</dd>
          </div>
        </>}
      </dl>
      {summary.transactionCount === 0 && (
        <p className="report-period-empty">Không có giao dịch thành công trong kỳ này.</p>
      )}
    </section>
  );
}

function ReportInformation({ summary }: { summary: ReportSummary }) {
  return (
    <section className="report-information" aria-labelledby="report-information-heading">
      <h2 id="report-information-heading">Thông tin báo cáo</h2>
      <p>Kỳ báo cáo {reportDateLabel(summary.fromDate)} – {reportDateLabel(summary.toDate)} · Giờ Việt Nam</p>
      <p>Tạo lúc <time dateTime={summary.generatedAt}>{reportTimestamp.format(new Date(summary.generatedAt))}</time></p>
      <p>Giao dịch vừa hoàn tất có thể chưa xuất hiện trong báo cáo.</p>
    </section>
  );
}

function downloadCsv(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}

function ReportForm({ account, accessToken, showMonthlyChart = false }: {
  account?: Account;
  accessToken: string;
  showMonthlyChart?: boolean;
}) {
  const today = new Date(Date.now() + vietnamOffsetMs).toISOString().slice(0, 10);
  const [period, setPeriod] = useState(() => defaultReportPeriod(today));
  const [draft, setDraft] = useState(period);
  const [errors, setErrors] = useState<PeriodErrors>({});
  const [result, setResult] = useState<{ period: ReportPeriod; view: ReportView }>();
  const [exportDirection, setExportDirection] = useState<ExportDirection>('');
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<{ tone: 'error' | 'success'; message: string }>();
  const pendingExport = useRef<ReturnType<typeof exportReportCsv> | undefined>(undefined);
  const retry = useRetryAfter();
  const exportRetry = useRetryAfter();
  const accountId = account?.id;
  const scope = account ? 'ACCOUNT' : 'SYSTEM';
  const view = result?.period === period ? result.view : undefined;
  const draftChanged = draft.fromDate !== period.fromDate || draft.toDate !== period.toDate;
  const canExport = view?.kind === 'ready' && !draftChanged && !exporting && exportRetry.seconds === 0;
  const rememberRetry = useEffectEvent((error: ApiError) => {
    if (error.retryAfterSeconds) retry.start(error.retryAfterSeconds);
  });

  useEffect(() => () => { pendingExport.current = undefined; }, []);

  useEffect(() => {
    let active = true;
    async function loadReport() {
      try {
        const summary = await getReportSummary(accessToken, { ...period, scope, accountId });
        if (!active) return;
        if (summary.scope !== scope || summary.accountId !== (accountId ?? null)
            || summary.fromDate !== period.fromDate || summary.toDate !== period.toDate) {
          throw new Error('Dữ liệu báo cáo không khớp với tài khoản hoặc kỳ đã chọn.');
        }
        setResult({ period, view: { kind: 'ready', summary } });
      } catch (error) {
        if (!active) return;
        if (error instanceof ApiError) rememberRetry(error);
        const message = error instanceof Error ? error.message : 'Vui lòng thử lại.';
        setResult({ period, view: { kind: 'error', message } });
      }
    }
    void loadReport();
    return () => { active = false; };
  }, [accessToken, accountId, scope, period]);

  function changeDate(field: keyof ReportPeriod, value: string) {
    setErrors({});
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function applyPeriod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (retry.seconds || pendingExport.current) return;
    const invalid = validateReportPeriod(draft);
    setErrors(invalid);
    if (invalid.fromDate || invalid.toDate) {
      const input = event.currentTarget.elements.namedItem(invalid.fromDate ? 'fromDate' : 'toDate');
      if (input instanceof HTMLInputElement) requestAnimationFrame(() => input.focus());
      return;
    }
    setExportNotice(undefined);
    setPeriod({ ...draft });
  }

  async function exportCsv() {
    if (!canExport || pendingExport.current) return;
    const request = exportReportCsv(accessToken, {
      ...period, scope, accountId,
      direction: scope === 'ACCOUNT' && exportDirection ? exportDirection : undefined,
    });
    pendingExport.current = request;
    setExporting(true);
    setExportNotice(undefined);
    try {
      const { blob, filename } = await request;
      if (pendingExport.current !== request) return;
      downloadCsv(blob, filename);
      setExportNotice({ tone: 'success', message: 'Đã bắt đầu tải tệp CSV.' });
    } catch (error) {
      if (pendingExport.current !== request) return;
      if (error instanceof ApiError && error.retryAfterSeconds) exportRetry.start(error.retryAfterSeconds);
      const message = error instanceof ApiError && error.code === 'EXPORT_TOO_LARGE'
        ? 'Tệp vượt quá 10.000 dòng dữ liệu. Hãy chọn kỳ báo cáo ngắn hơn.'
        : error instanceof ApiError ? error.message : 'Không tải được tệp CSV. Vui lòng thử lại.';
      setExportNotice({ tone: 'error', message });
    } finally {
      if (pendingExport.current === request) {
        pendingExport.current = undefined;
        setExporting(false);
      }
    }
  }

  const exportButton = (
    <button type="button" className="secondary-button" disabled={!canExport} aria-busy={exporting} onClick={exportCsv}>
      {exporting ? 'Đang xuất CSV…' : 'Xuất CSV'}
    </button>
  );

  return (
    <>
      <form className="report-filters" aria-label="Kỳ báo cáo" onSubmit={applyPeriod} noValidate>
        <div className="report-account">
          <span>{account ? 'Tài khoản VND' : 'Phạm vi'}</span>
          <div className="report-account-value">
            {account ? <><span aria-hidden="true">•••• {account.accountNumber.slice(-4)}</span>
            <span className="visually-hidden">Số tài khoản kết thúc bằng {account.accountNumber.slice(-4)}</span></> : 'Toàn hệ thống'}
          </div>
        </div>
        <FormField label="Từ ngày" name="fromDate" type="date" required value={draft.fromDate}
          error={errors.fromDate} onChange={(event) => changeDate('fromDate', event.currentTarget.value)} />
        <FormField label="Đến ngày" name="toDate" type="date" required value={draft.toDate}
          error={errors.toDate} onChange={(event) => changeDate('toDate', event.currentTarget.value)} />
        <div className="report-filter-actions">
          <button type="submit" className="primary-link" disabled={retry.seconds > 0 || exporting}>Xem báo cáo</button>
          {!accountId && exportButton}
        </div>
        {accountId && (
          <>
            <div className="form-field">
              <label htmlFor="report-export-direction">Chiều tiền khi xuất CSV</label>
              <select
                id="report-export-direction"
                className="form-input"
                value={exportDirection}
                disabled={exporting}
                onChange={(event) => {
                  const direction = event.currentTarget.value;
                  setExportDirection(direction === 'INCOMING' || direction === 'OUTGOING' ? direction : '');
                  setExportNotice(undefined);
                }}
              >
                <option value="">Tất cả</option>
                <option value="INCOMING">Tiền vào</option>
                <option value="OUTGOING">Tiền ra</option>
              </select>
            </div>
            <div className="report-filter-actions">{exportButton}</div>
          </>
        )}
        {exportRetry.seconds > 0 ? (
          <p className="field-message report-export-hint">Có thể xuất lại sau {exportRetry.seconds} giây.</p>
        ) : draftChanged && (
          <p className="field-message report-export-hint">Xem báo cáo cho kỳ mới để xuất CSV.</p>
        )}
      </form>

      {exportNotice && <RequestNotice tone={exportNotice.tone}>{exportNotice.message}</RequestNotice>}
      {!view && <PageState variant="loading" title="Đang tải báo cáo giao dịch" />}
      {view?.kind === 'error' && (
        <PageState variant="error" title="Không tải được báo cáo giao dịch" description={view.message}
          action={
            <button type="button" className="secondary-button" disabled={retry.seconds > 0}
              onClick={() => setPeriod((current) => ({ ...current }))}>
              {retry.seconds ? `Thử lại sau ${retry.seconds} giây` : 'Thử lại'}
            </button>
          } />
      )}
      {view?.kind === 'ready' && <ReportMetrics summary={view.summary} />}

      {showMonthlyChart && accountId && <MonthlySpendingChart accessToken={accessToken} accountId={accountId} today={today} />}

      {view?.kind === 'ready' && <ReportInformation summary={view.summary} />}
    </>
  );
}

function AdminReport({ accessToken }: { accessToken: string }) {
  const [account, setAccount] = useState<Account>();
  const [number, setNumber] = useState('');
  const [numberError, setNumberError] = useState('');
  const [problem, setProblem] = useState('');
  const [searching, setSearching] = useState(false);
  const pendingSearch = useRef<ReturnType<typeof listAdminAccounts> | undefined>(undefined);
  const retry = useRetryAfter();

  useEffect(() => () => { pendingSearch.current = undefined; }, []);

  async function findAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingSearch.current || retry.seconds) return;
    setNumberError('');
    setProblem('');
    const accountNumber = number.trim();
    if (!/^[0-9]{10}$/.test(accountNumber)) {
      setNumberError('Nhập đúng 10 chữ số của tài khoản.');
      const input = event.currentTarget.elements.namedItem('report-account-number');
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }

    const request = listAdminAccounts(accessToken, { accountNumber, page: 1, pageSize: 1 });
    pendingSearch.current = request;
    setSearching(true);
    try {
      const response = await request;
      if (pendingSearch.current !== request) return;
      const match = response.data.items.find((item) => item.accountNumber === accountNumber);
      if (match) setAccount(match);
      else setNumberError('Không tìm thấy số tài khoản này.');
    } catch (error) {
      if (pendingSearch.current !== request) return;
      if (error instanceof ApiError && error.retryAfterSeconds) retry.start(error.retryAfterSeconds);
      setProblem(error instanceof Error ? error.message : 'Không tra cứu được tài khoản. Vui lòng thử lại.');
    } finally {
      if (pendingSearch.current === request) {
        pendingSearch.current = undefined;
        setSearching(false);
      }
    }
  }

  return (
    <>
      <form className="report-filters" aria-label="Tra cứu tài khoản cho báo cáo" aria-busy={searching}
        onSubmit={findAccount} noValidate>
        <FormField label="Số tài khoản VND" name="report-account-number" inputMode="numeric"
          maxLength={10} autoComplete="off" placeholder="Nhập 10 chữ số" value={number}
          error={numberError} readOnly={searching} onChange={(event) => {
            setNumber(event.currentTarget.value);
            setNumberError('');
            setProblem('');
          }} />
        <div className="report-filter-actions">
          <button type="submit" className="primary-link" disabled={searching || retry.seconds > 0}>
            {searching ? 'Đang tìm tài khoản…' : retry.seconds ? `Thử lại sau ${retry.seconds} giây` : 'Xem theo tài khoản'}
          </button>
          {account && (
            <button type="button" className="secondary-button" disabled={searching} onClick={() => {
              setAccount(undefined);
              setNumber('');
              setNumberError('');
              setProblem('');
            }}>Về báo cáo hệ thống</button>
          )}
        </div>
      </form>
      {problem && <RequestNotice tone="error">{problem}</RequestNotice>}
      <ReportForm key={account?.id ?? 'system'} account={account} accessToken={accessToken} />
    </>
  );
}

export function TransactionReportPage() {
  const { session } = useSession();
  const accessToken = session?.accessToken;
  const system = session?.user.role === 'ADMIN';
  const [accountView, setAccountView] = useState<AccountView>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const retry = useRetryAfter();
  const rememberRetry = useEffectEvent((error: ApiError) => {
    if (error.retryAfterSeconds) retry.start(error.retryAfterSeconds);
  });

  useEffect(() => {
    if (!accessToken || system) return;
    let active = true;
    getMyAccount(accessToken).then(
      (account) => { if (active) setAccountView({ kind: 'ready', account }); },
      (error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 404 && error.code === 'ACCOUNT_NOT_FOUND') {
          setAccountView({ kind: 'missing' });
          return;
        }
        if (error instanceof ApiError) rememberRetry(error);
        const message = error instanceof Error ? error.message : 'Vui lòng thử lại.';
        setAccountView({ kind: 'error', message });
      },
    );
    return () => { active = false; };
  }, [accessToken, system, attempt]);

  return (
    <section className="transaction-report">
      <header className="report-heading">
        <h1>{system ? 'Báo cáo hệ thống' : 'Báo cáo giao dịch'}</h1>
        <p className="page-description">Tổng hợp giao dịch thành công trong khoảng ngày đã chọn.</p>
      </header>

      {system && accessToken && <AdminReport accessToken={accessToken} />}
      {!system && accountView.kind === 'loading' && <PageState variant="loading" title="Đang tải thông tin tài khoản" />}
      {!system && accountView.kind === 'missing' && (
        <PageState variant="empty" title="Bạn chưa có tài khoản VND" description="Mở tài khoản VND ở Tổng quan để xem báo cáo."
          action={<Link className="primary-link" to="/tong-quan">Về Tổng quan</Link>} />
      )}
      {!system && accountView.kind === 'error' && (
        <PageState variant="error" title="Không tải được thông tin tài khoản" description={accountView.message}
          action={
            <button type="button" className="secondary-button" disabled={retry.seconds > 0} onClick={() => {
              setAccountView({ kind: 'loading' });
              setAttempt((previous) => previous + 1);
            }}>
              {retry.seconds ? `Thử lại sau ${retry.seconds} giây` : 'Thử lại'}
            </button>
          } />
      )}
      {!system && accountView.kind === 'ready' && accessToken && (
        <ReportForm key={accountView.account.id} account={accountView.account} accessToken={accessToken} showMonthlyChart />
      )}
    </section>
  );
}

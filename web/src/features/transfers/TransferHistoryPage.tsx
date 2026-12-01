import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Link, useOutlet } from 'react-router';
import { ApiError } from '../../shared/api/client';
import { uuidInputPattern } from '../../shared/api/contracts';
import type { PaginatedResponse, Transfer, TransferListQuery, TransferStatus } from '../../shared/api/contracts';
import { useRetryAfter } from '../../shared/api/useRetryAfter';
import { formatVnd } from '../../shared/format/format-vnd';
import { useSession } from '../../shared/session/SessionProvider';
import { FormField } from '../../shared/ui/FormField';
import { PageState } from '../../shared/ui/PageState';
import { getMyAccount } from '../accounts/account-api';
import { listTransfers } from './transfer-api';
import './transfer-history.css';

interface Filters {
  accountId: string;
  fromDate: string;
  toDate: string;
  direction: NonNullable<TransferListQuery['direction']> | '';
  status: TransferStatus | '';
}

interface HistoryRequest {
  filters: Filters;
  page: number;
}

type DateErrors = Partial<Record<'fromDate' | 'toDate', string>>;

type HistoryResult =
  | { kind: 'ready'; response: PaginatedResponse<Transfer> }
  | { kind: 'missing-account' }
  | { kind: 'error'; message: string };

const emptyFilters: Filters = { accountId: '', fromDate: '', toDate: '', direction: '', status: '' };
const statusLabels: Record<TransferStatus, string> = {
  PENDING: 'Đang xử lý',
  SUCCEEDED: 'Thành công',
  REJECTED: 'Bị từ chối',
};
const dates = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function validateDates({ fromDate, toDate }: Filters): DateErrors {
  if (!fromDate && !toDate) return {};
  if (!fromDate) return { fromDate: 'Chọn ngày bắt đầu.' };
  if (!toDate) return { toDate: 'Chọn ngày kết thúc.' };

  const from = Date.parse(`${fromDate}T00:00:00Z`);
  const to = Date.parse(`${toDate}T00:00:00Z`);
  if (!Number.isFinite(from) || fromDate < '0100-01-01') return { fromDate: 'Chọn ngày bắt đầu hợp lệ.' };
  if (!Number.isFinite(to) || toDate < '0100-01-01') return { toDate: 'Chọn ngày kết thúc hợp lệ.' };
  if (from > to) return { toDate: 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' };
  if (to - from >= 31 * 86_400_000) return { toDate: 'Chọn khoảng thời gian tối đa 31 ngày.' };
  return {};
}

export function TransferDateTime({ value }: { value: string }) {
  return <time dateTime={value}>{dates.format(new Date(value))}</time>;
}

export function MaskedAccountNumber({ number }: { number: string }) {
  const suffix = number.slice(-4);
  return (
    <>
      <span aria-hidden="true">******{suffix}</span>
      <span className="visually-hidden">Số tài khoản kết thúc bằng {suffix}</span>
    </>
  );
}

export function TransferStatusBadge({ status }: { status: TransferStatus }) {
  return <span className={'history-status history-status--' + status.toLowerCase()}>{statusLabels[status]}</span>;
}

function TransferHistoryTable({ items, userId, admin }: { items: Transfer[]; userId: string; admin: boolean }) {
  return (
    <table className="history-table" role="table">
      <caption className="visually-hidden">{admin ? 'Giao dịch toàn hệ thống' : 'Giao dịch đã gửi hoặc nhận'}</caption>
      <thead role="rowgroup">
        <tr role="row">
          <th role="columnheader" scope="col">Thời gian</th>
          <th role="columnheader" scope="col">{admin ? 'Tài khoản gửi' : 'Tài khoản đối ứng'}</th>
          <th role="columnheader" scope="col">{admin ? 'Tài khoản nhận' : 'Chiều tiền'}</th>
          <th role="columnheader" scope="col" className="history-amount">Số tiền</th>
          <th role="columnheader" scope="col">Trạng thái</th>
          <th role="columnheader" scope="col"><span className="visually-hidden">Thao tác</span></th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {items.map((transfer) => {
          const outgoing = transfer.requesterUserId === userId;
          const number = admin || !outgoing ? transfer.fromAccountNumber : transfer.toAccountNumber;
          const settled = transfer.status === 'SUCCEEDED';
          const amount = formatVnd(transfer.amount);

          return (
            <tr key={transfer.id} role="row">
              <td role="cell" className="history-time">
                <TransferDateTime value={transfer.createdAt} />
              </td>
              <td role="cell" className="history-counterparty">
                {admin && <span className="admin-account-prefix">Gửi · </span>}<MaskedAccountNumber number={number} />
              </td>
              <td role="cell" className="history-direction">{admin
                ? <><span className="admin-account-prefix">Nhận · </span><MaskedAccountNumber number={transfer.toAccountNumber} /></>
                : outgoing ? 'Tiền ra' : 'Tiền vào'}</td>
              <td role="cell" className={'history-amount' + (!admin && settled && !outgoing ? ' history-amount--credit' : '')}>
                {!admin && settled ? (outgoing ? '−' : '+') : ''}{amount}
              </td>
              <td role="cell" className="history-state">
                <TransferStatusBadge status={transfer.status} />
              </td>
              <td role="cell" className="history-action">
                <Link className="history-detail-link" to={encodeURIComponent(transfer.id)}>
                  Chi tiết<span className="visually-hidden"> giao dịch {transfer.id.slice(-8)}</span>
                </Link>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function TransferHistoryPage() {
  const { session } = useSession();
  const accessToken = session?.accessToken;
  const admin = session?.user.role === 'ADMIN';
  const detail = useOutlet();
  const showingDetail = detail !== null;
  const [draft, setDraft] = useState(emptyFilters);
  const [dateErrors, setDateErrors] = useState<DateErrors>({});
  const [request, setRequest] = useState<HistoryRequest>({ filters: emptyFilters, page: 1 });
  const [result, setResult] = useState<{ request: HistoryRequest; view: HistoryResult }>();
  const resultsRef = useRef<HTMLElement>(null);
  const retry = useRetryAfter();
  const view = result?.request === request ? result.view : undefined;
  const hasFilters = Object.values(request.filters).some(Boolean);

  const rememberRetry = useEffectEvent((error: ApiError) => {
    if (error.retryAfterSeconds) retry.start(error.retryAfterSeconds);
  });

  useEffect(() => {
    if (!accessToken || showingDetail) return;
    const token = accessToken;
    const { filters, page } = request;
    let active = true;

    async function loadHistory() {
      try {
        const account = !admin && filters.direction ? await getMyAccount(token) : undefined;
        if (!active) return;
        const response = await listTransfers(token, {
          page,
          fromDate: filters.fromDate || undefined,
          toDate: filters.toDate || undefined,
          direction: filters.direction || undefined,
          status: filters.status || undefined,
          accountId: admin ? filters.accountId || undefined : account?.id,
        });
        if (!active) return;

        const lastPage = Math.max(response.meta.totalPages, 1);
        if (page > lastPage) {
          setRequest((current) => current === request ? { ...current, page: lastPage } : current);
          return;
        }
        setResult({ request, view: { kind: 'ready', response } });
      } catch (error) {
        if (!active) return;
        if (!admin && error instanceof ApiError && error.status === 404 && error.code === 'ACCOUNT_NOT_FOUND') {
          setResult({ request, view: { kind: 'missing-account' } });
          return;
        }

        if (error instanceof ApiError) rememberRetry(error);
        const message = error instanceof ApiError ? error.message : 'Vui lòng kiểm tra kết nối rồi thử lại.';
        setResult({ request, view: { kind: 'error', message } });
      }
    }

    void loadHistory();
    return () => { active = false; };
  }, [accessToken, admin, request, showingDetail]);

  function load(filters: Filters, page: number) {
    resultsRef.current?.focus();
    setRequest({ filters, page });
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (retry.seconds) return;
    const errors = validateDates(draft);
    setDateErrors(errors);
    if (errors.fromDate || errors.toDate) {
      const field = event.currentTarget.elements.namedItem(errors.fromDate ? 'fromDate' : 'toDate');
      if (field instanceof HTMLInputElement) requestAnimationFrame(() => field.focus());
      return;
    }
    load(draft, 1);
  }

  function updateDate(field: keyof DateErrors, value: string) {
    setDateErrors({});
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function clearFilters() {
    setDraft(emptyFilters);
    setDateErrors({});
    load(emptyFilters, 1);
  }

  const response = view?.kind === 'ready' ? view.response : undefined;
  const items = response?.data.items;
  const meta = response?.meta;

  if (detail) return detail;

  return (
    <section className="transfer-history">
      <header className="history-heading">
        <h1>{admin ? 'Quản lý giao dịch' : 'Lịch sử giao dịch'}</h1>
        <p className="page-description">{admin ? 'Tra cứu các yêu cầu chuyển tiền trong hệ thống.' : 'Tra cứu các giao dịch bạn đã gửi hoặc nhận.'}</p>
      </header>

      <form className={admin ? "history-filters admin-transfer-filters" : "history-filters"} aria-label="Lọc giao dịch" onSubmit={applyFilters}>
        <FormField label="Từ ngày" name="fromDate" type="date" value={draft.fromDate} error={dateErrors.fromDate}
          onChange={(event) => updateDate('fromDate', event.currentTarget.value)} />
        <FormField label="Đến ngày" name="toDate" type="date" value={draft.toDate} error={dateErrors.toDate}
          onChange={(event) => updateDate('toDate', event.currentTarget.value)} />
        {admin && <FormField label="Account ID" name="accountId" value={draft.accountId} placeholder="Nhập UUID"
          pattern={uuidInputPattern} title="Nhập UUID của tài khoản"
          onChange={(e) => {
            const accountId = e.currentTarget.value.trim();
            setDraft({ ...draft, accountId, direction: accountId ? draft.direction : '' });
          }} />}
        <div className="form-field">
          <label htmlFor="history-direction">Chiều tiền</label>
          <select id="history-direction" disabled={admin && !draft.accountId} className="form-input" value={draft.direction}
            onChange={(event) => setDraft({ ...draft, direction: event.currentTarget.value as Filters['direction'] })}>
            <option value="">Tất cả</option>
            <option value="INCOMING">Tiền vào</option>
            <option value="OUTGOING">Tiền ra</option>
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="history-status">Trạng thái</label>
          <select id="history-status" className="form-input" value={draft.status}
            onChange={(event) => setDraft({ ...draft, status: event.currentTarget.value as Filters['status'] })}>
            <option value="">Tất cả</option>
            {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <button type="submit" className="primary-link history-apply" disabled={retry.seconds > 0}>Áp dụng</button>
      </form>

      <section className="history-results" aria-label="Kết quả giao dịch" ref={resultsRef} tabIndex={-1}>
        {!view && <PageState variant="loading" title="Đang tải lịch sử giao dịch" />}
        {view?.kind === 'missing-account' && (
          <PageState variant="empty" title="Bạn chưa có tài khoản VND"
            description="Mở tài khoản VND ở Tổng quan để lọc theo chiều tiền."
            action={<Link className="primary-link" to="/tong-quan">Về Tổng quan</Link>} />
        )}
        {view?.kind === 'error' && (
          <PageState variant="error" title="Không tải được lịch sử giao dịch" description={view.message}
            action={
              <button type="button" className="secondary-button" disabled={retry.seconds > 0}
                onClick={() => load(request.filters, request.page)}>
                {retry.seconds ? `Thử lại sau ${retry.seconds} giây` : 'Thử lại'}
              </button>
            } />
        )}
        {items?.length === 0 && (
          <PageState variant="empty" title={hasFilters ? 'Không có giao dịch phù hợp' : 'Chưa có giao dịch'}
            description={hasFilters ? 'Hãy đổi hoặc bỏ bộ lọc để xem thêm giao dịch.' : undefined}
            action={hasFilters && <button type="button" className="secondary-button" onClick={clearFilters}>Bỏ lọc</button>} />
        )}
        {!!items?.length && meta && session && (
          <div className="history-list">
            <TransferHistoryTable items={items} userId={session.user.id} admin={admin} />
            <div className="history-pagination">
              <p role="status">Hiển thị {(meta.page - 1) * meta.pageSize + 1}–{(meta.page - 1) * meta.pageSize + items.length} / {meta.totalItems} giao dịch</p>
              <nav aria-label="Phân trang lịch sử giao dịch">
                <button type="button" className="secondary-button" aria-label="Trang trước" disabled={meta.page <= 1}
                  onClick={() => load(request.filters, meta.page - 1)}>
                  <ChevronLeft size={18} aria-hidden="true" />
                </button>
                <span>Trang {meta.page} / {meta.totalPages}</span>
                <button type="button" className="secondary-button" aria-label="Trang sau" disabled={meta.page >= meta.totalPages}
                  onClick={() => load(request.filters, meta.page + 1)}>
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              </nav>
            </div>
          </div>
        )}
      </section>
    </section>
  );
}

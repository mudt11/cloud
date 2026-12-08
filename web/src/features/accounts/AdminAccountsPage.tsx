import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useOutlet } from 'react-router';
import { uuidInputPattern } from '../../shared/api/contracts';
import type { Account, AccountListQuery, AdminLoginStatus, PaginatedResponse } from '../../shared/api/contracts';
import { formatVnd } from '../../shared/format/format-vnd';
import { useSession } from '../../shared/session/SessionProvider';
import { FormField } from '../../shared/ui/FormField';
import { PageState } from '../../shared/ui/PageState';
import { listAdminAccounts } from './account-api';
import { getAdminLoginStatuses } from '../auth/auth-api';
import './admin-accounts.css';

export function AccountStatusBadge({ status }: { status: Account['status'] }) {
  const active = status === 'ACTIVE';
  return <span className={'history-status history-status--' + (active ? 'succeeded' : 'rejected')}>
    {active ? 'Cho phép giao dịch' : 'Đã khóa giao dịch'}
  </span>;
}

export function LoginStatusBadge({ status }: { status: AdminLoginStatus | undefined }) {
  if (!status) return <span>Chưa xác định</span>;
  return <span className={'history-status history-status--' + (status.loginLockedAt ? 'rejected' : 'succeeded')}>
    {status.loginLockedAt ? 'Đã khóa đăng nhập' : 'Có thể đăng nhập'}
  </span>;
}

type ListView = { data: PaginatedResponse<Account> } | { error: string };

export function AdminAccountsPage() {
  const { session } = useSession();
  const token = session?.accessToken;
  const detail = useOutlet();
  const showingDetail = detail !== null;
  const [draft, setDraft] = useState({ accountNumber: '', userId: '', status: '' });
  const [query, setQuery] = useState<AccountListQuery>({ page: 1 });
  const [result, setResult] = useState<{ query: AccountListQuery; view: ListView }>();
  const [loginStatuses, setLoginStatuses] = useState<AdminLoginStatus[]>([]);
  const [statusError, setStatusError] = useState('');
  const view = result?.query === query ? result.view : undefined;

  useEffect(() => {
    if (!token || showingDetail) return;
    let active = true;
    setLoginStatuses([]);
    setStatusError('');
    listAdminAccounts(token, query).then(
      async (data) => {
        if (!active) return;
        const last = Math.max(1, data.meta.totalPages);
        if (data.meta.page > last) setQuery({ ...query, page: last });
        else setResult({ query, view: { data } });
        try {
          const statuses = await getAdminLoginStatuses(token, [...new Set(data.data.items.map((account) => account.userId))]);
          if (active) setLoginStatuses(statuses);
        } catch (error) {
          if (active) setStatusError(error instanceof Error ? error.message : 'Chưa tải được trạng thái đăng nhập.');
        }
      },
      (error: unknown) => {
        if (active) setResult({ query, view: { error: error instanceof Error ? error.message : 'Vui lòng thử lại.' } });
      },
    );
    return () => { active = false; };
  }, [token, query, showingDetail]);

  useEffect(() => {
    const refresh = () => setQuery((current) => ({ ...current }));
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQuery({
      accountNumber: draft.accountNumber || undefined, userId: draft.userId || undefined,
      status: draft.status === 'ACTIVE' || draft.status === 'FROZEN' ? draft.status : undefined, page: 1,
    });
  }

  if (detail) return detail;
  const data = view && 'data' in view ? view.data : undefined;
  const meta = data?.meta;
  return (
    <section className="transfer-history admin-accounts">
      <header className="history-heading"><h1>Quản lý tài khoản</h1>
        <p className="page-description">Tra cứu tài khoản ngân hàng và quản lý trạng thái hoạt động.</p>
      </header>
      <form className="history-filters admin-account-filters" onSubmit={search}>
        <FormField label="Số tài khoản" name="accountNumber" placeholder="Nhập 10 chữ số" inputMode="numeric"
          pattern="[0-9]{10}" title="Nhập đúng 10 chữ số" value={draft.accountNumber}
          onChange={(e) => setDraft({ ...draft, accountNumber: e.currentTarget.value.trim() })} />
        <FormField label="User ID" name="userId" placeholder="Nhập UUID" pattern={uuidInputPattern}
          title="Nhập UUID của chủ tài khoản" value={draft.userId}
          onChange={(e) => setDraft({ ...draft, userId: e.currentTarget.value.trim() })} />
        <div className="form-field"><label htmlFor="account-status">Trạng thái giao dịch VND</label>
          <select id="account-status" className="form-input" value={draft.status}
            onChange={(e) => setDraft({ ...draft, status: e.currentTarget.value })}>
            <option value="">Tất cả</option><option value="ACTIVE">Cho phép giao dịch</option><option value="FROZEN">Đã khóa giao dịch</option>
          </select>
        </div>
        <button className="primary-link history-apply" type="submit">Tìm kiếm</button>
      </form>
      <button type="button" className="secondary-button" onClick={() => setQuery({ ...query })}>Làm mới danh sách</button>
      {statusError && <p role="alert">{statusError}</p>}
      {!view && <PageState variant="loading" title="Đang tải danh sách tài khoản" />}
      {view && 'error' in view && <PageState variant="error" title="Không tải được tài khoản" description={view.error}
        action={<button className="secondary-button" onClick={() => setQuery({ ...query })}>Thử lại</button>} />}
      {data && meta && (data.data.items.length === 0
        ? <PageState variant="empty" title="Không tìm thấy tài khoản" description="Hãy kiểm tra hoặc thay đổi bộ lọc." />
        : <div className="history-list">
            <div className="admin-account-scroll"><table className="admin-account-table">
              <caption className="visually-hidden">Kết quả tra cứu tài khoản</caption>
              <thead><tr><th>Số tài khoản</th><th>Chủ tài khoản</th><th>Số dư</th><th>Đăng nhập</th><th>Giao dịch VND</th><th><span className="visually-hidden">Thao tác</span></th></tr></thead>
              <tbody>{data.data.items.map((account) => <tr key={account.id}>
                <td>{account.accountNumber}</td><td>{account.accountName}</td><td>{formatVnd(account.balance)}</td>
                <td><LoginStatusBadge status={loginStatuses.find((status) => status.userId === account.userId)} /></td>
                <td><AccountStatusBadge status={account.status} /></td>
                <td><Link className="history-detail-link" to={account.id}>Chi tiết<span className="visually-hidden"> tài khoản {account.accountNumber}</span></Link></td>
              </tr>)}</tbody>
            </table></div>
            <div className="history-pagination">
              <p role="status">{meta.totalItems} tài khoản · Trang {meta.page} / {meta.totalPages}</p>
              <nav aria-label="Phân trang tài khoản">
                <button className="secondary-button" disabled={meta.page <= 1} onClick={() => setQuery({ ...query, page: meta.page - 1 })}>Trang trước</button>
                <button className="secondary-button" disabled={meta.page >= meta.totalPages} onClick={() => setQuery({ ...query, page: meta.page + 1 })}>Trang sau</button>
              </nav>
            </div>
          </div>)}
    </section>
  );
}

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import type { Account, AccountAuditEntry, AdminLoginStatus, PaginatedResponse } from '../../shared/api/contracts';
import { formatVnd } from '../../shared/format/format-vnd';
import { useSession } from '../../shared/session/SessionProvider';
import { PageState } from '../../shared/ui/PageState';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { TransferDateTime } from '../transfers/TransferHistoryPage';
import { AccountStatusBadge, LoginStatusBadge } from './AdminAccountsPage';
import { getAdminLoginStatuses } from '../auth/auth-api';
import { changeAccountStatus, getAdminAccount, listAdminAccountAudit } from './account-api';

type AuditView = { data: PaginatedResponse<AccountAuditEntry> } | { error: string };

function AccountStatusHistory({ id, token }: { id: string; token: string }) {
  const [request, setRequest] = useState({ page: 1 });
  const [result, setResult] = useState<{ request: typeof request; view: AuditView }>();
  const view = result?.request === request ? result.view : undefined;

  useEffect(() => {
    let active = true;
    listAdminAccountAudit(token, id, request.page).then(
      (data) => { if (active) setResult({ request, view: { data } }); },
      (error: unknown) => {
        if (active) setResult({ request, view: { error: error instanceof Error ? error.message : 'Vui lòng thử lại.' } });
      },
    );
    return () => { active = false; };
  }, [id, token, request]);

  const response = view && 'data' in view ? view.data : undefined;
  return (
    <section className="transfer-card transfer-detail-card" aria-labelledby="account-status-history">
      <h2 id="account-status-history">Lịch sử khóa và mở khóa</h2>
      {!view && <PageState variant="loading" title="Đang tải lịch sử trạng thái" />}
      {view && 'error' in view && (
        <PageState variant="error" title="Không tải được lịch sử trạng thái" description={view.error}
          action={<button type="button" className="secondary-button" onClick={() => setRequest({ page: request.page })}>Thử lại</button>} />
      )}
      {response?.data.items.length === 0 && <PageState variant="empty" title="Chưa có thay đổi trạng thái" />}
      {response?.data.items.map((entry) => (
        <dl key={entry.id} className="transfer-details">
          <div><dt>Thời gian</dt><dd><TransferDateTime value={entry.createdAt} /></dd></div>
          <div><dt>Trạng thái trước</dt><dd><AccountStatusBadge status={entry.oldStatus} /></dd></div>
          <div><dt>Trạng thái sau</dt><dd><AccountStatusBadge status={entry.newStatus} /></dd></div>
          <div><dt>Người thao tác</dt><dd className="transfer-reference">{entry.actorId}</dd></div>
          <div><dt>Lý do</dt><dd>{entry.reason}</dd></div>
        </dl>
      ))}
      {response && response.meta.totalPages > 1 && (
        <div className="history-pagination">
          <p role="status">Trang {response.meta.page} / {response.meta.totalPages}</p>
          <nav aria-label="Phân trang lịch sử trạng thái">
            <button type="button" className="secondary-button" disabled={response.meta.page <= 1}
              onClick={() => setRequest({ page: response.meta.page - 1 })}>Trang trước</button>
            <button type="button" className="secondary-button" disabled={response.meta.page >= response.meta.totalPages}
              onClick={() => setRequest({ page: response.meta.page + 1 })}>Trang sau</button>
          </nav>
        </div>
      )}
    </section>
  );
}

function AccountDetail({ id, token }: { id: string; token: string }) {
  const [account, setAccount] = useState<Account>();
  const [loginStatus, setLoginStatus] = useState<AdminLoginStatus>();
  const [statusError, setStatusError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [auditRevision, setAuditRevision] = useState(0);
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; message: string }>();
  const active = account?.status === 'ACTIVE';
  const action = active ? 'Khóa giao dịch VND' : 'Mở khóa giao dịch VND';

  useEffect(() => {
    if (!account) return;
    let current = true;
    setLoginStatus(undefined);
    setStatusError('');
    void getAdminLoginStatuses(token, [account.userId]).then(
      (statuses) => { if (current) setLoginStatus(statuses[0]); },
      (error: unknown) => {
        if (current) setStatusError(error instanceof Error ? error.message : 'Chưa tải được trạng thái đăng nhập.');
      },
    );
    return () => { current = false; };
  }, [account?.userId, token, attempt]);

  useEffect(() => {
    const refresh = () => setAttempt((current) => current + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  useEffect(() => {
    let mounted = true;
    getAdminAccount(token, id).then(
      (data) => { if (mounted) setAccount(data); },
      (error: unknown) => { if (mounted) setLoadError(error instanceof Error ? error.message : 'Vui lòng thử lại.'); },
    );
    return () => { mounted = false; };
  }, [id, token, attempt]);

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account || busy.current) return;
    const normalized = reason.normalize('NFC').trim();
    if ([...normalized].length < 5 || [...normalized].length > 500) {
      setNotice({ tone: 'error', message: 'Nhập lý do từ 5 đến 500 ký tự.' });
      return;
    }
    busy.current = true;
    setSaving(true);
    setNotice(undefined);
    try {
      const updated = await changeAccountStatus(token, id, { status: active ? 'FROZEN' : 'ACTIVE', reason: normalized });
      setAccount(updated);
      setAuditRevision((revision) => revision + 1);
      setEditing(false);
      setReason('');
      setNotice({ tone: 'success', message: active ? 'Đã khóa tài khoản.' : 'Đã mở khóa tài khoản.' });
    } catch (error) {
      setNotice({ tone: 'error', message: error instanceof Error ? error.message : 'Không cập nhật được trạng thái.' });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return <section className="transfer-detail-page">
    <header><h1>Chi tiết tài khoản</h1><Link to="..">Quay lại danh sách tài khoản</Link></header>
    <button type="button" className="secondary-button" onClick={() => setAttempt((current) => current + 1)}>Làm mới thông tin</button>
    {loadError ? <PageState variant="error" title="Không tải được tài khoản" description={loadError}
      action={<button className="secondary-button" onClick={() => { setLoadError(''); setAttempt(attempt + 1); }}>Thử lại</button>} />
      : !account && <PageState variant="loading" title="Đang tải chi tiết tài khoản" />}
    {account && <div className="transfer-card transfer-detail-card">
      <div className="transfer-detail-summary"><h2>{account.accountName}</h2>
        <p className="transfer-detail-total">{formatVnd(account.balance)}</p></div>
      <dl className="transfer-details">
        <div><dt>Đăng nhập</dt><dd><LoginStatusBadge status={loginStatus} /></dd></div>
        {loginStatus?.loginLockedAt && <div><dt>Thời điểm khóa đăng nhập</dt><dd><TransferDateTime value={loginStatus.loginLockedAt} /></dd></div>}
        <div><dt>Giao dịch VND</dt><dd><AccountStatusBadge status={account.status} /></dd></div>
        <div><dt>Số tài khoản</dt><dd>{account.accountNumber}</dd></div>
        <div><dt>Account ID</dt><dd className="transfer-reference">{account.id}</dd></div>
        <div><dt>User ID</dt><dd className="transfer-reference">{account.userId}</dd></div>
        <div><dt>Loại tiền</dt><dd>{account.currency}</dd></div>
        <div><dt>Ngày mở</dt><dd><TransferDateTime value={account.createdAt} /></dd></div>
      </dl>
      {statusError && <RequestNotice tone="error">{statusError}</RequestNotice>}
      {notice && <RequestNotice tone={notice.tone}>{notice.message}</RequestNotice>}
      {editing ? <form className="admin-status-form" onSubmit={confirm}>
        <h3>{action}</h3>
        <p>{active ? 'Tài khoản sẽ tạm dừng cả gửi và nhận tiền.' : 'Tài khoản sẽ được gửi và nhận tiền trở lại.'}</p>
        <div className="form-field"><label htmlFor="status-reason">Lý do hiển thị cho khách hàng (5–500 ký tự)</label>
          <textarea autoFocus required id="status-reason" className="form-input" value={reason} disabled={saving}
            onChange={(e) => setReason(e.currentTarget.value)} /></div>
        <div className="transfer-actions">
          <button type="button" className="secondary-button" disabled={saving} onClick={() => { setEditing(false); setReason(''); setNotice(undefined); }}>Hủy</button>
          <button type="submit" className="primary-link" disabled={saving}>{saving ? 'Đang lưu…' : active ? 'Xác nhận khóa' : 'Xác nhận mở khóa'}</button>
        </div>
      </form> : <div><button className="secondary-button" onClick={() => { setEditing(true); setNotice(undefined); }}>{action}</button></div>}
    </div>}
    {account && <AccountStatusHistory key={auditRevision} id={id} token={token} />}
  </section>;
}

export function AdminAccountDetailPage() {
  const { accountId } = useParams();
  const { session } = useSession();
  if (!accountId || !session) return null;
  return <AccountDetail key={accountId} id={accountId} token={session.accessToken} />;
}

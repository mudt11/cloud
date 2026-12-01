import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import type { Account } from '../../shared/api/contracts';
import { formatVnd } from '../../shared/format/format-vnd';
import { useSession } from '../../shared/session/SessionProvider';
import { PageState } from '../../shared/ui/PageState';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { TransferDateTime } from '../transfers/TransferHistoryPage';
import { AccountStatusBadge } from './AdminAccountsPage';
import { changeAccountStatus, getAdminAccount } from './account-api';

function AccountDetail({ id, token }: { id: string; token: string }) {
  const [account, setAccount] = useState<Account>();
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; message: string }>();
  const active = account?.status === 'ACTIVE';
  const action = active ? 'Khóa tài khoản' : 'Mở khóa tài khoản';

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
    {loadError ? <PageState variant="error" title="Không tải được tài khoản" description={loadError}
      action={<button className="secondary-button" onClick={() => { setLoadError(''); setAttempt(attempt + 1); }}>Thử lại</button>} />
      : !account && <PageState variant="loading" title="Đang tải chi tiết tài khoản" />}
    {account && <div className="transfer-card transfer-detail-card">
      <div className="transfer-detail-summary"><h2>{account.accountName}</h2><AccountStatusBadge status={account.status} />
        <p className="transfer-detail-total">{formatVnd(account.balance)}</p></div>
      <dl className="transfer-details">
        <div><dt>Số tài khoản</dt><dd>{account.accountNumber}</dd></div>
        <div><dt>Account ID</dt><dd className="transfer-reference">{account.id}</dd></div>
        <div><dt>User ID</dt><dd className="transfer-reference">{account.userId}</dd></div>
        <div><dt>Loại tiền</dt><dd>{account.currency}</dd></div>
        <div><dt>Ngày mở</dt><dd><TransferDateTime value={account.createdAt} /></dd></div>
      </dl>
      {notice && <RequestNotice tone={notice.tone}>{notice.message}</RequestNotice>}
      {editing ? <form className="admin-status-form" onSubmit={confirm}>
        <h3>{action}</h3>
        <p>{active ? 'Tài khoản sẽ tạm dừng cả gửi và nhận tiền.' : 'Tài khoản sẽ được gửi và nhận tiền trở lại.'}</p>
        <div className="form-field"><label htmlFor="status-reason">Lý do (5–500 ký tự)</label>
          <textarea autoFocus required id="status-reason" className="form-input" value={reason} disabled={saving}
            onChange={(e) => setReason(e.currentTarget.value)} /></div>
        <div className="transfer-actions">
          <button type="button" className="secondary-button" disabled={saving} onClick={() => { setEditing(false); setReason(''); setNotice(undefined); }}>Hủy</button>
          <button type="submit" className="primary-link" disabled={saving}>{saving ? 'Đang lưu…' : active ? 'Xác nhận khóa' : 'Xác nhận mở khóa'}</button>
        </div>
      </form> : <div><button className="secondary-button" onClick={() => { setEditing(true); setNotice(undefined); }}>{action}</button></div>}
    </div>}
  </section>;
}

export function AdminAccountDetailPage() {
  const { accountId } = useParams();
  const { session } = useSession();
  if (!accountId || !session) return null;
  return <AccountDetail key={accountId} id={accountId} token={session.accessToken} />;
}

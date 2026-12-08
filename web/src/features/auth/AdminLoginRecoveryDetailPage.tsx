import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import type { Account, AdminLoginRecoveryDetail, RecoveryDecision } from '../../shared/api/contracts';
import { ApiError } from '../../shared/api/client';
import { useSession } from '../../shared/session/SessionProvider';
import { PageState } from '../../shared/ui/PageState';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { AccountStatusBadge, LoginStatusBadge } from '../accounts/AdminAccountsPage';
import { listAdminAccounts } from '../accounts/account-api';
import { TransferDateTime } from '../transfers/TransferHistoryPage';
import { getLoginRecoveryDetail, reviewLoginRecoveryRequest } from './auth-api';

const statusLabels = {
  PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt, chờ xác minh OTP', REJECTED: 'Đã từ chối',
  VERIFIED: 'Đã xác minh OTP, chờ đặt mật khẩu', COMPLETED: 'Đã hoàn tất',
} as const;

function RecoveryDetail({ id, token }: { id: string; token: string }) {
  const [detail, setDetail] = useState<AdminLoginRecoveryDetail>();
  const [problem, setProblem] = useState('');
  const [accounts, setAccounts] = useState<Account[]>();
  const [accountError, setAccountError] = useState('');
  const [revision, setRevision] = useState(0);
  const [decision, setDecision] = useState<RecoveryDecision>();
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let current = true;
    setProblem('');
    setDetail(undefined);
    setAccounts(undefined);
    setAccountError('');
    void getLoginRecoveryDetail(token, id).then(async (data) => {
      if (!current) return;
      setDetail(data);
      try {
        const linked = await listAdminAccounts(token, { userId: data.user.id, page: 1 });
        if (current) setAccounts(linked.data.items);
      } catch (error) {
        if (current) setAccountError(error instanceof Error ? error.message : 'Chưa tải được tài khoản VND.');
      }
    }, (error: unknown) => {
      if (current) setProblem(error instanceof Error ? error.message : 'Chưa tải được hồ sơ.');
    });
    return () => { current = false; };
  }, [id, token, revision]);

  async function confirm() {
    if (!decision || busy.current || !detail) return;
    busy.current = true;
    setSaving(true);
    setProblem('');
    try {
      await reviewLoginRecoveryRequest(token, id, decision);
      setNotice(decision === 'APPROVED'
        ? 'Đã duyệt yêu cầu. Khách hàng có thể xác minh OTP và đặt mật khẩu mới.'
        : 'Đã từ chối yêu cầu mở khóa.');
      setDecision(undefined);
      setRevision((value) => value + 1);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Chưa xử lý được yêu cầu.');
      if (error instanceof ApiError && error.status === 409) {
        setDecision(undefined);
        setRevision((value) => value + 1);
      }
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const canReview = detail?.canReview && new Date(detail.expiresAt).getTime() > Date.now();
  return (
    <section className="transfer-detail-page">
      <header>
        <h1>Chi tiết yêu cầu mở khóa</h1>
        <Link to="/quan-tri/khoi-phuc-dang-nhap">Về danh sách yêu cầu</Link>
      </header>
      <button type="button" className="secondary-button" disabled={saving} onClick={() => {
        setDecision(undefined);
        setRevision((value) => value + 1);
      }}>Làm mới hồ sơ</button>
      {notice && <RequestNotice tone="success">{notice}</RequestNotice>}
      {problem && <RequestNotice tone="error">{problem}</RequestNotice>}
      {!detail && !problem && <PageState variant="loading" title="Đang tải hồ sơ mở khóa" />}
      {detail && (
        <>
          <section className="transfer-card transfer-detail-card" aria-labelledby="recovery-request">
            <h2 id="recovery-request">Thông tin yêu cầu</h2>
            <dl className="transfer-details">
              <div><dt>Mã yêu cầu</dt><dd className="transfer-reference">{detail.id}</dd></div>
              <div><dt>Trạng thái yêu cầu</dt><dd>{statusLabels[detail.status]}</dd></div>
              <div><dt>Thời điểm gửi</dt><dd><TransferDateTime value={detail.createdAt} /></dd></div>
              <div><dt>Hạn xử lý</dt><dd><TransferDateTime value={detail.expiresAt} /></dd></div>
              {detail.reviewedAt && <div><dt>Thời điểm xét duyệt</dt><dd><TransferDateTime value={detail.reviewedAt} /></dd></div>}
              {detail.reviewedBy && <div><dt>ADMIN xử lý</dt><dd className="transfer-reference">{detail.reviewedBy}</dd></div>}
            </dl>
            <p>Email, số điện thoại và đủ 12 số CCCD đã được đối chiếu khớp khi hệ thống tiếp nhận yêu cầu.</p>
          </section>
          <section className="transfer-card transfer-detail-card" aria-labelledby="recovery-profile">
            <h2 id="recovery-profile">Hồ sơ đã đăng ký</h2>
            <dl className="transfer-details">
              <div><dt>Họ và tên</dt><dd>{detail.user.fullName ?? detail.user.displayName}</dd></div>
              <div><dt>Tên hiển thị</dt><dd>{detail.user.displayName}</dd></div>
              <div><dt>User ID</dt><dd className="transfer-reference">{detail.user.id}</dd></div>
              <div><dt>Email</dt><dd>{detail.user.email}</dd></div>
              <div><dt>Số điện thoại</dt><dd>{detail.user.phoneNumber ?? 'Chưa có dữ liệu'}</dd></div>
              <div><dt>Ngày sinh</dt><dd>{detail.user.dateOfBirth ?? 'Chưa có dữ liệu'}</dd></div>
              <div><dt>CCCD</dt><dd>{detail.user.identityLastFour ? '••••••••' + detail.user.identityLastFour : 'Chưa có dữ liệu'}</dd></div>
              <div><dt>Ngày đăng ký</dt><dd><TransferDateTime value={detail.user.createdAt} /></dd></div>
              <div><dt>Đăng nhập hiện tại</dt><dd><LoginStatusBadge status={{ userId: detail.user.id, loginLockedAt: detail.user.loginLockedAt }} /></dd></div>
              {detail.user.loginLockedAt && <div><dt>Thời điểm khóa hiện tại</dt><dd><TransferDateTime value={detail.user.loginLockedAt} /></dd></div>}
            </dl>
          </section>
          <section className="transfer-card transfer-detail-card" aria-labelledby="recovery-accounts">
            <h2 id="recovery-accounts">Tài khoản VND liên kết</h2>
            {accountError && <RequestNotice tone="error">{accountError}</RequestNotice>}
            {!accounts && !accountError && <PageState variant="loading" title="Đang tải tài khoản liên kết" />}
            {accounts?.length === 0 && <p>Khách hàng chưa mở tài khoản VND.</p>}
            {accounts?.map((account) => (
              <dl className="transfer-details" key={account.id}>
                <div><dt>Số tài khoản</dt><dd><Link to={'/quan-tri/tai-khoan/' + account.id}>{account.accountNumber}</Link></dd></div>
                <div><dt>Tên tài khoản</dt><dd>{account.accountName}</dd></div>
                <div><dt>Giao dịch VND</dt><dd><AccountStatusBadge status={account.status} /></dd></div>
              </dl>
            ))}
          </section>
          <section className="transfer-card transfer-detail-card" aria-labelledby="recovery-review">
            <h2 id="recovery-review">Xét duyệt</h2>
            {canReview ? (
              <>
                <p>Kiểm tra hồ sơ và tài khoản liên kết trước khi xác nhận quyết định.</p>
                {decision ? (
                  <div>
                    <p>{decision === 'APPROVED' ? 'Xác nhận duyệt yêu cầu mở khóa?' : 'Xác nhận từ chối yêu cầu mở khóa?'}</p>
                    <div className="profile-form-actions">
                      <button type="button" className="secondary-button" disabled={saving} onClick={() => setDecision(undefined)}>Hủy</button>
                      <button type="button" className="primary-link" disabled={saving} onClick={() => void confirm()}>
                        {saving ? 'Đang xử lý…' : 'Xác nhận'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="profile-form-actions">
                    <button type="button" className="secondary-button" onClick={() => setDecision('REJECTED')}>Từ chối</button>
                    <button type="button" className="primary-link" onClick={() => setDecision('APPROVED')}>Duyệt yêu cầu</button>
                  </div>
                )}
              </>
            ) : <p>Yêu cầu đã được xử lý hoặc hết hiệu lực. Chọn Làm mới hồ sơ để xem trạng thái mới nhất.</p>}
          </section>
        </>
      )}
    </section>
  );
}

export function AdminLoginRecoveryDetailPage() {
  const { requestId } = useParams();
  const { session } = useSession();
  if (!requestId || !session) return null;
  return <RecoveryDetail key={requestId} id={requestId} token={session.accessToken} />;
}

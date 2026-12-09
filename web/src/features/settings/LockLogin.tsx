import { useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError } from '../../shared/api/client';
import { useSession } from '../../shared/session/SessionProvider';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { lockLogin } from '../auth/auth-api';

export function LockLogin() {
  const title = useId();
  const { session, signOut } = useSession();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState('');

  async function confirm() {
    if (!session || pending) return;
    setPending(true);
    setProblem('');
    try {
      await lockLogin(session.accessToken);
      signOut();
      navigate('/dang-nhap', { replace: true, state: { loginLockedEmail: session.user.email } });
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : 'Chưa khóa được đăng nhập. Vui lòng thử lại.');
      setPending(false);
    }
  }

  return (
    <section className="profile-card" aria-labelledby={title}>
      <h2 id={title}>Tạm khóa đăng nhập</h2>
      {confirming ? (
        <div className="profile-form" aria-busy={pending}>
          <p>Tất cả phiên đăng nhập sẽ hết hiệu lực. Để vào lại MiniBank, bạn cần gửi yêu cầu mở khóa và đặt mật khẩu mới.</p>
          {problem && <RequestNotice tone="error">{problem}</RequestNotice>}
          <div className="profile-form-actions">
            <button type="button" className="secondary-button" disabled={pending} onClick={() => {
              setProblem('');
              setConfirming(false);
            }}>Hủy</button>
            <button type="button" className="primary-link" disabled={pending} onClick={() => void confirm()}>
              {pending ? 'Đang khóa…' : 'Xác nhận khóa đăng nhập'}
            </button>
          </div>
        </div>
      ) : (
        <div className="settings-row">
          <p>Dùng khi cần ngăn truy cập MiniBank bằng tài khoản của bạn.</p>
          <button type="button" className="secondary-button" onClick={() => setConfirming(true)}>Tạm khóa đăng nhập</button>
        </div>
      )}
    </section>
  );
}

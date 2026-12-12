import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { ApiError } from '../../shared/api/client';
import { destinationForRole, useSession } from '../../shared/session/SessionProvider';
import { AuthForm } from '../../shared/ui/AuthForm';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { loginUser } from './auth-api';

export function LoginPage() {
  const { expired, signIn } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const loginState = location.state as { registeredEmail?: string; passwordRecovered?: boolean; passwordOnly?: boolean; loginLockedEmail?: string } | null;
  const registeredEmail = loginState?.registeredEmail;
  const [showLoginRecovery, setShowLoginRecovery] = useState(Boolean(loginState?.loginLockedEmail));

  return (
    <section className="identity-view">
      <h1>Đăng nhập MiniBank</h1>
      <p className="page-description">Xem và quản lý tài khoản VND của bạn.</p>
      {registeredEmail && (
        <RequestNotice tone="success">
          Đã tạo tài khoản đăng nhập. Đăng nhập để mở tài khoản VND.
        </RequestNotice>
      )}
      {expired && <RequestNotice tone="error">Phiên đã hết hạn. Vui lòng đăng nhập lại.</RequestNotice>}
      {loginState?.passwordRecovered && (
        <RequestNotice tone="success">{loginState.passwordOnly ? 'Đã đổi mật khẩu. Hãy đăng nhập bằng mật khẩu mới.' : 'Đã mở khóa. Hãy đăng nhập bằng mật khẩu mới.'}</RequestNotice>
      )}
      <AuthForm
        mode="login"
        initialEmail={registeredEmail ?? loginState?.loginLockedEmail}
        onEmailChange={() => setShowLoginRecovery(false)}
        submit={async ({ email, password }) => {
          setShowLoginRecovery(false);
          try {
            const result = await loginUser({ email, password });
            signIn(result);
            navigate(destinationForRole(result.user.role), { replace: true });
          } catch (error) {
            setShowLoginRecovery(error instanceof ApiError && error.code === 'LOGIN_LOCKED');
            throw error;
          }
        }}
      />
      <p className="identity-footer"><Link to="/quen-mat-khau">Quên mật khẩu?</Link></p>
      {showLoginRecovery && (
        <p className="identity-footer"><Link to="/mo-khoa-dang-nhap">Yêu cầu mở khóa đăng nhập</Link></p>
      )}
      <p className="identity-footer">Chưa có tài khoản? <Link to="/dang-ky">Đăng ký</Link></p>
    </section>
  );
}

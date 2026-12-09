import { Link, useNavigate } from 'react-router';
import { RegistrationSteps } from './RegistrationSteps';
import { registerUser } from './auth-api';

export function RegisterPage() {
  const navigate = useNavigate();

  return (
    <section className="identity-view registration-view">
      <h1>Đăng ký MiniBank</h1>
      <p className="page-description">
        Sau khi đăng nhập, bạn có thể mở tài khoản VND mô phỏng.
      </p>
      <RegistrationSteps
        submit={async (input) => {
          const user = await registerUser(input);
          navigate('/dang-nhap', { replace: true, state: { registeredEmail: user.email } });
        }}
      />
      <p className="identity-footer">Đã có tài khoản? <Link to="/dang-nhap">Đăng nhập</Link></p>
    </section>
  );
}

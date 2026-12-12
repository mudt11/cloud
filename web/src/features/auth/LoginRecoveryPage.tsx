import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError } from '../../shared/api/client';
import type { RecoveryChannel } from '../../shared/api/contracts';
import { validateUserField } from '../../shared/api/user-validation';
import { FormField } from '../../shared/ui/FormField';
import { SmartPinInput } from '../../shared/ui/SmartPinInput';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { getRecoveryStatus, resetRecoveredPassword, sendRecoveryOtp, startLoginRecovery, verifyRecoveryOtp } from './auth-api';

type RecoveryStep =
  | { name: 'identity' }
  | { name: 'waiting' | 'channel' | 'closed'; id: string; requestToken: string; expiresAt: string }
  | { name: 'otp'; id: string; requestToken: string; expiresAt: string; otpExpiresAt: string }
  | { name: 'password'; id: string; requestToken: string; resetToken: string; expiresAt: string };

export function LoginRecoveryPage({ purpose = 'unlock' }: { purpose?: 'unlock' | 'password' }) {
  const navigate = useNavigate();
  const [step, setStep] = useState<RecoveryStep>({ name: 'identity' });
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState('');
  const [channel, setChannel] = useState<RecoveryChannel>('EMAIL');
  const [otp, setOtp] = useState('');

  async function run(action: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setProblem('');
    try {
      await action();
    } catch (error) {
      if (step.name !== 'identity' && error instanceof ApiError && error.code === 'RECOVERY_REQUEST_INVALID') {
        setStep({ ...step, name: 'closed' });
      }
      setProblem(error instanceof ApiError ? error.message : 'Chưa thực hiện được yêu cầu. Vui lòng thử lại.');
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void run(async () => {
      switch (step.name) {
        case 'identity': {
          const result = await startLoginRecovery({
            email: String(values.get('email')).trim(),
            phoneNumber: String(values.get('phoneNumber')).trim(),
            identityNumber: String(values.get('identityNumber')).trim(),
          }, purpose);
          setStep({ ...result, name: result.status === 'APPROVED' ? 'channel' : 'waiting' });
          break;
        }
        case 'waiting': {
          const result = await getRecoveryStatus(step.requestToken, purpose);
          if (result.status === 'APPROVED') setStep({ ...step, name: 'channel' });
          else if (result.status !== 'PENDING') {
            setStep({ ...step, name: 'closed' });
            setProblem(result.status === 'REJECTED'
              ? 'Quản trị viên đã từ chối yêu cầu này.' : 'Yêu cầu này đã hết hiệu lực.');
          }
          break;
        }
        case 'channel': {
          const result = await sendRecoveryOtp(step.requestToken, channel, purpose);
          setOtp('');
          setStep({ ...step, name: 'otp', otpExpiresAt: result.expiresAt });
          break;
        }
        case 'otp': {
          const result = await verifyRecoveryOtp(step.requestToken, String(values.get('otp')), purpose);
          setStep({ ...step, ...result, name: 'password' });
          break;
        }
        case 'password': {
          const password = String(values.get('newPassword'));
          const invalid = validateUserField('password', password, 'register');
          if (invalid || password !== values.get('confirmPassword')) {
            setProblem(invalid ?? 'Hai mật khẩu mới chưa khớp.');
            return;
          }
          await resetRecoveredPassword(step.requestToken, step.resetToken, password, purpose);
          navigate('/dang-nhap', { replace: true, state: { passwordRecovered: true, passwordOnly: purpose === 'password' } });
          break;
        }
        case 'closed':
          break;
      }
    });
  }

  function restart() {
    setProblem('');
    setStep({ name: 'identity' });
  }

  return (
    <section className="identity-view">
      <h1>{purpose === 'password' ? 'Quên mật khẩu' : 'Mở khóa đăng nhập'}</h1>
      {step.name === 'closed' ? (
        <>
          <RequestNotice tone="error">{problem}</RequestNotice>
          <button type="button" className="secondary-button" onClick={restart}>Tạo yêu cầu mới</button>
        </>
      ) : (
        <form key={step.name === 'otp' ? step.otpExpiresAt : step.name} className="profile-form" onSubmit={submit} aria-busy={pending}>
          {step.name === 'identity' && (
            <>
              <p className="page-description">{purpose === 'password'
                ? 'Nhập đúng email, số điện thoại và CCCD đã đăng ký để chọn kênh nhận OTP đổi mật khẩu.'
                : 'Nhập thông tin đã đăng ký để gửi yêu cầu cho quản trị viên.'}</p>
              <FormField label="Email" name="email" type="email" autoComplete="email" maxLength={254} required />
              <FormField label="Số điện thoại" name="phoneNumber" type="tel" autoComplete="tel" maxLength={32} required />
              <FormField label="CCCD" name="identityNumber" inputMode="numeric" autoComplete="off"
                pattern="[0-9]{12}" maxLength={12} hint="Nhập đủ 12 số." required />
            </>
          )}
          {step.name === 'waiting' && (
            <RequestNotice tone="success">
              Yêu cầu đang chờ duyệt. Giữ trang này mở và chọn Kiểm tra trạng thái sau khi quản trị viên xử lý.
            </RequestNotice>
          )}
          {step.name === 'channel' && (
            <fieldset>
              <legend>Chọn kênh nhận OTP đã đăng ký</legend>
              <label><input type="radio" name="channel" value="EMAIL" checked={channel === 'EMAIL'}
                onChange={() => setChannel('EMAIL')} /> Email</label>
              {' '}
              <label><input type="radio" name="channel" value="SMS" checked={channel === 'SMS'}
                onChange={() => setChannel('SMS')} /> SMS</label>
              <p className="field-message">Trong bản demo, mã xuất hiện ở terminal của User Service.</p>
            </fieldset>
          )}
          {step.name === 'otp' && (
            <>
              <p className="page-description">Lấy mã 6 số trong terminal User Service. Mã hết hạn lúc{' '}
                {new Date(step.otpExpiresAt).toLocaleTimeString('vi-VN')}.</p>
              <SmartPinInput label="Mã OTP" name="otp" autoComplete="one-time-code"
                masked={false} value={otp} onChange={setOtp} readOnly={pending} autoFocus />
              <button type="button" className="secondary-button" disabled={pending}
                onClick={() => void run(async () => {
                  const result = await sendRecoveryOtp(step.requestToken, channel, purpose);
                  setOtp('');
                  setStep({ ...step, otpExpiresAt: result.expiresAt });
                })}>Lấy mã mới</button>
            </>
          )}
          {step.name === 'password' && (
            <>
              <p className="field-message">Đặt mật khẩu trước {new Date(step.expiresAt).toLocaleTimeString('vi-VN')}.</p>
              <FormField label="Mật khẩu mới" name="newPassword" type="password" autoComplete="new-password"
                hint="Dùng từ 12 đến 128 ký tự." required />
              <FormField label="Nhập lại mật khẩu mới" name="confirmPassword" type="password" autoComplete="new-password" required />
            </>
          )}
          {'id' in step && <p className="field-message">Mã yêu cầu <code>{step.id}</code></p>}
          {problem && <RequestNotice tone="error">{problem}</RequestNotice>}
          <button className="primary-link form-submit" type="submit" disabled={pending}>
            {pending ? 'Đang xử lý…' : {
              identity: purpose === 'password' ? 'Xác minh thông tin' : 'Gửi yêu cầu mở khóa', waiting: 'Kiểm tra trạng thái', channel: 'Lấy mã OTP',
              otp: 'Xác minh OTP', password: purpose === 'password' ? 'Đặt mật khẩu mới' : 'Đặt mật khẩu và mở khóa',
            }[step.name]}
          </button>
          {step.name !== 'identity' && (
            <button type="button" className="secondary-button" disabled={pending} onClick={restart}>Tạo yêu cầu khác</button>
          )}
        </form>
      )}
      <p className="identity-footer"><Link to="/dang-nhap">Về trang đăng nhập</Link></p>
      {purpose === 'password' && <p className="identity-footer">Nếu đã khóa đăng nhập, hãy <Link to="/mo-khoa-dang-nhap">gửi yêu cầu mở khóa</Link>.</p>}
    </section>
  );
}

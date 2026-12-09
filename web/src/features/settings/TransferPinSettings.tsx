import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { TransferPinStatus } from '../../shared/api/contracts';
import { useSession } from '../../shared/session/SessionProvider';
import { FormField } from '../../shared/ui/FormField';
import { SmartPinInput } from '../../shared/ui/SmartPinInput';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import {
  changeTransferPin, getTransferPinStatus, resetTransferPin, sendPinResetOtp,
  setupTransferPin, verifyPinResetOtp,
} from '../auth/auth-api';

type Mode = 'view' | 'setup' | 'change' | 'recover' | 'otp' | 'reset';

export function TransferPinSettings() {
  const { session } = useSession();
  const token = session?.accessToken;
  const [status, setStatus] = useState<TransferPinStatus>();
  const [mode, setMode] = useState<Mode>('view');
  const [revision, setRevision] = useState(0);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [currentPin, setCurrentPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [otp, setOtp] = useState('');
  const [channel, setChannel] = useState<'EMAIL' | 'SMS'>('EMAIL');
  const [request, setRequest] = useState<{ id: string; requestToken: string; expiresAt: string }>();
  const [reset, setReset] = useState<{ resetToken: string; expiresAt: string }>();

  useEffect(() => {
    if (!token) return;
    let active = true;
    void getTransferPinStatus(token).then(
      (value) => { if (active) setStatus(value); },
      (error: unknown) => { if (active) setProblem(error instanceof Error ? error.message : 'Chưa tải được PIN.'); },
    );
    return () => { active = false; };
  }, [token, revision]);

  function edit(next: Mode) {
    setPassword('');
    setCurrentPin('');
    setPin('');
    setConfirmation('');
    setOtp('');
    setRequest(undefined);
    setReset(undefined);
    setProblem('');
    setNotice('');
    setMode(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || busy.current) return;
    if (['setup', 'change', 'reset'].includes(mode) && (pin !== confirmation || !/^[0-9]{6}$/.test(pin))) {
      setProblem('Nhập PIN gồm 6 số và xác nhận trùng khớp.');
      return;
    }
    busy.current = true;
    setPending(true);
    setProblem('');
    try {
      if (mode === 'recover') {
        setRequest(await sendPinResetOtp(token, password, channel));
        setPassword('');
        setMode('otp');
        return;
      }
      if (mode === 'otp' && request) {
        setReset(await verifyPinResetOtp(token, request.requestToken, otp));
        setOtp('');
        setMode('reset');
        return;
      }
      if (mode === 'setup') await setupTransferPin(token, password, pin);
      else if (mode === 'change') await changeTransferPin(token, password, currentPin, pin);
      else if (mode === 'reset' && request && reset) await resetTransferPin(token, request.requestToken, reset.resetToken, pin);
      else return;
      edit('view');
      setNotice('Đã lưu PIN mới. Chức năng chuyển tiền đã sẵn sàng.');
      setRevision((value) => value + 1);
    } catch (error) {
      setPassword('');
      setCurrentPin('');
      setOtp('');
      setProblem(error instanceof Error ? error.message : 'Chưa xử lý được yêu cầu PIN.');
      setRevision((value) => value + 1);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const choosingPin = ['setup', 'change', 'reset'].includes(mode);
  return (
    <section className="profile-card" aria-labelledby="transfer-pin-settings">
      <h2 id="transfer-pin-settings">PIN xác thực chuyển tiền</h2>
      {status && <p role="status">{status.locked ? 'Đã khóa chuyển tiền sau 5 lần sai PIN.'
        : status.configured ? 'Đã thiết lập PIN. Còn ' + status.remainingAttempts + ' lượt thử.'
        : 'Chưa thiết lập PIN chuyển tiền.'}</p>}
      {problem && <RequestNotice tone="error">{problem}</RequestNotice>}
      {notice && <RequestNotice tone="success">{notice}</RequestNotice>}
      {mode === 'view' ? (
        <div className="profile-form-actions">
          {!status && <button type="button" className="secondary-button" onClick={() => setRevision((value) => value + 1)}>Tải trạng thái PIN</button>}
          {status && !status.configured && <button type="button" className="secondary-button" onClick={() => edit('setup')}>Thiết lập PIN</button>}
          {status?.configured && !status.locked && <button type="button" className="secondary-button" onClick={() => edit('change')}>Đổi PIN</button>}
          {status?.configured && <button type="button" className="secondary-button" onClick={() => edit('recover')}>Quên PIN / Mở khóa chuyển tiền</button>}
        </div>
      ) : (
        <form className="profile-form" onSubmit={submit} aria-busy={pending}>
          {['setup', 'change', 'recover'].includes(mode) && <FormField label="Mật khẩu đăng nhập hiện tại"
            name="currentPassword" type="password" autoComplete="current-password" required readOnly={pending}
            value={password} onChange={(event) => setPassword(event.currentTarget.value)} />}
          {mode === 'change' && <SmartPinInput label="PIN hiện tại" name="currentPin"
            readOnly={pending} value={currentPin} onChange={setCurrentPin} />}
          {mode === 'recover' && (
            <div className="form-field">
              <label htmlFor="pin-recovery-channel">Kênh OTP mô phỏng</label>
              <select id="pin-recovery-channel" className="form-input" value={channel} disabled={pending}
                onChange={(event) => setChannel(event.currentTarget.value as 'EMAIL' | 'SMS')}>
                <option value="EMAIL">Email đã đăng ký</option><option value="SMS">Số điện thoại đã đăng ký</option>
              </select>
              <p className="field-message">Bản demo hiển thị mã trong log User Service.</p>
            </div>
          )}
          {mode === 'otp' && request && (
            <>
              <p>Mã yêu cầu <code>{request.id}</code>. OTP hết hạn lúc {new Date(request.expiresAt).toLocaleTimeString('vi-VN')}.</p>
              <SmartPinInput label="OTP khôi phục PIN" name="otp" masked={false} autoComplete="one-time-code"
                readOnly={pending} value={otp} onChange={setOtp} autoFocus />
              <button type="button" className="secondary-button" disabled={pending} onClick={() => edit('recover')}>Lấy mã mới</button>
            </>
          )}
          {choosingPin && (
            <>
              {mode === 'reset' && reset && <p>Đặt PIN mới trước {new Date(reset.expiresAt).toLocaleTimeString('vi-VN')}.</p>}
              <SmartPinInput label="PIN mới (6 số)" name="newPin" readOnly={pending} value={pin} onChange={setPin} />
              <SmartPinInput label="Nhập lại PIN mới" name="confirmPin" readOnly={pending} value={confirmation} onChange={setConfirmation} />
            </>
          )}
          <div className="profile-form-actions">
            <button type="button" className="secondary-button" disabled={pending} onClick={() => edit('view')}>Hủy</button>
            <button type="submit" className="primary-link" disabled={pending}>
              {pending ? 'Đang xử lý…' : mode === 'recover' ? 'Lấy mã OTP' : mode === 'otp' ? 'Xác minh OTP' : 'Lưu PIN mới'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

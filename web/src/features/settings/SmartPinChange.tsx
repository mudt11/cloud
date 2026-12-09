import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../shared/api/client';
import { changeMockSmartPin, hasMockSmartPin, isSmartPin } from '../../shared/mocks/mock-smart-pin';
import { useSession } from '../../shared/session/SessionProvider';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { SmartPinInput } from '../../shared/ui/SmartPinInput';
import { getMyAccount } from '../accounts/account-api';

const pinFields = [
  { name: 'currentPin', label: 'Smart PIN hiện tại' },
  { name: 'newPin', label: 'Smart PIN mới' },
  { name: 'confirmation', label: 'Nhập lại Smart PIN mới' },
] as const;

type PinField = typeof pinFields[number]['name'];
type PinErrors = Partial<Record<PinField, string>>;

function ChangePinForm({ accountId, onCancel, onSuccess }: {
  accountId: string;
  onCancel: () => void;
  onSuccess: () => void;
}) {
  const [pins, setPins] = useState({ currentPin: '', newPin: '', confirmation: '' });
  const [errors, setErrors] = useState<PinErrors>({});
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const { currentPin, newPin, confirmation } = pins;
    const nextErrors: PinErrors = {};
    if (!isSmartPin(currentPin)) nextErrors.currentPin = 'Nhập đúng 6 chữ số.';
    if (!isSmartPin(newPin)) nextErrors.newPin = 'Nhập đúng 6 chữ số.';
    else if (newPin === currentPin) nextErrors.newPin = 'Chọn mã khác mã hiện tại.';
    if (newPin !== confirmation) nextErrors.confirmation = 'Smart PIN nhập lại chưa khớp.';
    setErrors(nextErrors);
    setProblem('');

    const firstError = pinFields.find(({ name }) => nextErrors[name]);
    if (firstError) {
      const input = event.currentTarget.elements.namedItem(firstError.name);
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }

    setSaving(true);
    try {
      const result = await changeMockSmartPin(accountId, currentPin, newPin);
      if (result === 'UPDATED') onSuccess();
      else if (result === 'INCORRECT_PIN') setErrors({ currentPin: 'Smart PIN hiện tại không đúng.' });
      else if (result === 'PIN_CHANGED') setProblem('Smart PIN đã được đổi. Nhập lại mã hiện tại rồi thử lại.');
      else setProblem('Chưa đổi được Smart PIN. Vui lòng thử lại.');
    } catch {
      setProblem('Chưa đổi được Smart PIN. Vui lòng thử lại.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="profile-form" onSubmit={handleSave} noValidate aria-busy={saving}>
      {pinFields.map(({ name, label }) => (
        <SmartPinInput
          key={name}
          label={label}
          name={name}
          value={pins[name]}
          error={errors[name]}
          readOnly={saving}
          autoFocus={name === 'currentPin'}
          onChange={(value) => {
            setPins({ ...pins, [name]: value });
            setErrors({ ...errors, [name]: undefined, ...(name === 'newPin' && { confirmation: undefined }) });
            setProblem('');
          }}
        />
      ))}
      {problem && <RequestNotice tone="error">{problem}</RequestNotice>}
      <div className="profile-form-actions">
        <button className="secondary-button" type="button" onClick={onCancel} disabled={saving}>Hủy</button>
        <button className="primary-link" type="submit" disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu mã mới'}</button>
      </div>
    </form>
  );
}

type AccountLookup =
  | { status: 'loading' | 'missing' }
  | { status: 'error'; message: string }
  | { status: 'found'; accountId: string };

export function SmartPinChange() {
  const { session } = useSession();
  const accessToken = session?.accessToken;
  const [lookup, setLookup] = useState<AccountLookup>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!accessToken) return;
    let active = true;

    getMyAccount(accessToken).then(
      (account) => { if (active) setLookup({ status: 'found', accountId: account.id }); },
      (error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.code === 'ACCOUNT_NOT_FOUND') setLookup({ status: 'missing' });
        else setLookup({ status: 'error', message: error instanceof ApiError ? error.message : 'Không tải được tài khoản VND.' });
      },
    );

    return () => { active = false; };
  }, [accessToken, attempt]);

  const accountId = lookup.status === 'found' ? lookup.accountId : undefined;
  const hasPin = Boolean(accountId && hasMockSmartPin(accountId));

  return (
    <section className="profile-card" aria-labelledby="smart-pin-settings-title">
      <h2 id="smart-pin-settings-title">Smart PIN giao dịch</h2>
      {lookup.status === 'loading' && <div className="settings-row"><p role="status">Đang kiểm tra tài khoản VND…</p></div>}
      {lookup.status === 'error' && (
        <div className="settings-row">
          <RequestNotice tone="error">{lookup.message}</RequestNotice>
          <button className="secondary-button" type="button" onClick={() => {
            setLookup({ status: 'loading' });
            setAttempt((value) => value + 1);
          }}>Thử lại</button>
        </div>
      )}
      {(lookup.status === 'missing' || (accountId && !hasPin)) && (
        <div className="settings-row">
          <p>{lookup.status === 'missing' ? 'Mở tài khoản VND để thiết lập Smart PIN.' : 'Thiết lập Smart PIN cho tài khoản VND của bạn.'}</p>
          <Link className="secondary-button settings-link" to="/tong-quan">Mở Tổng quan</Link>
        </div>
      )}
      {accountId && hasPin && (
        editing ? (
          <ChangePinForm
            accountId={accountId}
            onCancel={() => setEditing(false)}
            onSuccess={() => { setEditing(false); setSaved(true); }}
          />
        ) : (
          <div className="settings-row">
            {saved ? <RequestNotice tone="success">Đã đổi Smart PIN.</RequestNotice> : <p>Mã 6 chữ số dùng để xác nhận chuyển tiền.</p>}
            <button className="secondary-button" type="button" onClick={() => { setSaved(false); setEditing(true); }}>
              Đổi Smart PIN
            </button>
          </div>
        )
      )}
    </section>
  );
}

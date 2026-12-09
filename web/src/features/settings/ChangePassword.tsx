import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError } from '../../shared/api/client';
import { useRetryAfter } from '../../shared/api/useRetryAfter';
import { validateUserField } from '../../shared/api/user-validation';
import { useSession } from '../../shared/session/SessionProvider';
import { FormField } from '../../shared/ui/FormField';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { changePassword } from '../auth/auth-api';

const passwordFields = [
  { name: 'currentPassword', label: 'Mật khẩu hiện tại', autoComplete: 'current-password' },
  { name: 'newPassword', label: 'Mật khẩu mới', autoComplete: 'new-password' },
  { name: 'confirmation', label: 'Nhập lại mật khẩu mới', autoComplete: 'new-password' },
] as const;

const emptyPasswords = { currentPassword: '', newPassword: '', confirmation: '' };
type PasswordErrors = Partial<Record<keyof typeof emptyPasswords, string>>;

export function ChangePassword() {
  const titleId = useId();
  const { session, signOut } = useSession();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [passwords, setPasswords] = useState(emptyPasswords);
  const [errors, setErrors] = useState<PasswordErrors>({});
  const [problem, setProblem] = useState('');
  const retry = useRetryAfter();

  function cancelEditing() {
    setPasswords(emptyPasswords);
    setErrors({});
    setProblem('');
    setEditing(false);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || saving || retry.seconds) return;

    const { currentPassword, newPassword, confirmation } = passwords;
    const nextErrors: PasswordErrors = {
      currentPassword: validateUserField('password', currentPassword, 'login'),
      newPassword: validateUserField('password', newPassword, 'register')
        ?? (newPassword === currentPassword ? 'Mật khẩu mới phải khác mật khẩu hiện tại.' : undefined),
      confirmation: confirmation && confirmation === newPassword ? undefined : 'Nhập lại đúng mật khẩu mới.',
    };
    setErrors(nextErrors);
    setProblem('');
    if (Object.values(nextErrors).some(Boolean)) return;

    setSaving(true);
    try {
      await changePassword(session.accessToken, currentPassword, newPassword);
      signOut();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.retryAfterSeconds) retry.start(error.retryAfterSeconds);
        const fieldErrors = error.details.filter(({ field }) => Object.hasOwn(emptyPasswords, field));
        if (fieldErrors.length) setErrors(Object.fromEntries(fieldErrors.map(({ field, message }) => [field, message])));
        else setProblem(error.message);
      } else {
        setProblem('Chưa đổi được mật khẩu. Vui lòng thử lại.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="profile-card" aria-labelledby={titleId}>
      <h2 id={titleId}>Đổi mật khẩu đăng nhập</h2>
      {editing ? (
        <form className="profile-form" noValidate onSubmit={handleSave} aria-busy={saving}>
          {passwordFields.map(({ name, label, autoComplete }) => (
            <FormField
              key={name}
              name={name}
              label={label}
              type="password"
              autoComplete={autoComplete}
              autoFocus={name === 'currentPassword'}
              value={passwords[name]}
              error={errors[name]}
              hint={name === 'newPassword' ? 'Dùng từ 12 đến 128 ký tự.' : undefined}
              readOnly={saving}
              required
              onChange={(event) => {
                setPasswords({ ...passwords, [name]: event.currentTarget.value });
                setErrors({ ...errors, [name]: undefined, ...(name === 'newPassword' && { confirmation: undefined }) });
                setProblem('');
              }}
            />
          ))}
          {problem && <RequestNotice tone="error">{problem}</RequestNotice>}
          <p className="field-message">Bạn sẽ đăng nhập lại bằng mật khẩu mới sau khi lưu.</p>
          <div className="profile-form-actions">
            <button className="secondary-button" type="button" onClick={cancelEditing} disabled={saving}>Hủy</button>
            <button className="primary-link" type="submit" disabled={saving || retry.seconds > 0}>
              {saving ? 'Đang lưu…' : retry.seconds ? `Thử lại sau ${retry.seconds} giây` : 'Lưu mật khẩu mới'}
            </button>
          </div>
        </form>
      ) : (
        <div className="settings-row">
          <p>Mật khẩu dùng để đăng nhập MiniBank.</p>
          <button className="secondary-button" type="button" onClick={() => setEditing(true)}>Đổi mật khẩu</button>
        </div>
      )}
    </section>
  );
}

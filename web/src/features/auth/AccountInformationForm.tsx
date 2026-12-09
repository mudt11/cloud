import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError } from '../../shared/api/client';
import { profileUpdateLimits, requiresProfileVerification } from '../../shared/api/contracts';
import type { AccountInformationUpdate, User } from '../../shared/api/contracts';
import { useRetryAfter } from '../../shared/api/useRetryAfter';
import { validateUserField } from '../../shared/api/user-validation';
import { FormField } from '../../shared/ui/FormField';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { updateAccountInformation } from './auth-api';
import { normalizeAccountInformationField, profileGenders, profileResidencyOptions, validateAccountInformationField } from './registration-validation';
import type { AccountInformationField } from './registration-validation';
import { vietnamProvinces } from './vietnam-provinces';

interface InformationField {
  name: AccountInformationField;
  label: string;
  type?: 'text' | 'email' | 'tel' | 'date';
  choices?: readonly string[];
  autoComplete?: string;
}

interface InformationGroup {
  id: string;
  title: string;
  fields: readonly InformationField[];
}

const groups: readonly InformationGroup[] = [
  { id: 'contact', title: 'Liên hệ', fields: [
    { name: 'email', label: 'Email đăng nhập', type: 'email', autoComplete: 'email' },
    { name: 'phoneNumber', label: 'Số điện thoại', type: 'tel', autoComplete: 'tel' },
    { name: 'contactAddress', label: 'Địa chỉ liên hệ', autoComplete: 'street-address' },
  ] },
  { id: 'identity', title: 'Thông tin định danh', fields: [
    { name: 'fullName', label: 'Họ và tên khai báo', autoComplete: 'name' },
    { name: 'identityNumber', label: 'Số CCCD' },
    { name: 'dateOfBirth', label: 'Ngày sinh', type: 'date', autoComplete: 'bday' },
    { name: 'gender', label: 'Giới tính', choices: profileGenders },
    { name: 'nationality', label: 'Quốc tịch' },
  ] },
  { id: 'residence', title: 'Nơi cư trú', fields: [
    { name: 'province', label: 'Tỉnh hoặc thành phố', choices: vietnamProvinces },
    { name: 'ward', label: 'Phường hoặc xã' },
    { name: 'address', label: 'Địa chỉ cụ thể' },
    { name: 'residencyStatus', label: 'Tình trạng cư trú', choices: profileResidencyOptions },
  ] },
  { id: 'current-residence', title: 'Nơi ở hiện tại', fields: [
    { name: 'currentProvince', label: 'Tỉnh hoặc thành phố', choices: vietnamProvinces },
    { name: 'currentWard', label: 'Phường hoặc xã' },
    { name: 'currentAddress', label: 'Địa chỉ cụ thể' },
  ] },
  { id: 'employment', title: 'Nghề nghiệp và thuế', fields: [
    { name: 'occupation', label: 'Nghề nghiệp' },
    { name: 'jobTitle', label: 'Chức vụ', autoComplete: 'organization-title' },
    { name: 'taxCode', label: 'Mã số thuế' },
  ] },
];

type InformationErrors = Partial<Record<AccountInformationField | 'currentPassword', string>>;

function readField(profile: User, name: AccountInformationField) {
  if (name === 'email') return profile.email;
  if (name === 'identityNumber') return '';
  return profile.profileDetails?.[name] ?? '';
}

function presentField(profile: User, name: AccountInformationField) {
  if (name === 'identityNumber') {
    const digits = profile.profileDetails?.identityLastFour;
    return digits ? `•••• •••• ${digits}` : 'Chưa cập nhật';
  }
  const value = readField(profile, name);
  if (!value) return 'Chưa cập nhật';
  return name === 'dateOfBirth' ? value.split('-').reverse().join('/') : value;
}

function InformationEditor({ group, profile, accessToken, onSave, onCancel }: {
  group: InformationGroup;
  profile: User;
  accessToken: string;
  onSave: (user: User) => void;
  onCancel: () => void;
}) {
  const formId = useId();
  const [draft, setDraft] = useState<Partial<Record<AccountInformationField, string>>>(() =>
    Object.fromEntries(group.fields.map(({ name }) => [name, readField(profile, name)])),
  );
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<InformationErrors>({});
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const retry = useRetryAfter();

  const changes: AccountInformationUpdate = {};
  const edits = group.fields.flatMap(({ name }) => {
    const value = normalizeAccountInformationField(name, draft[name] ?? '');
    return value === readField(profile, name) ? [] : [{ name, value }];
  });
  for (const { name, value } of edits) {
    if (name === 'email' || name === 'identityNumber') changes[name] = value;
    else (changes.profileDetails ??= {})[name] = value;
  }
  const requiresPassword = requiresProfileVerification(changes);

  function changeField(name: AccountInformationField, value: string) {
    setDraft({ ...draft, [name]: value });
    setErrors({ ...errors, [name]: undefined });
    setProblem('');
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edits.length || saving || retry.seconds) return;
    const nextErrors: InformationErrors = {};
    for (const { name, value } of edits) nextErrors[name] = validateAccountInformationField(name, value);
    if (requiresPassword) nextErrors.currentPassword = validateUserField('password', password, 'login');
    setErrors(nextErrors);
    setProblem('');

    const firstError = Object.entries(nextErrors).find(([, message]) => message);
    if (firstError) {
      const control = event.currentTarget.elements.namedItem(firstError[0]);
      if (control instanceof HTMLElement) control.focus();
      return;
    }

    setSaving(true);
    try {
      const updated = await updateAccountInformation(accessToken, {
        ...changes, ...(requiresPassword && { currentPassword: password }),
      });
      onSave(updated);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.retryAfterSeconds) retry.start(error.retryAfterSeconds);
        const fieldErrors = error.details.filter(({ field }) => field === 'currentPassword' || group.fields.some(({ name }) => name === field));
        setErrors(Object.fromEntries(fieldErrors.map(({ field, message }) => [field, message])));
        if (!fieldErrors.length) setProblem(error.message);
      } else {
        setProblem('Chưa cập nhật được thông tin. Vui lòng thử lại.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="profile-form" onSubmit={handleSave} noValidate aria-busy={saving}>
      {problem && <RequestNotice tone="error">{problem}</RequestNotice>}
      <div className="registration-grid">
        {group.fields.map(({ name, label, type, choices, autoComplete }, index) => {
          const id = `${formId}-${name}`;
          const fieldError = errors[name];
          if (choices) {
            return (
              <div className="form-field" key={name}>
                <label htmlFor={id}>{label}</label>
                <select
                  className="form-input"
                  id={id}
                  name={name}
                  value={draft[name] ?? ''}
                  disabled={saving}
                  aria-invalid={fieldError ? true : undefined}
                  aria-describedby={fieldError ? `${id}-error` : undefined}
                  autoFocus={index === 0}
                  onChange={(event) => changeField(name, event.currentTarget.value)}
                >
                  <option value="">Chưa cập nhật</option>
                  {choices.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
                {fieldError && <p id={`${id}-error`} className="field-message field-message--error">{fieldError}</p>}
              </div>
            );
          }
          return (
            <FormField
              key={name}
              id={id}
              name={name}
              label={name === 'identityNumber' ? 'Số CCCD mới' : label}
              type={type ?? 'text'}
              autoComplete={autoComplete}
              autoFocus={index === 0}
              inputMode={name === 'identityNumber' ? 'numeric' : undefined}
              maxLength={name === 'identityNumber' ? 12 : name === 'email' ? 254 : name === 'phoneNumber' ? 20 : profileUpdateLimits[name]}
              value={draft[name] ?? ''}
              readOnly={saving}
              hint={name === 'identityNumber' ? `Hiện tại: ${presentField(profile, name)}. Để trống nếu giữ nguyên.` : undefined}
              error={fieldError}
              onChange={(event) => changeField(name, event.currentTarget.value)}
            />
          );
        })}
      </div>
      {requiresPassword && (
        <FormField
          name="currentPassword"
          label="Xác nhận mật khẩu hiện tại"
          type="password"
          autoComplete="current-password"
          value={password}
          error={errors.currentPassword}
          readOnly={saving}
          required
          onChange={(event) => { setPassword(event.currentTarget.value); setErrors({ ...errors, currentPassword: undefined }); }}
        />
      )}
      <div className="profile-form-actions">
        <button className="secondary-button" type="button" disabled={saving} onClick={onCancel}>Hủy</button>
        <button className="primary-link" type="submit" disabled={saving || retry.seconds > 0 || !edits.length}>
          {saving ? 'Đang cập nhật…' : retry.seconds ? `Thử lại sau ${retry.seconds} giây` : 'Xác nhận cập nhật'}
        </button>
      </div>
    </form>
  );
}

export function AccountInformationForm({ profile, accessToken, onUpdate }: {
  profile: User;
  accessToken: string;
  onUpdate: (user: User) => void;
}) {
  const [editing, setEditing] = useState<string>();
  const [updatedGroup, setUpdatedGroup] = useState<string>();

  return (
    <div className="profile-content">
      {groups.map((group) => (
        <section key={group.id} className="profile-card" aria-labelledby={`account-information-${group.id}`}>
          <div className="profile-group-header">
            <h2 id={`account-information-${group.id}`}>{group.title}</h2>
            {editing !== group.id && (
              <button
                className="secondary-button"
                type="button"
                aria-label={`Yêu cầu cập nhật ${group.title.toLocaleLowerCase('vi-VN')}`}
                onClick={() => { setEditing(group.id); setUpdatedGroup(undefined); }}
              >
                Yêu cầu cập nhật
              </button>
            )}
          </div>
          {editing === group.id ? (
            <InformationEditor
              group={group}
              profile={profile}
              accessToken={accessToken}
              onCancel={() => setEditing(undefined)}
              onSave={(user) => {
                onUpdate(user);
                setEditing((current) => current === group.id ? undefined : current);
                setUpdatedGroup(group.id);
              }}
            />
          ) : (
            <>
              {updatedGroup === group.id && <div className="profile-group-notice"><RequestNotice tone="success">Đã cập nhật thông tin.</RequestNotice></div>}
              <dl className="profile-details">
                {group.fields.map(({ name, label }) => (
                  <div key={name}><dt>{label}</dt><dd>{presentField(profile, name)}</dd></div>
                ))}
              </dl>
            </>
          )}
        </section>
      ))}
      <section className="profile-card" aria-labelledby="account-registration-title">
        <h2 id="account-registration-title">Thông tin đăng ký</h2>
        <dl className="profile-details">
          <div><dt>Mã giới thiệu</dt><dd>{profile.profileDetails?.referralCode || 'Chưa khai báo'}</dd></div>
          <div><dt>Mã người dùng</dt><dd>{profile.id}</dd></div>
        </dl>
      </section>
    </div>
  );
}

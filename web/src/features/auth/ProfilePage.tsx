import { useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { ApiError } from '../../shared/api/client';
import { avatarFileTypes, avatarMaxBytes, preferredNameMaxLength } from '../../shared/api/contracts';
import type { User } from '../../shared/api/contracts';
import { normalizeDisplayName, validateUserField } from '../../shared/api/user-validation';
import { useRetryAfter } from '../../shared/api/useRetryAfter';
import { useSession } from '../../shared/session/SessionProvider';
import { FormField } from '../../shared/ui/FormField';
import { PageState } from '../../shared/ui/PageState';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { AccountInformationForm } from './AccountInformationForm';
import { getProfile, saveDisplayName, savePersonalization } from './auth-api';

type ProfileSection = 'ho-so' | 'thong-tin';

const personalFields = [
  { name: 'displayName', label: 'Tên hiển thị', autoComplete: 'nickname', maxLength: 100 },
  { name: 'preferredName', label: 'Tên gọi ưu tiên', autoComplete: 'off', maxLength: preferredNameMaxLength },
] as const;

function profileDraft(user: User) {
  return {
    displayName: user.displayName,
    preferredName: user.preferredName ?? '',
    avatarDataUrl: user.avatarDataUrl ?? '',
  };
}

type ProfileDraft = ReturnType<typeof profileDraft>;

function ProfileForm({ profile, accessToken, onSave }: {
  profile: User;
  accessToken: string;
  onSave: (user: User) => void;
}) {
  const [draft, setDraft] = useState(() => profileDraft(profile));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof ProfileDraft, string>>>({});
  const [saveProblem, setSaveProblem] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [readingAvatar, setReadingAvatar] = useState(false);
  const retry = useRetryAfter();
  const original = profileDraft(profile);
  const avatarChanged = draft.avatarDataUrl !== original.avatarDataUrl;
  const preferredNameChanged = normalizeDisplayName(draft.preferredName) !== original.preferredName;
  const displayNameChanged = normalizeDisplayName(draft.displayName) !== original.displayName;
  const changed = avatarChanged || personalFields.some(({ name }) => draft[name] !== original[name]);
  const canSave = displayNameChanged || preferredNameChanged || avatarChanged;

  function resetDraft() {
    setDraft(original);
    setFieldErrors({});
    setSaveProblem('');
    setSaved(false);
  }

  function selectAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setSaved(false);
    setFieldErrors((current) => ({ ...current, avatarDataUrl: undefined }));

    if (!avatarFileTypes.some((type) => type === file.type) || !file.size || file.size > avatarMaxBytes) {
      setFieldErrors((current) => ({ ...current, avatarDataUrl: 'Chọn ảnh JPG, PNG hoặc WebP tối đa 512 KB.' }));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const avatarDataUrl = reader.result;
      if (typeof avatarDataUrl === 'string') setDraft((current) => ({ ...current, avatarDataUrl }));
    };
    reader.onerror = () => setFieldErrors((current) => ({ ...current, avatarDataUrl: 'Không đọc được ảnh. Vui lòng chọn lại.' }));
    reader.onloadend = () => setReadingAvatar(false);
    setReadingAvatar(true);
    reader.readAsDataURL(file);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || saving || readingAvatar || retry.seconds) return;

    setSaveProblem('');
    setSaved(false);
    const nameError = validateUserField('displayName', draft.displayName, 'profile');
    setFieldErrors(nameError ? { displayName: nameError } : {});
    if (nameError) return;

    setSaving(true);
    try {
      const updated = preferredNameChanged || avatarChanged
        ? await savePersonalization(accessToken, {
          displayName: draft.displayName,
          preferredName: draft.preferredName,
          avatarDataUrl: draft.avatarDataUrl || null,
        })
        : await saveDisplayName(accessToken, draft.displayName);
      setDraft(profileDraft(updated));
      onSave(updated);
      setSaved(true);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.retryAfterSeconds) retry.start(error.retryAfterSeconds);
        if (error.details.length) {
          setFieldErrors(Object.fromEntries(error.details.map(({ field, message }) => [field, message])));
        } else {
          setSaveProblem(error.message);
        }
      } else {
        setSaveProblem('Không lưu được thay đổi. Vui lòng thử lại.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="profile-form" onSubmit={handleSave} noValidate aria-busy={saving}>
      {saved && <RequestNotice tone="success">Đã lưu thay đổi.</RequestNotice>}
      {saveProblem && <RequestNotice tone="error">{saveProblem}</RequestNotice>}
      <div className="profile-avatar-options">
        <FormField
          label="Ảnh đại diện"
          name="avatarDataUrl"
          type="file"
          accept={avatarFileTypes.join(',')}
          disabled={saving || readingAvatar}
          hint="JPG, PNG hoặc WebP, tối đa 512 KB."
          error={fieldErrors.avatarDataUrl}
          onChange={selectAvatar}
        />
        {avatarChanged && draft.avatarDataUrl && (
          <span className="profile-avatar"><img src={draft.avatarDataUrl} alt="Xem trước ảnh đại diện" /></span>
        )}
        {draft.avatarDataUrl && (
          <button
            className="secondary-button"
            type="button"
            disabled={saving || readingAvatar}
            onClick={() => {
              setDraft({ ...draft, avatarDataUrl: '' });
              setFieldErrors({ ...fieldErrors, avatarDataUrl: undefined });
              setSaved(false);
            }}
          >
            Dùng ảnh chữ cái
          </button>
        )}
      </div>
      {personalFields.map(({ name, label, autoComplete, maxLength }) => (
        <FormField
          key={name}
          label={label}
          name={name}
          autoComplete={autoComplete}
          maxLength={maxLength}
          value={draft[name]}
          hint={name === 'displayName' ? 'Tên chủ tài khoản VND vẫn theo thông tin đã ghi nhận khi mở tài khoản.'
            : name === 'preferredName' ? 'Dùng trong lời chào ở Tổng quan.' : undefined}
          error={fieldErrors[name]}
          readOnly={saving}
          required={name === 'displayName'}
          onChange={(event) => {
            setDraft({ ...draft, [name]: event.target.value });
            setFieldErrors({ ...fieldErrors, [name]: undefined });
            setSaved(false);
          }}
        />
      ))}
      <div className="profile-form-actions">
        <button className="secondary-button" type="button" onClick={resetDraft} disabled={saving || readingAvatar || !changed}>
          Hủy
        </button>
        <button className="primary-link" type="submit" disabled={saving || readingAvatar || retry.seconds > 0 || !canSave}>
          {saving ? 'Đang lưu…' : retry.seconds ? `Thử lại sau ${retry.seconds} giây` : 'Lưu thay đổi'}
        </button>
      </div>
    </form>
  );
}

export function ProfilePage({ section }: { section: ProfileSection }) {
  const { session, updateUser } = useSession();
  const accessToken = session?.accessToken;
  const [profile, setProfile] = useState<User | null>(null);
  const [loadProblem, setLoadProblem] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    if (!accessToken) return;
    let active = true;

    getProfile(accessToken).then(
      (user) => { if (active) setProfile(user); },
      (error: unknown) => {
        if (active) setLoadProblem(error instanceof ApiError ? error.message : 'Không tải được hồ sơ.');
      },
    );

    return () => { active = false; };
  }, [accessToken, loadAttempt]);

  if (loadProblem) {
    return (
      <PageState
        variant="error"
        title="Không tải được hồ sơ"
        description={loadProblem}
        action={<button className="secondary-button" type="button" onClick={() => {
          setLoadProblem('');
          setLoadAttempt((attempt) => attempt + 1);
        }}>Thử lại</button>}
      />
    );
  }

  if (!profile || !accessToken) return <PageState variant="loading" title="Đang tải hồ sơ" />;

  function saveProfile(user: User) {
    setProfile(user);
    updateUser(user);
  }

  if (section === 'thong-tin') {
    return <AccountInformationForm profile={profile} accessToken={accessToken} onUpdate={saveProfile} />;
  }

  const details = profile.profileDetails;
  const missing = 'Chưa cập nhật';

  return (
    <div className="profile-content">
      <section className="profile-card" aria-labelledby="profile-editor-title">
        <div className="profile-identity">
          <span className="profile-avatar" aria-hidden="true">
            {profile.avatarDataUrl ? <img src={profile.avatarDataUrl} alt="" /> : Array.from(profile.displayName)[0]?.toLocaleUpperCase('vi-VN')}
          </span>
          <div>
            <h2 id="profile-editor-title">{profile.displayName}</h2>
            <p>{profile.role === 'ADMIN' ? 'Quản trị viên' : 'Khách hàng'}</p>
          </div>
        </div>
        <ProfileForm profile={profile} accessToken={accessToken} onSave={saveProfile} />
      </section>
      <section className="profile-card" aria-labelledby="profile-details-title">
        <h2 id="profile-details-title">Thông tin cá nhân</h2>
        <dl className="profile-details">
          <div><dt>Ngày sinh</dt><dd>{details?.dateOfBirth?.split('-').reverse().join('/') || missing}</dd></div>
          <div><dt>Giới tính</dt><dd>{details?.gender || missing}</dd></div>
          <div><dt>Quốc tịch</dt><dd>{details?.nationality || missing}</dd></div>
        </dl>
      </section>
    </div>
  );
}

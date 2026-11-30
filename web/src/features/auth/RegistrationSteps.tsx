import { useEffect, useRef, useState } from 'react';
import type { ComponentProps, FormEvent } from 'react';
import { Check, Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { ApiError } from '../../shared/api/client';
import type { RegisterInput } from '../../shared/api/contracts';
import { useRetryAfter } from '../../shared/api/useRetryAfter';
import { normalizeEmail } from '../../shared/api/user-validation';
import { checkMockRegistrationOtp, issueMockRegistrationOtp } from '../../shared/mocks/mock-registration';
import type { MockRegistrationOtp } from '../../shared/mocks/mock-registration';
import { FormField } from '../../shared/ui/FormField';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import {
  emptyRegistration,
  maskRegistrationIdentity,
  normalizeRegistrationPhone,
  otherOccupationOption,
  registrationContactKey,
  registrationRequest,
  validateRegistrationContact,
  validateRegistrationIdentity,
  validateRegistrationPassword,
  validateRegistrationPersonal,
} from './registration-validation';
import type { RegistrationDraft, RegistrationErrors, RegistrationField, RegistrationTextField } from './registration-validation';
import { vietnamProvinces } from './vietnam-provinces';

const steps = ['Liên hệ', 'Định danh', 'Cá nhân', 'Bảo mật', 'Hoàn tất'] as const;
const titles = [
  'Xác thực thông tin liên hệ',
  'Nhập số căn cước',
  'Thông tin cá nhân',
  'Thiết lập bảo mật',
  'Kiểm tra và hoàn tất',
];
const genders = ['Nam', 'Nữ', 'Khác'];
const residencyOptions = ['Cư trú', 'Không cư trú'];
const occupations = ['Học sinh, sinh viên', 'Nhân viên', 'Kinh doanh', 'Lao động tự do', 'Nghỉ hưu', otherOccupationOption];

type FieldOptions = Pick<ComponentProps<typeof FormField>,
  'type' | 'inputMode' | 'autoComplete' | 'placeholder' | 'hint' | 'required' | 'action'>;

function hasErrors(errors: RegistrationErrors) {
  return Object.values(errors).some(Boolean);
}

function validateStep(step: number, draft: RegistrationDraft): RegistrationErrors {
  switch (step) {
    case 0: return validateRegistrationContact(draft);
    case 1: return validateRegistrationIdentity(draft.identityNumber);
    case 2: return validateRegistrationPersonal(draft);
    case 3: return validateRegistrationPassword(draft);
    default: return {};
  }
}

function validateOtpFormat(value: string) {
  return /^[0-9]{6}$/.test(value.trim()) ? undefined : 'Nhập đủ 6 chữ số của mã OTP.';
}

interface RegistrationReviewProps {
  draft: RegistrationDraft;
  edit: (step: number) => void;
  disabled: boolean;
}

function RegistrationReview({ draft, edit, disabled }: RegistrationReviewProps) {
  const residence = [draft.address.trim(), draft.ward.trim(), draft.province.trim()].join(', ');
  const currentResidence = [draft.currentAddress.trim(), draft.currentWard.trim(), draft.currentProvince.trim()].join(', ');
  const groups = [
    {
      title: 'Liên hệ',
      items: [
        ['Số điện thoại', normalizeRegistrationPhone(draft.phoneNumber) ?? ''],
        ['Email', normalizeEmail(draft.email)],
      ],
    },
    { title: 'Định danh', items: [['Số CCCD', maskRegistrationIdentity(draft.identityNumber)]] },
    {
      title: 'Cá nhân',
      items: [
        ['Họ và tên', draft.fullName.trim()],
        ['Ngày sinh', draft.dateOfBirth.split('-').reverse().join('/')],
        ['Giới tính', draft.gender],
        ['Quốc tịch', draft.nationality],
        ['Nơi cư trú', residence],
        ['Tình trạng cư trú', draft.residencyStatus],
        ['Nơi ở hiện tại', currentResidence],
        ['Nghề nghiệp', draft.occupation === otherOccupationOption ? draft.otherOccupation.trim() : draft.occupation],
        ...[
          ['Chức vụ', draft.jobTitle.trim()],
          ['Mã số thuế', draft.taxCode.trim()],
          ['Mã giới thiệu', draft.referralCode.trim()],
        ].filter(([, value]) => value),
      ],
    },
  ];

  return (
    <div className="registration-review">
      {groups.map((group, index) => (
        <section className="registration-review-card" key={group.title}>
          <header>
            <h3>{group.title}</h3>
            <button
              className="registration-text-button"
              type="button"
              aria-label={'Chỉnh sửa ' + group.title.toLowerCase()}
              disabled={disabled}
              onClick={() => edit(index)}
            >
              Chỉnh sửa
            </button>
          </header>
          <dl>
            {group.items.map(([label, value]) => (
              <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

export function RegistrationSteps({ submit }: { submit: (input: RegisterInput) => Promise<void> }) {
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<RegistrationDraft>(emptyRegistration);
  const [errors, setErrors] = useState<RegistrationErrors>({});
  const [challenge, setChallenge] = useState<MockRegistrationOtp>();
  const [verifiedContact, setVerifiedContact] = useState('');
  const [otp, setOtp] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState('');
  const titleRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const retry = useRetryAfter();

  const contactKey = registrationContactKey(draft);
  const contactVerified = Boolean(verifiedContact) && verifiedContact === contactKey;
  const isLastStep = step === steps.length - 1;

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
    titleRef.current?.scrollIntoView({ block: 'nearest' });
  }, [step]);

  function change<K extends keyof RegistrationDraft>(field: K, value: RegistrationDraft[K]) {
    const next = { ...draft, [field]: value };
    const contactChanged = (field === 'phoneNumber' || field === 'email')
      && registrationContactKey(next) !== contactKey;
    const validation = validateStep(step, next);

    setDraft(next);
    setErrors((current) => ({
      ...current,
      [field]: current[field] ? validation[field] : undefined,
      otp: contactChanged ? undefined : current.otp,
      ...(field === 'occupation' && next.occupation !== otherOccupationOption ? { otherOccupation: undefined } : {}),
      ...(field === 'password' && current.confirmPassword ? { confirmPassword: validation.confirmPassword } : {}),
    }));
    if (problem && !retry.seconds) setProblem('');
    if (contactChanged) {
      setChallenge(undefined);
      setOtp('');
      setVerifiedContact('');
    }
  }

  function showFieldError(field: RegistrationField, message: string | undefined) {
    if (message) setErrors((current) => ({ ...current, [field]: message }));
  }

  function moveTo(next: number) {
    setErrors({});
    setProblem('');
    setStep(next);
  }

  function showErrors(next: RegistrationErrors) {
    setErrors(next);
    const field = Object.entries(next).find(([, message]) => message)?.[0];
    if (!field) return;
    window.requestAnimationFrame(() => {
      const input = formRef.current?.elements.namedItem(field);
      if (input instanceof HTMLElement) input.focus();
    });
  }

  function sendOtp() {
    const contactErrors = validateRegistrationContact(draft);
    if (hasErrors(contactErrors)) {
      showErrors(contactErrors);
      return;
    }

    setChallenge(issueMockRegistrationOtp());
    setOtp('');
    showErrors({});
    window.requestAnimationFrame(() => {
      const input = formRef.current?.elements.namedItem('otp');
      if (input instanceof HTMLElement) input.focus();
    });
  }

  function proceedFromContact() {
    const contactErrors = validateRegistrationContact(draft);
    if (hasErrors(contactErrors)) {
      showErrors(contactErrors);
      return;
    }

    if (!contactVerified) {
      if (!challenge) {
        showErrors({ otp: 'Chọn Gửi mã OTP để xác thực thông tin liên hệ.' });
        return;
      }

      const formatError = validateOtpFormat(otp);
      if (formatError) {
        showErrors({ otp: formatError });
        return;
      }

      const result = checkMockRegistrationOtp(challenge, otp.trim());
      if (result !== 'verified') {
        showErrors({
          otp: result === 'expired'
            ? 'Mã OTP đã hết hạn. Chọn Gửi lại mã.'
            : 'Mã OTP chưa đúng. Kiểm tra lại mã 6 chữ số.',
        });
        return;
      }

      setVerifiedContact(contactKey);
      setChallenge(undefined);
      setOtp('');
    }

    moveTo(1);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || (isLastStep && retry.seconds)) return;

    if (step === 0) {
      proceedFromContact();
      return;
    }

    if (!isLastStep) {
      const nextErrors = validateStep(step, draft);
      if (hasErrors(nextErrors)) showErrors(nextErrors);
      else moveTo(step + 1);
      return;
    }

    setSubmitting(true);
    setProblem('');
    try {
      await submit(registrationRequest(draft));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'EMAIL_ALREADY_EXISTS') {
        moveTo(0);
        showErrors({ email: 'Email này đã được đăng ký. Hãy dùng email khác hoặc chọn Đăng nhập.' });
      } else {
        if (error instanceof ApiError && error.retryAfterSeconds) retry.start(error.retryAfterSeconds);
        setProblem(error instanceof ApiError ? error.message : 'Chưa tạo được tài khoản. Vui lòng thử lại.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function field(name: RegistrationTextField, label: string, options: FieldOptions = {}) {
    return (
      <FormField
        required
        {...options}
        name={name}
        label={label}
        value={draft[name]}
        error={errors[name]}
        onBlur={options.required === false ? undefined : () => showFieldError(name, validateStep(step, draft)[name])}
        onChange={(event) => change(name, event.target.value)}
      />
    );
  }

  function select(
    name: 'gender' | 'province' | 'residencyStatus' | 'currentProvince' | 'occupation',
    label: string,
    options: readonly string[],
    autoComplete?: string,
  ) {
    const id = 'registration-' + name;
    return (
      <div className="form-field">
        <label htmlFor={id}>{label}</label>
        <select
          id={id}
          name={name}
          className="form-input registration-select"
          value={draft[name]}
          autoComplete={autoComplete}
          required
          aria-invalid={errors[name] ? true : undefined}
          aria-describedby={errors[name] ? id + '-error' : undefined}
          onBlur={() => showFieldError(name, validateStep(step, draft)[name])}
          onChange={(event) => change(name, event.target.value)}
        >
          <option value="">Chọn {label.toLowerCase()}</option>
          {options.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
        {errors[name] && <p className="field-message field-message--error" id={id + '-error'}>{errors[name]}</p>}
      </div>
    );
  }

  function passwordField(confirm = false) {
    const visible = confirm ? showConfirmation : showPassword;
    const Icon = visible ? EyeOff : Eye;
    const label = confirm ? 'mật khẩu nhập lại' : 'mật khẩu';
    const toggle = confirm ? setShowConfirmation : setShowPassword;
    return field(confirm ? 'confirmPassword' : 'password', confirm ? 'Nhập lại mật khẩu' : 'Mật khẩu', {
      type: visible ? 'text' : 'password',
      autoComplete: 'new-password',
      hint: confirm ? undefined : 'Từ 12 đến 128 ký tự.',
      action: (
        <button
          type="button"
          className="icon-button"
          aria-label={(visible ? 'Ẩn ' : 'Hiện ') + label}
          onClick={() => toggle(!visible)}
        >
          <Icon size={19} aria-hidden="true" />
        </button>
      ),
    });
  }

  return (
    <>
      <ol className="registration-progress" aria-label="Tiến trình đăng ký">
        {steps.map((label, index) => (
          <li key={label} aria-current={index === step ? 'step' : undefined} data-completed={index < step || undefined}>
            <span className="registration-step-number" aria-hidden="true">
              {index < step ? <Check size={16} /> : index + 1}
            </span>
            <span>{label}</span>
          </li>
        ))}
      </ol>

      <form ref={formRef} className="registration-form" onSubmit={handleSubmit} noValidate aria-busy={submitting}>
        <h2 ref={titleRef} tabIndex={-1}>{titles[step]}</h2>

        {step === 0 && (
          <>
            {field('phoneNumber', 'Số điện thoại (+84)', {
              type: 'tel', inputMode: 'tel', autoComplete: 'tel', placeholder: '0912345678',
            })}
            {field('email', 'Địa chỉ email', {
              type: 'email', inputMode: 'email', autoComplete: 'email', placeholder: 'ten@example.test',
            })}
            <div className="registration-agreement">
              <label className="registration-checkbox">
                <input
                  type="checkbox"
                  name="acceptTerms"
                  checked={draft.acceptTerms}
                  required
                  aria-invalid={errors.acceptTerms ? true : undefined}
                  aria-describedby={errors.acceptTerms ? 'registration-terms-error' : undefined}
                  onBlur={() => showFieldError('acceptTerms', validateRegistrationContact(draft).acceptTerms)}
                  onChange={(event) => change('acceptTerms', event.target.checked)}
                />
                <span>Tôi đồng ý với điều khoản sử dụng và chính sách dữ liệu mô phỏng.</span>
              </label>
              {errors.acceptTerms && <p className="field-message field-message--error" id="registration-terms-error">{errors.acceptTerms}</p>}
              <details className="registration-optional">
                <summary>Xem điều khoản và chính sách dữ liệu</summary>
                <p>MiniBank là đồ án mô phỏng. Hãy dùng thông tin mẫu khi đăng ký. Email và mật khẩu dùng để đăng nhập bản demo. Thông tin bổ sung chỉ dùng trong lần đăng ký này.</p>
              </details>
            </div>

            {contactVerified ? (
              <RequestNotice tone="success">Thông tin liên hệ đã được xác thực trong bản mô phỏng.</RequestNotice>
            ) : (
              <div className="registration-otp">
                <button type="button" className="secondary-button" onClick={sendOtp}>
                  {challenge ? 'Gửi lại mã' : 'Gửi mã OTP'}
                </button>
                {challenge && (
                  <>
                    <p className="registration-otp-code" role="status">
                      Mã OTP mô phỏng <strong>{challenge.code}</strong>
                    </p>
                    <FormField
                      label="Mã OTP"
                      name="otp"
                      value={otp}
                      error={errors.otp}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      placeholder="Nhập 6 chữ số"
                      required
                      onBlur={() => showFieldError('otp', validateOtpFormat(otp))}
                      onChange={(event) => {
                        const value = event.target.value;
                        setOtp(value);
                        setErrors((current) => ({ ...current, otp: current.otp ? validateOtpFormat(value) : undefined }));
                      }}
                    />
                  </>
                )}
                {!challenge && errors.otp && <p className="field-message field-message--error" role="alert">{errors.otp}</p>}
              </div>
            )}
          </>
        )}

        {step === 1 && field('identityNumber', 'Số CCCD', {
          inputMode: 'numeric', autoComplete: 'off', placeholder: 'Nhập số CCCD',
          hint: 'Dùng số căn cước mô phỏng gồm đúng 12 chữ số.',
        })}

        {step === 2 && (
          <>
            <fieldset className="registration-fieldset">
              <legend>Thông tin cơ bản</legend>
              {field('fullName', 'Họ và tên', { autoComplete: 'name', placeholder: 'Nguyễn Văn A' })}
              <div className="registration-grid">
                {field('dateOfBirth', 'Ngày sinh', { type: 'date', autoComplete: 'bday' })}
                {select('gender', 'Giới tính', genders)}
              </div>
              {field('nationality', 'Quốc tịch')}
            </fieldset>

            <fieldset className="registration-fieldset">
              <legend>Nơi cư trú</legend>
              <div className="registration-grid">
                {select('province', 'Tỉnh hoặc thành phố', vietnamProvinces, 'section-residence address-level1')}
                {field('ward', 'Phường hoặc xã', { autoComplete: 'section-residence address-level2' })}
              </div>
              {field('address', 'Địa chỉ cụ thể', { autoComplete: 'section-residence street-address' })}
              {select('residencyStatus', 'Tình trạng cư trú', residencyOptions)}
            </fieldset>

            <fieldset className="registration-fieldset">
              <legend>Nơi ở hiện tại</legend>
              <div className="registration-grid">
                {select('currentProvince', 'Tỉnh hoặc thành phố', vietnamProvinces, 'section-current address-level1')}
                {field('currentWard', 'Phường hoặc xã', { autoComplete: 'section-current address-level2' })}
              </div>
              {field('currentAddress', 'Địa chỉ cụ thể', { autoComplete: 'section-current street-address' })}
            </fieldset>

            {select('occupation', 'Nghề nghiệp', occupations)}
            {draft.occupation === otherOccupationOption && field('otherOccupation', 'Nghề nghiệp khác')}

            <fieldset className="registration-fieldset">
              <legend>Thông tin tùy chọn</legend>
              <div className="registration-grid">
                {field('jobTitle', 'Chức vụ', { required: false })}
                {field('taxCode', 'Mã số thuế', { required: false, inputMode: 'numeric' })}
                {field('referralCode', 'Mã giới thiệu', { required: false })}
              </div>
            </fieldset>
          </>
        )}

        {step === 3 && (
          <>
            {passwordField()}
            {passwordField(true)}
          </>
        )}

        {isLastStep && <RegistrationReview draft={draft} edit={moveTo} disabled={submitting} />}
        {problem && <RequestNotice tone="error">{problem}</RequestNotice>}

        <div className="registration-actions">
          {step > 0 && (
            <button type="button" className="secondary-button" disabled={submitting} onClick={() => moveTo(step - 1)}>
              Quay lại
            </button>
          )}
          <button type="submit" className="primary-link" disabled={submitting || (isLastStep && retry.seconds > 0)}>
            {submitting && <LoaderCircle size={18} className="progress-icon" aria-hidden="true" />}
            {submitting
              ? 'Đang tạo tài khoản…'
              : isLastStep && retry.seconds ? 'Thử lại sau ' + retry.seconds + ' giây'
              : isLastStep ? 'Xác nhận đăng ký' : 'Tiếp tục'}
          </button>
        </div>
      </form>
    </>
  );
}

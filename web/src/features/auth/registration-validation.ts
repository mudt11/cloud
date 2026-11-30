import { editableProfileLimits, profileDetailLimits, profileUpdateLimits } from '../../shared/api/contracts';
import type { RegisterInput } from '../../shared/api/contracts';
import { normalizeDisplayName, normalizeEmail, validateUserField } from '../../shared/api/user-validation';
import { vietnamProvinces } from './vietnam-provinces';

export const otherOccupationOption = 'Khác';
export const profileGenders = ['Nam', 'Nữ', 'Khác'] as const;
export const profileResidencyOptions = ['Cư trú', 'Không cư trú'] as const;
export type AccountInformationField = keyof typeof profileUpdateLimits | 'email' | 'identityNumber';

export interface RegistrationDraft {
  phoneNumber: string;
  email: string;
  acceptTerms: boolean;
  identityNumber: string;
  fullName: string;
  dateOfBirth: string;
  gender: string;
  nationality: string;
  province: string;
  ward: string;
  address: string;
  residencyStatus: string;
  currentProvince: string;
  currentWard: string;
  currentAddress: string;
  occupation: string;
  otherOccupation: string;
  jobTitle: string;
  taxCode: string;
  referralCode: string;
  password: string;
  confirmPassword: string;
}

export type RegistrationField = keyof RegistrationDraft | 'otp';
export type RegistrationErrors = Partial<Record<RegistrationField, string>>;
export type RegistrationTextField = Exclude<keyof RegistrationDraft, 'acceptTerms'>;

export const emptyRegistration: RegistrationDraft = {
  phoneNumber: '',
  email: '',
  acceptTerms: false,
  identityNumber: '',
  fullName: '',
  dateOfBirth: '',
  gender: '',
  nationality: 'Việt Nam',
  province: '',
  ward: '',
  address: '',
  residencyStatus: '',
  currentProvince: '',
  currentWard: '',
  currentAddress: '',
  occupation: '',
  otherOccupation: '',
  jobTitle: '',
  taxCode: '',
  referralCode: '',
  password: '',
  confirmPassword: '',
};

const vietnamDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function normalizeRegistrationPhone(input: string) {
  const clean = input.trim().replace(/[ .-]/g, '');
  const local = clean.replace(/^(?:\+84|0)/, '');
  return /^[1-9][0-9]{8}$/.test(local) ? '+84' + local : undefined;
}

export function registrationContactKey(draft: RegistrationDraft) {
  return (normalizeRegistrationPhone(draft.phoneNumber) ?? '') + ':' + normalizeEmail(draft.email);
}

export function validateRegistrationContact(draft: RegistrationDraft): RegistrationErrors {
  return {
    phoneNumber: normalizeRegistrationPhone(draft.phoneNumber)
      ? undefined
      : 'Nhập số điện thoại Việt Nam hợp lệ, ví dụ 0912345678.',
    email: validateUserField('email', draft.email, 'register'),
    acceptTerms: draft.acceptTerms ? undefined : 'Xác nhận điều khoản để tiếp tục.',
  };
}

export function validateRegistrationIdentity(identityNumber: string): RegistrationErrors {
  return {
    identityNumber: /^[0-9]{12}$/.test(identityNumber.trim())
      ? undefined
      : 'Nhập đúng 12 chữ số của CCCD.',
  };
}

function validateBirthDate(value: string, now: Date) {
  if (!value) return 'Nhập ngày sinh.';

  const parsed = new Date(value + 'T00:00:00.000Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.getTime())
      || parsed.toISOString().slice(0, 10) !== value) {
    return 'Nhập ngày sinh hợp lệ.';
  }

  const [birthYear, birthMonth, birthDay] = value.split('-').map(Number);
  const [year, month, day] = vietnamDate.format(now).split('-').map(Number);
  const hasBirthdayPassed = month > birthMonth || (month === birthMonth && day >= birthDay);
  const age = year - birthYear - (hasBirthdayPassed ? 0 : 1);
  return age >= 18 ? undefined : 'Luồng đăng ký mô phỏng dành cho người từ đủ 18 tuổi.';
}

export function normalizeAccountInformationField(field: AccountInformationField, value: string) {
  if (field === 'email') return normalizeEmail(value);
  if (field === 'phoneNumber') return normalizeRegistrationPhone(value) ?? value.trim();
  if (field === 'fullName') return normalizeDisplayName(value);
  return value.trim();
}

export function validateAccountInformationField(field: AccountInformationField, value: string) {
  if (field === 'email') return validateUserField('email', value, 'profile');
  if (field === 'identityNumber') return validateRegistrationIdentity(value).identityNumber;
  if (field === 'fullName') {
    return validateUserField('displayName', value, 'profile') ? 'Nhập họ và tên từ 2 đến 100 ký tự.' : undefined;
  }
  if (value.length > profileUpdateLimits[field]) return `Nhập tối đa ${profileUpdateLimits[field]} ký tự.`;
  if (field === 'dateOfBirth') return validateBirthDate(value, new Date());
  if (field === 'phoneNumber' && !normalizeRegistrationPhone(value)) return 'Nhập số điện thoại Việt Nam hợp lệ.';
  if (field === 'gender' && !profileGenders.some((option) => option === value)) return 'Chọn giới tính.';
  if (field === 'nationality' && !value) return 'Nhập quốc tịch.';
  if (field === 'residencyStatus' && value && !profileResidencyOptions.some((option) => option === value)) return 'Chọn tình trạng cư trú.';
  if ((field === 'province' || field === 'currentProvince') && value && !vietnamProvinces.includes(value)) return 'Chọn tỉnh hoặc thành phố.';
  return undefined;
}

function contactAddress(draft: RegistrationDraft) {
  return [draft.currentAddress, draft.currentWard, draft.currentProvince].map((part) => part.trim()).join(', ');
}

export function validateRegistrationPersonal(draft: RegistrationDraft, now = new Date()): RegistrationErrors {
  const nameError = validateUserField('displayName', draft.fullName, 'register');
  return {
    fullName: nameError ? 'Nhập họ và tên từ 2 đến 100 ký tự.' : undefined,
    dateOfBirth: validateBirthDate(draft.dateOfBirth, now),
    gender: draft.gender ? undefined : 'Chọn giới tính.',
    nationality: !draft.nationality.trim() ? 'Nhập quốc tịch.'
      : draft.nationality.trim().length > profileDetailLimits.nationality ? 'Quốc tịch quá dài.' : undefined,
    province: vietnamProvinces.includes(draft.province) ? undefined : 'Chọn tỉnh hoặc thành phố.',
    ward: draft.ward.trim() ? validateAccountInformationField('ward', draft.ward.trim()) : 'Nhập phường hoặc xã.',
    address: draft.address.trim() ? validateAccountInformationField('address', draft.address.trim()) : 'Nhập địa chỉ cụ thể.',
    residencyStatus: draft.residencyStatus ? undefined : 'Chọn tình trạng cư trú.',
    currentProvince: vietnamProvinces.includes(draft.currentProvince) ? undefined : 'Chọn tỉnh hoặc thành phố.',
    currentWard: draft.currentWard.trim() ? validateAccountInformationField('currentWard', draft.currentWard.trim()) : 'Nhập phường hoặc xã.',
    currentAddress: !draft.currentAddress.trim() ? 'Nhập địa chỉ cụ thể.'
      : contactAddress(draft).length > editableProfileLimits.contactAddress ? 'Địa chỉ liên hệ quá dài.' : undefined,
    occupation: draft.occupation ? undefined : 'Chọn nghề nghiệp.',
    otherOccupation: draft.occupation === otherOccupationOption
      ? !draft.otherOccupation.trim() ? 'Nhập nghề nghiệp của bạn.'
        : draft.otherOccupation.trim().length > editableProfileLimits.occupation ? 'Nghề nghiệp quá dài.' : undefined
      : undefined,
    jobTitle: draft.jobTitle.trim().length > editableProfileLimits.jobTitle ? 'Chức vụ quá dài.' : undefined,
    taxCode: validateAccountInformationField('taxCode', draft.taxCode.trim()),
    referralCode: draft.referralCode.trim().length > profileDetailLimits.referralCode ? 'Mã giới thiệu quá dài.' : undefined,
  };
}

export function validateRegistrationPassword(draft: RegistrationDraft): RegistrationErrors {
  return {
    password: validateUserField('password', draft.password, 'register'),
    confirmPassword: !draft.confirmPassword
      ? 'Nhập lại mật khẩu.'
      : draft.password !== draft.confirmPassword ? 'Mật khẩu nhập lại chưa khớp.' : undefined,
  };
}

export function registrationRequest(draft: RegistrationDraft): RegisterInput {
  return {
    email: normalizeEmail(draft.email),
    password: draft.password,
    displayName: normalizeDisplayName(draft.fullName),
    profileDetails: {
      fullName: normalizeDisplayName(draft.fullName),
      phoneNumber: normalizeRegistrationPhone(draft.phoneNumber) ?? '',
      dateOfBirth: draft.dateOfBirth,
      gender: draft.gender,
      nationality: draft.nationality.trim(),
      identityLastFour: draft.identityNumber.trim().slice(-4),
      contactAddress: contactAddress(draft),
      province: draft.province,
      ward: draft.ward.trim(),
      address: draft.address.trim(),
      residencyStatus: draft.residencyStatus,
      currentProvince: draft.currentProvince,
      currentWard: draft.currentWard.trim(),
      currentAddress: draft.currentAddress.trim(),
      occupation: (draft.occupation === otherOccupationOption ? draft.otherOccupation : draft.occupation).trim(),
      jobTitle: draft.jobTitle.trim(),
      taxCode: draft.taxCode.trim(),
      referralCode: draft.referralCode.trim(),
    },
  };
}

export function maskRegistrationIdentity(identityNumber: string) {
  return '•••• •••• ' + identityNumber.trim().slice(-4);
}

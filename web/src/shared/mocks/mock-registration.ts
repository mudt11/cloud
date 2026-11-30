const otpLifetime = 5 * 60 * 1_000;

export interface MockRegistrationOtp {
  code: string;
  expiresAt: number;
}

export function issueMockRegistrationOtp(now = Date.now()): MockRegistrationOtp {
  const [random] = crypto.getRandomValues(new Uint32Array(1));
  return { code: String(random % 1_000_000).padStart(6, '0'), expiresAt: now + otpLifetime };
}

export function checkMockRegistrationOtp(challenge: MockRegistrationOtp, entered: string, now = Date.now()) {
  if (now >= challenge.expiresAt) return 'expired';
  return entered === challenge.code ? 'verified' : 'incorrect';
}

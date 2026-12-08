import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type RecoveryStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'VERIFIED' | 'COMPLETED';

@Entity({ name: 'login_recovery_requests' })
export class LoginRecoveryRequestEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'user_id', type: 'uuid' }) userId!: string;
  @Column({ name: 'session_version', type: 'integer' }) sessionVersion!: number;
  @Column({ name: 'request_digest', type: 'varchar', length: 64 }) requestDigest!: string;
  @Column({ type: 'varchar', length: 12 }) status!: RecoveryStatus;
  @Column({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'expires_at', type: 'timestamptz' }) expiresAt!: Date;
  @Column({ name: 'reviewed_by', type: 'uuid', nullable: true }) reviewedBy!: string | null;
  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true }) reviewedAt!: Date | null;
  @Column({ name: 'otp_digest', type: 'varchar', length: 64, nullable: true }) otpDigest!: string | null;
  @Column({ name: 'otp_expires_at', type: 'timestamptz', nullable: true }) otpExpiresAt!: Date | null;
  @Column({ name: 'otp_issued_at', type: 'timestamptz', nullable: true }) otpIssuedAt!: Date | null;
  @Column({ name: 'otp_attempts', type: 'integer', default: 0 }) otpAttempts!: number;
  @Column({ name: 'otp_sends', type: 'integer', default: 0 }) otpSends!: number;
  @Column({ name: 'reset_digest', type: 'varchar', length: 64, nullable: true }) resetDigest!: string | null;
  @Column({ name: 'reset_expires_at', type: 'timestamptz', nullable: true }) resetExpiresAt!: Date | null;
}

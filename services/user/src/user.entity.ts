import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'users' })
export class UserEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'email_normalized', length: 254, unique: true }) email!: string;
  @Column({ name: 'password_hash', type: 'text', select: false }) passwordHash!: string;
  @Column({ name: 'display_name', length: 100 }) displayName!: string;
  @Column({ name: 'preferred_name', type: 'varchar', length: 60, nullable: true }) preferredName!: string | null;
  @Column({ name: 'avatar_data_url', type: 'text', nullable: true }) avatarDataUrl!: string | null;
  @Column({ name: 'profile_details', type: 'jsonb', nullable: true }) profileDetails!: Record<string, string> | null;
  @Column({ name: 'identity_fingerprint', type: 'varchar', length: 64, nullable: true, select: false }) identityFingerprint!: string | null;
  @Column({ name: 'login_locked_at', type: 'timestamptz', nullable: true }) loginLockedAt!: Date | null;
  @Column({ name: 'session_version', type: 'integer', default: 0 }) sessionVersion!: number;
  @Column({ type: 'varchar', length: 20, default: 'CUSTOMER' }) role!: 'CUSTOMER' | 'ADMIN';
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

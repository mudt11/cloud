import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity({ name: 'auth_sessions' })
export class AuthSessionEntity {
  @PrimaryColumn('uuid') id!: string;
  @Column({ name: 'user_id', type: 'uuid' }) userId!: string;
  @Column({ name: 'session_version', type: 'integer' }) sessionVersion!: number;
  @Column({ name: 'refresh_digest', type: 'varchar', length: 64, select: false }) refreshDigest!: string;
  @Column({ name: 'previous_refresh_digest', type: 'varchar', length: 64, nullable: true, select: false }) previousRefreshDigest!: string | null;
  @Column({ name: 'previous_valid_until', type: 'timestamptz', nullable: true }) previousValidUntil!: Date | null;
  @Column({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'last_activity_at', type: 'timestamptz' }) lastActivityAt!: Date;
  @Column({ name: 'idle_expires_at', type: 'timestamptz' }) idleExpiresAt!: Date;
  @Column({ name: 'absolute_expires_at', type: 'timestamptz' }) absoluteExpiresAt!: Date;
  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true }) revokedAt!: Date | null;
}

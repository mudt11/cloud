import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { NotificationAccountStatus, NotificationDirection, NotificationType } from '../entities/notification.entity';

/**
 * Hợp đồng M04 / N01 / N02 — Notification response model
 */
export class NotificationResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ['TRANSFER_SUCCEEDED', 'ACCOUNT_STATUS_CHANGED'] })
  type: NotificationType;

  @ApiPropertyOptional({ format: 'uuid' })
  transferId?: string;

  @ApiPropertyOptional({ enum: ['OUTGOING', 'INCOMING'] })
  direction?: NotificationDirection;

  @ApiPropertyOptional({ example: '100000', type: 'string' })
  amount?: string;

  @ApiPropertyOptional({ example: 'VND' })
  currency?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  accountId?: string;

  @ApiPropertyOptional({ example: '7759' })
  accountNumberLastFour?: string;

  @ApiPropertyOptional({ enum: ['FROZEN', 'ACTIVE'] })
  accountStatus?: NotificationAccountStatus;

  @ApiPropertyOptional()
  reason?: string;

  @ApiProperty({ example: 'Bạn đã chuyển 100.000 VND' })
  message: string;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  readAt: string | null;
}

export class NotificationMetaDto {
  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  pageSize: number;

  @ApiProperty({ example: 1 })
  totalItems: number;

  @ApiProperty({ example: 1 })
  totalPages: number;

  @ApiProperty({ example: 1 })
  unreadCount: number;
}

export class NotificationListResultDto {
  items: NotificationResponseDto[];
  meta: NotificationMetaDto;
}

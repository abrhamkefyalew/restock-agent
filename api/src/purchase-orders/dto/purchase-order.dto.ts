import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PurchaseOrderStatus } from '../../domain/types';

const STATUSES: PurchaseOrderStatus[] = [
  'pending_approval',
  'approved',
  'rejected',
  'sent',
  'confirmed',
  'partially_confirmed',
  'delivered',
  'failed',
];

export class PurchaseOrderQueryDto {
  @IsOptional()
  @IsIn(STATUSES)
  status?: PurchaseOrderStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class ApprovePurchaseOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RejectPurchaseOrderDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class ChoosePathDto {
  @IsIn(['code', 'ai', 'ai-retry'])
  path!: 'code' | 'ai' | 'ai-retry';

  /** Optional note, stored as the chooser on the audit row. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  actor?: string;
}

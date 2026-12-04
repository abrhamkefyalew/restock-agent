import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class SimulateDto {
  /** 1.4 means a 40% demand spike. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(5)
  demandMultiplier?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(60)
  leadTimeDelayDays?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  delayedSupplierId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  budgetEtb?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;
}

export class BudgetLineDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  sku!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unitCostEtb!: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unitPriceEtb?: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  requestedQty!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  minSafeQty!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  marginAtRiskEtb!: number;

  @IsBoolean()
  critical!: boolean;

  @IsOptional()
  @IsIn(['critical', 'standard', 'slow'])
  tier?: 'critical' | 'standard' | 'slow';
}

export class BudgetCheckDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  category!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BudgetLineDto)
  lines!: BudgetLineDto[];
}

export class SupplierConfirmationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  poId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  supplierId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  confirmedQty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  expectedDelivery?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  shortfallReason?: string;
}

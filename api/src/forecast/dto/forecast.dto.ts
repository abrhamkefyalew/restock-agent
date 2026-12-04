import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class DemandPointDto {
  @IsOptional()
  @IsString()
  sku?: string;

  @IsString()
  date!: string;

  @IsNumber()
  unitsSold!: number;

  @IsOptional()
  @IsBoolean()
  promotionFlag?: boolean;
}

export class ForecastRequestDto {
  @IsString()
  sku!: string;

  @IsNumber()
  @Min(0)
  avgDailySales7d!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  avgDailySales30d?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  onHand?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  onOrder?: number;

  @IsNumber()
  @Min(1)
  @Max(365)
  leadTimeDays!: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DemandPointDto)
  history?: DemandPointDto[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  promotionLift?: number;

  @IsOptional()
  @IsNumber()
  serviceLevelZ?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  sigmaFloorPct?: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  maxCoverDays?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  trendDamping?: number;
}

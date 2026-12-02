import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';

export class InventoryQueryDto {
  @IsOptional()
  @IsIn(['all', 'at_risk', 'healthy'])
  risk?: 'all' | 'at_risk' | 'healthy';

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  q?: string;
}

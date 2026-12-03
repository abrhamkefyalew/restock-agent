import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class DemoConfirmationDto {
  @IsString()
  @MaxLength(40)
  poId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  confirmedQty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  shortfallReason?: string;
}

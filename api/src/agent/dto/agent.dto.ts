import { IsBoolean, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class RunAgentDto {
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export class RebuildOptionsDto {
  /** Omit to fill every pending draft that has no comparison yet. */
  @IsOptional()
  @IsString()
  poId?: string;

  /** Recompute even when comparison options already exist. */
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

export class RunListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

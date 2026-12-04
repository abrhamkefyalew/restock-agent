import { Module } from '@nestjs/common';
import { ForecastController } from './forecast.controller';
import { ForecastSidecarService } from './forecast-sidecar.service';

@Module({
  controllers: [ForecastController],
  providers: [ForecastSidecarService],
})
export class ForecastModule {}

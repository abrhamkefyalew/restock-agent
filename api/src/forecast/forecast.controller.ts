import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ForecastInput } from '../domain/forecast.engine';
import { ForecastRequestDto } from './dto/forecast.dto';
import { ForecastSidecarService } from './forecast-sidecar.service';

@Controller('forecast')
export class ForecastController {
  constructor(private readonly sidecar: ForecastSidecarService) {}

  /**
   * Additive diagnostic endpoint: the Python sidecar when enabled, otherwise
   * the TypeScript engine. It never triggers a scan or writes anything.
   */
  @Post()
  @HttpCode(200)
  run(@Body() body: ForecastRequestDto) {
    const input: ForecastInput = {
      sku: body.sku,
      avgDailySales7d: body.avgDailySales7d,
      avgDailySales30d: body.avgDailySales30d,
      onHand: body.onHand ?? 0,
      onOrder: body.onOrder ?? 0,
      leadTimeDays: body.leadTimeDays,
      history: (body.history ?? []).map((point) => ({
        sku: point.sku ?? body.sku,
        date: point.date,
        unitsSold: point.unitsSold,
        promotionFlag: Boolean(point.promotionFlag),
      })),
      promotionLift: body.promotionLift,
      serviceLevelZ: body.serviceLevelZ,
      sigmaFloorPct: body.sigmaFloorPct,
      maxCoverDays: body.maxCoverDays,
      trendDamping: body.trendDamping,
    };
    return this.sidecar.forecast(input);
  }
}

import { forecastDemand, ForecastInput } from '../domain/forecast.engine';
import { ForecastSidecarService } from './forecast-sidecar.service';

const input: ForecastInput = {
  sku: 'SKU-TEST',
  avgDailySales7d: 12,
  avgDailySales30d: 10,
  onHand: 40,
  leadTimeDays: 5,
  promotionLift: 0.1,
  history: [
    { sku: 'SKU-TEST', date: '2026-11-20', unitsSold: 10, promotionFlag: false },
    { sku: 'SKU-TEST', date: '2026-11-21', unitsSold: 14, promotionFlag: false },
  ],
  now: new Date('2026-12-03T00:00:00Z'),
};

describe('ForecastSidecarService', () => {
  const originalUrl = process.env.FORECAST_SIDECAR_URL;
  const originalFetch = global.fetch;

  afterEach(() => {
    if (originalUrl === undefined) delete process.env.FORECAST_SIDECAR_URL;
    else process.env.FORECAST_SIDECAR_URL = originalUrl;
    global.fetch = originalFetch;
  });

  it('uses the TypeScript engine when no sidecar is configured', async () => {
    delete process.env.FORECAST_SIDECAR_URL;
    const result = await new ForecastSidecarService().forecast(input);
    expect(result.source).toBe('typescript');
    expect(result.forecast).toEqual(forecastDemand(input));
    expect(result.fallbackReason).toBeUndefined();
  });

  it('uses a complete Python forecast when the sidecar is enabled', async () => {
    process.env.FORECAST_SIDECAR_URL = 'http://forecast:8001';
    const local = forecastDemand(input);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ source: 'python', forecast: { ...local, dailyDemand: 99 } }),
    }) as unknown as typeof fetch;

    const result = await new ForecastSidecarService().forecast(input);
    expect(result.source).toBe('python');
    expect(result.forecast.dailyDemand).toBe(99);
    expect(global.fetch).toHaveBeenCalledWith(
      'http://forecast:8001/forecast',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('falls back to TypeScript when the sidecar errors', async () => {
    process.env.FORECAST_SIDECAR_URL = 'http://forecast:8001';
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('aborted')) as unknown as typeof fetch;

    const result = await new ForecastSidecarService().forecast(input);
    expect(result.source).toBe('typescript');
    expect(result.forecast).toEqual(forecastDemand(input));
    expect(result.fallbackReason).toContain('aborted');
  });

  it('rejects an incomplete sidecar payload and falls back', async () => {
    process.env.FORECAST_SIDECAR_URL = 'http://forecast:8001';
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ source: 'python', forecast: { sku: 'SKU-TEST' } }),
    }) as unknown as typeof fetch;

    const result = await new ForecastSidecarService().forecast(input);
    expect(result.source).toBe('typescript');
    expect(result.fallbackReason).toContain('incomplete');
  });
});

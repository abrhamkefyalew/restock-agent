import { DemandPoint } from './types';
import {
  forecastDemand,
  forecastRiskStatus,
  linearSlope,
  normalCdf,
  weekdayFactors,
} from './forecast.engine';

const NOW = new Date('2026-12-03T00:00:00Z');

const base = {
  sku: 'SKU-1001',
  avgDailySales7d: 28,
  avgDailySales30d: 28,
  onHand: 120,
  onOrder: 0,
  leadTimeDays: 7,
  now: NOW,
};

describe('normalCdf', () => {
  it('is 0.5 at zero', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 4);
  });

  it('approaches 1 far above the mean and 0 far below', () => {
    expect(normalCdf(6)).toBeGreaterThan(0.999);
    expect(normalCdf(-6)).toBeLessThan(0.001);
  });
});

describe('linearSlope', () => {
  it('recovers a straight line', () => {
    expect(linearSlope([0, 1, 2, 3, 4])).toBeCloseTo(1, 6);
  });

  it('is negative for a falling series', () => {
    expect(linearSlope([10, 8, 6, 4])).toBeCloseTo(-2, 6);
  });

  it('is zero for a single point', () => {
    expect(linearSlope([5])).toBe(0);
  });
});

describe('weekdayFactors', () => {
  const history: DemandPoint[] = [];
  for (let i = 0; i < 28; i += 1) {
    const date = new Date(Date.UTC(2026, 0, 5 + i));
    const weekday = date.getUTCDay();
    history.push({
      sku: 'SKU-1001',
      date: date.toISOString().slice(0, 10),
      unitsSold: weekday === 1 ? 100 : 20,
      promotionFlag: false,
    });
  }

  it('returns seven factors', () => {
    expect(weekdayFactors(history)).toHaveLength(7);
  });

  it('learns a high Monday factor', () => {
    const factors = weekdayFactors(history);
    expect(factors[1]).toBeGreaterThan(1.4); // clamped at 1.5
  });

  it('falls back to one with no history', () => {
    expect(weekdayFactors([])).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });
});

describe('forecastDemand', () => {
  it('blends the 7 and 30 day windows', () => {
    const result = forecastDemand({ ...base, avgDailySales7d: 40, avgDailySales30d: 10 });
    expect(result.baseDailyDemand).toBe(28); // 0.6 * 40 + 0.4 * 10
  });

  it('computes lead-time demand, safety stock and reorder point', () => {
    const result = forecastDemand(base);
    expect(result.leadTimeDemand).toBe(196); // 28 * 7
    expect(result.sigma).toBe(4.2); // 15% floor of 28
    expect(result.safetyStock).toBeCloseTo(18.33, 1); // 1.65 * 4.2 * sqrt(7)
    expect(result.reorderPoint).toBeCloseTo(214.33, 1);
  });

  it('reports high stockout risk when cover is far below lead time', () => {
    const result = forecastDemand(base);
    expect(result.stockoutRisk).toBeGreaterThan(0.99);
    expect(forecastRiskStatus(result)).toBe('critical');
  });

  it('reports low stockout risk with plenty of cover', () => {
    const result = forecastDemand({ ...base, onHand: 1200, avgDailySales7d: 20, avgDailySales30d: 20, leadTimeDays: 4 });
    expect(result.stockoutRisk).toBeLessThan(0.01);
    expect(forecastRiskStatus(result)).toBe('healthy');
  });

  it('caps cover at the maximum window', () => {
    const result = forecastDemand({ ...base, onHand: 100_000 });
    expect(result.daysOfCover).toBe(90);
  });

  it('counts on-order stock in the stockout risk but not in cover', () => {
    const without = forecastDemand(base);
    const withOrder = forecastDemand({ ...base, onOrder: 1000 });
    expect(withOrder.stockoutRisk).toBeLessThan(without.stockoutRisk);
    expect(withOrder.daysOfCover).toBe(without.daysOfCover);
  });

  it('applies the sigma floor when history is perfectly flat', () => {
    const history: DemandPoint[] = [];
    for (let i = 0; i < 28; i += 1) {
      const date = new Date(Date.UTC(2026, 0, 5 + i));
      history.push({
        sku: 'SKU-1001',
        date: date.toISOString().slice(0, 10),
        unitsSold: 28,
        promotionFlag: false,
      });
    }
    const result = forecastDemand({ ...base, history });
    expect(result.sigma).toBeGreaterThanOrEqual(4.2);
  });

  it('lifts demand for a promotion', () => {
    const normal = forecastDemand(base);
    const promo = forecastDemand({ ...base, promotionLift: 0.4 });
    expect(promo.baseDailyDemand).toBeCloseTo(39.2, 1);
    expect(promo.leadTimeDemand).toBeGreaterThan(normal.leadTimeDemand);
  });

  it('projects a stockout date from cover', () => {
    const result = forecastDemand(base);
    expect(result.projectedStockout).toBe('2026-12-07'); // 120 / 28 = 4.3 days
  });

  it('keeps the confidence band ordered and non-negative', () => {
    const result = forecastDemand(base);
    expect(result.confidenceBand.low).toBeGreaterThanOrEqual(0);
    expect(result.confidenceBand.high).toBeGreaterThan(result.confidenceBand.low);
  });
});

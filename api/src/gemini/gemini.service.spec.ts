import { InventoryItemView } from '../domain/types';
import {
  buildChallengePrompt,
  buildPrompt,
  CHALLENGE_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
} from './gemini.service';

const softDrink: InventoryItemView = {
  sku: 'SKU-1010',
  name: 'Soft Drink 2L',
  category: 'Beverage',
  supplierId: 'SUP-01',
  supplierName: 'Beverage Partner',
  onHand: 58,
  onOrder: 38,
  avgDailySales: 40,
  leadTimeDays: 4,
  daysOfCover: 1.4,
  reorderPoint: 144,
  packSize: 12,
  moq: 24,
  unitCostEtb: 98,
  status: 'critical',
  projectedStockout: '2026-12-07',
  baselineQuantity: 840,
};

describe('AI planning prompts', () => {
  it('sends the lead-time target and stock on order, not only the display baseline', () => {
    const prompt = buildPrompt([softDrink]);

    expect(prompt).toContain('"onOrder": 38');
    expect(prompt).toContain('"leadTimeTarget": 48');
    expect(prompt).toContain('"baselineQuantity": 840');
    expect(SYSTEM_PROMPT).toContain('leadTimeTarget');
    expect(SYSTEM_PROMPT).toContain(
      'baselineQuantity is a longer display target',
    );
    expect(SYSTEM_PROMPT).not.toContain('Base quantity on baselineQuantity');
  });

  it('carries the code plan and the warehouse arithmetic into a re-ask', () => {
    const prompt = buildChallengePrompt({
      item: softDrink,
      forecast: {
        dailyDemand: 40,
        leadTimeDemand: 124,
        safetyStock: 20,
        reorderPoint: 144,
        daysOfCover: 1.4,
        stockoutRisk: 0.64,
      },
      onOrder: 38,
      code: {
        quantity: 48,
        totalEtb: 4704,
        supplierName: 'Beverage Partner',
        guardrailNotes: [],
      },
      firstAsk: {
        quantity: 840,
        executable: 66,
        rationale: 'Restore the display target.',
      },
      quotes: [
        {
          supplierName: 'Beverage Partner',
          landedCostEtb: 98,
          leadTimeDays: 4,
          moq: 24,
          packSize: 12,
          availableQty: 500,
          reliabilityScore: 0.95,
        },
      ],
      budget: {
        category: 'Beverage',
        budgetEtb: 45000,
        requestedEtb: 4704,
        status: 'inside',
      },
      ceilingEtb: 50000,
      maxCoverDays: 45,
    });

    expect(prompt).toContain('"deterministicPlan"');
    expect(prompt).toContain('"quantity": 48');
    expect(prompt).toContain('"yourEarlierAnswer"');
    expect(prompt).toContain('"quantity": 840');
    expect(prompt).toContain('"supplierQuotes"');
    expect(prompt).toContain('"budget"');
    expect(prompt).toContain('"poCeilingEtb": 50000');
    expect(CHALLENGE_SYSTEM_PROMPT).toContain(
      'If you cannot name a specific risk it ignores, return its quantity',
    );
  });
});

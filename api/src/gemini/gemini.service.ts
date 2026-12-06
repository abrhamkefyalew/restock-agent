import { Injectable, Logger } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';
import { AgentDecision, InventoryItemView, Priority } from '../domain/types';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const PRIORITIES: Priority[] = ['urgent', 'high', 'normal'];

export class GeminiUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiUnavailableError';
  }
}

interface GeminiUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface GeminiResult {
  decisions: AgentDecision[];
  model: string;
  usage: GeminiUsage;
  attempts: string[];
}

/** Everything the warehouse knows when a human challenges the model's number. */
export interface ChallengeInput {
  item: InventoryItemView;
  forecast: {
    dailyDemand: number;
    leadTimeDemand: number;
    safetyStock: number;
    reorderPoint: number;
    daysOfCover: number;
    stockoutRisk: number;
  };
  onOrder: number;
  code: {
    quantity: number;
    totalEtb: number;
    supplierName: string;
    guardrailNotes: string[];
  };
  firstAsk: {
    quantity: number | null;
    executable: number;
    rationale: string;
  } | null;
  quotes: Array<{
    supplierName: string;
    landedCostEtb: number;
    leadTimeDays: number;
    moq: number;
    packSize: number;
    availableQty: number;
    reliabilityScore: number;
  }>;
  budget: {
    category: string;
    budgetEtb: number;
    requestedEtb: number;
    status: string;
  } | null;
  ceilingEtb: number;
  maxCoverDays: number;
}

export interface ChallengeResult {
  decision: AgentDecision;
  /** The model's own explanation of why its number changed or stood. */
  revisionNote: string;
  model: string;
  usage: GeminiUsage;
  attempts: string[];
}

@Injectable()
export class GeminiService {
  private readonly logger = new Logger(GeminiService.name);

  constructor(private readonly settings: SettingsService) {}

  async plan(
    items: InventoryItemView[],
  ): Promise<GeminiResult> {
    const result = await this.generate(buildPrompt(items), SYSTEM_PROMPT);
    return {
      decisions: parseDecisions(result.text, items),
      model: result.model,
      usage: result.usage,
      attempts: result.attempts,
    };
  }

  /**
   * Second opinion on one SKU.
   *
   * The first pass only sees the baseline quantity, so it anchors on the
   * 20-day display target. This call carries the warehouse arithmetic, the
   * code plan that follows it, the supplier capacity and the budget position,
   * and asks the model to either defend its number or converge on the code.
   */
  async reconsider(input: ChallengeInput): Promise<ChallengeResult> {
    const result = await this.generate(
      buildChallengePrompt(input),
      CHALLENGE_SYSTEM_PROMPT,
    );
    const parsed = parseSingleDecision(result.text, input.item.sku);
    return {
      decision: parsed.decision,
      revisionNote: parsed.revisionNote,
      model: result.model,
      usage: result.usage,
      attempts: result.attempts,
    };
  }

  /** Runs the primary model, then the fallback, and returns the first answer. */
  private async generate(
    prompt: string,
    systemPrompt: string,
  ): Promise<{ text: string; model: string; usage: GeminiUsage; attempts: string[] }> {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new GeminiUnavailableError('GEMINI_API_KEY is not set');

    const models = [this.settings.primaryModel, this.settings.fallbackModel];
    const attempts: string[] = [];
    const errors: string[] = [];
    const startedAt = Date.now();

    for (const model of models) {
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const remaining = TOTAL_BUDGET_MS - (Date.now() - startedAt);
        if (remaining < 1_000) {
          errors.push(`${model}: skipped, total budget exhausted`);
          break;
        }
        try {
          const result = await this.call(
            model,
            apiKey,
            prompt,
            Math.min(CALL_TIMEOUT_MS, remaining),
            systemPrompt,
          );
          attempts.push(`${model} ok`);
          return {
            text: result.text,
            model,
            usage: result.usage,
            attempts,
          };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const retryable = (error as { retryable?: boolean }).retryable !== false;
          attempts.push(`${model} attempt ${attempt}: ${message}`);
          errors.push(`${model}: ${message}`);
          this.logger.warn(`gemini ${model} attempt ${attempt} failed: ${message}`);

          if (!retryable || attempt === 2) break;
          if (Date.now() - startedAt + 800 >= TOTAL_BUDGET_MS) break;
          await sleep(800);
        }
      }
    }

    throw new GeminiUnavailableError(errors.join(' | '));
  }

  private async call(
    model: string,
    apiKey: string,
    prompt: string,
    timeoutMs: number,
    systemPrompt = SYSTEM_PROMPT,
  ): Promise<{ text: string; usage: GeminiUsage }> {
    const url = `${ENDPOINT}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }],
        },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 8192,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      const error = new Error(
        `HTTP ${response.status} ${body.slice(0, 300)}`,
      ) as Error & { retryable?: boolean };
      error.retryable = RETRYABLE.has(response.status);
      throw error;
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
        finishReason?: string;
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
      };
      promptFeedback?: { blockReason?: string };
    };

    if (payload.promptFeedback?.blockReason) {
      throw new GeminiUnavailableError(
        `prompt blocked: ${payload.promptFeedback.blockReason}`,
      );
    }

    const text = (payload.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('');

    if (!text.trim()) {
      throw new GeminiUnavailableError(
        `empty response (finishReason: ${payload.candidates?.[0]?.finishReason ?? 'unknown'})`,
      );
    }

    return {
      text,
      usage: {
        inputTokens: payload.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: payload.usageMetadata?.candidatesTokenCount ?? 0,
      },
    };
  }
}

export const SYSTEM_PROMPT = `You are the planning module of a retail restock agent for an Ethiopian e-commerce warehouse.

You are given a list of SKUs the deterministic risk engine has already flagged. You do not decide WHETHER to order - that is settled. You decide HOW MUCH to propose, how urgent it is, why, and what email to send the supplier.

Rules:
- The order quantity must cover lead-time demand plus safety stock, net of stock on hand and stock already on order. leadTimeTarget is that number, already computed from the warehouse forecast. Start from it.
- baselineQuantity is a longer display target used on the risk screen, because it includes the review window. It is not an order quantity. Do not copy it.
- Propose more than leadTimeTarget only when you can name the specific risk the extra units buy down, such as a demand trend, a promotion or a volatile week. Name that risk in the rationale.
- Never propose less than the supplier MOQ.
- Prefer whole pack multiples.
- A downstream guardrail clamps every number, so stay close to leadTimeTarget.
- rationale is one or two plain sentences written for a warehouse manager. Mention the cover, lead time and the reason for the quantity.
- priority must be "urgent", "high" or "normal".
- emailSubject is under 90 characters and contains no digits. emailBody is plain text, 4-7 short lines, professional, no markdown, no invented prices or delivery dates.
- emailBody must contain NO digits at all: the system appends the exact quantity and requested delivery date after your text.
- Return exactly one decision per SKU, using the SKU string exactly as given.
- Return JSON only, matching:
{"decisions":[{"sku":"SKU-1001","quantity":552,"priority":"urgent","rationale":"...","emailSubject":"...","emailBody":"..."}]}`;

export function buildPrompt(items: InventoryItemView[]): string {
  const payload = items.map((item) => ({
    sku: item.sku,
    name: item.name,
    category: item.category,
    supplier: item.supplierName,
    onHand: item.onHand,
    onOrder: item.onOrder ?? 0,
    avgDailySales7d: item.avgDailySales,
    leadTimeDays: item.leadTimeDays,
    daysOfCover: Number.isFinite(item.daysOfCover) ? item.daysOfCover : null,
    projectedStockout: item.projectedStockout,
    reorderPoint: item.reorderPoint,
    leadTimeTarget: Math.max(
      0,
      Math.ceil(item.reorderPoint - item.onHand - (item.onOrder ?? 0)),
    ),
    baselineQuantity: item.baselineQuantity,
    packSize: item.packSize,
    moq: item.moq,
    unitCostEtb: item.unitCostEtb,
    riskStatus: item.status,
  }));

  return `Propose restock decisions for these ${items.length} SKUs.\n\n${JSON.stringify(payload, null, 2)}`;
}

function parseDecisions(
  raw: string,
  items: InventoryItemView[],
): AgentDecision[] {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new GeminiUnavailableError('model did not return a JSON object');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new GeminiUnavailableError(`model returned invalid JSON: ${message}`);
  }

  const decisions = (parsed as { decisions?: unknown }).decisions;
  if (!Array.isArray(decisions)) {
    throw new GeminiUnavailableError('model response has no decisions array');
  }

  const bySku = new Map<string, AgentDecision>();
  for (const entry of decisions as Array<Record<string, unknown>>) {
    const sku = String(entry.sku ?? '').trim().toUpperCase();
    if (!sku) continue;

    const quantity = Number(entry.quantity);
    const priority = String(entry.priority ?? '').toLowerCase() as Priority;
    const rationale = String(entry.rationale ?? '').trim();
    const emailSubject = String(entry.emailSubject ?? '').trim();
    const emailBody = String(entry.emailBody ?? '').trim();

    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    if (!rationale || !emailSubject || !emailBody) continue;

    bySku.set(sku, {
      sku,
      quantity,
      priority: PRIORITIES.includes(priority) ? priority : 'normal',
      rationale,
      emailSubject,
      emailBody,
    });
  }

  // Any SKU the model skipped is filled deterministically by the caller.
  return items
    .map((item) => bySku.get(item.sku.toUpperCase()))
    .filter((decision): decision is AgentDecision => Boolean(decision));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One call can take 20s; the whole Gemini phase never exceeds this. */
const CALL_TIMEOUT_MS = 20_000;
const TOTAL_BUDGET_MS = 45_000;

export const CHALLENGE_SYSTEM_PROMPT = `You are the planning module of a retail restock agent for an Ethiopian e-commerce warehouse.

A warehouse planner is questioning the quantity you proposed on an earlier pass. You are given the numbers the warehouse actually holds: forecast demand, lead time, safety stock, reorder point, stock already on order, supplier capacity, MOQ, pack size, spend ceiling and the category budget. You are also given the executable plan the deterministic engine built from those same numbers.

Decide the quantity you would defend now.

Rules:
- The deterministic plan already covers lead-time demand plus safety stock, net of stock on hand and stock on order. If you cannot name a specific risk it ignores, return its quantity.
- If you keep a larger number, the extra units must map to a stated risk, not to a display target.
- Never propose less than the supplier MOQ. Prefer whole pack multiples. Never exceed available supplier capacity or the spend ceiling.
- revisionNote is one or two sentences for the planner. Say what changed your number, or what risk makes your larger number worth the money.
- rationale is one or two plain sentences for a warehouse manager.
- priority must be "urgent", "high" or "normal".
- emailSubject is under 90 characters and contains no digits. emailBody is plain text, 4-7 short lines, professional, no markdown, no invented prices or delivery dates, and NO digits at all.
- Return JSON only, matching:
{"quantity":66,"priority":"urgent","rationale":"...","revisionNote":"...","emailSubject":"...","emailBody":"..."}`;

export function buildChallengePrompt(input: ChallengeInput): string {
  const payload = {
    sku: input.item.sku,
    name: input.item.name,
    category: input.item.category,
    riskStatus: input.item.status,
    onHand: input.item.onHand,
    onOrder: input.onOrder,
    unitCostEtb: input.item.unitCostEtb,
    forecast: {
      ...input.forecast,
      stockoutRiskPct: Math.round(input.forecast.stockoutRisk * 100),
      daysOfCover: Number.isFinite(input.forecast.daysOfCover)
        ? input.forecast.daysOfCover
        : null,
    },
    deterministicPlan: input.code,
    yourEarlierAnswer: input.firstAsk,
    supplierQuotes: input.quotes,
    budget: input.budget,
    limits: {
      poCeilingEtb: input.ceilingEtb,
      maxCoverDays: input.maxCoverDays,
      packSize: input.item.packSize,
      moq: input.item.moq,
    },
  };

  return `Re-check your quantity for this SKU. The planner says your number does not match the warehouse arithmetic.\n\n${JSON.stringify(payload, null, 2)}`;
}

function parseSingleDecision(
  raw: string,
  sku: string,
): { decision: AgentDecision; revisionNote: string } {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new GeminiUnavailableError('model did not return a JSON object');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new GeminiUnavailableError(`model returned invalid JSON: ${message}`);
  }

  // Accept either a bare decision or the batch shape with one entry.
  const entry =
    parsed.decisions && Array.isArray(parsed.decisions)
      ? ((parsed.decisions as Array<Record<string, unknown>>)[0] ?? {})
      : parsed;

  const quantity = Number(entry.quantity);
  const priority = String(entry.priority ?? '').toLowerCase() as Priority;
  const rationale = String(entry.rationale ?? '').trim();
  const emailSubject = String(entry.emailSubject ?? '').trim();
  const emailBody = String(entry.emailBody ?? '').trim();
  const revisionNote = String(entry.revisionNote ?? '').trim();

  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new GeminiUnavailableError('model returned no usable quantity');
  }
  if (!rationale || !emailSubject || !emailBody) {
    throw new GeminiUnavailableError('model returned an incomplete decision');
  }

  return {
    decision: {
      sku: sku.toUpperCase(),
      quantity,
      priority: PRIORITIES.includes(priority) ? priority : 'normal',
      rationale,
      emailSubject,
      emailBody,
    },
    revisionNote:
      revisionNote ||
      'The model did not explain the change, so the executable quantity is shown as stored.',
  };
}

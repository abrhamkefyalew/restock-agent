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

@Injectable()
export class GeminiService {
  private readonly logger = new Logger(GeminiService.name);

  constructor(private readonly settings: SettingsService) {}

  async plan(
    items: InventoryItemView[],
  ): Promise<GeminiResult> {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new GeminiUnavailableError('GEMINI_API_KEY is not set');

    const prompt = buildPrompt(items);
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
          );
          attempts.push(`${model} ok`);
          return {
            decisions: parseDecisions(result.text, items),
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
  ): Promise<{ text: string; usage: GeminiUsage }> {
    const url = `${ENDPOINT}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_PROMPT }],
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

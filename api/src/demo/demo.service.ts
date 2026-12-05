import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'child_process';
import { existsSync } from 'fs';
import { resolve } from 'path';
import { promisify } from 'util';
import { signPayload } from '../domain/webhook';
import { TAB } from '../inventory/inventory.repository';
import { PurchaseOrdersRepository } from '../purchase-orders/purchase-orders.repository';
import { SheetsService } from '../sheets/sheets.service';
import { DemoConfirmationDto } from './demo.dto';

const execFileAsync = promisify(execFile);

/**
 * Local-only demo helpers, so a presenter never has to type a command on
 * camera. Gated by DEMO_TOOLS (on by default in this local build; set it to
 * "false" to disable). The confirmation is signed server-side and goes through
 * the real webhook endpoint, so the signature check is still exercised.
 */
@Injectable()
export class DemoService {
  constructor(
    private readonly config: ConfigService,
    private readonly orders: PurchaseOrdersRepository,
    private readonly sheets: SheetsService,
  ) {}

  enabled(): boolean {
    const raw = (this.config.get<string>('DEMO_TOOLS') ?? 'true')
      .trim()
      .toLowerCase();
    return raw !== 'false' && raw !== '0' && raw !== 'off';
  }

  status(): { enabled: boolean } {
    return { enabled: this.enabled() };
  }

  /**
   * Adds the columns the comparison feature needs to an existing sheet.
   *
   * The demo sheet is created once and then accumulates orders, so a schema
   * change cannot rely on re-seeding. This repairs the header row only and
   * leaves every stored order untouched.
   */
  async ensureColumns(): Promise<{ added: string[]; present: string[] }> {
    this.assertEnabled();
    return this.sheets.ensureColumns(TAB.purchaseOrders, [
      'plan_options',
      'chosen_path',
      'chosen_by',
      'chosen_at',
      'ai_decision_trace',
    ]);
  }

  private assertEnabled(): void {
    if (!this.enabled()) {
      throw new NotFoundException('demo tools are disabled');
    }
  }

  async confirmSupplier(input: DemoConfirmationDto) {
    this.assertEnabled();

    const order = await this.orders.find(input.poId);
    if (order.status !== 'sent') {
      throw new BadRequestException(
        `order ${order.poId} is ${order.status}; only a sent order can be confirmed`,
      );
    }
    if (input.confirmedQty > order.quantity) {
      throw new BadRequestException(
        `confirmedQty cannot exceed the ordered quantity (${order.quantity})`,
      );
    }

    const secret = this.config.get<string>('SUPPLIER_WEBHOOK_SECRET') ?? '';
    if (!secret) {
      throw new ServiceUnavailableException(
        'SUPPLIER_WEBHOOK_SECRET is not configured',
      );
    }

    const expectedDelivery = new Date(Date.now() + 5 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const body: Record<string, unknown> = {
      poId: order.poId,
      supplierId: order.supplierId,
      confirmedQty: input.confirmedQty,
      expectedDelivery,
    };
    const reason = (input.shortfallReason ?? '').trim();
    if (reason) body.shortfallReason = reason;

    const rawBody = JSON.stringify(body);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = signPayload(secret, timestamp, rawBody);
    const port = Number(this.config.get<string>('PORT') ?? 4000);

    let response: Response;
    try {
      response = await fetch(
        `http://127.0.0.1:${port}/api/procurement/supplier-confirmation`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Supplier-Timestamp': timestamp,
            'X-Supplier-Signature': signature,
          },
          body: rawBody,
          signal: AbortSignal.timeout(20_000),
        },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new BadGatewayException(`webhook call failed: ${message}`);
    }

    const text = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* keep the raw text for the error message */
    }

    if (!response.ok) {
      const message =
        (parsed?.message as string | undefined) ??
        (text || `webhook returned ${response.status}`);
      throw new BadGatewayException(message);
    }

    return { status: response.status, ...(parsed ?? {}) };
  }

  async resetData(): Promise<{ ok: true; summary: string[] }> {
    this.assertEnabled();

    const script = this.seedScript();
    if (!script) {
      throw new ServiceUnavailableException(
        'seed script not found; mount ./scripts into the api container',
      );
    }

    try {
      const { stdout } = await execFileAsync(process.execPath, [script], {
        cwd: resolve(script, '..', '..'),
        timeout: 180_000,
        maxBuffer: 4 * 1024 * 1024,
        env: process.env,
      });
      const summary = stdout
        .trim()
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-12);
      // The script wrote from a child process, so drop the read cache here or
      // the next page load can serve pre-reset rows.
      this.sheets.clearCache();
      return { ok: true, summary };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new BadGatewayException(`reset failed: ${message}`);
    }
  }

  /** Docker mounts the scripts at /app/scripts; local dev runs from the repo. */
  private seedScript(): string | null {
    const configured = this.config.get<string>('DEMO_SEED_SCRIPT');
    const candidates = [
      configured,
      '/app/scripts/seed-sheet.cjs',
      resolve(process.cwd(), 'scripts/seed-sheet.cjs'),
      resolve(process.cwd(), '..', 'scripts/seed-sheet.cjs'),
    ].filter((value): value is string => Boolean(value));

    return candidates.find((candidate) => existsSync(candidate)) ?? null;
  }
}

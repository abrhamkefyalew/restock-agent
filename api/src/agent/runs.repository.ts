import { Injectable, NotFoundException } from '@nestjs/common';
import { num, str } from '../domain/parse';
import { Run } from '../domain/types';
import { TAB } from '../inventory/inventory.repository';
import { SheetsService } from '../sheets/sheets.service';
import { toObjects, toValues } from '../sheets/table';

@Injectable()
export class RunsRepository {
  constructor(private readonly sheets: SheetsService) {}

  async list(limit = 20): Promise<Run[]> {
    const table = await this.sheets.readTable(TAB.runs);
    return toObjects(table)
      .filter((row) => str(row.run_id) !== '')
      .map(mapRow)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, limit);
  }

  async find(runId: string): Promise<Run> {
    const table = await this.sheets.readTable(TAB.runs);
    const row = toObjects(table).find(
      (item) => str(item.run_id).toLowerCase() === runId.toLowerCase(),
    );
    if (!row) throw new NotFoundException(`unknown run: ${runId}`);
    return mapRow(row);
  }

  async start(run: Run): Promise<number> {
    const table = await this.sheets.readTable(TAB.runs);
    return this.sheets.appendRow(TAB.runs, toValues(table.header, runToRow(run)));
  }

  async finish(rowNumber: number, run: Run): Promise<void> {
    const table = await this.sheets.readTable(TAB.runs);
    await this.sheets.updateRow(
      TAB.runs,
      rowNumber,
      toValues(table.header, runToRow(run)),
    );
  }
}

function mapRow(row: Record<string, string>): Run {
  return {
    runId: str(row.run_id),
    startedAt: str(row.started_at),
    finishedAt: str(row.finished_at) || null,
    trigger: (str(row.trigger) as Run['trigger']) || 'manual',
    skusScanned: num(row.skus_scanned),
    skusAtRisk: num(row.skus_at_risk),
    posDrafted: num(row.pos_drafted),
    model: str(row.model),
    inputTokens: num(row.input_tokens),
    outputTokens: num(row.output_tokens),
    status: (str(row.status) as Run['status']) || 'running',
    error: str(row.error) || null,
    savingsEtb: num(row.savings_etb),
    budgetUsedEtb: num(row.budget_used_etb),
    skusFlagged: num(row.skus_flagged),
    durationMs: num(row.duration_ms),
  };
}

function runToRow(run: Run): Record<string, string> {
  return {
    run_id: run.runId,
    started_at: run.startedAt,
    finished_at: run.finishedAt ?? '',
    trigger: run.trigger,
    skus_scanned: String(run.skusScanned),
    skus_at_risk: String(run.skusAtRisk),
    pos_drafted: String(run.posDrafted),
    model: run.model,
    input_tokens: String(run.inputTokens),
    output_tokens: String(run.outputTokens),
    status: run.status,
    error: run.error ?? '',
    savings_etb: String(run.savingsEtb ?? 0),
    budget_used_etb: String(run.budgetUsedEtb ?? 0),
    skus_flagged: String(run.skusFlagged ?? 0),
    duration_ms: String(run.durationMs ?? 0),
  };
}

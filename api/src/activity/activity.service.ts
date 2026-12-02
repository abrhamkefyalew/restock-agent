import { Injectable, Logger } from '@nestjs/common';
import { SheetsService } from '../sheets/sheets.service';
import { TAB } from '../inventory/inventory.repository';

export type Actor = 'agent' | 'human' | 'cron' | 'system';

@Injectable()
export class ActivityService {
  private readonly logger = new Logger(ActivityService.name);

  constructor(private readonly sheets: SheetsService) {}

  async log(
    actor: Actor,
    action: string,
    entity: string,
    entityId: string,
    detail: string,
  ): Promise<void> {
    try {
      await this.sheets.appendRow(TAB.activityLog, [
        new Date().toISOString(),
        actor,
        action,
        entity,
        entityId,
        detail.slice(0, 1000),
      ]);
    } catch (error) {
      // Logging must never take down the operation it is describing.
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`activity log write failed: ${message}`);
    }
  }
}

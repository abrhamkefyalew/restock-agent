import { Module } from '@nestjs/common';
import { GeminiModule } from '../gemini/gemini.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';
import { RunsRepository } from './runs.repository';

@Module({
  imports: [InventoryModule, GeminiModule, PurchaseOrdersModule],
  controllers: [AgentController],
  providers: [AgentService, RunsRepository],
  exports: [AgentService],
})
export class AgentModule {}

import { Module } from '@nestjs/common';
import { GeminiModule } from '../gemini/gemini.module';
import { InventoryModule } from '../inventory/inventory.module';
import { ProcurementModule } from '../procurement/procurement.module';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';
import { RunsModule } from './runs.module';

@Module({
  imports: [
    InventoryModule,
    GeminiModule,
    PurchaseOrdersModule,
    ProcurementModule,
    RunsModule,
  ],
  controllers: [AgentController],
  providers: [AgentService],
  exports: [AgentService],
})
export class AgentModule {}

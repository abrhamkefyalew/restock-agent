import { Module } from '@nestjs/common';
import { RunsModule } from '../agent/runs.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module';
import { ProcurementController } from './procurement.controller';
import { ProcurementRepository } from './procurement.repository';
import { ProcurementService } from './procurement.service';

@Module({
  imports: [InventoryModule, PurchaseOrdersModule, RunsModule],
  controllers: [ProcurementController],
  providers: [ProcurementRepository, ProcurementService],
  exports: [ProcurementService, ProcurementRepository],
})
export class ProcurementModule {}

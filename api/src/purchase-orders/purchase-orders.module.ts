import { Module } from '@nestjs/common';
import { CalendarModule } from '../calendar/calendar.module';
import { InventoryModule } from '../inventory/inventory.module';
import { MailerModule } from '../mailer/mailer.module';
import { PurchaseOrdersController } from './purchase-orders.controller';
import { PurchaseOrdersRepository } from './purchase-orders.repository';
import { PurchaseOrdersService } from './purchase-orders.service';

@Module({
  imports: [InventoryModule, MailerModule, CalendarModule],
  controllers: [PurchaseOrdersController],
  providers: [PurchaseOrdersRepository, PurchaseOrdersService],
  exports: [PurchaseOrdersRepository, PurchaseOrdersService],
})
export class PurchaseOrdersModule {}

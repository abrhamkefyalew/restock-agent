import { Module } from '@nestjs/common';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module';
import { DemoController } from './demo.controller';
import { DemoService } from './demo.service';

@Module({
  imports: [PurchaseOrdersModule],
  controllers: [DemoController],
  providers: [DemoService],
})
export class DemoModule {}

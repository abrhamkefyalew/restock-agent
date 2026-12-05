import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  ApprovePurchaseOrderDto,
  ChoosePathDto,
  PurchaseOrderQueryDto,
  RejectPurchaseOrderDto,
} from './dto/purchase-order.dto';
import { PurchaseOrdersService } from './purchase-orders.service';

@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Get()
  list(@Query() query: PurchaseOrderQueryDto) {
    return this.orders.list({ status: query.status, limit: query.limit ?? 50 });
  }

  @Get(':poId')
  get(@Param('poId') poId: string) {
    return this.orders.get(poId);
  }

  @Get(':poId/email')
  email(@Param('poId') poId: string) {
    return this.orders.emailPreview(poId);
  }

  @Post(':poId/choose')
  choose(@Param('poId') poId: string, @Body() body: ChoosePathDto) {
    return this.orders.choose(poId, body.path, body.actor);
  }

  @Post(':poId/approve')
  approve(
    @Param('poId') poId: string,
    @Body() body: ApprovePurchaseOrderDto,
  ) {
    return this.orders.approve(poId, body.note);
  }

  @Post(':poId/reject')
  reject(
    @Param('poId') poId: string,
    @Body() body: RejectPurchaseOrderDto,
  ) {
    return this.orders.reject(poId, body.reason);
  }
}

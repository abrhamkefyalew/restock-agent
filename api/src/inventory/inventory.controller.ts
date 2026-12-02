import { Controller, Get, Param, Query } from '@nestjs/common';
import { InventoryQueryDto } from './dto/inventory-query.dto';
import { InventoryService } from './inventory.service';

@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  list(@Query() query: InventoryQueryDto) {
    return this.inventory.list({ risk: query.risk ?? 'all', q: query.q });
  }

  @Get(':sku')
  bySku(@Param('sku') sku: string) {
    return this.inventory.bySku(sku);
  }
}

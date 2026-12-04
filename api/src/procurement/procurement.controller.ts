import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  RawBodyRequest,
  Req,
} from '@nestjs/common';
import { Request } from 'express';
import {
  BudgetCheckDto,
  SimulateDto,
  SupplierConfirmationDto,
} from './procurement.dto';
import { ProcurementService } from './procurement.service';

@Controller('procurement')
export class ProcurementController {
  constructor(private readonly procurement: ProcurementService) {}

  /** Full deterministic plan for one SKU: forecast, sourcing, budget, trace. */
  @Get('skus/:sku/plan')
  plan(@Param('sku') sku: string) {
    return this.procurement.candidates(sku);
  }

  @Post('simulate')
  simulate(@Body() body: SimulateDto) {
    return this.procurement.simulate(body);
  }

  @Get('analytics')
  analytics() {
    return this.procurement.analytics();
  }

  @Get('exceptions')
  exceptions() {
    return this.procurement.exceptions();
  }

  @Get('budgets')
  budgets(@Query('period') period?: string) {
    return this.procurement.listBudgets(period);
  }

  @Get('memory')
  memory() {
    return this.procurement.listMemory();
  }

  @Post('memory/reset')
  resetMemory() {
    return this.procurement.resetMemory();
  }

  @Post('budget-check')
  budgetCheck(@Body() body: BudgetCheckDto) {
    const lines = body.lines.map((line) => ({
      ...line,
      category: body.category,
    }));
    return this.procurement.budgetCheck(lines, body.category);
  }

  @Get('supplier-baskets')
  baskets() {
    return this.procurement.supplierBaskets();
  }

  @Post('supplier-baskets/:supplierId/approve')
  approveBasket(
    @Param('supplierId') supplierId: string,
    @Body() body: { note?: string },
  ) {
    return this.procurement.approveBasket(supplierId, body?.note);
  }

  @Get('traces/:poId')
  trace(@Param('poId') poId: string) {
    return this.procurement.trace(poId);
  }

  /**
   * Supplier confirmation callback. The raw body is required for the HMAC, so
   * it must be read before validation and must never be re-serialised.
   */
  @Post('supplier-confirmation')
  confirm(
    @Body() body: SupplierConfirmationDto,
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-supplier-signature') signature?: string,
    @Headers('x-supplier-timestamp') timestamp?: string,
  ) {
    const rawBody = req.rawBody?.toString('utf8') ?? JSON.stringify(body);
    return this.procurement.confirmSupplier(
      body,
      rawBody,
      signature,
      timestamp,
    );
  }
}

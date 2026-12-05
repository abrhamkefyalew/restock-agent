import { Body, Controller, Get, Post } from '@nestjs/common';
import { DemoConfirmationDto } from './demo.dto';
import { DemoService } from './demo.service';

@Controller('demo')
export class DemoController {
  constructor(private readonly demo: DemoService) {}

  @Get('status')
  status() {
    return this.demo.status();
  }

  @Post('supplier-confirmation')
  confirm(@Body() body: DemoConfirmationDto) {
    return this.demo.confirmSupplier(body);
  }

  @Post('reset')
  reset() {
    return this.demo.resetData();
  }

  @Post('sheet-columns')
  sheetColumns() {
    return this.demo.ensureColumns();
  }
}

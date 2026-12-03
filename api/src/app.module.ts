import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ActivityModule } from './activity/activity.module';
import { AgentModule } from './agent/agent.module';
import { CronModule } from './cron/cron.module';
import { ForecastModule } from './forecast/forecast.module';
import { HealthController } from './health.controller';
import { InventoryModule } from './inventory/inventory.module';
import { ProcurementModule } from './procurement/procurement.module';
import { PurchaseOrdersModule } from './purchase-orders/purchase-orders.module';
import { SettingsModule } from './settings/settings.module';
import { SheetsModule } from './sheets/sheets.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../.env', '.env'],
    }),
    SettingsModule,
    SheetsModule,
    ActivityModule,
    InventoryModule,
    PurchaseOrdersModule,
    ProcurementModule,
    ForecastModule,
    AgentModule,
    CronModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}

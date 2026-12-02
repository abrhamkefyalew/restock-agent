import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module';
import { CronController } from './cron.controller';

@Module({
  imports: [AgentModule],
  controllers: [CronController],
})
export class CronModule {}

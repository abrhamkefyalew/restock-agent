import { Controller, Post, UseGuards } from '@nestjs/common';
import { AgentService } from '../agent/agent.service';
import { CronSecretGuard } from '../common/cron-secret.guard';

@Controller('cron')
export class CronController {
  constructor(private readonly agent: AgentService) {}

  @Post('stock-check')
  @UseGuards(CronSecretGuard)
  stockCheck() {
    return this.agent.run('cron');
  }
}

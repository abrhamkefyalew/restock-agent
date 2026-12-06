import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AgentService } from './agent.service';
import { RunAgentDto, RunListQueryDto, RebuildOptionsDto, RechallengeDto } from './dto/agent.dto';

@Controller('agent')
export class AgentController {
  constructor(private readonly agent: AgentService) {}

  @Post('run')
  run(@Body() body: RunAgentDto) {
    return this.agent.run('manual', body.dryRun ?? false);
  }

  @Get('runs')
  listRuns(@Query() query: RunListQueryDto) {
    return this.agent.listRuns(query.limit ?? 20);
  }

  @Get('runs/:runId')
  getRun(@Param('runId') runId: string) {
    return this.agent.getRun(runId);
  }

  @Post('rebuild-options')
  rebuildOptions(@Body() body: RebuildOptionsDto) {
    return this.agent.rebuildOptions(body.poId, body.force ?? false);
  }

  @Post('rechallenge')
  rechallenge(@Body() body: RechallengeDto) {
    return this.agent.rechallenge(body.poId);
  }
}

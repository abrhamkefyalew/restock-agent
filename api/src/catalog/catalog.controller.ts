import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Roles, RolesGuard, SessionGuard } from '../admin/admin.guard';
import { SessionUser } from '../admin/admin.types';
import { CatalogList, CatalogRow, CatalogService } from './catalog.service';

type WithUser = Request & { user?: SessionUser };

const actorOf = (request: WithUser): string =>
  request.user?.email ?? 'unknown admin';

/**
 * Master data is written here and only here. The Sheet stays the store, but a
 * human no longer types into it: every change passes a whitelist, a type check,
 * a reference check, and lands in the activity log with the actor's email.
 */
@Controller('admin/catalog')
@UseGuards(SessionGuard)
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get(':entity')
  list(@Param('entity') entity: string): Promise<CatalogList> {
    return this.catalog.list(entity);
  }

  @Post(':entity')
  @UseGuards(RolesGuard)
  @Roles('admin', 'manager')
  create(
    @Param('entity') entity: string,
    @Body() body: Record<string, unknown>,
    @Req() request: WithUser,
  ): Promise<CatalogRow> {
    return this.catalog.create(entity, body, actorOf(request));
  }

  @Patch(':entity/:id')
  @UseGuards(RolesGuard)
  @Roles('admin', 'manager')
  update(
    @Param('entity') entity: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @Req() request: WithUser,
  ): Promise<CatalogRow> {
    return this.catalog.update(entity, id, body, actorOf(request));
  }

  @Delete(':entity/:id')
  @UseGuards(RolesGuard)
  @Roles('admin', 'manager')
  remove(
    @Param('entity') entity: string,
    @Param('id') id: string,
    @Req() request: WithUser,
  ): Promise<CatalogRow> {
    return this.catalog.softDelete(entity, id, actorOf(request));
  }

  @Post(':entity/:id/restore')
  @UseGuards(RolesGuard)
  @Roles('admin', 'manager')
  restore(
    @Param('entity') entity: string,
    @Param('id') id: string,
    @Req() request: WithUser,
  ): Promise<CatalogRow> {
    return this.catalog.restore(entity, id, actorOf(request));
  }
}

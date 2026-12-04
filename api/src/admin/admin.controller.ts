import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { CreateUserDto, LoginDto, SetupDto, UpdateUserDto } from './admin.dto';
import {
  assertSameOrigin,
  readCookie,
  RequestWithUser,
  Roles,
  RolesGuard,
  SESSION_COOKIE,
  SessionGuard,
} from './admin.guard';
import { AdminService } from './admin.service';
import { SessionMeta } from './admin.types';

const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function meta(request: Request): SessionMeta {
  return {
    userAgent: request.headers['user-agent'],
    ip: request.ip,
  };
}

@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('auth/setup')
  setupStatus(): { needsSetup: boolean } {
    return { needsSetup: this.admin.needsSetup() };
  }

  @Post('auth/setup')
  setup(
    @Body() dto: SetupDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): { user: unknown } {
    assertSameOrigin(request as unknown as RequestWithUser);
    const { user, token } = this.admin.setup(dto, meta(request));
    this.setSession(response, token);
    return { user };
  }

  @Post('auth/login')
  login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): { user: unknown } {
    assertSameOrigin(request as unknown as RequestWithUser);
    const { user, token } = this.admin.login(dto, meta(request));
    this.setSession(response, token);
    return { user };
  }

  @Post('auth/logout')
  logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): { ok: true } {
    assertSameOrigin(request as unknown as RequestWithUser);
    this.admin.logout(readCookie(request.headers.cookie, SESSION_COOKIE));
    response.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('auth/me')
  @UseGuards(SessionGuard)
  me(@Req() request: Request & { user?: unknown }): { user: unknown } {
    return { user: request.user };
  }

  @Get('users')
  @UseGuards(SessionGuard, RolesGuard)
  @Roles('admin')
  listUsers(): { users: unknown } {
    return { users: this.admin.listUsers() };
  }

  @Post('users')
  @UseGuards(SessionGuard, RolesGuard)
  @Roles('admin')
  createUser(
    @Body() dto: CreateUserDto,
    @Req() request: Request & { user: Parameters<AdminService['createUser']>[0] },
  ): { user: unknown } {
    return { user: this.admin.createUser(request.user, dto) };
  }

  @Patch('users/:id')
  @UseGuards(SessionGuard, RolesGuard)
  @Roles('admin')
  updateUser(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @Req() request: Request & { user: Parameters<AdminService['updateUser']>[0] },
  ): { user: unknown } {
    return { user: this.admin.updateUser(request.user, id, dto) };
  }

  @Get('audit')
  @UseGuards(SessionGuard, RolesGuard)
  @Roles('admin')
  audit(@Query('limit') limit?: string): { rows: unknown } {
    return { rows: this.admin.listAudit(Number(limit ?? 100)) };
  }

  private setSession(response: Response, token: string): void {
    response.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_MAX_AGE_MS,
      // The local demo runs on http://localhost, so a Secure cookie would never
      // be sent. Put this behind HTTPS and flip it before any public deployment.
      secure: false,
    });
  }
}

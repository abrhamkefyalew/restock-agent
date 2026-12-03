import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminService } from './admin.service';
import { Role, SessionUser } from './admin.types';

export const SESSION_COOKIE = 'sp_session';
export const ROLES_KEY = 'admin_roles';

export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export function readCookie(
  header: string | undefined,
  name: string,
): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

export interface RequestWithUser {
  headers: Record<string, string | string[] | undefined>;
  method: string;
  user?: SessionUser;
}

/**
 * Two independent checks on every unsafe request:
 *  - a custom header, which a cross-site HTML form cannot set;
 *  - an Origin allow-list, when the browser sends one.
 * The session itself is an HttpOnly cookie, so JavaScript cannot read it.
 */
export function assertSameOrigin(request: RequestWithUser): void {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;

  const marker = request.headers['x-requested-with'];
  if (marker !== 'StockPilot') {
    throw new ForbiddenException('missing request marker');
  }

  const origin = request.headers.origin;
  if (typeof origin !== 'string') return;
  const allowed = (process.env.WEB_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (!allowed.includes(origin)) {
    throw new ForbiddenException('origin not allowed');
  }
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly admin: AdminService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    assertSameOrigin(request);

    const token = readCookie(
      request.headers.cookie as string | undefined,
      SESSION_COOKIE,
    );
    if (!token) throw new UnauthorizedException('sign in required');

    const user = this.admin.userForToken(token);
    if (!user) throw new UnauthorizedException('session expired');
    request.user = user;
    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const role = request.user?.role;
    if (!role || !required.includes(role)) {
      throw new ForbiddenException('your role cannot perform this action');
    }
    return true;
  }
}

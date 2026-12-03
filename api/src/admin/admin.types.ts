export type Role = 'admin' | 'manager' | 'viewer';

export const ROLES: Role[] = ['admin', 'manager', 'viewer'];

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export interface SessionUser extends AdminUser {
  sessionId: string;
}

export interface SessionMeta {
  userAgent?: string;
  ip?: string;
}

export interface AuditRow {
  id: number;
  at: string;
  actorId: string | null;
  actorEmail: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  detail: string | null;
}

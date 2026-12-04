import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { CreateUserDto, LoginDto, SetupDto, UpdateUserDto } from './admin.dto';
import {
  AdminUser,
  AuditRow,
  Role,
  SessionMeta,
  SessionUser,
} from './admin.types';
import { ADMIN_DB, Db } from './db';
import { hashPassword, verifyPassword } from './password';

const SESSION_DAYS = 7;
const MAX_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: Role;
  active: number;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

interface SessionRow extends UserRow {
  session_id: string;
  expires_at: string;
}

const mapUser = (row: UserRow): AdminUser => ({
  id: row.id,
  email: row.email,
  name: row.name,
  role: row.role,
  active: Boolean(row.active),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  lastLoginAt: row.last_login_at,
});

const sha256 = (value: string): string =>
  createHash('sha256').update(value).digest('hex');

/**
 * One deliberately useless hash, so a failed lookup still costs a scrypt run.
 * Without it, a wrong email answers faster than a wrong password.
 */
const DUMMY_HASH = hashPassword('not-a-real-password');

@Injectable()
export class AdminService {
  private readonly attempts = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(@Inject(ADMIN_DB) private readonly db: Db) {}

  needsSetup(): boolean {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM users')
      .get() as { n: number };
    return row.n === 0;
  }

  setup(
    dto: SetupDto,
    meta: SessionMeta,
  ): { user: AdminUser; token: string } {
    const create = this.db.transaction(() => {
      if (!this.needsSetup()) {
        throw new ConflictException('an admin account already exists');
      }
      const id = randomUUID();
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO users (id, email, name, password_hash, role, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'admin', 1, ?, ?)`,
        )
        .run(
          id,
          dto.email.trim().toLowerCase(),
          dto.name.trim(),
          hashPassword(dto.password),
          now,
          now,
        );
      this.audit(
        { id, email: dto.email.trim().toLowerCase() },
        'user.setup',
        'user',
        id,
        'first admin created',
      );
      return id;
    });

    const id = create();
    return this.startSession(id, meta);
  }

  login(dto: LoginDto, meta: SessionMeta): { user: AdminUser; token: string } {
    const email = dto.email.trim().toLowerCase();
    this.assertNotThrottled(email);

    const row = this.db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(email) as UserRow | undefined;

    const passwordOk = row
      ? verifyPassword(dto.password, row.password_hash)
      : false;
    if (!row) verifyPassword(dto.password, DUMMY_HASH);

    if (!row || !row.active || !passwordOk) {
      this.recordFailure(email);
      this.audit(
        row ? { id: row.id, email: row.email } : null,
        'auth.login_failed',
        'user',
        row?.id ?? null,
        email,
      );
      throw new UnauthorizedException('invalid email or password');
    }

    this.clearFailures(email);
    this.db
      .prepare('UPDATE users SET last_login_at = ? WHERE id = ?')
      .run(new Date().toISOString(), row.id);
    this.audit(row, 'auth.login', 'user', row.id, null);
    return this.startSession(row.id, meta);
  }

  logout(token: string | null): void {
    if (!token) return;
    const row = this.db
      .prepare(
        `SELECT u.id, u.email FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`,
      )
      .get(sha256(token)) as { id: string; email: string } | undefined;
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    if (row) this.audit(row, 'auth.logout', 'user', row.id, null);
  }

  userForToken(token: string | null): SessionUser | null {
    if (!token) return null;
    const row = this.db
      .prepare(
        `SELECT s.id AS session_id, s.expires_at, u.*
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`,
      )
      .get(sha256(token)) as SessionRow | undefined;
    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now() || !row.active) {
      this.db
        .prepare('DELETE FROM sessions WHERE token_hash = ?')
        .run(sha256(token));
      return null;
    }
    return { ...mapUser(row), sessionId: row.session_id };
  }

  listUsers(): AdminUser[] {
    const rows = this.db
      .prepare('SELECT * FROM users ORDER BY created_at ASC')
      .all() as UserRow[];
    return rows.map(mapUser);
  }

  createUser(actor: AdminUser, dto: CreateUserDto): AdminUser {
    const email = dto.email.trim().toLowerCase();
    const exists = this.db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(email);
    if (exists) throw new ConflictException('that email is already registered');

    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO users (id, email, name, password_hash, role, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        id,
        email,
        dto.name.trim(),
        hashPassword(dto.password),
        dto.role,
        now,
        now,
      );
    this.audit(actor, 'user.create', 'user', id, `${email} as ${dto.role}`);
    return mapUser(
      this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow,
    );
  }

  updateUser(actor: AdminUser, id: string, dto: UpdateUserDto): AdminUser {
    const row = this.db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(id) as UserRow | undefined;
    if (!row) throw new NotFoundException('user not found');

    const nextRole = dto.role ?? row.role;
    const nextActive = dto.active ?? Boolean(row.active);
    const losesAdmin =
      row.role === 'admin' &&
      Boolean(row.active) &&
      (nextRole !== 'admin' || !nextActive);
    if (losesAdmin) {
      const admins = this.db
        .prepare(
          "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1",
        )
        .get() as { n: number };
      if (admins.n <= 1) {
        throw new BadRequestException('at least one active admin is required');
      }
    }

    const changes: string[] = [];
    if (dto.name !== undefined) changes.push('name');
    if (dto.role !== undefined) changes.push('role');
    if (dto.active !== undefined) changes.push('active');
    if (dto.password !== undefined) changes.push('password');

    this.db
      .prepare(
        `UPDATE users
         SET name = ?, role = ?, active = ?, password_hash = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        dto.name?.trim() ?? row.name,
        nextRole,
        nextActive ? 1 : 0,
        dto.password ? hashPassword(dto.password) : row.password_hash,
        new Date().toISOString(),
        id,
      );

    if (!nextActive) {
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }
    this.audit(actor, 'user.update', 'user', id, changes.join(', ') || 'no change');
    return mapUser(
      this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow,
    );
  }

  listAudit(limit = 100): AuditRow[] {
    const take = Math.min(Math.max(Number(limit) || 100, 1), 200);
    const rows = this.db
      .prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?')
      .all(take) as Array<{
      id: number;
      at: string;
      actor_id: string | null;
      actor_email: string | null;
      action: string;
      entity: string;
      entity_id: string | null;
      detail: string | null;
    }>;
    return rows.map((row) => ({
      id: row.id,
      at: row.at,
      actorId: row.actor_id,
      actorEmail: row.actor_email,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      detail: row.detail,
    }));
  }

  private startSession(
    userId: string,
    meta: SessionMeta,
  ): { user: AdminUser; token: string } {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    const expiresAt = new Date(now + SESSION_DAYS * 86_400_000).toISOString();
    this.db
      .prepare('DELETE FROM sessions WHERE expires_at < ?')
      .run(new Date(now).toISOString());
    this.db
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, user_agent, ip)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        userId,
        sha256(token),
        new Date(now).toISOString(),
        expiresAt,
        meta.userAgent ?? null,
        meta.ip ?? null,
      );
    const row = this.db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(userId) as UserRow;
    return { user: mapUser(row), token };
  }

  private audit(
    actor: { id: string; email: string } | null,
    action: string,
    entity: string,
    entityId: string | null,
    detail: string | null,
  ): void {
    this.db
      .prepare(
        `INSERT INTO audit_log (at, actor_id, actor_email, action, entity, entity_id, detail)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        new Date().toISOString(),
        actor?.id ?? null,
        actor?.email ?? null,
        action,
        entity,
        entityId,
        detail,
      );
  }

  private assertNotThrottled(email: string): void {
    const entry = this.attempts.get(email);
    if (!entry) return;
    if (Date.now() > entry.resetAt) {
      this.attempts.delete(email);
      return;
    }
    if (entry.count >= MAX_ATTEMPTS) {
      throw new HttpException(
        'too many sign-in attempts; try again in a few minutes',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private recordFailure(email: string): void {
    const now = Date.now();
    const entry = this.attempts.get(email);
    if (!entry || now > entry.resetAt) {
      this.attempts.set(email, { count: 1, resetAt: now + ATTEMPT_WINDOW_MS });
      return;
    }
    entry.count += 1;
  }

  private clearFailures(email: string): void {
    this.attempts.delete(email);
  }
}

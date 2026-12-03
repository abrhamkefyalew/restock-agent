import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { assertSameOrigin } from './admin.guard';
import { AdminService } from './admin.service';
import { Db, openDatabase } from './db';

function make(): { db: Db; service: AdminService } {
  const db = openDatabase(':memory:');
  return { db, service: new AdminService(db) };
}

const setup = (service: AdminService) =>
  service.setup(
    { name: 'Abrham', email: 'Admin@Example.com', password: 'correct-horse' },
    {},
  );

describe('AdminService', () => {
  let db: Db;
  let service: AdminService;

  beforeEach(() => {
    ({ db, service } = make());
  });

  afterEach(() => db.close());

  it('creates the first admin exactly once', () => {
    expect(service.needsSetup()).toBe(true);
    const { user, token } = setup(service);

    expect(user.email).toBe('admin@example.com');
    expect(user.role).toBe('admin');
    expect(service.needsSetup()).toBe(false);
    expect(service.userForToken(token)?.id).toBe(user.id);
    expect(() => setup(service)).toThrow(ConflictException);
  });

  it('rejects a wrong password and accepts the right one', () => {
    setup(service);
    expect(() =>
      service.login(
        { email: 'admin@example.com', password: 'wrong-password' },
        {},
      ),
    ).toThrow(UnauthorizedException);

    const { user, token } = service.login(
      { email: 'ADMIN@example.com', password: 'correct-horse' },
      {},
    );
    expect(user.id).toBeTruthy();
    expect(service.userForToken(token)).not.toBeNull();
  });

  it('soft-disables a user and revokes their sessions', () => {
    const { user: admin } = setup(service);
    const created = service.createUser(admin, {
      name: 'Manager',
      email: 'manager@example.com',
      password: 'another-password',
      role: 'manager',
    });
    const login = service.login(
      { email: 'manager@example.com', password: 'another-password' },
      {},
    );

    const updated = service.updateUser(admin, created.id, { active: false });
    expect(updated.active).toBe(false);
    expect(service.userForToken(login.token)).toBeNull();
    expect(() =>
      service.login(
        { email: 'manager@example.com', password: 'another-password' },
        {},
      ),
    ).toThrow(UnauthorizedException);
  });

  it('refuses to demote or disable the last active admin', () => {
    const { user: admin } = setup(service);
    expect(() =>
      service.updateUser(admin, admin.id, { role: 'viewer' }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.updateUser(admin, admin.id, { active: false }),
    ).toThrow(BadRequestException);
  });

  it('records an audit row for login and user creation', () => {
    const { user: admin } = setup(service);
    service.login(
      { email: 'admin@example.com', password: 'correct-horse' },
      {},
    );
    service.createUser(admin, {
      name: 'Viewer',
      email: 'viewer@example.com',
      password: 'viewer-password',
      role: 'viewer',
    });

    const actions = service.listAudit().map((row) => row.action);
    expect(actions).toEqual(
      expect.arrayContaining(['user.setup', 'auth.login', 'user.create']),
    );
  });
});

describe('assertSameOrigin', () => {
  const base = { headers: {}, method: 'POST' };

  it('requires the request marker on writes', () => {
    expect(() => assertSameOrigin({ ...base })).toThrow(ForbiddenException);
  });

  it('accepts the marker from the app origin', () => {
    expect(() =>
      assertSameOrigin({
        method: 'POST',
        headers: {
          'x-requested-with': 'StockPilot',
          origin: 'http://localhost:3000',
        },
      }),
    ).not.toThrow();
  });

  it('does not require the marker on reads', () => {
    expect(() =>
      assertSameOrigin({ method: 'GET', headers: {} }),
    ).not.toThrow();
  });
});

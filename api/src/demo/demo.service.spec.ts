import {
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { execFile } from 'child_process';
import { signPayload } from '../domain/webhook';
import { DemoService } from './demo.service';

jest.mock('child_process', () => ({ execFile: jest.fn() }));

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn(() => true),
}));

function makeService(options: {
  status?: string;
  quantity?: number;
  secret?: string;
  enabled?: string;
}) {
  const order = {
    poId: 'PO-20261203-0001',
    supplierId: 'SUP-08',
    quantity: options.quantity ?? 120,
    status: options.status ?? 'sent',
  };
  const values: Record<string, string> = {
    DEMO_TOOLS: options.enabled ?? 'true',
    SUPPLIER_WEBHOOK_SECRET: options.secret ?? 'test-secret',
    PORT: '4000',
  };
  const config = { get: (key: string) => values[key] };
  const orders = { find: jest.fn().mockResolvedValue(order) };
  const sheets = { clearCache: jest.fn() };
  return {
    service: new DemoService(config as never, orders as never, sheets as never),
    orders,
    sheets,
  };
}

describe('DemoService', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('reports enabled by default and disabled when DEMO_TOOLS=false', () => {
    expect(makeService({}).service.status()).toEqual({ enabled: true });
    expect(makeService({ enabled: 'false' }).service.status()).toEqual({
      enabled: false,
    });
  });

  it('refuses to run when disabled', async () => {
    const { service } = makeService({ enabled: 'false' });
    await expect(
      service.confirmSupplier({ poId: 'PO-1', confirmedQty: 10 }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('only confirms a sent order', async () => {
    const { service } = makeService({ status: 'pending_approval' });
    await expect(
      service.confirmSupplier({ poId: 'PO-1', confirmedQty: 10 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a quantity above the order', async () => {
    const { service } = makeService({ quantity: 120 });
    await expect(
      service.confirmSupplier({ poId: 'PO-1', confirmedQty: 121 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('signs the same payload shape as the supplier portal script', async () => {
    let captured: { url: string; init: RequestInit } | null = null;
    global.fetch = jest.fn(async (url: string, init: RequestInit) => {
      captured = { url, init };
      return {
        ok: true,
        status: 201,
        text: async () =>
          JSON.stringify({
            po: { poId: 'PO-20261203-0001', status: 'partially_confirmed' },
            outcome: { shortfallQty: 20 },
            duplicate: false,
          }),
      } as Response;
    }) as unknown as typeof fetch;

    const { service } = makeService({ secret: 'test-secret' });
    const result = await service.confirmSupplier({
      poId: 'PO-20261203-0001',
      confirmedQty: 100,
      shortfallReason: 'only 100 available',
    });

    expect(result).toMatchObject({ status: 201, duplicate: false });
    expect(captured).not.toBeNull();
    const { url, init } = captured!;
    expect(url).toBe('http://127.0.0.1:4000/api/procurement/supplier-confirmation');

    const headers = init.headers as Record<string, string>;
    const body = String(init.body);
    const parsed = JSON.parse(body) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      poId: 'PO-20261203-0001',
      supplierId: 'SUP-08',
      confirmedQty: 100,
      shortfallReason: 'only 100 available',
    });
    expect(parsed.expectedDelivery).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    expect(headers['X-Supplier-Signature']).toBe(
      signPayload('test-secret', headers['X-Supplier-Timestamp'], body),
    );
  });

  it('clears the read cache after the reset script writes from a child process', async () => {
    (execFile as unknown as jest.Mock).mockImplementation(
      (
        _file: string,
        _args: string[],
        _options: unknown,
        callback: (error: Error | null, result: { stdout: string }) => void,
      ) => callback(null, { stdout: 'wrote runs: 1 rows\nDone.' }),
    );
    const { service, sheets } = makeService({});

    await expect(service.resetData()).resolves.toMatchObject({ ok: true });
    expect(sheets.clearCache).toHaveBeenCalledTimes(1);
  });
});

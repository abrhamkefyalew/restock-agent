import { Logger } from '@nestjs/common';
import { SheetsService } from './sheets.service';

jest.mock('googleapis', () => ({
  google: {
    auth: { GoogleAuth: jest.fn().mockImplementation(() => ({})) },
    sheets: jest.fn().mockImplementation(() => ({})),
  },
}));

jest.mock('../config/credentials', () => ({
  resolveCredentialFile: () => 'test-service-account.json',
}));

function makeService(get: jest.Mock): SheetsService {
  const config = {
    get: (key: string) => (key === 'GOOGLE_SHEET_ID' ? 'sheet-123' : undefined),
    getOrThrow: () => 'sheet-123',
  };
  const service = new SheetsService(config as never);
  (service as unknown as { client: unknown }).client = {
    spreadsheets: { values: { get } },
  };
  return service;
}

function timeoutError(): Error {
  return Object.assign(new Error('request timed out'), { code: 'ETIMEDOUT' });
}

describe('SheetsService transient read retry', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('retries once after a timeout and returns the rows', async () => {
    const get = jest
      .fn()
      .mockRejectedValueOnce(timeoutError())
      .mockResolvedValueOnce({ data: { values: [['sku'], ['SKU-1010']] } });
    const service = makeService(get);

    const pending = service.readTable('inventory');
    await jest.advanceTimersByTimeAsync(300);

    await expect(pending).resolves.toMatchObject({
      header: ['sku'],
      rows: [{ values: ['SKU-1010'] }],
    });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('does not retry a permission error', async () => {
    const denied = Object.assign(new Error('forbidden'), {
      response: { status: 403 },
    });
    const get = jest.fn().mockRejectedValue(denied);
    const service = makeService(get);

    await expect(service.readTable('inventory')).rejects.toThrow('forbidden');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('gives up after the second failed attempt', async () => {
    const get = jest.fn().mockRejectedValue(timeoutError());
    const service = makeService(get);

    const pending = service.readTable('inventory');
    const assertion = expect(pending).rejects.toThrow('request timed out');
    await jest.advanceTimersByTimeAsync(300);

    await assertion;
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('clearCache forces the next read to hit Sheets again', async () => {
    const get = jest.fn().mockResolvedValue({
      data: { values: [['sku'], ['SKU-1010']] },
    });
    const service = makeService(get);

    await service.readTable('inventory');
    await service.readTable('inventory');
    expect(get).toHaveBeenCalledTimes(1);

    service.clearCache();
    await service.readTable('inventory');
    expect(get).toHaveBeenCalledTimes(2);
  });
});

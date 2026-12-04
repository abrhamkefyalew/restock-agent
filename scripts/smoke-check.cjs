/**
 * Pre-flight smoke check, run immediately before recording the demo.
 *
 * It only reads. It never approves, rejects or sends anything, so it is safe to
 * run at any time, including between takes.
 *
 *   node scripts/smoke-check.cjs
 *   node scripts/smoke-check.cjs --api http://localhost:4000/api
 *
 * Exit code 0 means the demo state is clean. Exit code 1 prints the exact line
 * that failed, so you know what to reset before you press record.
 */
const args = process.argv.slice(2);
const apiFlag = args.indexOf('--api');
const BASE =
  (apiFlag !== -1 ? args[apiFlag + 1] : null) ||
  process.env.API_BASE_URL ||
  'http://localhost:4000/api';

const TIMEOUT_MS = 60_000;

const results = [];

function pass(name, detail = '') {
  results.push({ ok: true, name, detail });
}

function fail(name, detail = '') {
  results.push({ ok: false, name, detail });
}

function check(name, condition, detail = '') {
  if (condition) pass(name, detail);
  else fail(name, detail);
}

async function get(path) {
  const response = await fetch(`${BASE}${path}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`GET ${path} -> HTTP ${response.status}: ${text.slice(0, 200)}`);
  }
  return text ? JSON.parse(text) : null;
}

/** Same rule the API uses before it trusts model-written copy. */
function addressesSupplier(body, supplierName) {
  const firstLine =
    String(body ?? '')
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? '';
  return firstLine.toLowerCase().includes(String(supplierName ?? '').trim().toLowerCase());
}

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

async function main() {
  console.log(`StockPilot pre-flight smoke check`);
  console.log(`API: ${BASE}\n`);

  // 1. Liveness and integration wiring.
  let health;
  try {
    health = await get('/health');
    check('health responds', health?.status === 'ok', `status=${health?.status}`);
    check('sheet configured', health?.config?.sheet === true);
    check('gemini configured', health?.config?.gemini === true);
    check('calendar configured', health?.config?.calendar === true);
    check('email provider configured', Boolean(health?.config?.email), health?.config?.email);
  } catch (error) {
    fail('health responds', error.message);
    return;
  }

  // 2. Catalogue.
  let items = [];
  try {
    const inventory = await get('/inventory');
    items = inventory?.items ?? [];
    check('inventory has SKUs', items.length > 0, `${items.length} SKUs`);
    const malformed = items.filter(
      (item) => !item.sku || !item.name || !isNumber(item.daysOfCover),
    );
    check(
      'every SKU has sku, name and days of cover',
      malformed.length === 0,
      malformed.map((item) => item.sku ?? '(no sku)').join(', '),
    );
    const critical = items.filter((item) => item.status === 'critical').length;
    const atRisk = items.filter((item) => item.status === 'at_risk').length;
    pass('risk mix', `${critical} critical, ${atRisk} at risk, ${items.length} total`);
  } catch (error) {
    fail('inventory has SKUs', error.message);
  }

  // 3. Settings and guardrails.
  let settings = null;
  try {
    settings = await get('/settings');
    check('PO ceiling is a number', isNumber(settings?.poCeilingEtb), `${settings?.poCeilingEtb} ETB`);
    check('max cover days is a number', isNumber(settings?.maxCoverDays), `${settings?.maxCoverDays} days`);
  } catch (error) {
    fail('settings respond', error.message);
  }

  // 4. Purchase orders and the draft invariants the demo depends on.
  let orders = [];
  try {
    orders = (await get('/purchase-orders?limit=200')) ?? [];
    pass('purchase orders load', `${orders.length} orders`);

    const pending = orders.filter((order) => order.status === 'pending_approval');

    const bySku = new Map();
    for (const order of pending) {
      bySku.set(order.sku, [...(bySku.get(order.sku) ?? []), order.poId]);
    }
    const duplicates = [...bySku.entries()].filter(([, list]) => list.length > 1);
    check(
      'no duplicate pending drafts per SKU',
      duplicates.length === 0,
      duplicates.map(([sku, list]) => `${sku}: ${list.join(', ')}`).join(' | '),
    );

    const badQuantity = pending.filter(
      (order) => !Number.isInteger(order.quantity) || order.quantity <= 0,
    );
    check(
      'every draft quantity is a positive whole number',
      badQuantity.length === 0,
      badQuantity.map((order) => `${order.poId}=${order.quantity}`).join(', '),
    );

    const overCeiling = settings
      ? pending.filter((order) => isNumber(order.totalEtb) && order.totalEtb > settings.poCeilingEtb)
      : [];
    check(
      'no draft exceeds the PO ceiling',
      overCeiling.length === 0,
      overCeiling.map((order) => `${order.poId}=${order.totalEtb}`).join(', '),
    );

    const missingTrace = pending.filter((order) => !order.decisionTrace);
    check(
      'every draft has a stored decision trace',
      missingTrace.length === 0,
      missingTrace.map((order) => order.poId).join(', '),
    );

    let traceBroken = [];
    for (const order of pending) {
      try {
        const trace = JSON.parse(order.decisionTrace);
        if (!Array.isArray(trace.steps) || trace.steps.length === 0) traceBroken.push(order.poId);
      } catch {
        traceBroken.push(order.poId);
      }
    }
    check(
      'every decision trace has steps',
      traceBroken.length === 0,
      traceBroken.join(', '),
    );

    // The failure that bit us during QA: a draft greeted the wrong supplier.
    const greetedWrong = [];
    for (const order of pending.slice(0, 10)) {
      try {
        const preview = await get(`/purchase-orders/${order.poId}/email`);
        if (!addressesSupplier(preview?.body, order.supplierName)) {
          greetedWrong.push(order.poId);
        }
      } catch (error) {
        greetedWrong.push(`${order.poId} (${error.message})`);
      }
    }
    check(
      'every pending email greets its own supplier',
      greetedWrong.length === 0,
      greetedWrong.join(', '),
    );

    const sent = orders.filter((order) => order.status === 'sent');
    const confirmed = orders.filter((order) => order.status === 'confirmed');
    const partial = orders.filter((order) => order.status === 'partially_confirmed');
    pass(
      'state mix',
      `${pending.length} pending, ${sent.length} sent, ${confirmed.length} confirmed, ${partial.length} partial`,
    );

    if (sent.length === 0) {
      fail(
        'one sent order exists for the confirmation demo',
        'the Demo tools dropdown only lists status=sent. Approve one pending draft in the review queue first.',
      );
    } else {
      pass('one sent order exists for the confirmation demo', `${sent.length} sent`);
    }
  } catch (error) {
    fail('purchase orders load', error.message);
  }

  // 5. Runs and run detail.
  try {
    const runs = (await get('/agent/runs')) ?? [];
    check('at least one run exists', runs.length > 0, `${runs.length} runs`);
    if (runs.length > 0) {
      const detail = await get(`/agent/runs/${runs[0].runId}`);
      check(
        'run detail returns its orders',
        detail?.run?.runId === runs[0].runId && Array.isArray(detail?.purchaseOrders),
        `${detail?.purchaseOrders?.length ?? 0} orders`,
      );
    }
  } catch (error) {
    fail('run detail returns its orders', error.message);
  }

  // 6. Control tower surfaces.
  try {
    const analytics = await get('/procurement/analytics');
    check(
      'analytics returns forecast accuracy',
      isNumber(analytics?.forecastAccuracyPct),
      `${analytics?.forecastAccuracyPct}% over ${analytics?.forecastAccuracySamples} SKUs`,
    );
    check('analytics returns spend', isNumber(analytics?.spendEtb), `${analytics?.spendEtb} ETB`);
    check('analytics returns budgets', Array.isArray(analytics?.budgets), `${analytics?.budgets?.length ?? 0} budgets`);
  } catch (error) {
    fail('analytics returns forecast accuracy', error.message);
  }

  for (const [name, path] of [
    ['exceptions load', '/procurement/exceptions'],
    ['learning memory loads', '/procurement/memory'],
    ['supplier baskets load', '/procurement/supplier-baskets'],
    ['category budgets load', '/procurement/budgets'],
  ]) {
    try {
      const value = await get(path);
      check(name, Array.isArray(value), `${value?.length ?? 0} rows`);
    } catch (error) {
      fail(name, error.message);
    }
  }

  // 7. The click-only demo tools.
  try {
    const status = await get('/demo/status');
    check(
      'demo tools are enabled',
      status?.enabled === true,
      status?.enabled ? 'enabled' : 'set DEMO_TOOLS=true in .env and restart the api container',
    );
  } catch (error) {
    fail('demo tools are enabled', error.message);
  }
}

main()
  .catch((error) => fail('smoke check crashed', error.message))
  .finally(() => {
    const failed = results.filter((result) => !result.ok);
    const width = Math.max(...results.map((result) => result.name.length), 10);

    console.log('');
    for (const result of results) {
      const label = result.ok ? 'PASS' : 'FAIL';
      const detail = result.detail ? `  ${result.detail}` : '';
      console.log(`${label}  ${result.name.padEnd(width)}${detail}`);
    }

    console.log('');
    if (failed.length === 0) {
      console.log(`READY. ${results.length} checks passed. Reset not needed.`);
      process.exit(0);
    }

    console.log(`${failed.length} of ${results.length} checks failed:`);
    for (const result of failed) console.log(`  - ${result.name}: ${result.detail}`);
    console.log('\nFix those, then run this script again before you press record.');
    process.exit(1);
  });

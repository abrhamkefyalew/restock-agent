/*
 * One-command check for the optional Python forecast sidecar.
 *
 *   node scripts/forecast-check.cjs            enable, test, then restore
 *   node scripts/forecast-check.cjs --keep-on  leave the sidecar running
 *   node scripts/forecast-check.cjs --restore  just turn it off again
 *
 * Works the same in PowerShell, cmd, Git Bash and the VS Code terminal.
 * It never writes to the Sheet and never changes plan numbers: the request
 * below only exercises the read-only POST /api/forecast endpoint.
 */
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const INTERNAL_URL = 'http://forecast:8001'; // how the API reaches the sidecar
const HOST_URL = 'http://localhost:8001'; // how this computer reaches it
const API_URL = 'http://localhost:4000';

const KEEP_ON = process.argv.includes('--keep-on');
const RESTORE_ONLY = process.argv.includes('--restore');

const c = {
  step: (text) => console.log(`\n== ${text}`),
  ok: (text) => console.log(`   OK   ${text}`),
  bad: (text) => console.log(`   FAIL ${text}`),
  note: (text) => console.log(`        ${text}`),
};

function docker(args, env) {
  const result = spawnSync('docker', args, {
    cwd: ROOT,
    env: env ?? process.env,
    encoding: 'utf8',
    timeout: 10 * 60 * 1000,
  });
  return {
    code: result.status ?? 1,
    out: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim(),
    error: result.error,
  };
}

function envWithoutSidecar() {
  const env = { ...process.env };
  delete env.FORECAST_SIDECAR_URL;
  return env;
}

async function getJson(url, timeoutMs = 5000) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function waitFor(label, url, accept, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const body = await getJson(url);
      if (accept(body)) return body;
    } catch {
      // service not ready yet, retry
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return null;
}

function assertDocker() {
  const result = docker(['info', '--format', '{{.ServerVersion}}']);
  if (result.code !== 0 || !/^\d+\.\d+/.test(result.out)) {
    c.bad('Docker is not running.');
    c.note('Start Docker Desktop, wait until it finishes starting, then run this again.');
    process.exit(1);
  }
  c.ok(`Docker engine ${result.out}`);
}

async function restoreDefault() {
  c.step('Turning the sidecar back off');
  docker(['compose', 'stop', 'forecast'], envWithoutSidecar());
  const up = docker(['compose', 'up', '-d'], envWithoutSidecar());
  if (up.code !== 0) {
    c.bad('Could not restart the default stack.');
    c.note(up.out.split('\n').slice(-5).join('\n'));
    process.exit(1);
  }

  const health = await waitFor(
    'api',
    `${API_URL}/api/health`,
    (body) => body && body.status === 'ok',
  );
  if (!health) {
    c.bad('The API did not come back in time. Run: docker compose up -d');
    process.exit(1);
  }
  if (health.config && health.config.forecast) {
    c.bad('The API still reports forecast=true.');
    c.note('Run: docker compose up -d --force-recreate api');
    process.exit(1);
  }
  c.ok('Sidecar stopped, API reports forecast=false (safe default)');
}

async function runCheck() {
  c.step('Checking Docker');
  assertDocker();

  c.step('Starting the optional sidecar');
  const start = docker(['compose', '--profile', 'forecast', 'up', '-d'], {
    ...process.env,
    FORECAST_SIDECAR_URL: INTERNAL_URL,
  });
  if (start.code !== 0) {
    c.bad('docker compose could not start the stack.');
    c.note(start.out.split('\n').slice(-8).join('\n'));
    process.exit(1);
  }
  c.ok('forecast container started');

  c.step('Waiting for the sidecar');
  const sidecar = await waitFor(
    'sidecar',
    `${HOST_URL}/health`,
    (body) => body && body.status === 'ok',
  );
  if (!sidecar) {
    c.bad('The sidecar did not answer on http://localhost:8001/health');
    c.note('Try: docker compose logs forecast');
    process.exit(1);
  }
  c.ok(`Sidecar answered: ${sidecar.status} / ${sidecar.service}`);

  c.step('Waiting for the API');
  const health = await waitFor(
    'api',
    `${API_URL}/api/health`,
    (body) => body && body.status === 'ok' && body.config && body.config.forecast,
  );
  if (!health) {
    c.bad('The API did not report forecast=true in time.');
    c.note('The container may still be restarting. Run this command once more.');
    process.exit(1);
  }
  c.ok(`API answered: ${health.status}, configured forecast=${health.config.forecast}`);

  c.step('Sending one forecast request');
  const payload = {
    sku: 'SKU-1011',
    avgDailySales7d: 12,
    avgDailySales30d: 10,
    onHand: 40,
    leadTimeDays: 5,
    history: [
      { sku: 'SKU-1011', date: '2026-11-20', unitsSold: 10, promotionFlag: false },
      { sku: 'SKU-1011', date: '2026-11-21', unitsSold: 14, promotionFlag: false },
    ],
  };

  let reply;
  try {
    const response = await fetch(`${API_URL}/api/forecast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });
    reply = await response.json();
  } catch (cause) {
    c.bad(`Request failed: ${cause.message}`);
    process.exit(1);
  }

  console.log('');
  console.log(`   Engine used    : ${reply.source}`);
  if (reply.fallbackReason) console.log(`   Fallback reason: ${reply.fallbackReason}`);
  console.log(`   Daily demand   : ${reply.forecast.dailyDemand}`);
  console.log(`   Lead-time need : ${reply.forecast.leadTimeDemand}`);
  console.log(`   Stockout risk  : ${reply.forecast.stockoutRisk}`);
  console.log('');
  console.log('   Full reply:');
  console.log(
    JSON.stringify(reply, null, 2)
      .split('\n')
      .map((line) => `   ${line}`)
      .join('\n'),
  );

  if (reply.source === 'python') {
    c.ok('Python sidecar is working. That request was answered by Python.');
  } else {
    c.bad(`Answered by ${reply.source}, not Python. The app still works; the sidecar was not reachable.`);
  }

  if (KEEP_ON) {
    c.step('Sidecar left running (--keep-on)');
    c.note('To stop it later: node scripts/forecast-check.cjs --restore');
  } else {
    await restoreDefault();
  }
}

(async () => {
  if (RESTORE_ONLY) {
    c.step('Restoring the safe default');
    await restoreDefault();
    console.log('\nDone. The app is back to TypeScript-only forecasting.');
    return;
  }
  await runCheck();
  console.log('\nDone.');
})().catch((cause) => {
  c.bad(cause.message);
  process.exit(1);
});

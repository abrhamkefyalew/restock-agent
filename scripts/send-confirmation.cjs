/*
 * Send a signed supplier confirmation callback, exactly as a supplier portal
 * would. Used for the demo and for manual testing of the webhook state machine.
 *
 *   node scripts/send-confirmation.cjs PO-20261203-0001 SUP-01 60 "only 60 available"
 *
 * Env (from .env or the shell):
 *   SUPPLIER_WEBHOOK_SECRET  shared secret, required
 *   API_BASE                 default http://localhost:4000
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function loadEnv() {
  const file = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(file)) return {};
  const env = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return env;
}

(async () => {
  const env = loadEnv();
  const secret = process.env.SUPPLIER_WEBHOOK_SECRET || env.SUPPLIER_WEBHOOK_SECRET;
  const base = (process.env.API_BASE || env.API_BASE || 'http://localhost:4000').replace(/\/$/, '');

  const [poId, supplierId, confirmedQtyRaw, ...reasonParts] = process.argv.slice(2);
  if (!poId || !supplierId || confirmedQtyRaw === undefined) {
    console.error(
      'usage: node scripts/send-confirmation.cjs <poId> <supplierId> <confirmedQty> [reason]',
    );
    process.exit(1);
  }
  if (!secret) {
    console.error('SUPPLIER_WEBHOOK_SECRET is empty; callbacks would be rejected.');
    process.exit(1);
  }

  const body = JSON.stringify({
    poId,
    supplierId,
    confirmedQty: Number(confirmedQtyRaw),
    shortfallReason: reasonParts.join(' ') || undefined,
    expectedDelivery: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10),
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');

  console.log(`POST ${base}/api/procurement/supplier-confirmation`);
  console.log(`body      ${body}`);
  console.log(`timestamp ${timestamp}`);
  console.log(`signature ${signature}`);

  const response = await fetch(`${base}/api/procurement/supplier-confirmation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Supplier-Timestamp': timestamp,
      'X-Supplier-Signature': signature,
    },
    body,
  });
  const text = await response.text();
  console.log(`status    ${response.status}`);
  console.log(text);
  if (!response.ok) process.exit(1);
})().catch((error) => {
  console.error('CALLBACK FAILED:', error.message);
  process.exit(1);
});

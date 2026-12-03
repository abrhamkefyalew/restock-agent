import { InventoryItemView, PurchaseOrder, Run } from './types';

/**
 * Deterministic email copy. Gemini writes the primary copy, but if the model is
 * unavailable a run must still produce a usable draft - this is the fallback.
 */
export function fallbackEmail(
  item: InventoryItemView,
  quantity: number,
  expectedDelivery: string,
): { subject: string; body: string } {
  const subject = `Purchase order - ${quantity} x ${item.name} (${item.sku})`;

  const body = [
    `Hello ${item.supplierName},`,
    '',
    `Please supply ${quantity} units of ${item.name} (${item.sku}).`,
    `Unit cost on file: ${item.unitCostEtb} ETB. Order value: ${Math.round(quantity * item.unitCostEtb)} ETB.`,
    `Requested delivery date: ${expectedDelivery}.`,
    '',
    'Please confirm availability and the delivery date by reply.',
    '',
    'Thank you,',
    'StockPilot',
    'on behalf of the inventory team',
  ].join('\n');

  return { subject, body };
}

/**
 * True only when the model-written copy opens by naming the supplier that was
 * actually chosen. Models occasionally reuse a supplier name from the SKU's
 * history, so this is the gate that decides whether model copy is safe to send.
 */
export function addressesSupplier(body: string, supplierName: string): boolean {
  const firstLine =
    body
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? '';
  return firstLine.toLowerCase().includes(supplierName.trim().toLowerCase());
}

/**
 * One digest per scan to the store manager. It summarises what the agent
 * drafted and states plainly that nothing was sent. It is not a supplier email
 * and it never carries credentials or supplier contacts.
 */
export function managerDigest(
  run: Run,
  orders: PurchaseOrder[],
): { subject: string; body: string } {
  const urgent = orders.filter((order) => order.priority === 'urgent').length;
  const subject =
    orders.length === 1
      ? `StockPilot: 1 draft${urgent > 0 ? ', 1 urgent' : ''}`
      : `StockPilot: ${orders.length} drafts${urgent > 0 ? `, ${urgent} urgent` : ''}`;

  const lines = orders.map((order) => {
    const flag = order.priority === 'urgent' ? ' [urgent]' : '';
    const due = order.expectedDelivery ?? 'date to confirm';
    return `- ${order.poId} ${order.skuName} (${order.sku}): ${order.quantity} units from ${order.supplierName}, ${Math.round(order.totalEtb)} ETB, due ${due}${flag}`;
  });

  const body = [
    `Run ${run.runId} scanned ${run.skusScanned} SKUs and found ${run.skusAtRisk} at risk.`,
    `${orders.length} purchase order draft(s) are waiting for approval. Nothing has been sent.`,
    '',
    ...lines,
    '',
    'Review and approve in the StockPilot review queue.',
    'StockPilot',
  ].join('\n');

  return { subject, body };
}

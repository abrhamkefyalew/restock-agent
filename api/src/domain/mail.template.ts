import { InventoryItemView } from './types';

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
    'Restock Agent',
    'on behalf of the inventory team',
  ].join('\n');

  return { subject, body };
}

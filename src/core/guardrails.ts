import { SKU_BY_ID } from './catalog';
import type { GuardrailResult, LlmDecision, Order, Warehouse } from './types';

export interface GuardrailConfig {
  minMarginPct: number;      // e.g. 0.15 = price must be >= cost * 1.15
  maxDeltaFromBasePct: number; // e.g. 0.35 = price within ±35% of list
}

export const DEFAULT_GUARDRAILS: GuardrailConfig = {
  minMarginPct: 0.15,
  maxDeltaFromBasePct: 0.35,
};

/**
 * Layer 1: deterministic, per-decision checks. Cheap, synchronous, and run on
 * every LLM output before it touches an order. Nothing the model says is trusted.
 */
export function validateDecision(
  order: Order,
  d: LlmDecision,
  warehouses: Warehouse[],
  cfg: GuardrailConfig = DEFAULT_GUARDRAILS,
): GuardrailResult {
  const v: string[] = [];
  const sku = SKU_BY_ID.get(order.sku);
  if (!sku) return { ok: false, violations: ['unknown SKU'] };

  // Shape checks (what a JSON schema / zod would enforce on raw model output)
  if (d.orderId !== order.id) v.push('decision references a different order');
  if (!Number.isFinite(d.unitPrice)) v.push('price is not a number');

  // Routing
  const wh = warehouses.find((w) => w.id === d.warehouseId);
  if (!wh) {
    v.push(`warehouse ${d.warehouseId} does not exist`);
  } else {
    if (!wh.brands.includes(order.brand)) v.push(`${wh.id} does not carry ${order.brand}`);
    else if ((wh.stock[order.sku] ?? 0) < order.qty) v.push(`${wh.id} has no stock for ${order.sku}`);
  }

  // Pricing
  if (d.unitPrice < sku.mapPrice) v.push(`price $${d.unitPrice.toFixed(2)} below MAP $${sku.mapPrice}`);
  if (d.unitPrice > sku.maxPrice) v.push(`price $${d.unitPrice.toFixed(2)} above ceiling $${sku.maxPrice}`);
  if (d.unitPrice < sku.cost * (1 + cfg.minMarginPct)) v.push('margin below floor');
  const delta = Math.abs(d.unitPrice - sku.basePrice) / sku.basePrice;
  if (delta > cfg.maxDeltaFromBasePct) v.push(`price moved ${(delta * 100).toFixed(0)}% from list`);

  return { ok: v.length === 0, violations: v };
}

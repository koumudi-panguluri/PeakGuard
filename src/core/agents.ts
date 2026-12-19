import { SKU_BY_ID } from './catalog';
import type { FaultType, LlmDecision, Order, Warehouse } from './types';

/** Deterministic fallback: nearest in-stock warehouse, list price. Boring on purpose. */
export function rulesEngine(order: Order, warehouses: Warehouse[]) {
  const sku = SKU_BY_ID.get(order.sku)!;
  const candidates = warehouses.filter(
    (w) => w.brands.includes(order.brand) && (w.stock[order.sku] ?? 0) >= order.qty,
  );
  const local = candidates.find((w) => w.region === order.region);
  const wh = local ?? candidates[0];
  return { warehouseId: wh?.id ?? 'BACKORDER', unitPrice: sku.basePrice };
}

export interface MockLlmConfig {
  faultRate: number;       // share of decisions with a hard fault
  silentDrift: boolean;    // model discounts ~20% on one brand, inside every bound
  driftBrand: string;
}

/**
 * Stand-in for a Bedrock / Claude call. A real version would send the order,
 * inventory snapshot and pricing context and parse structured JSON back.
 * Here it behaves well most of the time and fails in realistic ways.
 */
export function mockLlm(
  order: Order,
  warehouses: Warehouse[],
  cfg: MockLlmConfig,
  rand: () => number = Math.random,
): LlmDecision {
  const good = rulesEngine(order, warehouses);
  const sku = SKU_BY_ID.get(order.sku)!;
  // a little dynamic pricing: ±8% around list
  let price = Math.round(sku.basePrice * (0.92 + rand() * 0.16));
  let warehouseId = good.warehouseId;
  let fault: FaultType | undefined;
  let reasoning = `Routed to ${warehouseId} (closest with stock); demand-adjusted price.`;

  if (cfg.silentDrift && order.brand === cfg.driftBrand) {
    price = Math.max(sku.mapPrice + 1, Math.round(sku.basePrice * 0.8));
    fault = 'silent_drift';
    reasoning = 'Applied competitive markdown to win share.';
  }

  if (rand() < cfg.faultRate) {
    const faults: FaultType[] = [
      'hallucinated_warehouse',
      'out_of_stock_route',
      'below_map_price',
      'decimal_shift',
      'cross_brand_route',
    ];
    fault = faults[Math.floor(rand() * faults.length)];
    switch (fault) {
      case 'hallucinated_warehouse':
        warehouseId = 'DC-TX';
        reasoning = 'DC-TX is closest to the customer.';
        break;
      case 'out_of_stock_route': {
        const empty = warehouses.find((w) => w.brands.includes(order.brand) && (w.stock[order.sku] ?? 0) < order.qty);
        warehouseId = empty?.id ?? 'DC-TX';
        reasoning = 'Routed to regional DC.';
        break;
      }
      case 'below_map_price':
        price = Math.round(sku.mapPrice * 0.7);
        reasoning = 'Doorbuster price to drive traffic.';
        break;
      case 'decimal_shift':
        price = Math.round(sku.basePrice / 10) + 0.99;
        reasoning = 'Price set per pricing table.';
        break;
      case 'cross_brand_route': {
        const wrong = warehouses.find((w) => !w.brands.includes(order.brand));
        warehouseId = wrong?.id ?? 'DC-TX';
        reasoning = 'Consolidated shipment from nearest DC.';
        break;
      }
    }
  }

  return { orderId: order.id, warehouseId, unitPrice: price, reasoning, _injectedFault: fault };
}

// Shared domain types. Everything in src/core is framework-free TypeScript,
// so the same code can run in the browser demo or inside an AWS Lambda.

export type BrandId = 'summit' | 'copper' | 'linen';

export interface Brand {
  id: BrandId;
  name: string;
  color: string;
}

export interface Sku {
  sku: string;
  brand: BrandId;
  name: string;
  cost: number;        // landed cost
  basePrice: number;   // list price
  mapPrice: number;    // minimum advertised price (vendor contract)
  maxPrice: number;    // ceiling (price-gouging guard)
}

export interface Warehouse {
  id: string;
  region: 'east' | 'central' | 'west';
  brands: BrandId[];
  stock: Record<string, number>; // sku -> units
}

export interface Order {
  id: string;
  brand: BrandId;
  sku: string;
  qty: number;
  region: 'east' | 'central' | 'west';
  createdAt: number; // simulated ms
}

/** What the LLM returns. Treated as untrusted input. */
export interface LlmDecision {
  orderId: string;
  warehouseId: string;
  unitPrice: number;
  reasoning: string;
  /** Ground truth label for the demo only. Guardrails never read this. */
  _injectedFault?: FaultType;
}

export type FaultType =
  | 'hallucinated_warehouse'
  | 'out_of_stock_route'
  | 'below_map_price'
  | 'decimal_shift'
  | 'cross_brand_route'
  | 'silent_drift'; // in-bounds but systematically low: only drift detection catches it

export type Verdict = 'approved' | 'rejected' | 'fallback';

export interface GuardrailResult {
  ok: boolean;
  violations: string[];
}

export interface ProcessedDecision {
  order: Order;
  proposed: LlmDecision;
  final: { warehouseId: string; unitPrice: number };
  verdict: Verdict;
  violations: string[];
  source: 'llm' | 'rules';
}

export type BreakerState = 'closed' | 'open' | 'half_open';

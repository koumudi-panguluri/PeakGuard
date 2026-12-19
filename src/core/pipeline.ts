import { BRANDS, SKUS, SKU_BY_ID, makeWarehouses } from './catalog';
import { mockLlm, rulesEngine, type MockLlmConfig } from './agents';
import { validateDecision } from './guardrails';
import { CircuitBreaker, DriftDetector } from './monitor';
import type { Order, ProcessedDecision, Warehouse } from './types';

export interface Stats {
  total: number;
  llmApproved: number;
  rejected: number;       // caught by guardrails, replaced by rules engine
  breakerRouted: number;  // never sent to the LLM because the breaker was open
  faultsInjected: number;
  faultsLeaked: number;   // hard faults that reached an order (should stay 0)
  driftApproved: number;  // in-bounds drift decisions approved before drift alarm
}

export interface Incident {
  at: number;
  kind: 'breaker_trip' | 'breaker_close' | 'drift_alert' | 'bad_deploy' | 'rollback';
  detail: string;
  detectMs?: number;
}

/**
 * One order through the decision path:
 *   breaker check -> LLM proposal -> guardrails -> (approve | fallback) -> monitors
 * In AWS this is a Step Functions express workflow; each stage is a Lambda.
 */
export class DecisionPipeline {
  warehouses: Warehouse[] = makeWarehouses();
  breaker = new CircuitBreaker();
  drift = new DriftDetector();
  stats: Stats = { total: 0, llmApproved: 0, rejected: 0, breakerRouted: 0, faultsInjected: 0, faultsLeaked: 0, driftApproved: 0 };
  incidents: Incident[] = [];
  private seq = 0;
  private faultStartedAt: number | null = null;
  private driftStartedAt: number | null = null;
  driftQuarantined = new Set<string>();

  llm: MockLlmConfig;

  constructor(llm: MockLlmConfig) {
    this.llm = llm;
  }

  setBadDeploy(on: boolean, now: number) {
    if (on && this.faultStartedAt == null) {
      this.faultStartedAt = now;
      this.incidents.unshift({ at: now, kind: 'bad_deploy', detail: 'New prompt/model version shipped with a regression' });
    }
    if (!on) {
      this.faultStartedAt = null;
      this.incidents.unshift({ at: now, kind: 'rollback', detail: 'Model version rolled back' });
    }
  }

  setSilentDrift(on: boolean, now: number) {
    this.llm.silentDrift = on;
    if (on) this.driftStartedAt = now;
    else {
      this.driftStartedAt = null;
      this.driftQuarantined.clear();
    }
  }

  makeOrder(now: number, rand = Math.random): Order {
    const sku = SKUS[Math.floor(rand() * SKUS.length)];
    const regions = ['east', 'central', 'west'] as const;
    return {
      id: `ORD-${(++this.seq).toString().padStart(6, '0')}`,
      brand: sku.brand,
      sku: sku.sku,
      qty: 1 + Math.floor(rand() * 2),
      region: regions[Math.floor(rand() * 3)],
      createdAt: now,
    };
  }

  process(order: Order, now: number): ProcessedDecision {
    this.stats.total++;
    const proposed = mockLlm(order, this.warehouses, this.llm);
    const useLlm = this.breaker.allowLlm(now) && !this.driftQuarantined.has(order.brand);

    if (!useLlm) {
      this.stats.breakerRouted++;
      const final = rulesEngine(order, this.warehouses);
      this.commit(order, final.warehouseId);
      return { order, proposed, final, verdict: 'fallback', violations: [], source: 'rules' };
    }

    if (proposed._injectedFault && proposed._injectedFault !== 'silent_drift') this.stats.faultsInjected++;
    const check = validateDecision(order, proposed, this.warehouses);
    const prevState = this.breaker.state;
    this.breaker.record(check.ok, now);
    this.noteBreaker(prevState, now);

    if (!check.ok) {
      this.stats.rejected++;
      const final = rulesEngine(order, this.warehouses);
      this.commit(order, final.warehouseId);
      return { order, proposed, final, verdict: 'rejected', violations: check.violations, source: 'rules' };
    }

    if (proposed._injectedFault && proposed._injectedFault !== 'silent_drift') this.stats.faultsLeaked++;
    if (proposed._injectedFault === 'silent_drift') this.stats.driftApproved++;

    const sku = SKU_BY_ID.get(order.sku)!;
    const wasDrifting = this.drift.isDrifting(order.brand);
    this.drift.observe(order.brand, proposed.unitPrice / sku.basePrice, now);
    if (!wasDrifting && this.drift.isDrifting(order.brand)) {
      this.driftQuarantined.add(order.brand);
      const name = BRANDS.find((b) => b.id === order.brand)?.name ?? order.brand;
      this.incidents.unshift({
        at: now,
        kind: 'drift_alert',
        detail: `${name}: approved prices averaging ${((1 - this.drift.level(order.brand)) * 100).toFixed(0)}% under list. Brand moved to rules engine for review.`,
        detectMs: this.driftStartedAt != null ? now - this.driftStartedAt : undefined,
      });
    }

    this.stats.llmApproved++;
    this.commit(order, proposed.warehouseId);
    return {
      order,
      proposed,
      final: { warehouseId: proposed.warehouseId, unitPrice: proposed.unitPrice },
      verdict: 'approved',
      violations: [],
      source: 'llm',
    };
  }

  private noteBreaker(prev: string, now: number) {
    const cur = this.breaker.state;
    if (prev === 'half_open' && cur === 'open') {
      this.incidents.unshift({ at: now, kind: 'breaker_trip', detail: 'A probe decision failed guardrails. Breaker stays open.' });
      return;
    }
    if (prev === 'closed' && cur === 'open') {
      this.incidents.unshift({
        at: now,
        kind: 'breaker_trip',
        detail: `Rejection rate ${(this.breaker.rejectionRate() * 100).toFixed(0)}% over last ${this.breaker.windowSize} decisions. All orders now on the rules engine.`,
        detectMs: this.faultStartedAt != null ? now - this.faultStartedAt : undefined,
      });
    }
    if (prev === 'half_open' && cur === 'closed') {
      this.incidents.unshift({ at: now, kind: 'breaker_close', detail: '20 clean probe decisions. LLM back in the loop.' });
    }
  }

  private commit(order: Order, warehouseId: string) {
    const wh = this.warehouses.find((w) => w.id === warehouseId);
    if (wh && wh.stock[order.sku] != null) wh.stock[order.sku] = Math.max(0, wh.stock[order.sku] - order.qty);
  }
}

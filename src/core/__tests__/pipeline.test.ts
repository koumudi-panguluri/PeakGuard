import { describe, expect, it } from 'vitest';
import { makeWarehouses } from '../catalog';
import { validateDecision } from '../guardrails';
import { CircuitBreaker } from '../monitor';
import { DecisionPipeline } from '../pipeline';
import type { Order } from '../types';

const order: Order = { id: 'ORD-1', brand: 'summit', sku: 'SUM-TENT-2P', qty: 1, region: 'east', createdAt: 0 };

describe('guardrails', () => {
  const wh = makeWarehouses();
  it('approves a sane decision', () => {
    expect(validateDecision(order, { orderId: 'ORD-1', warehouseId: 'DC-NJ', unitPrice: 289, reasoning: '' }, wh).ok).toBe(true);
  });
  it('rejects a warehouse that does not exist', () => {
    const r = validateDecision(order, { orderId: 'ORD-1', warehouseId: 'DC-TX', unitPrice: 289, reasoning: '' }, wh);
    expect(r.violations.join()).toMatch(/does not exist/);
  });
  it('rejects a stocked-out warehouse', () => {
    const r = validateDecision(order, { orderId: 'ORD-1', warehouseId: 'DC-UT', unitPrice: 289, reasoning: '' }, wh);
    expect(r.violations.join()).toMatch(/no stock/);
  });
  it('rejects a decimal-shifted price', () => {
    const r = validateDecision(order, { orderId: 'ORD-1', warehouseId: 'DC-NJ', unitPrice: 30.99, reasoning: '' }, wh);
    expect(r.ok).toBe(false);
  });
});

describe('circuit breaker', () => {
  it('trips when rejections pass the threshold and recovers after clean probes', () => {
    const b = new CircuitBreaker(50, 0.08, 1000, 5);
    for (let i = 0; i < 30; i++) b.record(i % 5 !== 0, i);
    expect(b.state).toBe('open');
    expect(b.allowLlm(500)).toBe(false);
    b.allowLlm(2000, 0.1);
    expect(b.state).toBe('half_open');
    for (let i = 0; i < 5; i++) b.record(true, 2000 + i);
    expect(b.state).toBe('closed');
  });
});

describe('pipeline', () => {
  it('never lets a hard fault reach an order', () => {
    const p = new DecisionPipeline({ faultRate: 0.3, silentDrift: false, driftBrand: 'copper' });
    for (let t = 0; t < 3000; t++) p.process(p.makeOrder(t * 10), t * 10);
    expect(p.stats.faultsInjected).toBeGreaterThan(0);
    expect(p.stats.faultsLeaked).toBe(0);
  });
  it('catches in-bounds price drift and quarantines the brand', () => {
    const p = new DecisionPipeline({ faultRate: 0, silentDrift: false, driftBrand: 'copper' });
    for (let t = 0; t < 300; t++) p.process(p.makeOrder(t), t);
    p.setSilentDrift(true, 300);
    for (let t = 300; t < 2000; t++) p.process(p.makeOrder(t), t);
    expect(p.driftQuarantined.has('copper')).toBe(true);
    expect(p.incidents.some((i) => i.kind === 'drift_alert')).toBe(true);
  });
});

import type { BreakerState } from './types';

/**
 * Layer 2: rolling-window rejection rate drives a circuit breaker.
 * If too many LLM decisions fail guardrails, stop asking the model and
 * send every order to the deterministic rules engine until it recovers.
 */
export class CircuitBreaker {
  state: BreakerState = 'closed';
  private window: boolean[] = [];
  private openedAt = 0;
  private probeOk = 0;
  trippedAt: number | null = null;

  readonly windowSize: number;
  readonly tripRate: number;
  readonly cooldownMs: number;
  readonly probesToClose: number;

  constructor(windowSize = 50, tripRate = 0.08, cooldownMs = 8000, probesToClose = 20) {
    this.windowSize = windowSize;
    this.tripRate = tripRate;
    this.cooldownMs = cooldownMs;
    this.probesToClose = probesToClose;
  }

  rejectionRate(): number {
    if (this.window.length === 0) return 0;
    return this.window.filter((x) => !x).length / this.window.length;
  }

  /** Should this order go to the LLM? In half-open, a sample of traffic probes the model. */
  allowLlm(now: number, rand = Math.random()): boolean {
    if (this.state === 'open' && now - this.openedAt >= this.cooldownMs) {
      this.state = 'half_open';
      this.probeOk = 0;
    }
    if (this.state === 'closed') return true;
    if (this.state === 'half_open') return rand < 0.2;
    return false;
  }

  record(ok: boolean, now: number) {
    if (this.state === 'half_open') {
      if (!ok) return this.trip(now);
      if (++this.probeOk >= this.probesToClose) {
        this.state = 'closed';
        this.window = [];
      }
      return;
    }
    this.window.push(ok);
    if (this.window.length > this.windowSize) this.window.shift();
    if (this.window.length >= 20 && this.rejectionRate() > this.tripRate) this.trip(now);
  }

  private trip(now: number) {
    this.state = 'open';
    this.openedAt = now;
    this.trippedAt = now;
  }
}

/**
 * Layer 3: drift detection for errors that pass every per-decision rule.
 * Tracks the ratio of approved price to list price per brand with an EWMA and
 * alerts when it slides away from the baseline (e.g. a model quietly
 * discounting 20% on everything, all still above MAP).
 */
export class DriftDetector {
  private ewma: Record<string, number> = {};
  private count: Record<string, number> = {};
  alerts: Record<string, number | null> = {};

  readonly alpha: number;
  readonly threshold: number;
  readonly warmup: number;

  constructor(alpha = 0.05, threshold = 0.1, warmup = 30) {
    this.alpha = alpha;
    this.threshold = threshold;
    this.warmup = warmup;
  }

  observe(brand: string, priceRatio: number, now: number) {
    const prev = this.ewma[brand] ?? 1;
    this.ewma[brand] = prev + this.alpha * (priceRatio - prev);
    this.count[brand] = (this.count[brand] ?? 0) + 1;
    const drifting = this.count[brand] > this.warmup && Math.abs(1 - this.ewma[brand]) > this.threshold;
    if (drifting && this.alerts[brand] == null) this.alerts[brand] = now;
    if (!drifting) this.alerts[brand] = null;
  }

  level(brand: string) {
    return this.ewma[brand] ?? 1;
  }

  isDrifting(brand: string) {
    return this.alerts[brand] != null;
  }
}

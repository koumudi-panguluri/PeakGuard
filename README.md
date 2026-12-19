# PeakGuard

**What happens when an LLM routing orders or setting prices gets one wrong on Black Friday, and how fast do you catch it?**

PeakGuard is a small TypeScript + React simulation of that problem. An LLM proposes a warehouse and a price for each order across three brands. It's useful, but nothing it proposes is trusted. Three layers sit between the proposal and the order:

| Layer | Catches | How |
|---|---|---|
| **Guardrails** (per decision) | Hallucinated warehouses, stock-outs, cross-brand routing, prices below MAP, decimal-shift prices | Deterministic checks in `src/core/guardrails.ts`. A failed check sends the order to the rules engine, so it still ships. |
| **Circuit breaker** (per window) | A bad prompt or model version that fails often | Rolling rejection rate. Above 8%, the LLM is cut off and every order goes to the rules engine. It goes half-open after a cooldown and closes after 20 clean probe decisions. |
| **Drift detection** (per trend) | Decisions that pass every rule but are wrong in aggregate, such as a quiet 20% markdown on one brand | EWMA of price vs list, per brand. More than 10% drift quarantines that brand to the rules engine. |

## Try it

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # vitest: guardrails, breaker, end-to-end "no bad decision reaches an order"
```

In the app, turn on **Black Friday traffic**, then try **one failure at a time**:

- **Ship a bad model version.** About 22% of LLM outputs break a rule. Guardrails catch each one, and the breaker trips within about a second. Turn it off (roll back) and watch the breaker probe and close.
- **Silent markdown drift.** The model discounts one brand about 20%, and every price stays inside MAP and margin. No single check fails. The drift detector flags it and moves that brand to the rules engine.

The KPI that matters is **Bad decisions that reached an order**. It should stay at 0.

## Layout

```
src/core/            framework-free TypeScript (runs in a browser or a Lambda)
  types.ts           domain types
  catalog.ts         3 fictional brands, 9 SKUs, 4 DCs
  agents.ts          mockLlm (stand-in for Bedrock/Claude) + rulesEngine fallback
  guardrails.ts      per-decision validation
  monitor.ts         CircuitBreaker, DriftDetector
  pipeline.ts        breaker → LLM → guardrails → commit/fallback → monitors
  __tests__/         vitest
src/App.tsx          live simulation UI
src/Architecture.tsx how this maps to AWS serverless
```

## On AWS serverless

1. CloudFront + WAF absorb peak traffic and filter bots. Checkout publishes `OrderPlaced` to **EventBridge**.
2. A **Step Functions express workflow** reads breaker state from DynamoDB.
3. A **Lambda** calls **Bedrock** (Claude) with the order, an inventory snapshot and price bands. Output is held to a JSON schema and parsed with zod, with an 800 ms timeout.
4. The guardrail Lambda runs `validateDecision`. If it fails, the rules-engine Lambda decides.
5. Each verdict is emitted as a CloudWatch EMF metric. An alarm on rejection rate flips the breaker. A scheduled Lambda runs drift detection.

## What I'd build next

- Shadow mode: run a candidate model on live traffic, compare its decisions to the current one, and commit nothing.
- Per-brand breakers, so one brand's bad data doesn't cut off the LLM for all three.
- Idempotency keys on order events, so retries never double-commit stock.
- A replay harness that runs last year's peak traffic through every new prompt before it ships.

---

The LLM is simulated so the demo runs anywhere with no API key. Swapping `mockLlm` for a real Bedrock call doesn't change the guardrail, breaker or drift code.

const steps = [
  { n: '1', t: 'Order event', d: 'Checkout publishes OrderPlaced to EventBridge. CloudFront and WAF in front absorb the peak and filter bot traffic before it gets here.' },
  { n: '2', t: 'Breaker check', d: 'A Step Functions express workflow starts. First step reads breaker state (DynamoDB item, cached in the Lambda). Open breaker skips straight to step 5.' },
  { n: '3', t: 'LLM proposal', d: 'Lambda calls Bedrock (Claude) with the order, an inventory snapshot and price bands. Output is forced into a JSON schema and parsed with zod. Timeout: 800 ms.' },
  { n: '4', t: 'Guardrails', d: 'Pure TypeScript checks: warehouse exists, carries the brand, has stock; price inside MAP and ceiling, margin floor, max move from list. Any failure means fallback.' },
  { n: '5', t: 'Rules engine fallback', d: 'Nearest in-stock DC, list price. Deterministic and fast. Every order gets a valid answer whether or not the model behaves.' },
  { n: '6', t: 'Monitors', d: 'Each verdict is written as an EMF metric. CloudWatch alarm on rejection rate flips the breaker. A per-brand price EWMA catches drift that passes every single rule.' },
];

export function Architecture() {
  return (
    <div className="arch">
      <section className="card">
        <div className="card-h">The question</div>
        <p className="lead">
          During Black Friday an LLM is routing orders and setting prices across three brands. When it gets one wrong,
          what happens, and how fast do we notice?
        </p>
        <p>
          The model is treated as a useful but untrusted component. It can propose; it cannot commit. Three layers sit
          between the proposal and the order, and each one catches a different kind of mistake.
        </p>
        <div className="layers">
          <div><strong>Per decision</strong><span>Guardrails reject a bad answer in under a millisecond. The order still ships, routed by rules.</span></div>
          <div><strong>Per window</strong><span>If too many answers fail (a bad prompt or model version), the circuit breaker stops calling the LLM at all.</span></div>
          <div><strong>Per trend</strong><span>Drift detection finds answers that pass every rule but are wrong in aggregate, like a quiet 20% markdown.</span></div>
        </div>
      </section>

      <section className="card">
        <div className="card-h">Request path on AWS serverless</div>
        <ol className="flow">
          {steps.map((s) => (
            <li key={s.n}><span className="num">{s.n}</span><div><strong>{s.t}</strong><p>{s.d}</p></div></li>
          ))}
        </ol>
      </section>

      <section className="card two">
        <div>
          <div className="card-h">What maps where</div>
          <table className="map">
            <tbody>
              <tr><td><code>core/guardrails.ts</code></td><td>Guardrail Lambda</td></tr>
              <tr><td><code>core/agents.ts</code> · <code>mockLlm</code></td><td>Bedrock invoke Lambda</td></tr>
              <tr><td><code>core/agents.ts</code> · <code>rulesEngine</code></td><td>Fallback Lambda</td></tr>
              <tr><td><code>core/monitor.ts</code> · <code>CircuitBreaker</code></td><td>DynamoDB state + CloudWatch alarm</td></tr>
              <tr><td><code>core/monitor.ts</code> · <code>DriftDetector</code></td><td>Scheduled Lambda over metrics</td></tr>
              <tr><td><code>core/pipeline.ts</code></td><td>Step Functions express workflow</td></tr>
            </tbody>
          </table>
        </div>
        <div>
          <div className="card-h">Next things I would build</div>
          <ul className="next">
            <li>Shadow mode: run a new model version on live traffic, compare to the current one, commit nothing.</li>
            <li>Per-brand breakers so one brand's bad catalog data doesn't cut the LLM off for all three.</li>
            <li>Idempotency keys on order events so Step Functions retries never double-commit stock.</li>
            <li>A replay harness: last year's Black Friday events through every new prompt before it ships.</li>
          </ul>
        </div>
      </section>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { BRANDS, SKU_BY_ID } from './core/catalog';
import { DecisionPipeline, type Incident } from './core/pipeline';
import type { ProcessedDecision } from './core/types';
import { Architecture } from './Architecture';

const BASE_FAULT_RATE = 0.01;
const BAD_DEPLOY_FAULT_RATE = 0.22;
const TICK_MS = 200;

interface Bucket { approved: number; rejected: number; fallback: number }

function newPipeline() {
  return new DecisionPipeline({ faultRate: BASE_FAULT_RATE, silentDrift: false, driftBrand: 'copper' });
}

export default function App() {
  const pipe = useRef<DecisionPipeline>(newPipeline());
  const start = useRef(performance.now());
  const [tab, setTab] = useState<'live' | 'arch'>('live');
  const [running, setRunning] = useState(true);
  const [peak, setPeak] = useState(false);
  const [badDeploy, setBadDeploy] = useState(false);
  const [drift, setDrift] = useState(false);
  const [feed, setFeed] = useState<ProcessedDecision[]>([]);
  const [buckets, setBuckets] = useState<Bucket[]>([]);
  const [, force] = useState(0);
  const cur = useRef<Bucket>({ approved: 0, rejected: 0, fallback: 0 });
  const tickCount = useRef(0);

  const now = () => performance.now() - start.current;

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const p = pipe.current;
      const perSec = peak ? 60 : 12;
      const n = Math.max(1, Math.round((perSec * TICK_MS) / 1000 + (Math.random() - 0.5) * 2));
      const batch: ProcessedDecision[] = [];
      for (let i = 0; i < n; i++) {
        const t = now();
        const d = p.process(p.makeOrder(t), t);
        batch.push(d);
        cur.current[d.verdict]++;
      }
      setFeed((f) => [...batch.reverse(), ...f].slice(0, 14));
      if (++tickCount.current % 5 === 0) {
        const b = cur.current;
        cur.current = { approved: 0, rejected: 0, fallback: 0 };
        setBuckets((bs) => [...bs, b].slice(-60));
      }
      force((x) => x + 1);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [running, peak]);

  const toggleBadDeploy = () => {
    const on = !badDeploy;
    setBadDeploy(on);
    pipe.current.llm.faultRate = on ? BAD_DEPLOY_FAULT_RATE : BASE_FAULT_RATE;
    pipe.current.setBadDeploy(on, now());
  };
  const toggleDrift = () => {
    const on = !drift;
    setDrift(on);
    pipe.current.setSilentDrift(on, now());
  };
  const reset = () => {
    pipe.current = newPipeline();
    start.current = performance.now();
    setFeed([]); setBuckets([]); setBadDeploy(false); setDrift(false); setPeak(false);
    cur.current = { approved: 0, rejected: 0, fallback: 0 };
  };

  const p = pipe.current;
  const s = p.stats;

  return (
    <div className="page">
      <header className="top">
        <div>
          <h1>PeakGuard</h1>
          <p className="sub">Guardrails for LLM order-routing and pricing decisions across three brands at peak traffic.</p>
        </div>
        <nav className="tabs">
          <button className={tab === 'live' ? 'on' : ''} onClick={() => setTab('live')}>Live simulation</button>
          <button className={tab === 'arch' ? 'on' : ''} onClick={() => setTab('arch')}>How it works on AWS</button>
        </nav>
      </header>

      {tab === 'arch' ? <Architecture /> : (
        <>
          <section className="controls">
            <Toggle label="Black Friday traffic" hint="5x order volume" on={peak} onClick={() => setPeak(!peak)} />
            <Toggle label="Ship a bad model version" hint="~22% of LLM outputs break a rule" on={badDeploy} onClick={toggleBadDeploy} danger />
            <Toggle label="Silent markdown drift" hint="LLM discounts Copper & Thyme ~20%, inside every limit" on={drift} onClick={toggleDrift} danger />
            <div className="spacer" />
            <button className="ghost" onClick={() => setRunning(!running)}>{running ? 'Pause' : 'Resume'}</button>
            <button className="ghost" onClick={reset}>Reset</button>
          </section>

          <section className="kpis">
            <Kpi label="Orders decided" value={s.total.toLocaleString()} />
            <Kpi label="LLM decisions approved" value={s.llmApproved.toLocaleString()} />
            <Kpi label="Caught by guardrails" value={s.rejected.toLocaleString()} tone="warn" />
            <Kpi label="Sent straight to rules engine" value={s.breakerRouted.toLocaleString()} />
            <Kpi label="Bad decisions that reached an order" value={s.faultsLeaked} tone={s.faultsLeaked ? 'bad' : 'good'} />
            <BreakerKpi state={p.breaker.state} rate={p.breaker.rejectionRate()} />
          </section>

          <section className="grid">
            <div className="card">
              <div className="card-h">Decisions per second <Legend /></div>
              <Chart buckets={buckets} />
              <div className="card-h small">Price level vs list, by brand (EWMA)</div>
              <div className="drift">
                {BRANDS.map((b) => {
                  const lvl = p.drift.level(b.id);
                  const q = p.driftQuarantined.has(b.id);
                  return (
                    <div key={b.id} className="drift-row">
                      <span className="dot" style={{ background: b.color }} />
                      <span className="bname">{b.name}</span>
                      <div className="bar"><div className="fill" style={{ width: `${Math.min(100, lvl * 80)}%`, background: q ? 'var(--bad)' : b.color }} /><div className="mark" /></div>
                      <span className="mono">{(lvl * 100).toFixed(0)}%</span>
                      {q && <span className="pill bad">on rules engine</span>}
                    </div>
                  );
                })}
                <p className="note">The line marks 100% of list price. Alerts fire when a brand drifts more than 10% away.</p>
              </div>
            </div>

            <div className="card">
              <div className="card-h">Incidents</div>
              {p.incidents.length === 0 && <p className="empty">Nothing yet. Turn on one failure at a time: a bad model version, or silent markdown drift. Turn it off to see recovery.</p>}
              <ul className="incidents">
                {p.incidents.slice(0, 8).map((i, k) => <IncidentRow key={k} i={i} />)}
              </ul>
            </div>
          </section>

          <section className="card">
            <div className="card-h">Decision stream</div>
            <table className="feed">
              <thead><tr><th>Order</th><th>Brand / SKU</th><th>LLM proposed</th><th>Final</th><th>Outcome</th></tr></thead>
              <tbody>
                {feed.map((d) => {
                  const sku = SKU_BY_ID.get(d.order.sku)!;
                  const brand = BRANDS.find((b) => b.id === d.order.brand)!;
                  return (
                    <tr key={d.order.id} className={d.verdict}>
                      <td className="mono">{d.order.id}</td>
                      <td><span className="dot" style={{ background: brand.color }} />{sku.name}</td>
                      <td className="mono">{d.source === 'rules' && d.verdict === 'fallback' ? <span className="muted">not asked</span> : <>{d.proposed.warehouseId} · ${d.proposed.unitPrice.toFixed(2)}</>}</td>
                      <td className="mono">{d.final.warehouseId} · ${d.final.unitPrice.toFixed(2)}</td>
                      <td>
                        {d.verdict === 'approved' && <span className="pill good">approved</span>}
                        {d.verdict === 'rejected' && <span className="pill warn" title={d.violations.join('\n')}>caught: {d.violations[0]}</span>}
                        {d.verdict === 'fallback' && <span className="pill">rules engine</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <footer className="foot">The LLM here is a stand-in that fails in realistic ways. The guardrail, breaker and drift code in <code>src/core</code> is plain TypeScript with no browser dependencies, so it can run in a Lambda as is.</footer>
        </>
      )}
    </div>
  );
}

function Toggle({ label, hint, on, onClick, danger }: { label: string; hint: string; on: boolean; onClick: () => void; danger?: boolean }) {
  return (
    <button className={`toggle ${on ? 'on' : ''} ${danger ? 'danger' : ''}`} onClick={onClick}>
      <span className="sw"><span /></span>
      <span><strong>{label}</strong><small>{hint}</small></span>
    </button>
  );
}

function Kpi({ label, value, tone }: { label: string; value: string | number; tone?: 'good' | 'bad' | 'warn' }) {
  return <div className={`kpi ${tone ?? ''}`}><div className="v">{value}</div><div className="l">{label}</div></div>;
}

function BreakerKpi({ state, rate }: { state: string; rate: number }) {
  const label = state === 'closed' ? 'LLM in the loop' : state === 'open' ? 'LLM cut off' : 'Probing LLM';
  return (
    <div className={`kpi breaker ${state}`}>
      <div className="v">{label}</div>
      <div className="l">Circuit breaker · {(rate * 100).toFixed(0)}% rejected (trips at 8%)</div>
    </div>
  );
}

function IncidentRow({ i }: { i: Incident }) {
  const titles: Record<Incident['kind'], string> = {
    bad_deploy: 'Bad model version shipped',
    breaker_trip: 'Circuit breaker tripped',
    breaker_close: 'Circuit breaker closed',
    drift_alert: 'Price drift detected',
    rollback: 'Model rolled back',
  };
  return (
    <li className={i.kind}>
      <div className="it">
        <strong>{titles[i.kind]}</strong>
        <span className="mono muted">t+{(i.at / 1000).toFixed(1)}s</span>
      </div>
      <div className="id">{i.detail}</div>
      {i.detectMs != null && <div className="ttd">Detected {(i.detectMs / 1000).toFixed(1)}s after the problem started</div>}
    </li>
  );
}

function Legend() {
  return (
    <span className="legend">
      <span><i style={{ background: 'var(--good)' }} />LLM approved</span>
      <span><i style={{ background: 'var(--warn)' }} />caught</span>
      <span><i style={{ background: 'var(--muted-bar)' }} />rules engine</span>
    </span>
  );
}

function Chart({ buckets }: { buckets: Bucket[] }) {
  const W = 600, H = 150, n = 60;
  const max = Math.max(20, ...buckets.map((b) => b.approved + b.rejected + b.fallback));
  const bw = W / n;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" preserveAspectRatio="none">
      {buckets.map((b, i) => {
        const x = (n - buckets.length + i) * bw;
        const h1 = (b.approved / max) * H, h2 = (b.rejected / max) * H, h3 = (b.fallback / max) * H;
        return (
          <g key={i}>
            <rect x={x + 1} width={bw - 2} y={H - h1} height={h1} fill="var(--good)" />
            <rect x={x + 1} width={bw - 2} y={H - h1 - h2} height={h2} fill="var(--warn)" />
            <rect x={x + 1} width={bw - 2} y={H - h1 - h2 - h3} height={h3} fill="var(--muted-bar)" />
          </g>
        );
      })}
    </svg>
  );
}

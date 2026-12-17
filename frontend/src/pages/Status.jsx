import React from 'react';
import { RefreshCw } from 'lucide-react';
import { API_ORIGIN } from '../api.js';
import { useData } from '../store.jsx';
import { Badge, ErrorNote, HealthBadge, Notices, SectionHead, Skeleton } from '../ui.jsx';

const DEFS = [
  ['connected', 'A real provider operation succeeded.'],
  ['unconfigured', 'No credentials are configured. The local fallback is used.'],
  ['unverified', 'A key is configured but no successful operation has confirmed it.'],
  ['degraded', 'The provider responded with errors or partial results.'],
  ['unavailable', 'The provider could not be reached.'],
];

export default function Status() {
  const { health, integrations, refreshAll } = useData();
  const i = integrations.data;
  return (
    <div className="page">
      <header className="page-head">
        <div className="kicker">Integration status</div>
        <h1>What is actually <em>connected.</em></h1>
        <p>Statuses are reported by the backend. Nothing here is simulated or assumed from configuration alone.</p>
      </header>
      <div className="row-actions"><button className="btn ghost sm" onClick={refreshAll}><RefreshCw size={13} /> Re-check</button></div>

      <section className="status-grid">
        <StatusCard name="Backend API" detail={API_ORIGIN}>
          {health.loading && !health.data ? <Skeleton lines={1} /> : health.data?.status === 'ok'
            ? <><Badge tone="good"><i className="dot" />reachable</Badge><small className="mono">{health.data.service}</small></>
            : <ErrorNote error={health.error} compact />}
          <p className="muted small">Health confirms the API process only, not provider connectivity.</p>
        </StatusCard>
        <StatusCard name="Hindsight Cloud" detail="Long-term memory: retain, recall, reflect">
          {integrations.loading && !i ? <Skeleton lines={1} /> : i ? <HealthBadge status={i.hindsight} /> : <ErrorNote error={integrations.error} compact />}
        </StatusCard>
        <StatusCard name="Groq" detail="Natural-language explanation of computed results">
          {integrations.loading && !i ? <Skeleton lines={1} /> : i ? <HealthBadge status={i.groq} /> : <ErrorNote error={integrations.error} compact />}
        </StatusCard>
        <StatusCard name="Local memory fallback" detail="SQLite records used when cloud memory is not active">
          {i ? (i.mode === 'local' ? <Badge tone="good"><i className="dot" />active</Badge> : <Badge tone="neutral"><i className="dot" />standby</Badge>) : integrations.loading ? <Skeleton lines={1} /> : <span className="muted small">Unknown until the integrations endpoint responds.</span>}
          {i && <p className="muted small">Active memory mode reported by the backend: <span className="mono">{i.mode}</span></p>}
        </StatusCard>
      </section>
      {i?.notices?.length > 0 && <section className="card"><SectionHead title="Backend notices" /><Notices items={i.notices} /></section>}

      <section className="card">
        <SectionHead title="What each status means" />
        <dl className="defs">
          {DEFS.map(([k, v]) => <React.Fragment key={k}><dt><HealthBadge status={k} /></dt><dd>{v}</dd></React.Fragment>)}
        </dl>
      </section>
    </div>
  );
}

function StatusCard({ name, detail, children }) {
  return (
    <div className="card status-card">
      <h3>{name}</h3>
      <small className="muted">{detail}</small>
      <div className="status-body">{children}</div>
    </div>
  );
}

import React, { useState } from 'react';
import { Info } from 'lucide-react';
import { api } from '../api.js';
import { useResource } from '../hooks.js';
import { useData } from '../store.jsx';
import { Badge, Empty, Notices, Resource, SectionHead, SourceChips, SyntheticNote, days, factor, num } from '../ui.jsx';

const CONF_TONE = { Low: 'amber', Medium: 'neutral', High: 'good' };

export default function Team() {
  const cal = useResource((o) => api.calibration(o), []);
  const { dashboard } = useData();
  const [view, setView] = useState('profiles');

  return (
    <div className="page">
      <header className="page-head">
        <div className="kicker">Team Intelligence</div>
        <h1>Patterns in the work, <em>not verdicts on people.</em></h1>
        <p>Descriptive groupings of completed records. Listed alphabetically; nobody is ranked.</p>
      </header>

      <div className="card limit-banner">
        <Info size={16} />
        <p>In the supplied dataset each owner works a single category, so individual and category effects <b>cannot be independently determined</b>. Calibra never multiplies correlated profiles together. Confidence describes sample strength only: Low below two records, Medium for two to four, High from five.</p>
      </div>

      {dashboard.data && (
        <section className="card">
          <SectionHead index="01" title="Team members" sub="Stored capacity per sprint." />
          <div className="member-grid">
            {dashboard.data.team.map((m) => (
              <div className="member" key={m.name}><span className="avatar lg">{m.name.slice(0, 1)}</span><b>{m.name}</b><small>{m.role}</small><span className="mono">{days(m.capacity_days)} capacity</span></div>
            ))}
          </div>
        </section>
      )}

      <Resource res={cal} skeleton={6}>
        {(c) => (
          <section className="card">
            <SectionHead index="02" title="Calibration profiles" sub="Median actual ÷ estimate after clamping and small-sample shrinkage, computed by the backend." action={
              <div className="segmented" role="radiogroup" aria-label="Profile grouping">
                {[['profiles', 'Owner × category'], ['by_owner', 'By owner'], ['by_category', 'By category']].map(([k, l]) => (
                  <button key={k} role="radio" aria-checked={view === k} className={view === k ? 'active' : ''} onClick={() => setView(k)}>{l}</button>
                ))}
              </div>
            } />
            <ProfileTable profiles={sortProfiles(c[view] || [])} />
            <Notices items={c.limitations} />
            <SyntheticNote />
          </section>
        )}
      </Resource>
    </div>
  );
}

const sortProfiles = (ps) => [...ps].sort((a, b) => `${a.owner ?? ''}${a.task_type ?? ''}`.localeCompare(`${b.owner ?? ''}${b.task_type ?? ''}`));

function ProfileTable({ profiles }) {
  const { tasksById } = useData();
  const [open, setOpen] = useState(null);
  if (!profiles.length) return <Empty title="No profiles returned">Profiles appear once completed records exist.</Empty>;
  return (
    <ul className="profiles">
      {profiles.map((p) => {
        const key = `${p.owner}|${p.task_type}`;
        const isOpen = open === key;
        return (
          <li key={key} className={isOpen ? 'open' : ''}>
            <button className="profile-row" onClick={() => setOpen(isOpen ? null : key)} aria-expanded={isOpen}>
              <span className="p-name"><b>{p.owner ?? 'All owners'}</b><small>{p.task_type ?? 'All categories'}</small></span>
              <span className="p-factor mono">{factor(p.factor)}</span>
              <span className="p-gauge" aria-hidden="true"><FactorGauge value={p.factor} /></span>
              <span className="mono small">n={num(p.sample_count)}</span>
              <Badge tone={CONF_TONE[p.confidence]}>{p.confidence} sample</Badge>
            </button>
            {isOpen && (
              <div className="profile-detail">
                <p className="muted small">Original vs actual effort of the {num(p.task_ids.length)} supporting records:</p>
                <ul className="mini-records">
                  {p.task_ids.map((id) => {
                    const t = tasksById.get(id);
                    return t ? (
                      <li key={id}><span className="mono">T{id}</span><span className="mono">{num(t.estimate_days)} → {num(t.actual_days)} d</span><span className="muted">{t.slip_reason || 'No reason recorded'}</span></li>
                    ) : <li key={id}><span className="mono">T{id}</span><span className="muted">Record not in loaded dashboard</span></li>;
                  })}
                </ul>
                <SourceChips taskIds={p.task_ids} max={20} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// Places the factor on the backend's clamp range (0.75×–2.5×); 1× marks "as estimated".
function FactorGauge({ value }) {
  const pos = (v) => ((Math.min(2.5, Math.max(0.75, v)) - 0.75) / 1.75) * 100;
  return (
    <span className="gauge">
      <span className="g-one" style={{ left: `${pos(1)}%` }} />
      <span className="g-val" style={{ left: `${pos(value)}%` }} />
    </span>
  );
}

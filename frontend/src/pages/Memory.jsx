import React, { useCallback, useRef, useState } from 'react';
import { BookMarked, CloudUpload, Lightbulb, Search } from 'lucide-react';
import { api } from '../api.js';
import { useMutation } from '../hooks.js';
import { useData } from '../store.jsx';
import { Badge, Empty, ErrorNote, HealthBadge, ModeBadge, Notices, Resource, SectionHead, SourceChips, Spinner, num } from '../ui.jsx';

function useQuery(fn) {
  const [s, setS] = useState({ busy: false, error: null, data: null });
  const seq = useRef(0); const ctrl = useRef(null);
  const run = async (q) => {
    const id = ++seq.current;
    ctrl.current?.abort(); const c = new AbortController(); ctrl.current = c;
    setS({ busy: true, error: null, data: null });
    try { const data = await fn(q, { signal: c.signal }); if (id === seq.current) setS({ busy: false, error: null, data }); }
    catch (error) { if (error.kind !== 'aborted' && id === seq.current) setS({ busy: false, error, data: null }); }
  };
  return { ...s, run };
}

export default function Memory() {
  const { memory, integrations, refreshAll } = useData();
  const [q, setQ] = useState('');
  const recall = useQuery(api.recall);
  const reflect = useQuery(api.reflect);
  const sync = useMutation(useCallback((o) => api.syncMemory(o), []));
  const trimmed = q.trim();
  const tooLong = trimmed.length > 500;

  return (
    <div className="page">
      <header className="page-head">
        <div className="kicker">Memory Explorer</div>
        <h1>Retain. Recall. <em>Reflect.</em></h1>
        <p>What Calibra has stored, and what it can retrieve. The active provider is always labelled.</p>
      </header>

      <section className="card provider-strip">
        <div>
          <span className="kicker">Memory mode</span>
          {memory.data ? <ModeBadge mode={memory.data.mode} /> : <span className="muted small">{memory.loading ? 'Loading…' : 'Unknown'}</span>}
        </div>
        <div>
          <span className="kicker">Hindsight Cloud</span>
          {integrations.data ? <HealthBadge status={integrations.data.hindsight} /> : integrations.error ? <span className="muted small">{integrations.error.kind === 'unavailable' ? 'Status endpoint not available yet' : integrations.error.message}</span> : <span className="muted small">Checking…</span>}
        </div>
        <div className="sync">
          <button className="btn ghost sm" onClick={async () => { const r = await sync.run(); if (r) refreshAll(); }} disabled={sync.busy}>{sync.busy ? <Spinner label="Syncing…" /> : <><CloudUpload size={14} /> Sync history to Hindsight</>}</button>
          <small className="muted">Explicit action. Sends completed records for retention; never runs automatically.</small>
        </div>
        {sync.error && <div className="span-all"><ErrorNote error={sync.error} compact /></div>}
        {sync.result && <div className="span-all"><p className="ok-line mono small">stored {num(sync.result.stored)} · skipped {num(sync.result.skipped)} · failed {num(sync.result.failed)}</p><Notices items={sync.result.notices} /></div>}
        {integrations.data?.notices?.length > 0 && <div className="span-all"><Notices items={integrations.data.notices} /></div>}
      </section>

      <Resource res={memory} skeleton={4}>
        {(m) => (
          <section className="layers">
            <Layer n={m.layers.task_memory} label="Task memory" desc="Completed task records in the local database" />
            <Layer n={m.layers.person_patterns} label="Person patterns" desc="Owner × category profiles" />
            <Layer n={m.layers.team_lessons} label="Team lessons" desc="Stored retrospective lessons" />
            <p className="layers-note muted small span-all">Local counts. They are not confirmations of what Hindsight Cloud holds.</p>
          </section>
        )}
      </Resource>

      <section className="card">
        <SectionHead index="01" title="Search memory" sub="Recall retrieves relevant experiences. Reflect produces advice grounded in retrieved sources." />
        <form className="search-form" onSubmit={(e) => { e.preventDefault(); if (!tooLong) recall.run(trimmed || undefined); }}>
          <label className="grow"><span className="sr-only">Query</span>
            <Search size={15} aria-hidden="true" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. vendor dependency delays (leave empty for the default query)" aria-invalid={tooLong} />
          </label>
          <button className="btn primary" disabled={recall.busy || tooLong}>{recall.busy ? <Spinner label="Recalling…" /> : 'Recall'}</button>
          <button type="button" className="btn ghost" disabled={reflect.busy || tooLong} onClick={() => reflect.run(trimmed || undefined)}>{reflect.busy ? <Spinner label="Reflecting…" /> : <><Lightbulb size={14} /> Reflect</>}</button>
        </form>
        {tooLong && <p className="row-errors">Queries are limited to 500 characters.</p>}

        <div className="grid-2 search-results">
          <div>
            <h4 className="mini-head">Recall {recall.data && <ModeBadge mode={recall.data.mode} />}</h4>
            <ErrorNote error={recall.error} onRetry={() => recall.run(trimmed || undefined)} compact />
            {recall.data && (recall.data.results.length ? (
              <ul className="recall-list">
                {recall.data.results.map((r, i) => (
                  <li key={i}><Badge>{r.type}</Badge><p>{r.text}</p><SourceChips taskIds={r.task_ids} lessonIds={r.lesson_ids} max={8} /></li>
                ))}
              </ul>
            ) : <Empty title="No matching memories">The search succeeded and returned nothing.</Empty>)}
            {recall.data && <Notices items={recall.data.notices} />}
            {!recall.data && !recall.error && !recall.busy && <p className="muted small">Run a recall to see results.</p>}
          </div>
          <div>
            <h4 className="mini-head">Reflect {reflect.data && <ModeBadge mode={reflect.data.mode} />}</h4>
            <ErrorNote error={reflect.error} onRetry={() => reflect.run(trimmed || undefined)} compact />
            {reflect.data && (reflect.data.reflection ? (
              <div className="reflection"><p>{reflect.data.reflection}</p><SourceChips taskIds={reflect.data.sources?.task_ids || []} lessonIds={reflect.data.sources?.lesson_ids || []} /></div>
            ) : <Empty title="No grounded reflection">There is not enough supporting evidence to reflect on this query.</Empty>)}
            {reflect.data && <Notices items={reflect.data.notices} />}
            {!reflect.data && !reflect.error && !reflect.busy && <p className="muted small">Run a reflection to see grounded advice.</p>}
          </div>
        </div>
      </section>

      <Resource res={memory} skeleton={3}>
        {(m) => (
          <section className="card">
            <SectionHead index="02" title="Stored team lessons" sub="Source labels and supporting record IDs as stored. Legacy confidence values are not measured accuracy." />
            {m.lessons.length ? (
              <ol className="lesson-list">
                {m.lessons.map((l) => (
                  <li key={l.id}>
                    <p>{l.text}</p>
                    <div className="meta"><span className="mono">L{l.id} · {l.source}</span><SourceChips taskIds={l.task_ids || []} max={8} /></div>
                  </li>
                ))}
              </ol>
            ) : <Empty icon={BookMarked} title="No lessons stored yet">Run a retrospective to derive lessons from completed records.</Empty>}
          </section>
        )}
      </Resource>
    </div>
  );
}

function Layer({ n, label, desc }) {
  return <div className="layer card"><strong>{num(n)}</strong><b>{label}</b><small>{desc}</small></div>;
}

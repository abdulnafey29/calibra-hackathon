import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, GitCompareArrows, LifeBuoy, RotateCcw, Undo2, X } from 'lucide-react';
import { api } from '../api.js';
import { useDraft } from '../store.jsx';
import { Empty, ErrorNote, Notices, SectionHead, Spinner, days } from '../ui.jsx';
import { CapacityBars } from './Planner.jsx';

export default function Rescue() {
  const draft = useDraft();
  const cmp = draft.isCurrent ? draft.comparison : null;
  const [preview, setPreview] = useState({ busy: false, error: null, data: null, key: null });
  const ctrl = useRef(null);
  const constraintKey = JSON.stringify([draft.version, draft.constraints]);

  // Any change to the draft or constraints makes a preview stale.
  useEffect(() => { setPreview((p) => (p.key && p.key !== constraintKey ? { busy: false, error: null, data: null, key: null } : p)); }, [constraintKey]);

  const constraintsBody = draft.rows.map((r, i) => {
    const c = draft.constraints[r.uid] || {};
    return { input_index: i, priority: c.priority ?? null, depends_on: c.depends_on ?? null, protected: c.protected ?? null };
  });

  const runPreview = async () => {
    if (!cmp) return;
    ctrl.current?.abort(); const c = new AbortController(); ctrl.current = c;
    setPreview({ busy: true, error: null, data: null, key: constraintKey });
    try {
      const data = await api.rescue({ snapshot_id: cmp.data.snapshot_id, tasks: cmp.inputs, constraints: constraintsBody }, { signal: c.signal });
      setPreview({ busy: false, error: null, data, key: constraintKey });
    } catch (error) {
      if (error.kind !== 'aborted') setPreview({ busy: false, error, data: null, key: constraintKey });
    }
  };

  const apply = async () => {
    const idx = preview.data.deferrals.map((d) => d.input_index);
    setPreview({ busy: false, error: null, data: null, key: null });
    draft.applyDeferrals(idx);
  };

  // After apply/undo, the draft changed: submit a fresh comparison automatically.
  const lastHist = useRef(draft.history.length);
  useEffect(() => {
    if (draft.history.length !== lastHist.current) { lastHist.current = draft.history.length; draft.runCompare(); }
  }, [draft.history.length]); // eslint-disable-line

  const stale = preview.error?.status === 409;

  return (
    <div className="page">
      <header className="page-head">
        <div className="kicker">Sprint Rescue</div>
        <h1>When the plan does not fit, <em>decide what waits.</em></h1>
        <p>A read-only preview. Applying it changes only your local draft — never committed sprint records.</p>
      </header>

      {!cmp ? (
        <div className="card empty-card">
          <Empty icon={GitCompareArrows} title="Run a comparison first">Rescue works on the Memory ON loads of your current draft's latest comparison.</Empty>
          <div className="center-row">
            <button className="btn primary" onClick={draft.runCompare} disabled={draft.compareState.busy}>{draft.compareState.busy ? <Spinner label="Comparing…" /> : <><GitCompareArrows size={14} /> Compare current draft</>}</button>
            <a className="btn ghost" href="#/app/planner">Edit draft</a>
          </div>
          <ErrorNote error={draft.compareState.error} onRetry={draft.runCompare} compact />
          {draft.history.length > 0 && <div className="center-row"><button className="btn ghost sm" onClick={draft.undo}><Undo2 size={13} /> Undo last applied rescue</button></div>}
        </div>
      ) : (
        <>
          <section className="card">
            <SectionHead index="01" title="Current load · Memory ON" sub={`Snapshot ${cmp.data.snapshot_id.slice(0, 12)}`} />
            <CapacityBars loads={cmp.data.on.capacity_by_owner} />
            {cmp.data.on.capacity_warnings.length === 0 && <p className="ok-line"><CheckCircle2 size={14} /> Nobody is over stored capacity. Rescue will not invent a problem.</p>}
          </section>

          <section className="card">
            <SectionHead index="02" title="Tell Calibra what it cannot know" sub="Unknown stays unknown. With incomplete constraints the backend returns no deferrals and explains what is missing." />
            <div className="constraint-table" role="table" aria-label="Task constraints">
              <div className="c-row head" role="row"><span>#</span><span>Task</span><span>Priority</span><span>Protected by deadline or commitment</span><span>Depends on</span></div>
              {draft.rows.map((r, i) => {
                const c = draft.constraints[r.uid] || {};
                const on = cmp.data.on.tasks.find((t) => t.input_index === i);
                return (
                  <div className="c-row" role="row" key={r.uid}>
                    <span className="mono idx">{i}</span>
                    <span><b>{r.title}</b><small>{r.owner} · {on ? days(on.adjusted_estimate_days) : days(r.estimate_days)}</small></span>
                    <label><span className="sr-only">Priority for row {i}</span>
                      <select value={c.priority ?? ''} onChange={(e) => draft.setConstraint(r.uid, { priority: e.target.value || null })}>
                        <option value="">Unknown</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
                      </select>
                    </label>
                    <label><span className="sr-only">Protected for row {i}</span>
                      <select value={c.protected === null || c.protected === undefined ? '' : String(c.protected)} onChange={(e) => draft.setConstraint(r.uid, { protected: e.target.value === '' ? null : e.target.value === 'true' })}>
                        <option value="">Unknown</option><option value="true">Yes, protected</option><option value="false">No</option>
                      </select>
                    </label>
                    <DependsOn index={i} rows={draft.rows} value={c.depends_on ?? null} onChange={(v) => draft.setConstraint(r.uid, { depends_on: v })} />
                  </div>
                );
              })}
            </div>
            <div className="row-actions end">
              <button className="btn primary" onClick={runPreview} disabled={preview.busy}>{preview.busy ? <Spinner label="Previewing…" /> : <><Eye size={14} /> Preview revised sprint</>}</button>
            </div>
            <ErrorNote error={preview.error} onRetry={stale ? undefined : runPreview} compact>
              {stale && <button className="btn ghost sm" onClick={draft.runCompare}><RotateCcw size={13} /> Run a fresh comparison</button>}
            </ErrorNote>
          </section>

          {preview.data && <RescuePreview data={preview.data} rows={draft.rows} onApply={apply} onKeep={() => setPreview({ busy: false, error: null, data: null, key: null })} />}
          {draft.history.length > 0 && <div className="row-actions"><button className="btn ghost sm" onClick={draft.undo}><Undo2 size={13} /> Undo last applied rescue</button></div>}
        </>
      )}
    </div>
  );
}

function DependsOn({ index, rows, value, onChange }) {
  // "Depends on…" with nothing ticked stays unknown (null); only "Verified none" sends [].
  const [mode, setMode] = useState(value === null ? 'unknown' : value.length === 0 ? 'none' : 'some');
  useEffect(() => {
    if (value === null && mode === 'none') setMode('unknown');
    if (value && value.length > 0 && mode !== 'some') setMode('some');
  }, [value]); // eslint-disable-line
  const choose = (m) => { setMode(m); onChange(m === 'none' ? [] : null); };
  const toggle = (j, checked) => {
    const next = checked ? [...(value || []), j].sort((a, b) => a - b) : (value || []).filter((x) => x !== j);
    onChange(next.length ? next : null);
  };
  return (
    <div className="depends">
      <select aria-label={`Dependency status for row ${index}`} value={mode} onChange={(e) => choose(e.target.value)}>
        <option value="unknown">Unknown</option>
        <option value="none">Verified none</option>
        <option value="some">Depends on…</option>
      </select>
      {mode === 'some' && (
        <div className="dep-checks" role="group" aria-label={`Rows that row ${index} depends on`}>
          {rows.map((r, j) => (j === index ? null : (
            <label key={r.uid} className="dep-check" title={r.title}>
              <input type="checkbox" checked={!!value?.includes(j)} onChange={(e) => toggle(j, e.target.checked)} />
              <span className="mono">{j}</span>
            </label>
          )))}
        </div>
      )}
    </div>
  );
}

function RescuePreview({ data, rows, onApply, onKeep }) {
  return (
    <section className="card rescue-preview" aria-live="polite">
      <SectionHead index="03" title="Preview" sub="Suggested by deterministic rules. Assignments are never changed." />
      {data.deferrals.length ? (
        <ul className="deferrals">
          {data.deferrals.map((d) => (
            <li key={d.input_index}>
              <span className="mono idx">{d.input_index}</span>
              <span><b>Defer: {rows[d.input_index]?.title ?? `row ${d.input_index}`}</b><small>{d.reason}</small></span>
              <span className="mono">frees {days(d.freed_days)}</span>
            </li>
          ))}
        </ul>
      ) : <Empty icon={LifeBuoy} title="No deferrals suggested">See the notices below for what is missing or why nothing needs to move.</Empty>}

      <div className="grid-2">
        <div><h4 className="mini-head">Before</h4><CapacityBars loads={data.before} /></div>
        <div><h4 className="mini-head">After</h4><CapacityBars loads={data.after} compareTo={data.before} /></div>
      </div>
      {data.remaining_overloaded.length > 0 && (
        <p className="warn-inline"><AlertTriangle size={14} /> Still overloaded after suggestions: {data.remaining_overloaded.join(', ')}.</p>
      )}
      <Notices items={data.notices} />
      <div className="row-actions end">
        <button className="btn ghost" onClick={onKeep}><X size={14} /> Keep original</button>
        <button className="btn primary" onClick={onApply} disabled={!data.deferrals.length}><CheckCircle2 size={14} /> Apply to draft</button>
      </div>
    </section>
  );
}

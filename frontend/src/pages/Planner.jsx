import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronRight, CircleDashed, FlagTriangleRight, GitCompareArrows, Info, Plus, RotateCcw, Scale, Trash2 } from 'lucide-react';
import { api, toInput, validateInput } from '../api.js';
import { useMutation } from '../hooks.js';
import { useData, useDraft } from '../store.jsx';
import { Badge, Drawer, Empty, ErrorNote, LessonChip, Notices, SectionHead, Skeleton, Spinner, SyntheticNote, days, factor, num, pct } from '../ui.jsx';

export default function Planner() {
  const [tab, setTab] = useState('plan');
  return (
    <div className="page">
      <header className="page-head">
        <div className="kicker">Sprint Planner</div>
        <h1>Plan the next sprint <em>with the last five in mind.</em></h1>
        <p>Your draft stays local and unsaved until you deliberately add a task to an active sprint.</p>
      </header>
      <div className="tabs" role="tablist" aria-label="Planner sections">
        <button role="tab" aria-selected={tab === 'plan'} className={tab === 'plan' ? 'active' : ''} onClick={() => setTab('plan')}>Draft &amp; comparison</button>
        <button role="tab" aria-selected={tab === 'sprint'} className={tab === 'sprint' ? 'active' : ''} onClick={() => setTab('sprint')}>Active sprint workflow</button>
      </div>
      {tab === 'plan' ? <DraftAndCompare /> : <SprintWorkflow />}
    </div>
  );
}

/* ---------------- Draft editor ---------------- */

export function useOwnerAndTypes() {
  const { dashboard } = useData();
  const owners = dashboard.data?.team || [];
  const types = useMemo(() => [...new Set((dashboard.data?.tasks || []).map((t) => t.task_type))].sort(), [dashboard.data]);
  return { owners, types, ownerNames: owners.map((o) => o.name), loaded: !!dashboard.data, dashboard };
}

function DraftEditor() {
  const { rows, updateRow, addRow, removeRow, resetDraft, history, undo } = useDraft();
  const { owners, types, ownerNames, loaded } = useOwnerAndTypes();
  return (
    <div className="card">
      <SectionHead index="01" title="Draft workload" sub="Editable, unsaved inputs. Editing clears any earlier comparison." action={
        <div className="row-actions">
          {history.length > 0 && <button className="btn ghost sm" onClick={undo}><RotateCcw size={13} /> Undo rescue</button>}
          <button className="btn ghost sm" onClick={resetDraft} title="Restore the starter's draft inputs">Reset draft</button>
        </div>
      } />
      <datalist id="task-types">{types.map((t) => <option key={t} value={t} />)}</datalist>
      <div className="draft-table" role="table" aria-label="Draft tasks">
        <div className="draft-row head" role="row">
          <span role="columnheader">#</span><span role="columnheader">Task</span><span role="columnheader">Owner</span><span role="columnheader">Category</span><span role="columnheader">Estimate (d)</span><span role="columnheader"><span className="sr-only">Remove</span></span>
        </div>
        {rows.map((r, i) => {
          const errs = validateInput(r, loaded ? ownerNames : null);
          return (
            <div className="draft-row" role="row" key={r.uid}>
              <span className="mono idx" role="cell">{i}</span>
              <label role="cell"><span className="sr-only">Title for row {i}</span>
                <input value={r.title} maxLength={160} onChange={(e) => updateRow(r.uid, { title: e.target.value })} aria-invalid={!!errs.title} placeholder="Task title" />
              </label>
              <label role="cell"><span className="sr-only">Owner for row {i}</span>
                <select value={r.owner} onChange={(e) => updateRow(r.uid, { owner: e.target.value })} aria-invalid={!!errs.owner}>
                  <option value="">{loaded ? 'Choose owner' : 'Loading team…'}</option>
                  {r.owner && !ownerNames.includes(r.owner) && <option value={r.owner}>{r.owner}</option>}
                  {owners.map((o) => <option key={o.name} value={o.name}>{o.name} · {o.role}</option>)}
                </select>
              </label>
              <label role="cell"><span className="sr-only">Category for row {i}</span>
                <input list="task-types" value={r.task_type} maxLength={40} onChange={(e) => updateRow(r.uid, { task_type: e.target.value })} aria-invalid={!!errs.task_type} placeholder="Category" />
              </label>
              <label role="cell"><span className="sr-only">Estimate in days for row {i}</span>
                <input type="number" inputMode="decimal" min="0.1" max="90" step="0.1" value={r.estimate_days} onChange={(e) => updateRow(r.uid, { estimate_days: e.target.value === '' ? '' : e.target.value })} aria-invalid={!!errs.estimate_days} />
              </label>
              <span role="cell"><button className="icon-btn" onClick={() => removeRow(r.uid)} aria-label={`Remove row ${i}`} disabled={rows.length <= 1}><Trash2 size={15} /></button></span>
              {Object.keys(errs).length > 0 && <span className="row-errors" role="cell">{Object.values(errs).join(' ')}</span>}
            </div>
          );
        })}
      </div>
      <button className="btn ghost" onClick={() => addRow()}><Plus size={14} /> Add draft row</button>
    </div>
  );
}

/* ---------------- Comparison ---------------- */

function DraftAndCompare() {
  const draft = useDraft();
  const { ownerNames, loaded } = useOwnerAndTypes();
  const invalid = draft.rows.some((r) => Object.keys(validateInput(r, loaded ? ownerNames : null)).length);
  const cmp = draft.isCurrent ? draft.comparison.data : null;
  const unavailable = draft.compareState.error?.kind === 'unavailable';

  return (
    <>
      <DraftEditor />
      <div className="compare-bar">
        <div>
          <b>Memory OFF / ON comparison</b>
          <span>One request computes both modes against the same database snapshot.</span>
        </div>
        <button className="btn primary" onClick={draft.runCompare} disabled={draft.compareState.busy || invalid || !draft.rows.length}>
          {draft.compareState.busy ? <Spinner label="Comparing…" /> : <><GitCompareArrows size={15} /> {cmp ? 'Compare again' : 'Compare memory off / on'}</>}
        </button>
      </div>
      {invalid && <p className="hint"><Info size={13} /> Fix the highlighted draft fields to run a comparison.</p>}
      {draft.compareState.error && <ErrorNote error={draft.compareState.error} onRetry={draft.runCompare}>
        {draft.compareState.error.kind === 'unavailable' && <p className="muted">You can still run a single plan below via <span className="mono">POST /api/plan</span>.</p>}
      </ErrorNote>}
      {draft.compareState.busy && !cmp && <div className="card"><Skeleton lines={6} /></div>}
      {cmp && <ComparisonView cmp={cmp} inputs={draft.comparison.inputs} />}
      {!cmp && !draft.compareState.busy && !draft.compareState.error && (
        <div className="card empty-card"><Empty icon={Scale} title="No comparison yet">Run the comparison to see how stored history changes this draft. Nothing is saved.</Empty></div>
      )}
      <SinglePlan disabled={invalid} highlight={unavailable} />
    </>
  );
}

function ComparisonView({ cmp, inputs }) {
  const [lens, setLens] = useState('both');
  const [openIdx, setOpenIdx] = useState(null);
  const { off, on } = cmp;
  const offBy = new Map(off.tasks.map((t) => [t.input_index, t]));
  const onBy = new Map(on.tasks.map((t) => [t.input_index, t]));
  const indices = inputs.map((_, i) => i);
  const close = useCallback(() => setOpenIdx(null), []);

  return (
    <section className={`card compare lens-${lens}`} aria-live="polite">
      <SectionHead index="02" title="Same draft, two memories" sub={<>Snapshot <span className="mono">{cmp.snapshot_id.slice(0, 12)}</span> · effort in person-days, not calendar time.</>} action={
        <div className="segmented" role="radiogroup" aria-label="Comparison lens">
          {[['off', 'Memory OFF'], ['both', 'Side by side'], ['on', 'Memory ON']].map(([k, l]) => (
            <button key={k} role="radio" aria-checked={lens === k} className={lens === k ? 'active' : ''} onClick={() => setLens(k)}>{l}</button>
          ))}
        </div>
      } />

      <div className="totals">
        <div className="total off"><span className="kicker">Memory OFF · submitted</span><strong>{days(off.adjusted_total_days)}</strong><small>raw total {days(off.raw_total_days)}</small></div>
        <div className="total arrow" aria-hidden="true"><ArrowRight size={22} /></div>
        <div className="total on"><span className="kicker">Memory ON · calibrated</span><strong>{days(on.adjusted_total_days)}</strong><small>source: {on.memory_source}</small></div>
        <div className={`total delta ${cmp.delta_days > 0 ? 'up' : cmp.delta_days < 0 ? 'down' : ''}`}><span className="kicker">Difference</span><strong>{cmp.delta_days > 0 ? '+' : ''}{days(cmp.delta_days)}</strong><small>{pct(cmp.delta_percent, true)} vs the submitted plan</small></div>
      </div>

      <div className="cmp-table" role="table" aria-label="Per-task comparison">
        <div className="cmp-row head" role="row">
          <span role="columnheader">Task</span>
          <span role="columnheader" className="col-off">OFF</span>
          <span role="columnheader" className="col-on">ON</span>
          <span role="columnheader" className="col-on">Factor · n</span>
          <span role="columnheader"><span className="sr-only">Evidence</span></span>
        </div>
        {indices.map((i) => {
          const a = offBy.get(i); const b = onBy.get(i);
          if (!a || !b) return <div key={i} className="cmp-row" role="row"><span role="cell" className="muted">Row {i} missing from response</span></div>;
          const changed = b.adjusted_estimate_days !== a.adjusted_estimate_days;
          return (
            <div className={`cmp-row ${changed ? 'changed' : ''}`} role="row" key={i}>
              <span role="cell" className="task-cell"><span className="mono idx">{i}</span><span><b>{b.title}</b><small>{b.owner} · {b.task_type}</small>{b.warnings.length > 0 && <small className="warn-line"><AlertTriangle size={12} /> {b.warnings.length} historical risk{b.warnings.length > 1 ? 's' : ''}</small>}</span></span>
              <span role="cell" className="col-off mono num">{days(a.adjusted_estimate_days)}</span>
              <span role="cell" className={`col-on mono num ${changed ? 'em' : ''}`}>{days(b.adjusted_estimate_days)}</span>
              <span role="cell" className="col-on mono small">{factor(b.calibration_factor)} · n={num(b.sample_count)}</span>
              <span role="cell"><button className="link-btn why" onClick={() => setOpenIdx(i)}>Why this estimate? <ChevronRight size={13} /></button></span>
            </div>
          );
        })}
      </div>

      <div className="grid-2">
        <div>
          <h4 className="mini-head">Capacity · Memory ON</h4>
          <CapacityBars loads={on.capacity_by_owner} />
          {on.capacity_warnings.length ? <ul className="warn-list">{on.capacity_warnings.map((w, i) => <li key={i}><AlertTriangle size={13} />{w}</li>)}</ul>
            : <p className="ok-line"><CheckCircle2 size={14} /> No owner exceeds stored capacity with this draft.</p>}
          {off.capacity_warnings.length > 0 && <p className="muted small">With memory OFF: {off.capacity_warnings.length} capacity warning{off.capacity_warnings.length > 1 ? 's' : ''}.</p>}
        </div>
        <div>
          <h4 className="mini-head">Explanation <Badge tone={on.explanation_source === 'groq' ? 'good' : 'neutral'}>{on.explanation_source === 'groq' ? 'Groq · verified fields' : 'Local text'}</Badge></h4>
          <p className="explain">{on.explanation}</p>
          <Notices items={[...on.notices, ...off.notices.filter((n) => !on.notices.includes(n))]} />
        </div>
      </div>
      <SyntheticNote>Calibration uses the supplied synthetic history. Owner and category are paired one-to-one in this dataset, so their effects cannot be separated.</SyntheticNote>
      <EvidenceDrawer open={openIdx !== null} onClose={close} row={openIdx !== null ? onBy.get(openIdx) : null} offRow={openIdx !== null ? offBy.get(openIdx) : null} />
    </section>
  );
}

export function CapacityBars({ loads, compareTo }) {
  if (!loads?.length) return <p className="muted small">No owner loads returned.</p>;
  const before = compareTo ? new Map(compareTo.map((l) => [l.owner, l])) : null;
  return (
    <ul className="cap-list">
      {loads.map((l) => {
        const scale = Math.max(l.planned_days, l.capacity_days, before?.get(l.owner)?.planned_days || 0) || 1; // visual scale only
        const prev = before?.get(l.owner);
        return (
          <li key={l.owner} className={l.over_capacity ? 'over' : ''}>
            <div className="cap-top"><b>{l.owner}</b><span className="mono">{prev ? <><s>{num(prev.planned_days)}</s> → </> : null}{num(l.planned_days)} / {num(l.capacity_days)} d</span></div>
            <div className="cap-track" aria-hidden="true">
              {prev && <span className="cap-prev" style={{ width: `${(prev.planned_days / scale) * 100}%` }} />}
              <span className="cap-fill" style={{ width: `${(l.planned_days / scale) * 100}%` }} />
              <span className="cap-limit" style={{ left: `${(l.capacity_days / scale) * 100}%` }} />
            </div>
            {l.over_capacity && <small className="over-label">Over stored capacity</small>}
          </li>
        );
      })}
    </ul>
  );
}

/* ---------------- Evidence drawer ---------------- */

export function EvidenceDrawer({ open, onClose, row, offRow }) {
  const { sprintsById, memory } = useData();
  return (
    <Drawer open={open} onClose={onClose} title={row ? row.title : 'Evidence'} kicker={row ? `Row ${row.input_index} · ${row.owner} · ${row.task_type}` : ''} wide>
      {row && (
        <div className="evidence">
          <div className="ev-figures">
            <div><span className="kicker">Original</span><strong>{days(offRow ? offRow.raw_estimate_days : row.raw_estimate_days)}</strong></div>
            <div><span className="kicker">Adjusted</span><strong className="accent">{days(row.adjusted_estimate_days)}</strong></div>
            <div><span className="kicker">Factor</span><strong>{factor(row.calibration_factor)}</strong></div>
            <div><span className="kicker">Samples</span><strong>{num(row.sample_count)}</strong></div>
          </div>
          <p className="ev-statement">{row.evidence}</p>

          <h4 className="mini-head">How this was calculated</h4>
          <ol className="method">
            <li>Only completed records with the same owner and category, with positive estimate and actual, are used.</li>
            <li>Fewer than two matches keeps the estimate unchanged.</li>
            <li>Otherwise the median actual ÷ estimate ratio is clamped to 0.75–2.5× and shrunk toward 1× with weight min(n ÷ 3, 1).</li>
            <li>The factor is applied in Python and the result is rounded to one decimal. The interface displays it unchanged.</li>
          </ol>

          <h4 className="mini-head">Supporting records <span className="muted small">({row.history.length})</span></h4>
          {row.history.length ? (
            <div className="hist-table" role="table" aria-label="Supporting historical tasks">
              <div className="hist-row head" role="row"><span>ID</span><span>Task</span><span>Sprint</span><span>Est → actual</span><span>Delay reason</span></div>
              {row.history.map((t) => (
                <div className="hist-row" role="row" key={t.id}>
                  <span className="mono">T{t.id}</span>
                  <span>{t.title}</span>
                  <span>{sprintsById.get(t.sprint_id)?.name || `Sprint ${t.sprint_id}`}</span>
                  <span className="mono">{num(t.estimate_days)} → {num(t.actual_days)}</span>
                  <span>{t.slip_reason || <span className="muted">Not recorded</span>}</span>
                </div>
              ))}
            </div>
          ) : <Empty title="No supporting records">Memory OFF, or no completed matching history. The estimate is kept as submitted.</Empty>}

          {row.warnings.length > 0 && <>
            <h4 className="mini-head">Historical risks</h4>
            <ul className="warn-list">{row.warnings.map((w, i) => <li key={i}><FlagTriangleRight size={13} />{w}</li>)}</ul>
          </>}

          <h4 className="mini-head">Relevant lessons</h4>
          {row.lesson_ids.length ? (
            <ul className="lesson-refs">
              {row.lesson_ids.map((id) => {
                const l = memory.data?.lessons?.find((x) => x.id === id);
                return <li key={id}><LessonChip id={id} /> {l ? l.text : <span className="muted">Lesson {id} — not present in the loaded memory list.</span>}</li>;
              })}
            </ul>
          ) : <p className="muted small">No lessons are linked to this row.</p>}

          <h4 className="mini-head">Limitations</h4>
          <ul className="limits">
            {row.sample_count < 2 && <li>Fewer than two matching records: insufficient evidence for calibration.</li>}
            <li>Profiles are descriptive groupings. In the supplied dataset each owner works one category, so person and category effects cannot be separated.</li>
            <li>Sample strength describes how many records exist, not measured accuracy.</li>
            <li>Records are synthetic demonstration data.</li>
          </ul>
        </div>
      )}
    </Drawer>
  );
}

/* ---------------- Single plan (POST /api/plan) ---------------- */

function SinglePlan({ disabled, highlight }) {
  const { rows, version } = useDraft();
  const [mem, setMem] = useState(true);
  const [state, setState] = useState({ busy: false, error: null, data: null, version: -1, mem: null });
  const [openIdx, setOpenIdx] = useState(null);
  const verRef = useRef(version);
  verRef.current = version;
  useEffect(() => { setState((s) => ({ ...s, data: null, error: null })); }, [version]);

  const run = async (memoryEnabled) => {
    const v = version;
    setState({ busy: true, error: null, data: null, version: v, mem: memoryEnabled });
    try {
      const data = await api.plan(rows.map(toInput), memoryEnabled);
      if (v === verRef.current) setState({ busy: false, error: null, data, version: v, mem: memoryEnabled });
    } catch (error) {
      if (v === verRef.current) setState({ busy: false, error, data: null, version: v, mem: memoryEnabled });
    }
  };
  const data = state.version === version && state.mem === mem ? state.data : null;
  const byIdx = new Map((data?.tasks || []).map((t, i) => [t.input_index ?? i, t]));

  return (
    <details className="card single" open={highlight}>
      <summary><span><b>Single plan</b> <span className="muted small">· POST /api/plan with one memory setting</span></span><ChevronRight size={16} /></summary>
      <div className="single-body">
        <div className="memory-toggle">
          <span>Memory</span>
          <button className={`switch ${mem ? 'on' : ''}`} role="switch" aria-checked={mem} onClick={() => setMem(!mem)}><i /></button>
          <b>{mem ? 'ON — calibrate from history' : 'OFF — submitted estimates only'}</b>
          <button className="btn ghost sm" disabled={disabled || state.busy} onClick={() => run(mem)}>{state.busy ? <Spinner label="Planning…" /> : 'Run plan'}</button>
        </div>
        <ErrorNote error={state.error} onRetry={() => run(mem)} compact />
        {data && (
          <div className="single-result">
            <div className="totals small">
              <div className="total"><span className="kicker">Raw</span><strong>{days(data.raw_total_days)}</strong></div>
              <div className="total"><span className="kicker">Adjusted</span><strong>{days(data.adjusted_total_days)}</strong></div>
              <div className="total"><span className="kicker">Overage</span><strong>{pct(data.overage_percent, true)}</strong></div>
            </div>
            <ul className="single-rows">
              {data.tasks.map((t, i) => (
                <li key={i}><span><b>{t.title}</b><small>{t.evidence}</small></span><span className="mono">{days(t.adjusted_estimate_days)}</span>
                  {Array.isArray(t.history) && <button className="link-btn why" onClick={() => setOpenIdx(t.input_index ?? i)}>Why?</button>}</li>
              ))}
            </ul>
            {data.capacity_by_owner && <CapacityBars loads={data.capacity_by_owner} />}
            {data.capacity_warnings?.map((w, i) => <p key={i} className="warn-inline"><AlertTriangle size={13} />{w}</p>)}
            <p className="explain">{data.explanation}</p>
            <Notices items={data.notices} />
          </div>
        )}
      </div>
      <EvidenceDrawer open={openIdx !== null} onClose={() => setOpenIdx(null)} row={openIdx !== null ? byIdx.get(openIdx) : null} />
    </details>
  );
}

/* ---------------- Persistent workflow ---------------- */

function fieldErr(error, field) {
  if (!error?.fieldErrors?.length) return null;
  const e = error.fieldErrors.find((f) => (f.loc || []).includes(field));
  return e ? e.msg : null;
}

function SprintWorkflow() {
  const { dashboard, refreshAll } = useData();
  const d = dashboard.data;
  const active = (d?.sprints || []).filter((s) => s.status === 'active');
  const [selected, setSelected] = useState(null);
  const sel = active.find((s) => s.id === selected) || active[0] || null;
  const [completed, setCompleted] = useState(null);

  const createSprint = useMutation(useCallback((name, o) => api.createSprint({ name }, o), []));
  const [name, setName] = useState('');
  const onCreate = async (e) => {
    e.preventDefault();
    const r = await createSprint.run(name.trim());
    if (r) { setName(''); setSelected(r.id); setCompleted(null); refreshAll(); }
  };

  if (dashboard.loading && !d) return <div className="card"><Skeleton lines={5} /></div>;
  if (dashboard.error && !d) return <ErrorNote error={dashboard.error} onRetry={dashboard.reload} />;

  return (
    <div className="workflow">
      <div className="card">
        <SectionHead index="A" title="Create a writable sprint" sub="The five supplied sprints are completed history and stay locked. New tasks go into a new active sprint." />
        <form className="inline-form" onSubmit={onCreate}>
          <label><span>Sprint name</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required placeholder="Name, 1–40 characters" aria-invalid={!!createSprint.error} /></label>
          <button className="btn primary" disabled={createSprint.busy || !name.trim()}>{createSprint.busy ? <Spinner label="Creating…" /> : <><Plus size={14} /> Create sprint</>}</button>
        </form>
        <ErrorNote error={createSprint.error} compact />
        {createSprint.result && <p className="ok-line"><CheckCircle2 size={14} /> Created {createSprint.result.name} ({createSprint.result.status}).</p>}
      </div>

      {completed && (
        <div className="card done-card" role="status">
          <p className="ok-line"><CheckCircle2 size={14} /> {completed.name} is now {completed.status} and locked as history.</p>
          <div className="row-actions"><a className="btn ghost sm" href="#/app/retro">Generate retrospective</a><a className="btn ghost sm" href="#/app/replay">Replay it</a></div>
        </div>
      )}
      {active.length === 0 ? (
        <div className="card"><Empty icon={CircleDashed} title="No active sprint">Create a sprint above to add tasks, record outcomes and complete it.</Empty></div>
      ) : (
        <>
          {active.length > 1 && (
            <div className="segmented wrap" role="radiogroup" aria-label="Active sprint">
              {active.map((s) => <button key={s.id} role="radio" aria-checked={sel?.id === s.id} className={sel?.id === s.id ? 'active' : ''} onClick={() => setSelected(s.id)}>{s.name}</button>)}
            </div>
          )}
          {sel && <ActiveSprint sprint={sel} tasks={d.tasks.filter((t) => t.sprint_id === sel.id)} onCompleted={setCompleted} />}
        </>
      )}
    </div>
  );
}

function ActiveSprint({ sprint, tasks, onCompleted }) {
  const { refreshAll } = useData();
  const { rows } = useDraft();
  const { owners, types, ownerNames } = useOwnerAndTypes();
  const blank = { title: '', owner: '', task_type: '', estimate_days: '' };
  const [form, setForm] = useState(blank);
  const create = useMutation(useCallback((body, o) => api.createTask(body, o), []));
  const complete = useMutation(useCallback((id, o) => api.completeSprint(id, o), []));
  const errs = validateInput(form, ownerNames);
  const touched = form.title || form.owner || form.task_type || form.estimate_days;

  const submit = async (e) => {
    e.preventDefault();
    if (Object.keys(errs).length) return;
    const r = await create.run({ ...toInput(form), sprint_id: sprint.id });
    if (r) { setForm(blank); refreshAll(); }
  };
  const planned = tasks.filter((t) => t.status === 'planned');

  return (
    <>
      <div className="card">
        <SectionHead index="B" title={`Add a task to ${sprint.name}`} sub="This writes a planned task to the database." />
        <form className="task-form" onSubmit={submit}>
          {rows.length > 0 && (
            <label className="span-all"><span>Prefill from draft row (optional)</span>
              <select value="" onChange={(e) => { const r = rows[Number(e.target.value)]; if (r) setForm({ title: r.title, owner: r.owner, task_type: r.task_type, estimate_days: r.estimate_days }); }}>
                <option value="">Choose a draft row…</option>
                {rows.map((r, i) => <option key={r.uid} value={i}>{i} · {r.title || '(untitled)'}</option>)}
              </select>
            </label>
          )}
          <label><span>Title</span><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={160} aria-invalid={!!(touched && errs.title)} /></label>
          <label><span>Owner</span><select value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} aria-invalid={!!(touched && errs.owner)}><option value="">Choose owner</option>{owners.map((o) => <option key={o.name} value={o.name}>{o.name}</option>)}</select></label>
          <label><span>Category</span><input list="wf-types" value={form.task_type} onChange={(e) => setForm({ ...form, task_type: e.target.value })} maxLength={40} aria-invalid={!!(touched && errs.task_type)} /><datalist id="wf-types">{types.map((t) => <option key={t} value={t} />)}</datalist></label>
          <label><span>Estimate (days)</span><input type="number" min="0.1" max="90" step="0.1" value={form.estimate_days} onChange={(e) => setForm({ ...form, estimate_days: e.target.value })} aria-invalid={!!(touched && errs.estimate_days)} /></label>
          {touched && Object.keys(errs).length > 0 && <p className="row-errors span-all">{Object.values(errs).join(' ')}</p>}
          <button className="btn primary" disabled={create.busy || Object.keys(errs).length > 0}>{create.busy ? <Spinner label="Saving…" /> : <><Plus size={14} /> Add task</>}</button>
        </form>
        <ErrorNote error={create.error} compact />
      </div>

      <div className="card">
        <SectionHead index="C" title="Record outcomes" sub="Closing a task stores its actual effort locally first, then attempts memory retention." action={
          <button className="btn ghost sm" onClick={() => complete.run(sprint.id).then((r) => { if (r) { onCompleted(r); refreshAll(); } })} disabled={complete.busy || !tasks.length || planned.length > 0} title={planned.length ? 'Close every task first' : !tasks.length ? 'Add a task first' : 'Lock this sprint as completed history'}>
            {complete.busy ? <Spinner label="Completing…" /> : <><CheckCircle2 size={14} /> Complete sprint</>}
          </button>
        } />
        <ErrorNote error={complete.error} compact />
        {!tasks.length ? <Empty title="No tasks in this sprint yet" /> : (
          <ul className="wf-tasks">
            {tasks.map((t) => <WorkflowTask key={t.id} task={t} />)}
          </ul>
        )}
      </div>
    </>
  );
}

function WorkflowTask({ task }) {
  const { refreshAll } = useData();
  const [open, setOpen] = useState(false);
  const [actual, setActual] = useState('');
  const [reason, setReason] = useState('');
  const close = useMutation(useCallback((id, body, o) => api.closeTask(id, body, o), []));
  const a = Number(actual);
  const validActual = actual !== '' && Number.isFinite(a) && a > 0 && a <= 365;
  const needsReason = validActual && a > task.estimate_days;
  const ok = validActual && (!needsReason || reason.trim());
  const submit = async (e) => {
    e.preventDefault();
    if (!ok) return;
    const body = { actual_days: a };
    if (reason.trim()) body.slip_reason = reason.trim();
    const r = await close.run(task.id, body);
    if (r) refreshAll();
  };
  return (
    <li className={`wf-task ${task.status}`}>
      <div className="wf-head">
        <span><b>{task.title}</b><small>{task.owner} · {task.task_type} · estimate {days(task.estimate_days)}</small></span>
        {task.status === 'completed'
          ? <Badge tone="good">Completed · {days(task.actual_days)}</Badge>
          : <button className="btn ghost sm" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Cancel' : 'Record outcome'}</button>}
      </div>
      {task.status === 'completed' && task.slip_reason && <p className="muted small">Reason: {task.slip_reason}</p>}
      {close.result?.memory && (
        <p className={`receipt ${close.result.memory.stored ? 'ok' : 'warn'}`}>
          {close.result.memory.stored ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
          {close.result.memory.stored
            ? `Outcome saved and retained (${close.result.memory.mode === 'hindsight' ? 'Hindsight Cloud' : 'local memory'}).`
            : 'Outcome saved to the local database. Not retained in Hindsight.'}
          {close.result.memory.warning ? ` ${close.result.memory.warning}` : ''}
        </p>
      )}
      {open && task.status === 'planned' && (
        <form className="close-form" onSubmit={submit}>
          <label><span>Actual effort (days)</span><input type="number" min="0.1" max="365" step="0.1" value={actual} onChange={(e) => setActual(e.target.value)} required aria-invalid={actual !== '' && !validActual} /></label>
          <label className="grow"><span>Delay reason {needsReason ? <em className="req">required — actual exceeds estimate</em> : <em>optional</em>}</span><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} aria-invalid={needsReason && !reason.trim()} /></label>
          <button className="btn primary" disabled={!ok || close.busy}>{close.busy ? <Spinner label="Saving…" /> : 'Close task'}</button>
          {fieldErr(close.error, 'slip_reason') && <p className="row-errors">{fieldErr(close.error, 'slip_reason')}</p>}
        </form>
      )}
      <ErrorNote error={close.error} compact />
    </li>
  );
}

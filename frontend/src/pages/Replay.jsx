import React, { useEffect, useRef, useState } from 'react';
import { History, Play, SkipForward } from 'lucide-react';
import { api } from '../api.js';
import { usePrefersReducedMotion } from '../hooks.js';
import { useData } from '../store.jsx';
import { Badge, Empty, ErrorNote, Notices, SectionHead, Skeleton, SourceChips, Spinner, SyntheticNote, days, num, pct } from '../ui.jsx';

const STAGES = ['Original estimate', 'Historical evidence', 'Calibrated prediction', 'Actual outcome', 'Result'];

export function useReplay() {
  const [state, setState] = useState({ busy: false, error: null, data: null, sprintId: null });
  const ctrl = useRef(null);
  const run = async (sprintId) => {
    ctrl.current?.abort();
    const c = new AbortController(); ctrl.current = c;
    setState({ busy: true, error: null, data: null, sprintId });
    try {
      const data = await api.replay(sprintId, { signal: c.signal });
      setState({ busy: false, error: null, data, sprintId });
    } catch (error) {
      if (error.kind !== 'aborted') setState({ busy: false, error, data: null, sprintId });
    }
  };
  useEffect(() => () => ctrl.current?.abort(), []);
  return { ...state, run };
}

export default function Replay() {
  const { dashboard, sprintsById } = useData();
  const completed = (dashboard.data?.sprints || []).filter((s) => s.status === 'completed');
  const [sprintId, setSprintId] = useState('');
  const replay = useReplay();
  const [stage, setStage] = useState(0);
  const reduced = usePrefersReducedMotion();

  useEffect(() => { if (!sprintId && completed.length) setSprintId(String(completed[completed.length - 1].id)); }, [completed.length]); // eslint-disable-line
  useEffect(() => {
    if (!replay.data) return undefined;
    if (reduced || replay.data.status !== 'ready') { setStage(STAGES.length - 1); return undefined; }
    setStage(0);
    const timers = STAGES.map((_, i) => setTimeout(() => setStage(i), 900 * i));
    return () => timers.forEach(clearTimeout);
  }, [replay.data, reduced]);

  return (
    <div className="page">
      <header className="page-head">
        <div className="kicker">Sprint Replay · synthetic evaluation</div>
        <h1>Would memory have <em>helped last time?</em></h1>
        <p>Replay predicts a completed sprint using only strictly earlier sprints, then reveals what actually happened — including predictions that got worse.</p>
      </header>

      <div className="card replay-controls">
        {dashboard.loading && !dashboard.data ? <Skeleton lines={1} /> : dashboard.error && !dashboard.data ? <ErrorNote error={dashboard.error} onRetry={dashboard.reload} compact /> : (
          completed.length ? (
            <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (sprintId) replay.run(Number(sprintId)); }}>
              <label><span>Completed sprint</span>
                <select value={sprintId} onChange={(e) => setSprintId(e.target.value)}>
                  {completed.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <button className="btn primary" disabled={replay.busy || !sprintId}>{replay.busy ? <Spinner label="Replaying…" /> : <><Play size={14} /> Replay sprint</>}</button>
              {replay.data?.status === 'ready' && stage < STAGES.length - 1 && <button type="button" className="btn ghost sm" onClick={() => setStage(STAGES.length - 1)}><SkipForward size={13} /> Skip reveal</button>}
            </form>
          ) : <Empty icon={History} title="No completed sprints on record" />
        )}
      </div>

      <ErrorNote error={replay.error} onRetry={() => replay.run(replay.sprintId)} />
      {replay.busy && <div className="card"><Skeleton lines={6} /></div>}
      {replay.data && <ReplayResult data={replay.data} stage={stage} sprintName={sprintsById.get(replay.data.sprint_id)?.name} />}
      {!replay.data && !replay.busy && !replay.error && completed.length > 0 && (
        <div className="card empty-card"><Empty icon={Play} title="Choose a sprint and press Replay">Results are computed by the backend each time; nothing here is precomputed.</Empty></div>
      )}
      <MethodNote />
    </div>
  );
}

export function ReplayResult({ data, stage, sprintName, compact = false }) {
  const { sprintsById } = useData();
  if (data.status === 'insufficient_history') {
    return (
      <div className="card">
        <Empty icon={History} title={`${sprintName || `Sprint ${data.sprint_id}`}: insufficient history`}>There is no strictly earlier completed history (or no eligible outcomes) to evaluate this sprint honestly.</Empty>
        <Notices items={data.limitations} />
      </div>
    );
  }
  const rows = data.rows;
  // Visual scale for the bars only.
  const scale = Math.max(1, ...rows.flatMap((r) => [r.original_days, r.predicted_days, r.actual_days]));
  const m = data.metrics;
  return (
    <section className={`card replay stage-${stage}`} aria-live="polite">
      <SectionHead index={sprintName || `Sprint ${data.sprint_id}`} title="Replay" sub={<>Trained on {data.training_sprint_ids.length ? data.training_sprint_ids.map((id) => sprintsById.get(id)?.name || `Sprint ${id}`).join(', ') : 'no earlier sprints'}.</>} />
      {!compact && (
        <ol className="stage-track" aria-label="Reveal stages">
          {STAGES.map((s, i) => <li key={s} className={i <= stage ? 'done' : ''}><span className="mono">{String(i + 1).padStart(2, '0')}</span>{s}</li>)}
        </ol>
      )}
      <div className="legend">
        <span><i className="sw orig" /> Original estimate</span>
        <span className="s2"><i className="sw pred" /> Calibrated prediction</span>
        <span className="s3"><i className="sw act" /> Actual</span>
      </div>
      <ul className="replay-rows">
        {rows.map((r) => {
          const tone = r.calibrated_error_days < r.original_error_days ? 'closer' : r.calibrated_error_days > r.original_error_days ? 'further' : 'same';
          return (
            <li key={r.task_id} className={`tone-${tone}`}>
              <div className="rr-label"><span className="mono">T{r.task_id}</span></div>
              <div className="rr-bars" aria-label={`Task ${r.task_id}: original ${r.original_days}, predicted ${r.predicted_days}, actual ${r.actual_days} days`}>
                <span className="bar orig" style={{ width: `${(r.original_days / scale) * 100}%` }}><em>{num(r.original_days)}</em></span>
                <span className="bar pred" style={{ width: `${(r.predicted_days / scale) * 100}%` }}><em>{num(r.predicted_days)}</em></span>
                <span className="bar act" style={{ width: `${(r.actual_days / scale) * 100}%` }}><em>{num(r.actual_days)}</em></span>
              </div>
              <div className="rr-err mono small">
                <span>err {num(r.original_error_days)} → {num(r.calibrated_error_days)}</span>
                <Badge tone={tone === 'closer' ? 'good' : tone === 'further' ? 'bad' : 'neutral'}>{tone === 'closer' ? 'closer' : tone === 'further' ? 'worse' : 'unchanged'}</Badge>
              </div>
              {!compact && <div className="rr-src"><SourceChips taskIds={r.evidence_task_ids} max={5} /></div>}
            </li>
          );
        })}
      </ul>
      {m && (
        <div className="replay-metrics">
          <div><span className="kicker">Original MAE</span><strong>{days(m.original_mae_days)}</strong></div>
          <div><span className="kicker">Calibrated MAE</span><strong>{days(m.calibrated_mae_days)}</strong></div>
          <div className={m.error_reduction_percent > 0 ? 'good' : m.error_reduction_percent < 0 ? 'bad' : ''}><span className="kicker">Error reduction</span><strong>{m.error_reduction_percent === null ? 'n/a' : pct(m.error_reduction_percent, true)}</strong></div>
          <div><span className="kicker">Tasks</span><strong className="split">{num(m.improved)} better · {num(m.unchanged)} same · {num(m.worse)} worse</strong><small>{num(m.evaluated)} evaluated</small></div>
        </div>
      )}
      <Notices items={data.limitations} />
      <SyntheticNote>Synthetic evaluation on the supplied demonstration dataset. It is not evidence of real-world accuracy.</SyntheticNote>
    </section>
  );
}

function MethodNote() {
  return (
    <details className="card method-card">
      <summary><b>Evaluation methodology</b></summary>
      <ul className="limits">
        <li>The backend rebuilds a snapshot from strictly earlier completed sprints. Later work, the evaluated sprint and current cloud memory are excluded.</li>
        <li>Predictions use the same estimator as the planner and are made from original inputs before actuals are joined.</li>
        <li>Absolute error is |prediction − actual|. MAE is the mean over all evaluated tasks, including unchanged ones.</li>
        <li>Error reduction = 100 × (original MAE − calibrated MAE) ÷ original MAE. Negative results are shown as they are.</li>
      </ul>
    </details>
  );
}

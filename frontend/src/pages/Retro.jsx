import React, { useCallback, useEffect, useState } from 'react';
import { BookMarked, CheckCircle2, Sparkles } from 'lucide-react';
import { api } from '../api.js';
import { useMutation } from '../hooks.js';
import { useData } from '../store.jsx';
import { Empty, ErrorNote, ModeBadge, SectionHead, Skeleton, SourceChips, Spinner, num } from '../ui.jsx';

export default function Retro() {
  const { dashboard, memory, integrations, refreshAll } = useData();
  const completed = (dashboard.data?.sprints || []).filter((s) => s.status === 'completed');
  const [sprintId, setSprintId] = useState('');
  useEffect(() => { if (!sprintId && completed.length) setSprintId(String(completed[completed.length - 1].id)); }, [completed.length]); // eslint-disable-line
  const gen = useMutation(useCallback((id, o) => api.retrospective({ sprint_id: id }, o), []));

  const submit = async (e) => {
    e.preventDefault();
    const r = await gen.run(Number(sprintId));
    if (r) refreshAll();
  };
  const sprintTasks = (dashboard.data?.tasks || []).filter((t) => String(t.sprint_id) === sprintId && t.status === 'completed');

  return (
    <div className="page">
      <header className="page-head">
        <div className="kicker">Retrospective</div>
        <h1>Turn a finished sprint <em>into a lasting lesson.</em></h1>
        <p>Lessons are derived from completed records only, deduplicated by source and meaning, then retained in memory.</p>
      </header>

      <section className="card">
        <SectionHead index="01" title="Generate from a completed sprint" />
        {dashboard.loading && !dashboard.data ? <Skeleton lines={2} /> : dashboard.error && !dashboard.data ? <ErrorNote error={dashboard.error} onRetry={dashboard.reload} compact /> : completed.length ? (
          <form className="inline-form" onSubmit={submit}>
            <label><span>Completed sprint</span>
              <select value={sprintId} onChange={(e) => { setSprintId(e.target.value); gen.reset(); }}>
                {completed.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <button className="btn primary" disabled={gen.busy || !sprintId}>{gen.busy ? <Spinner label="Generating…" /> : <><Sparkles size={14} /> Generate retrospective</>}</button>
          </form>
        ) : <Empty title="No completed sprints" />}
        <ErrorNote error={gen.error} compact />
        {gen.result && (
          <div className="retro-result">
            <p className="ok-line"><CheckCircle2 size={14} /> {gen.result.new_lessons.length ? `${num(gen.result.new_lessons.length)} new lesson${gen.result.new_lessons.length > 1 ? 's' : ''}` : 'No new lessons — existing lessons already cover these records'} · {num(gen.result.lesson_count)} stored in total.</p>
            {gen.result.new_lessons.length > 0 && <ol className="lesson-list new">{gen.result.new_lessons.map((l, i) => <li key={i}><p>{l}</p></li>)}</ol>}
            <p className="muted small">Retention mode: {integrations.data ? <ModeBadge mode={integrations.data.mode} /> : 'unknown'} — local storage is the source of truth.</p>
          </div>
        )}

        {sprintTasks.length > 0 && (
          <details className="records">
            <summary>Completed records in this sprint ({num(sprintTasks.length)})</summary>
            <ul className="mini-records">
              {sprintTasks.map((t) => <li key={t.id}><span className="mono">T{t.id}</span><span>{t.title}</span><span className="mono">{num(t.estimate_days)} → {num(t.actual_days)} d</span><span className="muted">{t.slip_reason || 'No reason recorded'}</span></li>)}
            </ul>
          </details>
        )}
      </section>

      <section className="card">
        <SectionHead index="02" title="Existing lessons" sub="With supporting record IDs where a verified mapping exists." />
        {memory.loading && !memory.data ? <Skeleton lines={4} /> : memory.error && !memory.data ? <ErrorNote error={memory.error} onRetry={memory.reload} compact /> : memory.data?.lessons?.length ? (
          <ol className="lesson-list">
            {memory.data.lessons.map((l) => (
              <li key={l.id}><p>{l.text}</p><div className="meta"><span className="mono">L{l.id} · {l.source}</span><SourceChips taskIds={l.task_ids || []} max={8} /></div></li>
            ))}
          </ol>
        ) : <Empty icon={BookMarked} title="No lessons stored yet" />}
      </section>
    </div>
  );
}

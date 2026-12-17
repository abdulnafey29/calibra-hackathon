import React from 'react';
import { ArrowUpRight, BookMarked, Users } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useData } from '../store.jsx';
import { Empty, ErrorNote, ModeBadge, Resource, SectionHead, Skeleton, SourceChips, SyntheticNote, days, num, pct } from '../ui.jsx';

export function SprintChart({ dashboard, height = 260 }) {
  const names = new Map(dashboard.sprints.map((s) => [s.id, s.name]));
  // Values come straight from sprint_totals; only labels are joined in.
  const data = dashboard.sprint_totals.map((r) => ({ name: names.get(r.sprint_id) || `Sprint ${r.sprint_id}`, Estimated: r.estimated_days, Actual: r.actual_days, completed: r.completed_tasks }));
  if (!data.length) return <Empty title="No completed sprint totals yet" />;
  return (
    <div className="chart-box" style={{ height }} role="img" aria-label="Estimated versus actual person-days per sprint">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} barGap={3} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--rule)" />
          <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--ink-3)' }} />
          <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--ink-3)' }} />
          <Tooltip cursor={{ fill: 'rgba(33,78,59,.06)' }} contentStyle={{ background: '#191D1A', border: 0, borderRadius: 4, color: '#F5F3EC', fontSize: 12 }} formatter={(v, n) => [`${num(v)} person-days`, n]} />
          <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 11 }} />
          <Bar dataKey="Estimated" fill="#A9BEA5" radius={[2, 2, 0, 0]} />
          <Bar dataKey="Actual" fill="#214E3B" radius={[2, 2, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function Overview() {
  const { dashboard, memory } = useData();
  return (
    <div className="page">
      <header className="page-head">
        <div className="kicker">Overview</div>
        <h1>What your delivery history <em>already knows.</em></h1>
        <p>Every figure on this page is returned by the Calibra API from stored records.</p>
      </header>

      <Resource res={dashboard} skeleton={6}>
        {(d) => (
          <>
            <section className="stat-row" aria-label="Key metrics">
              <Stat label="Completed tasks" value={num(d.metrics.completed_tasks)} note={`of ${num(d.metrics.total_tasks)} stored tasks`} />
              <Stat label="Sprints on record" value={num(d.metrics.sprint_count)} note="Completed history plus any active sprint" />
              <Stat label="Estimated vs actual" value={`${num(d.metrics.estimated_days)} → ${num(d.metrics.actual_days)}`} note="person-days, completed tasks" />
              <Stat label="Aggregate fit" value={d.metrics.portfolio_accuracy === null ? '—' : pct(d.metrics.portfolio_accuracy)} note="Portfolio-level total fit, not per-task error" />
            </section>

            <section className="grid-2-1">
              <div className="card">
                <SectionHead index="01" title="Sprint performance" sub="Estimated and actual effort of completed tasks, per sprint." />
                <SprintChart dashboard={d} />
                <SyntheticNote />
              </div>
              <div className="card">
                <SectionHead index="02" title="Team" sub="Stored capacity per sprint." action={<a className="link-btn" href="#/app/team">Patterns <ArrowUpRight size={14} /></a>} />
                {d.team.length ? (
                  <ul className="team-list">
                    {d.team.map((m) => (
                      <li key={m.name}><span className="avatar">{m.name.slice(0, 1)}</span><span><b>{m.name}</b><small>{m.role}</small></span><span className="mono">{days(m.capacity_days)}</span></li>
                    ))}
                  </ul>
                ) : <Empty icon={Users} title="No team members stored" />}
              </div>
            </section>

            <section className="grid-2-1">
              <div className="card">
                <SectionHead index="03" title="Stored lessons" sub="Team lessons as stored, with supporting record IDs where a verified mapping exists." action={<a className="link-btn" href="#/app/memory">Memory Explorer <ArrowUpRight size={14} /></a>} />
                {memory.loading && !memory.data ? <Skeleton lines={4} /> : memory.error && !memory.data ? <ErrorNote error={memory.error} onRetry={memory.reload} compact /> : (
                  memory.data?.lessons?.length ? (
                    <ol className="lesson-list">
                      {memory.data.lessons.slice(0, 5).map((l) => (
                        <li key={l.id}><p>{l.text}</p><div className="meta"><span className="mono">{l.source}</span><SourceChips taskIds={l.task_ids || []} max={6} /></div></li>
                      ))}
                    </ol>
                  ) : <Empty icon={BookMarked} title="No stored lessons yet">Generate a retrospective to derive lessons from completed records.</Empty>
                )}
              </div>
              <div className="card callout">
                <div className="kicker">04 · Next sprint</div>
                <h3 className="serif-lg">Ask what the past already knows before you commit.</h3>
                <p>Compare your draft with memory off and on. Every adjustment opens its evidence.</p>
                <a className="btn primary" href="#/app/planner">Open Sprint Planner <ArrowUpRight size={15} /></a>
                {memory.data && <div className="callout-foot"><ModeBadge mode={memory.data.mode} /><span className="mono small">{num(memory.data.layers.task_memory)} task records · {num(memory.data.layers.person_patterns)} profiles · {num(memory.data.layers.team_lessons)} lessons (local counts)</span></div>}
              </div>
            </section>
          </>
        )}
      </Resource>
    </div>
  );
}

function Stat({ label, value, note }) {
  return (
    <div className="stat">
      <span className="kicker">{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}

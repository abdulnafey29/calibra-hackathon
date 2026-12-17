import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, Play } from 'lucide-react';
import { useData, useDraft } from './store.jsx';
import { useReveal, useScrollProgress, navigate } from './hooks.js';
import { Logo } from './Shell.jsx';
import { ErrorNote, ModeBadge, Skeleton, Spinner, days, num, pct } from './ui.jsx';
import { ReplayResult, useReplay } from './pages/Replay.jsx';

export default function Landing() {
  const root = useRef(null);
  const { dashboard, memory } = useData();
  const [leaving, setLeaving] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useReveal(root, [dashboard.data, memory.data]);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > window.innerHeight * 0.6);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  const launch = (path) => (e) => {
    e.preventDefault();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { navigate(path); return; }
    setLeaving(true);
    setTimeout(() => navigate(path), 420);
  };

  return (
    <div ref={root} className={`landing ${leaving ? 'leaving' : ''}`}>
      <header className={`l-nav ${scrolled ? 'solid' : ''}`}>
        <a href="#/" aria-label="Calibra home"><Logo light /></a>
        <nav aria-label="Story">
          <a href="#problem" onClick={jump('problem')}>Problem</a>
          <a href="#memory" onClick={jump('memory')}>Memory</a>
          <a href="#reveal" onClick={jump('reveal')}>Reveal</a>
          <a href="#proof" onClick={jump('proof')}>Proof</a>
        </nav>
        <a className="btn light sm" href="#/app/overview" onClick={launch('/app/overview')}>Workspace <ArrowUpRight size={14} /></a>
      </header>

      <Hero dashboard={dashboard} launch={launch} />
      <Problem dashboard={dashboard} />
      <Lessons dashboard={dashboard} memory={memory} />
      <MemoryLoop memory={memory} />
      <Reveal />
      <Proof dashboard={dashboard} />

      <section className="l-final">
        <div className="l-wrap">
          <span className="kicker light">07 · Begin</span>
          <h2 className="display" data-reveal>Plan with <em>experience.</em></h2>
          <p data-reveal>Every number in the workspace comes from stored records and deterministic Python — with the evidence one click away.</p>
          <a className="btn amber lg" href="#/app/overview" onClick={launch('/app/overview')} data-reveal>Launch workspace <ArrowRight size={17} /></a>
        </div>
        <footer className="l-foot">
          <Logo light />
          <span className="mono">All historical records are synthetic demonstration data.</span>
        </footer>
      </section>
    </div>
  );
}

const jump = (id) => (e) => {
  e.preventDefault();
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  document.getElementById(id)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
};

/* 01 Hero */
function Hero({ dashboard, launch }) {
  const tasks = (dashboard.data?.tasks || []).filter((t) => t.status === 'completed' && t.actual_days !== null);
  const scale = useMemo(() => Math.max(1, ...tasks.map((t) => Math.max(t.estimate_days, t.actual_days))), [tasks]);
  return (
    <section className="l-hero">
      <div className="hero-grid" aria-hidden="true" />
      <div className="l-wrap hero-inner">
        <span className="kicker light hero-kicker">Sprint estimation with long-term memory</span>
        <h1 className="display hero-title">
          <span className="line"><span>Your team has made</span></span>
          <span className="line"><span>this mistake before.</span></span>
          <span className="line accent"><span><em>Calibra remembers.</em></span></span>
        </h1>
        <div className="hero-foot">
          <p>Calibra learns from completed sprints — estimates, actual effort, delay reasons and retrospective lessons — and shows you the evidence before you commit to the next one.</p>
          <div className="hero-ctas">
            <a className="btn amber" href="#/app/planner" onClick={launch('/app/planner')}>Experience Calibra <ArrowRight size={16} /></a>
            <a className="btn outline-light" href="#/app/replay" onClick={launch('/app/replay')}><Play size={14} /> Explore Sprint Replay</a>
          </div>
        </div>
      </div>
      {tasks.length > 0 && (
        <div className="hero-ledger" aria-label="Stored task records: estimate versus actual" role="img">
          <div className="ledger-cap mono">Stored records · estimate <i className="tick est" /> actual <i className="tick act" /></div>
          <div className="ledger-lines">
            {tasks.map((t, i) => (
              <span key={t.id} className="ledger-line" style={{ '--d': `${i * 18}ms` }}>
                <span className="lg-est" style={{ width: `${(t.estimate_days / scale) * 100}%` }} />
                <span className="lg-act" style={{ width: `${(t.actual_days / scale) * 100}%` }} />
              </span>
            ))}
          </div>
        </div>
      )}
      <a href="#problem" className="scroll-cue" onClick={jump('problem')} aria-label="Scroll to the problem"><ArrowDown size={16} /></a>
    </section>
  );
}

/* 02 Problem: scroll-driven planned vs actual */
function Problem({ dashboard }) {
  const ref = useRef(null);
  const p = useScrollProgress(ref);
  const d = dashboard.data;
  const tasks = (d?.tasks || []).filter((t) => t.status === 'completed' && t.actual_days !== null);
  const scale = Math.max(1, ...tasks.map((t) => Math.max(t.estimate_days, t.actual_days)));
  const shown = Math.ceil(Math.min(1, p * 1.25) * tasks.length);
  const sprintNames = new Map((d?.sprints || []).map((s) => [s.id, s.name]));
  return (
    <section id="problem" ref={ref} className="l-problem">
      <div className="sticky">
        <div className="l-wrap problem-grid">
          <div className="problem-copy">
            <span className="kicker">02 · The problem</span>
            <h2 className="display-md">Plans are written in <em>days.</em> Work arrives in <em>different days.</em></h2>
            <p>Each line is one completed task from the stored history: the pale mark is what was planned, the green bar is what it actually took.</p>
            {d && (
              <div className={`problem-total ${p > 0.75 ? 'in' : ''}`}>
                <span className="kicker">Completed tasks, in total</span>
                <strong>{num(d.metrics.estimated_days)} <small>planned</small></strong>
                <strong className="accent">{num(d.metrics.actual_days)} <small>actual person-days</small></strong>
              </div>
            )}
          </div>
          <div className="dumbbells" role="img" aria-label="Planned versus actual effort for each completed task">
            {dashboard.loading && !d && <Skeleton lines={10} height={6} />}
            {dashboard.error && !d && <ErrorNote error={dashboard.error} onRetry={dashboard.reload} />}
            {tasks.map((t, i) => (
              <div key={t.id} className={`db-row ${i < shown ? 'in' : ''}`} title={`${t.title} · ${sprintNames.get(t.sprint_id) || ''} · ${num(t.estimate_days)} → ${num(t.actual_days)} d`}>
                <span className="db-act" style={{ width: `${(t.actual_days / scale) * 100}%` }} />
                <span className="db-est" style={{ left: `${(t.estimate_days / scale) * 100}%` }} />
              </div>
            ))}
            {tasks.length > 0 && <div className="db-axis mono"><span>0</span><span>{num(scale)} d</span></div>}
          </div>
        </div>
      </div>
    </section>
  );
}

/* 03 Forgotten lessons: sticky sequence through recorded delay reasons */
function Lessons({ dashboard, memory }) {
  const ref = useRef(null);
  const p = useScrollProgress(ref);
  const groups = useMemo(() => {
    const m = new Map();
    (dashboard.data?.tasks || []).forEach((t) => {
      // Only tasks that overran their estimate: a recorded reason on an on-time task is not a delay.
      if (!t.slip_reason || t.status !== 'completed' || !(t.actual_days > t.estimate_days)) return;
      if (!m.has(t.slip_reason)) m.set(t.slip_reason, []);
      m.get(t.slip_reason).push(t);
    });
    return [...m.entries()].map(([reason, ts]) => ({ reason, ts }));
  }, [dashboard.data]);
  const active = groups.length ? Math.min(groups.length - 1, Math.floor(p * groups.length)) : 0;
  const lessons = memory.data?.lessons || [];
  const sprintNames = new Map((dashboard.data?.sprints || []).map((s) => [s.id, s.name]));
  const g = groups[active];
  return (
    <section ref={ref} className="l-lessons" style={{ '--steps': Math.max(groups.length, 3) }}>
      <div className="sticky">
        <div className="l-wrap lessons-grid">
          <div>
            <span className="kicker light">03 · Forgotten lessons</span>
            <h2 className="display-md light">The same reasons, <em>sprint after sprint.</em></h2>
            <p className="light-muted">Recorded delay reasons from completed tasks. Retros name them; the next plan forgets them.</p>
            {groups.length > 0 && <div className="reason-progress mono">{String(active + 1).padStart(2, '0')} / {String(groups.length).padStart(2, '0')}</div>}
          </div>
          <div className="reason-stage">
            {dashboard.loading && !dashboard.data && <Skeleton lines={4} />}
            {dashboard.error && !dashboard.data && <ErrorNote error={dashboard.error} onRetry={dashboard.reload} />}
            {g && (
              <div className="reason-card" key={g.reason}>
                <span className="kicker light">Recorded delay reason</span>
                <h3>“{g.reason}”</h3>
                <ul className="reason-records">
                  {g.ts.map((t) => (
                    <li key={t.id}><span className="mono">T{t.id}</span><span>{sprintNames.get(t.sprint_id)}</span><span>{t.owner} · {t.task_type}</span><span className="mono">{num(t.estimate_days)} → {num(t.actual_days)} d</span></li>
                  ))}
                </ul>
              </div>
            )}
            {lessons.length > 0 && (
              <div className="stored-lessons">
                <span className="kicker light">Stored lessons · {memory.data.mode === 'hindsight' ? 'Hindsight mode' : 'local memory'}</span>
                <ul>{lessons.slice(0, 3).map((l) => <li key={l.id}>{l.text}</li>)}</ul>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/* 04 Memory: conceptual explanation + real store counts */
function MemoryLoop({ memory }) {
  const [step, setStep] = useState(0);
  const steps = [
    ['Retain', 'Remember completed work.', 'When a task closes, its estimate, actual effort and delay reason are stored — locally first, then in long-term memory.'],
    ['Recall', 'Retrieve relevant experiences.', 'Before planning, Calibra retrieves history for the same owner and category, and any blockers that match.'],
    ['Reflect', 'Identify recurring lessons.', 'Across sprints, patterns become team lessons — each tied to the records that support it.'],
  ];
  return (
    <section id="memory" className="l-memory">
      <div className="l-wrap">
        <span className="kicker">04 · Memory</span>
        <h2 className="display-md" data-reveal>A loop, <em>not a log.</em></h2>
        <div className="loop" role="tablist" aria-label="Memory loop">
          {steps.map(([t, s], i) => (
            <button key={t} role="tab" aria-selected={step === i} className={`loop-step ${step === i ? 'active' : ''}`} onClick={() => setStep(i)} onMouseEnter={() => setStep(i)} data-reveal>
              <span className="mono">0{i + 1}</span><b>{t}</b><small>{s}</small>
            </button>
          ))}
        </div>
        <div className="loop-detail" role="tabpanel">
          <div className="concept">
            <span className="concept-tag mono">Concept illustration</span>
            <svg viewBox="0 0 420 140" className="loop-svg" aria-hidden="true">
              <path d="M70 70 C 140 10, 280 10, 350 70 C 280 130, 140 130, 70 70 Z" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="3 5" />
              {[[70, 70], [210, 25], [350, 70]].map(([x, y], i) => (
                <g key={i} className={step === i ? 'on' : ''}><circle cx={x} cy={y} r={step === i ? 13 : 8} /><text x={x} y={y + (i === 1 ? -22 : 36)} textAnchor="middle">{steps[i][0]}</text></g>
              ))}
            </svg>
            <p>{steps[step][2]}</p>
          </div>
          <div className="actual-store">
            <span className="concept-tag mono solid">From the actual store</span>
            {memory.loading && !memory.data && <Skeleton lines={3} />}
            {memory.error && !memory.data && <ErrorNote error={memory.error} onRetry={memory.reload} compact />}
            {memory.data && (
              <>
                <ModeBadge mode={memory.data.mode} />
                <dl>
                  <dt>{num(memory.data.layers.task_memory)}</dt><dd>completed task records</dd>
                  <dt>{num(memory.data.layers.person_patterns)}</dt><dd>owner × category profiles</dd>
                  <dt>{num(memory.data.layers.team_lessons)}</dt><dd>team lessons</dd>
                </dl>
                <small className="muted">Local counts, not cloud-confirmed.</small>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/* 05 Reveal: real comparison of the draft */
function Reveal() {
  const draft = useDraft();
  const [mem, setMem] = useState(true);
  const ref = useRef(null);
  const asked = useRef(false);
  const cmp = draft.isCurrent ? draft.comparison.data : null;
  useEffect(() => {
    const el = ref.current;
    if (!el || !('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && !asked.current && !cmp && !draft.compareState.busy) { asked.current = true; draft.runCompare(); }
    }, { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, [cmp, draft.compareState.busy, draft.runCompare]); // eslint-disable-line

  const plan = cmp ? (mem ? cmp.on : cmp.off) : null;
  const scale = cmp ? Math.max(1, ...cmp.on.tasks.map((t) => t.adjusted_estimate_days), ...cmp.off.tasks.map((t) => t.adjusted_estimate_days), ...cmp.on.capacity_by_owner.map((l) => Math.max(l.planned_days, l.capacity_days))) : 1;
  return (
    <section id="reveal" ref={ref} className="l-reveal">
      <div className="l-wrap">
        <span className="kicker light">05 · The reveal</span>
        <h2 className="display-md light" data-reveal>Same draft. <em>Memory off, then on.</em></h2>
        <p className="light-muted" data-reveal>The starter's draft tasks, submitted once to the comparison endpoint. Nothing is saved.</p>
        <div className="reveal-toggle">
          <span className={!mem ? 'on' : ''}>Memory OFF</span>
          <button className={`switch big ${mem ? 'on' : ''}`} role="switch" aria-checked={mem} aria-label="Toggle memory" onClick={() => setMem(!mem)}><i /></button>
          <span className={mem ? 'on' : ''}>Memory ON</span>
        </div>
        {draft.compareState.busy && !cmp && <div className="reveal-skel"><Spinner label="Comparing the draft…" /></div>}
        {draft.compareState.error && !cmp && <ErrorNote error={draft.compareState.error} onRetry={draft.runCompare} />}
        {!cmp && !draft.compareState.busy && !draft.compareState.error && <button className="btn amber" onClick={draft.runCompare}>Run the comparison</button>}
        {plan && (
          <div className={`reveal-board ${mem ? 'mem-on' : 'mem-off'}`}>
            <div className="rb-total">
              <span className="kicker light">{mem ? 'Calibrated effort' : 'Submitted effort'}</span>
              <strong>{days(plan.adjusted_total_days)}</strong>
              <small>{mem ? `${cmp.delta_days > 0 ? '+' : ''}${num(cmp.delta_days)} d · ${pct(cmp.delta_percent, true)} vs submitted` : 'Raw estimates, no history applied'}</small>
            </div>
            <ul className="rb-rows">
              {plan.tasks.map((t) => (
                <li key={t.input_index}>
                  <span className="rb-title"><b>{t.title}</b><small>{t.owner} · {t.task_type}{mem && t.sample_count ? ` · ${num(t.calibration_factor)}× from ${num(t.sample_count)} records` : ''}</small></span>
                  <span className="rb-bar"><span style={{ width: `${(t.adjusted_estimate_days / scale) * 100}%` }} /></span>
                  <span className="mono">{days(t.adjusted_estimate_days)}</span>
                  {mem && t.warnings[0] && <span className="rb-risk">{t.warnings[0]}</span>}
                </li>
              ))}
            </ul>
            <div className="rb-cap">
              <span className="kicker light">Capacity</span>
              {plan.capacity_warnings.length ? plan.capacity_warnings.map((w, i) => <p key={i} className="rb-warn">{w}</p>) : <p className="light-muted">Nobody exceeds stored capacity with this draft.</p>}
            </div>
            <a className="btn outline-light sm" href="#/app/planner">Open the evidence for each task <ArrowUpRight size={14} /></a>
          </div>
        )}
      </div>
    </section>
  );
}

/* 06 Proof: real replay */
function Proof({ dashboard }) {
  const completed = (dashboard.data?.sprints || []).filter((s) => s.status === 'completed');
  const last = completed[completed.length - 1];
  const replay = useReplay();
  const { sprintsById } = useData();
  return (
    <section id="proof" className="l-proof">
      <div className="l-wrap">
        <span className="kicker">06 · The proof</span>
        <h2 className="display-md" data-reveal>Replay a finished sprint <em>as if it hadn't happened.</em></h2>
        <p data-reveal>The backend predicts a completed sprint using only earlier sprints, then reveals the actual outcomes — better and worse.</p>
        {last ? (
          <button className="btn primary" onClick={() => replay.run(last.id)} disabled={replay.busy}>{replay.busy ? <Spinner label="Replaying…" /> : <><Play size={14} /> Replay {last.name}</>}</button>
        ) : dashboard.error ? <ErrorNote error={dashboard.error} onRetry={dashboard.reload} /> : dashboard.loading ? <Skeleton lines={1} /> : <p className="muted">No completed sprints are stored.</p>}
        <ErrorNote error={replay.error} onRetry={() => replay.run(replay.sprintId)} />
        {replay.data && <div className="proof-result"><ReplayResult data={replay.data} stage={4} compact sprintName={sprintsById.get(replay.data.sprint_id)?.name} /></div>}
        <a className="link-btn" href="#/app/replay">Open the full replay <ArrowUpRight size={14} /></a>
      </div>
    </section>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CloudOff, Loader2, PlugZap, RefreshCw, ServerCrash, TimerOff, X } from 'lucide-react';
import { useData } from './store.jsx';

// Display helpers only: they format backend numbers, never derive new ones.
export const num = (v) => (v === null || v === undefined || Number.isNaN(v) ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(v));
export const days = (v) => (v === null || v === undefined ? '—' : `${num(v)} d`);
export const pct = (v, signed = false) => (v === null || v === undefined ? '—' : `${signed && v > 0 ? '+' : ''}${num(v)}%`);
export const factor = (v) => (v === null || v === undefined ? '—' : `${num(v)}×`);

export function Skeleton({ lines = 3, height = 14, className = '' }) {
  return (
    <div className={`skeleton ${className}`} aria-hidden="true">
      {Array.from({ length: lines }).map((_, i) => <span key={i} style={{ height, width: `${92 - ((i * 17) % 40)}%` }} />)}
    </div>
  );
}

const ERROR_COPY = {
  offline: { icon: CloudOff, title: 'API unreachable' },
  timeout: { icon: TimerOff, title: 'Request timed out' },
  unavailable: { icon: PlugZap, title: 'Awaiting backend endpoint' },
  parse: { icon: ServerCrash, title: 'Unexpected response' },
  http: { icon: AlertTriangle, title: 'Request failed' },
  validation: { icon: AlertTriangle, title: 'Check the inputs' },
};

export function ErrorNote({ error, onRetry, compact = false, children }) {
  if (!error) return null;
  const meta = ERROR_COPY[error.kind] || ERROR_COPY.http;
  const Icon = meta.icon;
  return (
    <div className={`error-note tone-${error.kind} ${compact ? 'compact' : ''}`} role="alert">
      <Icon size={16} aria-hidden="true" />
      <div>
        <b>{meta.title}{error.status ? <span className="mono"> · {error.status}</span> : null}</b>
        <p>{error.message}</p>
        {error.kind === 'unavailable' && <p className="muted">This view is built to the shared API contract and will populate once the backend implements it. No placeholder data is shown.</p>}
        {children}
      </div>
      {onRetry && <button className="btn ghost sm" onClick={onRetry}><RefreshCw size={13} /> Retry</button>}
    </div>
  );
}

// Standard loading / error / content switch for a useResource result.
export function Resource({ res, skeleton = 4, children, empty }) {
  if (res.loading && !res.data) return <Skeleton lines={skeleton} />;
  if (res.error && !res.data) return <ErrorNote error={res.error} onRetry={res.reload} />;
  if (!res.data) return null;
  if (empty && empty(res.data)) return null;
  return (
    <>
      {res.error && <ErrorNote error={res.error} onRetry={res.reload} compact />}
      {children(res.data)}
    </>
  );
}

export function Empty({ icon: Icon, title, children }) {
  return (
    <div className="empty">
      {Icon && <Icon size={20} aria-hidden="true" />}
      <b>{title}</b>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Badge({ tone = 'neutral', children, title }) {
  return <span className={`badge tone-${tone}`} title={title}>{children}</span>;
}

const HEALTH_TONE = { connected: 'good', unconfigured: 'neutral', unverified: 'amber', degraded: 'amber', unavailable: 'bad' };
export function HealthBadge({ status }) {
  return <Badge tone={HEALTH_TONE[status] || 'neutral'}><i className="dot" />{status || 'unknown'}</Badge>;
}

export function ModeBadge({ mode }) {
  if (!mode) return null;
  return mode === 'hindsight'
    ? <Badge tone="good" title="The backend reports Hindsight Cloud as the active memory mode">Hindsight mode</Badge>
    : <Badge tone="neutral" title="Answers come from the local SQLite database, not Hindsight Cloud">Local memory</Badge>;
}

export function Spinner({ label }) {
  return <span className="spinner"><Loader2 size={14} className="spin" aria-hidden="true" />{label}</span>;
}

export function Drawer({ open, onClose, title, kicker, children, wide = false }) {
  const ref = useRef(null);
  const lastFocus = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    lastFocus.current = document.activeElement;
    const t = setTimeout(() => ref.current?.querySelector('[data-autofocus]')?.focus(), 30);
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && ref.current) {
        const f = ref.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0]; const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    return () => { clearTimeout(t); document.removeEventListener('keydown', onKey); document.body.classList.remove('no-scroll'); lastFocus.current?.focus?.(); };
  }, [open, onClose]);
  return (
    <div className={`drawer-root ${open ? 'open' : ''}`} aria-hidden={!open}>
      <div className="drawer-scrim" onClick={onClose} />
      <aside ref={ref} className={`drawer ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        {open && (
          <>
            <header className="drawer-head">
              <div>{kicker && <div className="kicker">{kicker}</div>}<h2>{title}</h2></div>
              <button className="icon-btn" onClick={onClose} aria-label="Close panel" data-autofocus><X size={18} /></button>
            </header>
            <div className="drawer-body">{children}</div>
          </>
        )}
      </aside>
    </div>
  );
}

// Chip linking to a stored task record; shows the real record on hover/focus.
export function TaskChip({ id }) {
  const { tasksById, sprintsById } = useData();
  const t = tasksById.get(id);
  const sprint = t ? sprintsById.get(t.sprint_id) : null;
  const label = t ? `${t.title} · ${sprint?.name ?? `sprint ${t.sprint_id}`} · est ${days(t.estimate_days)} → actual ${days(t.actual_days)}${t.slip_reason ? ` · ${t.slip_reason}` : ''}` : `Task ${id} (not in the loaded dashboard)`;
  return <span className="chip mono" title={label} tabIndex={0} aria-label={label}>T{id}</span>;
}

export function LessonChip({ id }) {
  const { lessonsById } = useData();
  const l = lessonsById.get(id);
  const label = l ? l.text : `Lesson ${id} (not in the loaded memory)`;
  return <span className="chip mono lesson" title={label} tabIndex={0} aria-label={label}>L{id}</span>;
}

export function SourceChips({ taskIds = [], lessonIds = [], max = 12 }) {
  const [all, setAll] = useState(false);
  const items = [...taskIds.map((id) => ['t', id]), ...lessonIds.map((id) => ['l', id])];
  if (!items.length) return <span className="muted small">No linked source IDs</span>;
  const shown = all ? items : items.slice(0, max);
  return (
    <span className="chips">
      {shown.map(([k, id]) => (k === 't' ? <TaskChip key={`t${id}`} id={id} /> : <LessonChip key={`l${id}`} id={id} />))}
      {items.length > max && <button className="link-btn small" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `+${items.length - max} more`}</button>}
    </span>
  );
}

export function Notices({ items }) {
  if (!items?.length) return null;
  return <ul className="notices">{items.map((n, i) => <li key={i}>{n}</li>)}</ul>;
}

export function SectionHead({ index, title, sub, action }) {
  return (
    <div className="section-head">
      <div>
        {index && <div className="kicker">{index}</div>}
        <h3>{title}</h3>
        {sub && <p>{sub}</p>}
      </div>
      {action}
    </div>
  );
}

export function SyntheticNote({ children }) {
  return <p className="synthetic-note"><span className="mono">SYNTHETIC DATA</span>{children || 'All historical records come from the supplied synthetic demonstration dataset.'}</p>;
}

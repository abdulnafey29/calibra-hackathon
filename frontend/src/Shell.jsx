import React, { useEffect, useState } from 'react';
import { Activity, BookOpenText, BrainCircuit, Gauge, History, LifeBuoy, Menu, PlugZap, RotateCcw, Users, X } from 'lucide-react';
import { useData } from './store.jsx';
import { API_ORIGIN } from './api.js';

export const NAV = [
  { path: 'overview', label: 'Overview', icon: Gauge },
  { path: 'planner', label: 'Sprint Planner', icon: Activity },
  { path: 'replay', label: 'Sprint Replay', icon: History },
  { path: 'team', label: 'Team Intelligence', icon: Users },
  { path: 'memory', label: 'Memory Explorer', icon: BrainCircuit },
  { path: 'rescue', label: 'Sprint Rescue', icon: LifeBuoy },
  { path: 'retro', label: 'Retrospective', icon: RotateCcw },
  { path: 'status', label: 'Integrations', icon: PlugZap },
];

export function Logo({ light = false }) {
  return (
    <span className={`logo ${light ? 'light' : ''}`}>
      <svg viewBox="0 0 28 28" width="24" height="24" aria-hidden="true">
        <circle cx="14" cy="14" r="12.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <path d="M14 1.5v5M14 21.5v5M1.5 14h5M21.5 14h5" stroke="currentColor" strokeWidth="1.2" />
        <circle cx="14" cy="14" r="3" fill="currentColor" />
      </svg>
      <span>Calibra</span>
    </span>
  );
}

export default function Shell({ page, children }) {
  const [open, setOpen] = useState(false);
  const { health, integrations } = useData();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [page]);
  const current = NAV.find((n) => n.path === page) || NAV[0];
  const apiOk = health.data?.status === 'ok';
  const apiState = health.loading && !health.data ? 'checking' : apiOk ? 'reachable' : 'unreachable';
  const mode = integrations.data?.mode;

  return (
    <div className="shell">
      <a className="skip" href="#main-content" onClick={(e) => { e.preventDefault(); document.getElementById('main-content')?.focus(); }}>Skip to content</a>
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Workspace navigation">
        <div className="side-top">
          <a href="#/" className="brand-link" aria-label="Calibra home"><Logo light /></a>
          <button className="icon-btn side-close" onClick={() => setOpen(false)} aria-label="Close navigation"><X size={18} /></button>
        </div>
        <div className="side-label mono">Workspace</div>
        <nav>
          {NAV.map(({ path, label, icon: Icon }) => (
            <a key={path} href={`#/app/${path}`} className={`nav-link ${page === path ? 'active' : ''}`} aria-current={page === path ? 'page' : undefined}>
              <Icon size={16} aria-hidden="true" /> {label}
            </a>
          ))}
        </nav>
        <div className="side-foot">
          <a href="#/app/status" className="side-status">
            <span className={`dot ${apiState}`} />
            <span><b>API {apiState}</b><small className="mono">{API_ORIGIN.replace(/^https?:\/\//, '')}</small></span>
          </a>
          {mode && <div className="side-mode mono">Memory mode · {mode}</div>}
          <a href="#/" className="side-back"><BookOpenText size={14} /> Read the story</a>
        </div>
      </aside>
      {open && <div className="side-scrim" onClick={() => setOpen(false)} />}
      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen(true)} aria-label="Open navigation"><Menu size={20} /></button>
          <div className="crumb"><span className="mono">Calibra</span><span className="sep">/</span>{current.label}</div>
          <span className="topbar-flag mono">Synthetic demo data</span>
        </header>
        <main id="main-content" tabIndex={-1} className="content page-enter" key={page}>{children}</main>
      </div>
    </div>
  );
}

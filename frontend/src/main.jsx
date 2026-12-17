import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { DataProvider, DraftProvider } from './store.jsx';
import { useHashRoute } from './hooks.js';
import Shell, { NAV } from './Shell.jsx';
import Landing from './Landing.jsx';
import { Skeleton } from './ui.jsx';

const PAGES = {
  overview: lazy(() => import('./pages/Overview.jsx')),
  planner: lazy(() => import('./pages/Planner.jsx')),
  replay: lazy(() => import('./pages/Replay.jsx')),
  team: lazy(() => import('./pages/Team.jsx')),
  memory: lazy(() => import('./pages/Memory.jsx')),
  rescue: lazy(() => import('./pages/Rescue.jsx')),
  retro: lazy(() => import('./pages/Retro.jsx')),
  status: lazy(() => import('./pages/Status.jsx')),
};

function App() {
  const route = useHashRoute();
  const m = route.match(/^\/app\/?([a-z]*)/);
  if (!m) return <Landing />;
  const page = NAV.some((n) => n.path === m[1]) ? m[1] : 'overview';
  const Page = PAGES[page];
  return (
    <Shell page={page}>
      <Suspense fallback={<div className="page"><Skeleton lines={6} /></div>}>
        <Page />
      </Suspense>
    </Shell>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <DataProvider>
      <DraftProvider>
        <App />
      </DraftProvider>
    </DataProvider>
  </React.StrictMode>,
);

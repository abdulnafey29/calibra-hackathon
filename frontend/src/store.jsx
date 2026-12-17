import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { api, toInput, uuid } from './api.js';
import { useResource } from './hooks.js';

// Draft planning inputs preserved from the starter project. They are editable,
// unsaved inputs only: never written to the database unless the user saves a task.
const STARTER_DRAFT = [
  { title: 'Redesign analytics workspace', owner: 'Aarav', task_type: 'Frontend', estimate_days: 3 },
  { title: 'Payment gateway integration', owner: 'Karthik', task_type: 'Integration', estimate_days: 2 },
  { title: 'Authentication API', owner: 'Nisha', task_type: 'Backend', estimate_days: 3 },
  { title: 'Release regression suite', owner: 'Meera', task_type: 'QA', estimate_days: 2 },
];

const withUid = (r) => ({ uid: uuid(), ...r });
const emptyConstraint = () => ({ priority: null, depends_on: null, protected: null });

const DataCtx = createContext(null);
const DraftCtx = createContext(null);

export function DataProvider({ children }) {
  const dashboard = useResource((o) => api.dashboard(o), []);
  const memory = useResource((o) => api.memory(o), []);
  const integrations = useResource((o) => api.integrations(o), []);
  const health = useResource((o) => api.health(o), []);

  const refreshAll = useCallback(() => {
    dashboard.reload(); memory.reload(); integrations.reload(); health.reload();
  }, [dashboard.reload, memory.reload, integrations.reload, health.reload]);

  const value = useMemo(() => {
    const d = dashboard.data;
    const tasksById = new Map((d?.tasks || []).map((t) => [t.id, t]));
    const sprintsById = new Map((d?.sprints || []).map((s) => [s.id, s]));
    const lessonsById = new Map((memory.data?.lessons || []).map((l) => [l.id, l]));
    return { dashboard, memory, integrations, health, tasksById, sprintsById, lessonsById, refreshAll };
  }, [dashboard, memory, integrations, health, refreshAll]);

  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}

export function DraftProvider({ children }) {
  const [rows, setRows] = useState(() => STARTER_DRAFT.map(withUid));
  const [constraints, setConstraints] = useState({}); // uid -> constraint
  const [version, setVersion] = useState(0);
  const [comparison, setComparison] = useState(null); // {version, inputs, data}
  const [compareState, setCompareState] = useState({ busy: false, error: null });
  const [history, setHistory] = useState([]); // undo stack of {rows, constraints}
  const versionRef = useRef(0);
  const ctrlRef = useRef(null);

  const bump = useCallback(() => {
    versionRef.current += 1;
    setVersion(versionRef.current);
    setComparison(null); // stale results are cleared on every edit
    ctrlRef.current?.abort();
    setCompareState({ busy: false, error: null });
  }, []);

  const updateRow = useCallback((uid, patch) => { setRows((rs) => rs.map((r) => (r.uid === uid ? { ...r, ...patch } : r))); bump(); }, [bump]);
  const addRow = useCallback((row) => { setRows((rs) => [...rs, withUid(row || { title: '', owner: '', task_type: '', estimate_days: '' })]); bump(); }, [bump]);
  const removeRow = useCallback((uid) => {
    setRows((rs) => rs.filter((r) => r.uid !== uid));
    setConstraints((cs) => { const n = { ...cs }; delete n[uid]; return n; });
    bump();
  }, [bump]);
  const resetDraft = useCallback(() => { setRows(STARTER_DRAFT.map(withUid)); setConstraints({}); setHistory([]); bump(); }, [bump]);

  // Constraints are rescue-only metadata; editing them invalidates a rescue preview but not the comparison.
  const setConstraint = useCallback((uid, patch) => setConstraints((cs) => ({ ...cs, [uid]: { ...(cs[uid] || emptyConstraint()), ...patch } })), []);

  const runCompare = useCallback(async () => {
    const v = versionRef.current;
    const inputs = rows.map(toInput);
    ctrlRef.current?.abort();
    const c = new AbortController();
    ctrlRef.current = c;
    setCompareState({ busy: true, error: null });
    try {
      const data = await api.compare(inputs, { signal: c.signal });
      if (v !== versionRef.current) return null; // draft changed while waiting
      setComparison({ version: v, inputs, uids: rows.map((r) => r.uid), data });
      setCompareState({ busy: false, error: null });
      return data;
    } catch (error) {
      if (error.kind === 'aborted') return null;
      if (v === versionRef.current) setCompareState({ busy: false, error });
      return null;
    }
  }, [rows]);

  // Rescue: apply deferrals to the local draft only, keeping the previous draft for undo.
  const applyDeferrals = useCallback((deferIndices) => {
    const drop = new Set(deferIndices);
    setHistory((h) => [...h, { rows, constraints }]);
    const kept = rows.filter((_, i) => !drop.has(i));
    // remap dependency indices to the new positions
    const oldToNew = new Map();
    rows.forEach((r, i) => { if (!drop.has(i)) oldToNew.set(i, oldToNew.size); });
    const nextC = {};
    kept.forEach((r) => {
      const c = constraints[r.uid];
      if (!c) return;
      nextC[r.uid] = { ...c, depends_on: Array.isArray(c.depends_on) ? c.depends_on.filter((d) => oldToNew.has(d)).map((d) => oldToNew.get(d)) : c.depends_on };
    });
    setRows(kept);
    setConstraints(nextC);
    bump();
  }, [rows, constraints, bump]);

  const undo = useCallback(() => {
    if (!history.length) return;
    const prev = history[history.length - 1];
    setRows(prev.rows);
    setConstraints(prev.constraints);
    setHistory(history.slice(0, -1));
    bump();
  }, [history, bump]);

  const value = useMemo(() => ({
    rows, constraints, version, comparison, compareState, history,
    updateRow, addRow, removeRow, resetDraft, setConstraint, runCompare, applyDeferrals, undo,
    isCurrent: comparison && comparison.version === version,
  }), [rows, constraints, version, comparison, compareState, history, updateRow, addRow, removeRow, resetDraft, setConstraint, runCompare, applyDeferrals, undo]);

  return <DraftCtx.Provider value={value}>{children}</DraftCtx.Provider>;
}

export const useData = () => useContext(DataCtx);
export const useDraft = () => useContext(DraftCtx);

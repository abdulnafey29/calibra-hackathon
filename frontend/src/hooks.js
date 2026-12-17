import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, uuid } from './api.js';

// GET-style resource loader with cancellation, stale-response protection and retry.
export function useResource(fetcher, deps = [], { enabled = true } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: enabled });
  const seq = useRef(0);
  const ctrl = useRef(null);

  const load = useCallback(() => {
    if (!enabled) return;
    const id = ++seq.current;
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetcher({ signal: c.signal })
      .then((data) => { if (id === seq.current) setState({ data, error: null, loading: false }); })
      .catch((error) => {
        if (error?.kind === 'aborted') return;
        if (id === seq.current) setState((s) => ({ data: s.data, error, loading: false }));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ...deps]);

  useEffect(() => { load(); return () => ctrl.current?.abort(); }, [load]);
  return { ...state, reload: load };
}

// Mutation with Idempotency-Key: a fresh key per new content, reused only for a retry of identical content.
export function useMutation(fn) {
  const [state, setState] = useState({ busy: false, error: null, result: null });
  const last = useRef({ hash: null, key: null, pending: false });
  const busyRef = useRef(false);

  const run = useCallback(async (...args) => {
    if (busyRef.current) return undefined;
    const hash = JSON.stringify(args);
    let key = last.current.key;
    if (last.current.hash !== hash || !last.current.pending) key = uuid();
    last.current = { hash, key, pending: true };
    busyRef.current = true;
    setState({ busy: true, error: null, result: null });
    try {
      const result = await fn(...args, { idempotencyKey: key });
      last.current = { hash: null, key: null, pending: false };
      setState({ busy: false, error: null, result });
      return result;
    } catch (error) {
      // Keep the key only when the outcome is uncertain (network/timeout), so a retry is safe.
      const uncertain = error instanceof ApiError && ['offline', 'timeout'].includes(error.kind);
      if (!uncertain) last.current = { hash: null, key: null, pending: false };
      setState({ busy: false, error, result: null });
      return undefined;
    } finally {
      busyRef.current = false;
    }
  }, [fn]);

  const reset = useCallback(() => setState({ busy: false, error: null, result: null }), []);
  return { ...state, run, reset };
}

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const m = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!m) return undefined;
    const h = () => setReduced(m.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, []);
  return reduced;
}

// Adds .is-in to elements with [data-reveal] when they enter the viewport.
export function useReveal(rootRef, deps = []) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const els = root.querySelectorAll('[data-reveal]:not(.is-in)');
    if (!('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('is-in')); return undefined; }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); } });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

// 0..1 progress of an element scrolling through the viewport (for sticky narratives).
export function useScrollProgress(ref) {
  const [p, setP] = useState(0);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = 0;
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const total = r.height - window.innerHeight;
      const v = total > 0 ? Math.min(1, Math.max(0, -r.top / total)) : (r.top < 0 ? 1 : 0);
      setP(v);
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(tick); };
    tick();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => { window.removeEventListener('scroll', on); window.removeEventListener('resize', on); cancelAnimationFrame(raf); };
  }, [ref]);
  return p;
}

export function useHashRoute() {
  const get = () => (window.location.hash.replace(/^#/, '') || '/');
  const [route, setRoute] = useState(get);
  useEffect(() => {
    const h = () => setRoute(get());
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  return route;
}

export function navigate(path) {
  if (window.location.hash !== `#${path}`) window.location.hash = path;
}

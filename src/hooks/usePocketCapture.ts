import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {emptyPocketState, pocketStatus, pocketSupported} from '../services/pocketCapture';

export function usePocketCapture() {
  const [state, setState] = useState(emptyPocketState);
  const [ready, setReady] = useState(!pocketSupported);
  const blocked = useRef(pocketSupported);
  const mounted = useRef(false);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++revision.current;
    try {
      const value = await pocketStatus();
      if (request !== revision.current) return;
      blocked.current = value.active || value.starting || value.importing || value.phase === 'faulted';
      if (mounted.current) { setState(value); setReady(true); }
    } catch {
      if (request !== revision.current) return;
      blocked.current = true;
      if (mounted.current) {
        setReady(false);
        setState((value) => ({...value, message: 'Pocket status unavailable. Restart the app.'}));
      }
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    const listener = AppState.addEventListener('change', (next) => { if (next === 'active') void refresh(); });
    const timer = setInterval(() => { if (AppState.currentState === 'active') void refresh(); }, 1000);
    return () => { mounted.current = false; clearInterval(timer); listener.remove(); };
  }, [refresh]);
  return {state, ready, blocked, refresh};
}

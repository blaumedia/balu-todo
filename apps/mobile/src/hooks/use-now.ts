import { useEffect, useState } from 'react';

/**
 * The current time in ms, refreshed on an interval so relative labels ("5 min
 * ago") stay current without reading the clock during render.
 */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

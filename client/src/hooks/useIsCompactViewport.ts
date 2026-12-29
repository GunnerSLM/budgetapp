import { useEffect, useState } from 'react';

const COMPACT_MEDIA_QUERY = '(max-width: 639px)';

function readCompactMatch(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(COMPACT_MEDIA_QUERY).matches
    : false;
}

export function useIsCompactViewport(override?: boolean): boolean {
  const [detectedCompact, setDetectedCompact] = useState(readCompactMatch);

  useEffect(() => {
    if (override !== undefined) return;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(COMPACT_MEDIA_QUERY);
    const onChange = (e: MediaQueryListEvent) => setDetectedCompact(e.matches);
    setDetectedCompact(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [override]);

  return override ?? detectedCompact;
}

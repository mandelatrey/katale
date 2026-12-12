import { useEffect, useState } from 'react';

/**
 * Whether the hero slideshow should advance by itself. It follows the
 * device's reduced-motion setting until the visitor chooses otherwise with
 * the play/pause button.
 */
export function useLandingMotionPreference() {
  const [reduced, setReduced] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [choice, setChoice] = useState('system');
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(preference.matches);
    update();
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);
  const paused = choice === 'pause' || (reduced && choice === 'system');
  return {
    paused,
    toggle: () => setChoice(paused ? 'play' : 'pause'),
  };
}

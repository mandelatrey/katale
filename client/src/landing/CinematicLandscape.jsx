import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { landingStory as scenes } from './story';

// How long each photo stays up before the slideshow moves on by itself.
const AUTO_ADVANCE_MS = 7000;

/**
 * The hero's photo slideshow. Page scrolling is never captured: visitors move
 * between photos with the previous/next buttons, the markers, the arrow keys
 * (while a control has focus) or a sideways swipe on the photo. It moves on by
 * itself while motion is on, the photo is on screen and the visitor isn't
 * pointing at or focused on the controls. A photo is only shown once it has
 * decoded, so a slow connection never flashes an empty frame.
 */
export function CinematicLandscape({ paused, onTogglePause }) {
  const [active, setActive] = useState(0);
  const [loaded, setLoaded] = useState([]);
  const [mounted, setMounted] = useState([0]);
  const [visible, setVisible] = useState(true);
  const [held, setHeld] = useState(false);
  const frame = useRef(null);
  const pending = useRef(null);
  const autoplaying = !paused && visible && !held;
  const count = scenes.length;

  // Stop advancing while the photo is off screen or the tab is hidden.
  useEffect(() => {
    let inView = true;
    const onVisibility = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver((entries) => {
      inView = entries[0]?.isIntersecting ?? true;
      onVisibility();
    });
    if (frame.current) observer.observe(frame.current);
    document.addEventListener('visibilitychange', onVisibility);
    onVisibility();
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Once the first photo is in, fetch the neighbours of the current one so
  // the next and previous buttons switch without waiting.
  useEffect(() => {
    if (!loaded.includes(0)) return;
    const neighbours = [(active + 1) % count, (active - 1 + count) % count];
    setMounted((current) =>
      neighbours.every((index) => current.includes(index))
        ? current
        : [...new Set([...current, ...neighbours])],
    );
  }, [active, loaded, count]);

  const goTo = useCallback(
    (index) => {
      const target = (index + count) % count;
      setMounted((current) => (current.includes(target) ? current : [...current, target]));
      if (loaded.includes(target)) {
        pending.current = null;
        setActive(target);
      } else {
        // Switch as soon as the photo has decoded (see onLoad below).
        pending.current = target;
      }
    },
    [count, loaded],
  );
  const step = useCallback(
    (direction) => goTo((pending.current ?? active) + direction),
    [active, goTo],
  );

  // Any change of photo, by hand or by the timer, restarts the countdown.
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    if (!autoplaying) return undefined;
    const timer = setTimeout(() => stepRef.current(1), AUTO_ADVANCE_MS);
    return () => clearTimeout(timer);
  }, [autoplaying, active]);

  // Sideways swipes on the photo change it; vertical movement stays a scroll.
  useEffect(() => {
    const area = frame.current;
    if (!area) return;
    let start = null;
    const onDown = (event) => {
      if (event.pointerType === 'mouse') return;
      start = { x: event.clientX, y: event.clientY };
    };
    const onUp = (event) => {
      if (!start) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      start = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
    };
    const onCancel = () => {
      start = null;
    };
    area.addEventListener('pointerdown', onDown);
    area.addEventListener('pointerup', onUp);
    area.addEventListener('pointercancel', onCancel);
    return () => {
      area.removeEventListener('pointerdown', onDown);
      area.removeEventListener('pointerup', onUp);
      area.removeEventListener('pointercancel', onCancel);
    };
  }, [step]);

  function onKeyDown(event) {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      step(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      step(-1);
    }
  }

  // Until the requested photo has loaded, keep showing the last one that has.
  const shown = loaded.includes(active) ? active : 0;

  return (
    <div
      className="lp-photos"
      role="group"
      aria-roledescription="slideshow"
      aria-label="From farm to market"
    >
      <div
        ref={frame}
        className="lp-photo-frame"
        role="img"
        aria-label="AI-created scenes of the Ugandan farm-to-market journey: growing crops, harvesting, transporting produce and selling at market."
      >
        {scenes.map(
          (scene, index) =>
            mounted.includes(index) && (
              <picture
                key={scene.id}
                className={`lp-photo lp-photo-${scene.id}${index === shown ? ' is-shown' : ''}`}
                aria-hidden="true"
              >
                <source
                  media="(max-width: 760px)"
                  type="image/webp"
                  srcSet={`/images/agribridge-${scene.id}-640.webp 640w, /images/agribridge-${scene.id}-1024.webp 1024w`}
                  sizes="100vw"
                />
                <source
                  type="image/webp"
                  srcSet={`/images/agribridge-${scene.id}-640.webp 640w, /images/agribridge-${scene.id}-1024.webp 1024w, /images/agribridge-${scene.id}-1536.webp 1536w`}
                  sizes="55vw"
                />
                <img
                  src={`/images/agribridge-${scene.id}-1024.webp`}
                  alt=""
                  width={1536}
                  height={1024}
                  fetchPriority={index === 0 ? 'high' : 'low'}
                  decoding="async"
                  onLoad={() => {
                    setLoaded((current) =>
                      current.includes(index) ? current : [...current, index],
                    );
                    if (pending.current === index) {
                      pending.current = null;
                      setActive(index);
                    }
                  }}
                />
              </picture>
            ),
        )}
      </div>
      <div
        className="lp-photo-bar"
        onKeyDown={onKeyDown}
        onPointerEnter={(event) => event.pointerType === 'mouse' && setHeld(true)}
        onPointerLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setHeld(false);
        }}
      >
        <p className="lp-photo-caption" aria-live={autoplaying ? 'off' : 'polite'}>
          <strong>{scenes[active].label}.</strong> {scenes[active].caption}
        </p>
        <div className="lp-photo-controls">
          <button
            type="button"
            className="lp-icon-button"
            aria-label="Previous photo"
            onClick={() => step(-1)}
          >
            <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <div className="lp-photo-markers">
            {scenes.map((scene, index) => (
              <button
                key={scene.id}
                type="button"
                aria-label={`Show the ${scene.label.toLowerCase()} photo`}
                aria-pressed={active === index}
                onClick={() => goTo(index)}
              >
                <span />
              </button>
            ))}
          </div>
          <button
            type="button"
            className="lp-icon-button"
            aria-label="Next photo"
            onClick={() => step(1)}
          >
            <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="lp-icon-button"
            aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
            onClick={onTogglePause}
          >
            {paused ? (
              <Play size={16} aria-hidden="true" />
            ) : (
              <Pause size={16} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

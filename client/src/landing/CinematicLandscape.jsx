import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { landingStory as scenes } from './story';

// How long each scene stays up before the carousel moves on by itself.
const AUTO_ADVANCE_MS = 7000;

/**
 * The hero's photo carousel. Page scrolling is never captured: visitors move
 * between scenes with the previous/next buttons, the scene markers, the arrow
 * keys (while a carousel control has focus) or a sideways swipe on the photo.
 * It also moves on by itself every few seconds while motion is on, the hero
 * is on screen, and the visitor isn't pointing at or focused on the controls.
 * Each photo is only shown once it has decoded, so a slow connection never
 * flashes an empty frame.
 */
export function CinematicLandscape({ paused, onSceneChange, swipeArea }) {
  const [active, setActive] = useState(0);
  const [loaded, setLoaded] = useState([]);
  const [mounted, setMounted] = useState([0]);
  const [visible, setVisible] = useState(true);
  const [held, setHeld] = useState(false);
  const container = useRef(null);
  const pending = useRef(null);
  const playing = !paused && visible;
  const autoplaying = playing && !held;
  const count = scenes.length;

  // Pause the slow camera movement when the hero is off screen or the tab is hidden.
  useEffect(() => {
    let inView = true;
    const onVisibility = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver((entries) => {
      inView = entries[0]?.isIntersecting ?? true;
      onVisibility();
    });
    if (container.current) observer.observe(container.current);
    document.addEventListener('visibilitychange', onVisibility);
    onVisibility();
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    onSceneChange(active);
  }, [active, onSceneChange]);

  // Once the first photo is in, fetch the neighbours of the current scene so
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

  // Advance after a pause. Any change of scene (by hand or by the timer)
  // restarts the countdown, so a visitor who just picked a scene gets the
  // full time with it.
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    if (!autoplaying) return undefined;
    const timer = setTimeout(() => stepRef.current(1), AUTO_ADVANCE_MS);
    return () => clearTimeout(timer);
  }, [autoplaying, active]);

  // Sideways swipes on the hero change scene; vertical movement stays a scroll.
  useEffect(() => {
    const area = swipeArea?.current;
    if (!area) return;
    let start = null;
    const onDown = (event) => {
      if (event.pointerType === 'mouse') return;
      if (event.target.closest('a, button')) return;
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
  }, [swipeArea, step]);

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
    <>
      <div
        ref={container}
        className={`lp-hero-image lp-cinema ${playing ? 'is-playing' : 'is-still'}`}
        role="img"
        aria-label="AI-created scenes of the Ugandan farm-to-market journey: growing crops, harvesting, transporting produce and selling at market."
      >
        {scenes.map(
          (scene, index) =>
            mounted.includes(index) && (
              <picture
                key={scene.id}
                data-scene={index}
                className={`lp-film-frame lp-film-${scene.id}`}
                style={{ '--frame-opacity': index === shown ? 1 : 0 }}
                aria-hidden="true"
              >
                <source
                  media="(max-width: 760px)"
                  type="image/webp"
                  srcSet={`/images/agribridge-${scene.id}-640.webp`}
                />
                <source
                  type="image/webp"
                  srcSet={`/images/agribridge-${scene.id}-640.webp 640w, /images/agribridge-${scene.id}-1024.webp 1024w, /images/agribridge-${scene.id}-1536.webp 1536w`}
                  sizes="100vw"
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
        <div className="lp-film-light" aria-hidden="true" />
      </div>
      <div
        className={`lp-scene-picker ${playing ? 'is-playing' : 'is-still'}${autoplaying ? ' is-autoplay' : ''}`}
        style={{ '--lp-scene-duration': `${AUTO_ADVANCE_MS}ms` }}
        role="group"
        aria-roledescription="carousel"
        aria-label="Farm-to-market scenes"
        onKeyDown={onKeyDown}
        onPointerEnter={(event) => event.pointerType === 'mouse' && setHeld(true)}
        onPointerLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setHeld(false);
        }}
      >
        <button
          type="button"
          className="lp-scene-step"
          aria-label="Previous scene"
          onClick={() => step(-1)}
        >
          <ChevronLeft size={20} strokeWidth={1.75} />
        </button>
        <div className="lp-scene-dots">
          {scenes.map((scene, index) => (
            <button
              key={scene.id}
              type="button"
              aria-label={`Show ${scene.label.toLowerCase()} scene`}
              aria-pressed={active === index}
              onClick={() => goTo(index)}
            >
              <span className="lp-scene-track">
                {/* The lime bar fills up as the countdown runs. Re-keying it
                    restarts the fill whenever the countdown restarts. */}
                <span
                  key={`${active}-${autoplaying}`}
                  className={active === index ? 'is-active' : ''}
                />
              </span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="lp-scene-step"
          aria-label="Next scene"
          onClick={() => step(1)}
        >
          <ChevronRight size={20} strokeWidth={1.75} />
        </button>
        <span className="lp-scene-caption" aria-live={autoplaying ? 'off' : 'polite'}>
          {scenes[active].label}
          <span className="lp-scene-count">
            {active + 1} / {count}
          </span>
        </span>
      </div>
    </>
  );
}

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { formatKwh, getModeLabel } from '../lib/format';
import type { buildStoryData } from '../lib/story-charts';
import { buildStoryPreviews } from '../lib/story-scenes';
import { storyScenarioState, type StoryOrigin } from '../lib/story-state';
import type { ProvinceTariff } from '../lib/tariff-calc';
import { buildShareUrl } from '../lib/url-state';
import './story-preview.css';

const PREVIEW_FIRST_MS = 8250;
const PREVIEW_STEP_MS = 4100;
const PREVIEW_AXIS_KWH = 600;
const PREVIEW_TICKS = [0, 200, 400, PREVIEW_AXIS_KWH];

interface StoryPreviewProps {
  data: ReturnType<typeof buildStoryData>;
  provinces: readonly ProvinceTariff[];
  onOpen: (origin: StoryOrigin) => void;
}

export const StoryPreview = memo(function StoryPreview({ data, provinces, onOpen }: StoryPreviewProps) {
  const entries = useMemo(() => buildStoryPreviews(data), [data]);
  const rail = useRef<HTMLElement>(null);
  const interacting = useRef({ hover: false, focus: false, press: false });
  const [engaged, setEngaged] = useState(false);
  const [index, setIndex] = useState(0);
  const [steps, setSteps] = useState(0);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const [hidden, setHidden] = useState(() => document.hidden);
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const active = entries[index];
  const activeUrl = `${buildShareUrl(storyScenarioState(active.target), provinces)}#${active.origin.chapter}`;
  const needlePosition = `${active.target.kwh / PREVIEW_AXIS_KWH * 100}%`;
  const finished = steps >= entries.length;
  const playing = !paused && !finished;

  const setInteraction = (key: keyof typeof interacting.current, value: boolean): void => {
    interacting.current[key] = value;
    const { hover, focus, press } = interacting.current;
    setEngaged(hover || focus || press);
  };

  useEffect(() => {
    const element = rail.current!;
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting && entry.intersectionRatio >= 0.25),
      { threshold: 0.25 },
    );
    observer?.observe(element);
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncMotion = (): void => setReduced(motion.matches);
    const syncVisibility = (): void => setHidden(document.hidden);
    const release = (): void => setInteraction('press', false);
    const abort = new AbortController();
    const options = { signal: abort.signal };
    motion.addEventListener('change', syncMotion, options);
    document.addEventListener('visibilitychange', syncVisibility, options);
    window.addEventListener('pointerup', release, options);
    window.addEventListener('pointercancel', release, options);
    window.addEventListener('blur', release, options);
    return () => {
      abort.abort();
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!playing || engaged || !visible || hidden || reduced) {
      return;
    }
    const timer = window.setTimeout(() => {
      const { hover, focus, press } = interacting.current;
      if (!document.hidden && !hover && !focus && !press) {
        setIndex((current) => (current + 1) % entries.length);
        setSteps((current) => current + 1);
      }
    }, steps === 0 ? PREVIEW_FIRST_MS : PREVIEW_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, engaged, visible, hidden, reduced, entries.length, steps]);

  return (
    <section
      ref={rail}
      className="story-preview"
      aria-label="电价故事预告"
      data-story-tone={active.tone}
      data-in-view={visible && !hidden}
      onFocusCapture={() => setInteraction('focus', true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setInteraction('focus', false);
        }
      }}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') {
          setInteraction('hover', true);
        }
      }}
      onPointerLeave={() => setInteraction('hover', false)}
      onPointerDown={() => setInteraction('press', true)}
    >
      <a
        className="story-preview-link"
        href={activeUrl}
        onClick={(event) => {
          if (!event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.button === 0) {
            event.preventDefault();
            onOpen(active.origin);
          }
        }}
      >
        <span className="story-preview-findings">
          {entries.map((entry, i) => (
            <span key={entry.label} aria-hidden={i !== index}>
              <span className="story-preview-condition">
                故事 · {getModeLabel(entry.target.mode)} · {formatKwh(entry.target.kwh)} 度/月
              </span>
              <strong>
                {entry.finding[0]}<span className="story-preview-value tnum">{entry.finding[1]}</span>{entry.finding[2]}
              </strong>
            </span>
          ))}
        </span>
        <span className="story-preview-go">看故事 <span aria-hidden="true">↘</span></span>
      </a>
      <div className="story-preview-controls">
        <div className="story-preview-meter">
          <div className="story-preview-axis" aria-hidden="true">
            <div className="story-preview-track">
              <span className="story-preview-progress" style={{ width: needlePosition }} />
              <span className="story-preview-needle" style={{ left: needlePosition }} />
              {PREVIEW_TICKS.map((kwh) => <i key={kwh} style={{ left: `${kwh / PREVIEW_AXIS_KWH * 100}%` }}>{kwh}</i>)}
            </div>
            <span>度/月</span>
          </div>
          {!reduced && (
            <button
              type="button"
              className="story-preview-play"
              aria-label={playing ? '暂停故事轮换' : '播放故事轮换'}
              onClick={() => {
                if (finished) {
                  setSteps(0);
                }
                setPaused(playing);
              }}
            >
              <span aria-hidden="true">{playing ? 'Ⅱ' : '▷'}</span>
            </button>
          )}
        </div>
        <div className="story-preview-nodes" role="group" aria-label="选择预告">
          {entries.map((entry, i) => (
            <button
              key={entry.label}
              type="button"
              aria-pressed={index === i}
              onClick={() => {
                setIndex(i);
                setPaused(true);
              }}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
});

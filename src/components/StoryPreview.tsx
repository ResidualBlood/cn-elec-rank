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

type PreviewPlayback = 'auto' | 'manual' | 'paused';
type PreviewArea = 'play' | 'content' | null;
type PreviewInteraction = { hover: PreviewArea; focus: PreviewArea; press: boolean };

function previewArea(target: EventTarget): PreviewArea {
  return target instanceof Element && target.closest('.story-preview-play') ? 'play' : 'content';
}

function isPreviewEngaged({ hover, focus, press }: PreviewInteraction, playback: PreviewPlayback): boolean {
  return press || hover === 'content' || focus === 'content'
    || (playback === 'auto' && (hover === 'play' || focus === 'play'));
}

interface StoryPreviewProps {
  data: ReturnType<typeof buildStoryData>;
  provinces: readonly ProvinceTariff[];
  onOpen: (origin: StoryOrigin) => void;
}

export const StoryPreview = memo(function StoryPreview({ data, provinces, onOpen }: StoryPreviewProps) {
  const entries = useMemo(() => buildStoryPreviews(data), [data]);
  const rail = useRef<HTMLElement>(null);
  const interacting = useRef<PreviewInteraction>({ hover: null, focus: null, press: false });
  const [interaction, setInteractionState] = useState(interacting.current);
  const [index, setIndex] = useState(0);
  const [steps, setSteps] = useState(0);
  const [playback, setPlayback] = useState<PreviewPlayback>('auto');
  const [visible, setVisible] = useState(false);
  const [hidden, setHidden] = useState(() => document.hidden);
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const active = entries[index];
  const activeUrl = `${buildShareUrl(storyScenarioState(active.target), provinces)}#${active.origin.chapter}`;
  const needlePosition = `${active.target.kwh / PREVIEW_AXIS_KWH * 100}%`;
  const finished = steps >= entries.length;
  const playing = playback !== 'paused' && !finished;
  const engaged = isPreviewEngaged(interaction, playback);

  const setInteraction = <Key extends keyof PreviewInteraction>(key: Key, value: PreviewInteraction[Key]): void => {
    if (interacting.current[key] !== value) {
      interacting.current = { ...interacting.current, [key]: value };
      setInteractionState(interacting.current);
    }
  };

  useEffect(() => {
    const element = rail.current!;
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting && entry.intersectionRatio >= 0.25),
      { threshold: 0.25 },
    );
    observer?.observe(element);
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncMotion = (): void => {
      if (motion.matches && interacting.current.focus === 'play') {
        setInteraction('focus', null);
      }
      setReduced(motion.matches);
    };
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
      if (!document.hidden && !isPreviewEngaged(interacting.current, playback)) {
        setIndex((current) => (current + 1) % entries.length);
        setSteps((current) => current + 1);
      }
    }, playback === 'auto' && steps === 0 ? PREVIEW_FIRST_MS : PREVIEW_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, playback, engaged, visible, hidden, reduced, entries.length, steps]);

  return (
    <section
      ref={rail}
      className="story-preview"
      aria-label="电价故事预告"
      data-story-tone={active.tone}
      data-in-view={visible && !hidden}
      onFocusCapture={(event) => setInteraction('focus', previewArea(event.target))}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setInteraction('focus', null);
        }
      }}
      onPointerOver={(event) => {
        if (event.pointerType !== 'touch') {
          setInteraction('hover', previewArea(event.target));
        }
      }}
      onPointerLeave={() => setInteraction('hover', null)}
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
                if (playing) {
                  setPlayback('paused');
                } else {
                  setSteps(0);
                  setPlayback('manual');
                }
              }}
            >
              <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
                <path d={playing ? 'M4 3h2.5v10H4zM9.5 3H12v10H9.5z' : 'M5 2.5 13 8l-8 5.5z'} />
              </svg>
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
                setPlayback('paused');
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

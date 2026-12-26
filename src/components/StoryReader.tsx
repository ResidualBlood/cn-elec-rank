import { useLayoutEffect, useRef, useState } from 'react';
import { keepDialogTab, useModalDialog } from '../lib/useModalDialog';
import type { buildStoryData } from '../lib/story-charts';
import { flowScene, reversalScene, subregionScene } from '../lib/story-scenes';
import type { StoryChapterId, StoryEntrySelections, StoryOrigin } from '../lib/story-state';
import type { ProvinceTariff } from '../lib/tariff-calc';
import { StoryChapters } from './StoryChapters';
import './story-reader.css';

const CHAPTERS = [
  { id: 'story-reversal', label: '阶梯反转' },
  { id: 'story-reverse-tier', label: '倒阶梯' },
  { id: 'story-subregions', label: '省内价区' },
] as const;

interface StoryReaderProps {
  start: StoryChapterId;
  data: ReturnType<typeof buildStoryData>;
  provinces: readonly ProvinceTariff[];
  selections: StoryEntrySelections | null;
  onClose: () => void;
}

function readerScene(
  chapter: StoryChapterId,
  data: StoryReaderProps['data'],
  selections: StoryEntrySelections | null,
) {
  if (chapter === 'story-reversal') {
    const key = selections?.[chapter]?.key ?? 'SH';
    return {
      origin: { chapter, selection: { key, placement: 'text' } } satisfies StoryOrigin,
      scene: reversalScene(data.reversal, key),
    };
  }
  if (chapter === 'story-reverse-tier') {
    const key = selections?.[chapter]?.key ?? 'XZ';
    return {
      origin: { chapter, selection: { key, placement: 'text' } } satisfies StoryOrigin,
      scene: flowScene(data.flow, key),
    };
  }
  const row = data.subregions.rows.find((item) => item.key === selections?.[chapter]?.key)
    ?? data.subregions.rows.find((item) => item.regionId === 'gd-9')!;
  return {
    origin: { chapter, selection: { key: row.key, placement: 'chart' } } satisfies StoryOrigin,
    scene: subregionScene(data.subregions, row),
  };
}

export function StoryReader({ start, data, provinces, selections, onClose }: StoryReaderProps) {
  const [chapter, setChapter] = useState(start);
  const dialogRef = useModalDialog();
  const closeRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { origin, scene } = readerScene(chapter, data, selections);

  useLayoutEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="story-reader"
      data-lock-page
      aria-label="单图阅读"
      onKeyDown={keepDialogTab}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="story-reader-header">
        <nav className="story-reader-chapters" aria-label="切换章图">
          {CHAPTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={item.id === chapter ? 'true' : undefined}
              onClick={() => {
                setChapter(item.id);
                scrollRef.current?.scrollTo({ top: 0, behavior: 'instant' });
              }}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <button
          type="button"
          ref={closeRef}
          className="story-reader-close"
          aria-label="关闭读图，返回正文"
          onClick={onClose}
        >
          返回正文
        </button>
      </header>
      <div className="story-reader-scroll" ref={scrollRef} role="region" aria-label="图表与读数" tabIndex={0}>
        <div className="story-reader-intro" aria-live="polite" aria-atomic="true">
          <h2 className="story-serif-heading">{scene.title}</h2>
          <p>{scene.conclusion}</p>
        </div>
        <StoryChapters key={chapter} provinces={provinces} data={data} reader={origin} />
        <details className="story-reader-method" key={`${chapter}-method`}>
          <summary tabIndex={0}>计算说明</summary>
          <p>{scene.explanation}</p>
          <p>{scene.method}</p>
        </details>
      </div>
    </dialog>
  );
}

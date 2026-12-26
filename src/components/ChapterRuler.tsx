import { useEffect, useState, type MouseEventHandler } from 'react';

interface ChapterItem {
  id: string;
  label: string;
}

const CHAPTERS: readonly ChapterItem[] = [
  { id: 'curve', label: '折线' },
  { id: 'statement', label: '账单' },
  { id: 'story-reversal', label: '反转' },
  { id: 'story-reverse-tier', label: '倒阶梯' },
  { id: 'story-subregions', label: '价区' },
  { id: 'ranking', label: '31 省榜' },
  { id: 'methodology', label: '口径' },
];

export function ChapterRuler({ onClick }: { onClick: MouseEventHandler<HTMLElement> }) {
  const [activeId, setActiveId] = useState<string>('curve');

  useEffect(() => {
    let rafId: number | null = null;

    const computeActive = (): void => {
      rafId = null;
      const scrollBottom = window.scrollY + window.innerHeight;
      const docHeight = document.documentElement.scrollHeight;
      if (docHeight > 0 && docHeight - scrollBottom < 64) {
        setActiveId(CHAPTERS[CHAPTERS.length - 1].id);
        return;
      }

      const anchorY = window.innerHeight * 0.36;
      let current = CHAPTERS[0].id;
      for (const item of CHAPTERS) {
        const el = document.getElementById(item.id);
        if (!el) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.top <= anchorY) {
          current = item.id;
        }
      }
      setActiveId(current);
    };

    const scheduleCompute = (): void => {
      if (rafId !== null) {
        return;
      }
      rafId = window.requestAnimationFrame(computeActive);
    };

    computeActive();
    window.addEventListener('scroll', scheduleCompute, { passive: true });
    window.addEventListener('resize', scheduleCompute, { passive: true });
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('scroll', scheduleCompute);
      window.removeEventListener('resize', scheduleCompute);
    };
  }, []);

  return (
    <aside
      className="chapter-ruler"
      aria-label="页面章节刻度尺"
      data-testid="chapter-ruler"
      onClick={onClick}
    >
      <div className="chapter-ruler-rail" aria-hidden="true" />
      <ul className="chapter-ruler-list">
        {CHAPTERS.map((item) => {
          const active = item.id === activeId;
          return (
            <li key={item.id} className="chapter-ruler-item">
              <a
                href={`#${item.id}`}
                className={`chapter-ruler-btn${active ? ' chapter-ruler-btn-active' : ''}`}
                aria-current={active ? 'location' : undefined}
                data-chapter-target={item.id}
              >
                <span className="chapter-ruler-label">{item.label}</span>
                <span className="chapter-ruler-tick" aria-hidden="true" />
              </a>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

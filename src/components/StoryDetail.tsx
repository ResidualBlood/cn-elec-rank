import { useCallback, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { StorySelection } from '../lib/story-state';

type Placement = StorySelection['placement'];

export function useStoryDisclosure<Key extends string>(
  initialKey: Key | null,
  onSelectionChange: (selection: StorySelection<Key> | null) => void,
  placement: Placement = 'text',
) {
  const id = useId();
  const opener = useRef<HTMLButtonElement | null>(null);
  const [selection, setSelection] = useState(initialKey ? { key: initialKey, placement } : null);
  const restore = useCallback((previous: StorySelection<Key> | null): void => {
    opener.current = null;
    setSelection(previous);
  }, []);

  const changeSelection = (next: StorySelection<Key> | null): void => {
    setSelection(next);
    onSelectionChange(next);
  };

  const close = (): void => {
    const trigger = opener.current ?? (
      selection ? document.getElementById(`${id}-${selection.placement}-${selection.key}`) : null
    );
    changeSelection(null);
    trigger?.focus({ preventScroll: true });
    opener.current = null;
  };

  const isOpen = (key: Key, at: Placement): boolean =>
    selection?.key === key && selection.placement === at;

  const trigger = (key: Key, at: Placement = 'text') => {
    const expanded = isOpen(key, at);
    return {
      id: `${id}-${at}-${key}`,
      'aria-expanded': expanded,
      'aria-controls': expanded ? id : undefined,
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        if (expanded) {
          close();
        } else {
          opener.current = event.currentTarget;
          changeSelection({ key, placement: at });
        }
      },
    };
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape' && selection) {
      event.preventDefault();
      close();
    }
  };

  return { id, selection, isOpen, trigger, close, onKeyDown, restore };
}

export interface StoryFact {
  label: string;
  value: string;
  note?: string;
}

interface StoryDetailProps {
  id: string;
  title: string;
  explanation: string;
  method: string;
  facts: readonly StoryFact[];
  onClose: () => void;
  onViewBill: (trigger: HTMLButtonElement) => void;
}

export function StoryDetail({ id, title, explanation, method, facts, onClose, onViewBill }: StoryDetailProps) {
  return (
    <section id={id} className="story-detail" aria-labelledby={`${id}-title`} data-testid="story-detail">
      <div className="story-detail-head">
        <h3 id={`${id}-title`}>{title}</h3>
        <button type="button" className="story-detail-close" aria-label="收起本段说明" onClick={onClose}>
          收起
        </button>
      </div>
      <dl className="story-detail-facts">
        {facts.map((fact) => (
          <div key={fact.label}>
            <dt>
              {fact.label}
              {fact.note && <span className="story-detail-fact-note tnum">{fact.note}</span>}
            </dt>
            <dd className="tnum">{fact.value}</dd>
          </div>
        ))}
      </dl>
      <div className="story-detail-actions">
        <button
          id={`${id}-bill`}
          type="button"
          className="story-action story-action-bill"
          onClick={(event) => onViewBill(event.currentTarget)}
        >
          用此条件看账单 <span aria-hidden="true">→</span>
        </button>
        <details key={title} className="story-detail-notes">
          <summary>计算说明</summary>
          <p>{explanation}</p>
          <p className="story-detail-method">{method}</p>
        </details>
      </div>
    </section>
  );
}

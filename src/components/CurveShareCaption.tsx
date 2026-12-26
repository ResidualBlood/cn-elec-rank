import type { ReactNode } from 'react';
import './curve-share-caption.css';

export function CurveShareCaption({ children, onShare }: { children: ReactNode; onShare: () => void }) {
  return (
    <div className="curve-share-caption">
      {children}
      <button type="button" className="curve-share-trigger" onClick={onShare}>
        分享折线图
      </button>
    </div>
  );
}

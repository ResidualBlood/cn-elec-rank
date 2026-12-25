import { useEffect, useState } from 'react';
import {
  buildTextSummary,
  collectShareCardText,
  renderShareCardCanvas,
  type ShareCardPayload,
} from '../lib/share-card';
import { getModeLabel } from '../lib/format';

interface ShareCardModalProps {
  open: boolean;
  payload: ShareCardPayload;
  onClose: () => void;
  onCopyLink: () => void;
  onNotify?: (message: string) => void;
}

const FONT_WAIT_TIMEOUT_MS = 1200;

async function waitForCardFonts(sampleText: string): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) {
    return;
  }
  const loadJobs: Array<Promise<unknown>> = [
    document.fonts.ready,
    document.fonts.load('700 40px "Noto Serif SC"', sampleText),
    document.fonts.load('700 22px "Noto Serif SC"', sampleText),
    document.fonts.load('400 18px "Noto Sans SC"', sampleText),
    document.fonts.load('500 20px "Noto Sans SC"', sampleText),
    document.fonts.load('600 20px "Noto Sans SC"', sampleText),
    document.fonts.load('700 20px "Noto Sans SC"', sampleText),
    document.fonts.load('600 24px "JetBrains Mono"', '0123456789.¥°#/-'),
  ].map((job) => job.catch(() => undefined));

  await Promise.race([
    Promise.all(loadJobs),
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, FONT_WAIT_TIMEOUT_MS);
    }),
  ]);
}

export function ShareCardModal({
  open,
  payload,
  onClose,
  onCopyLink,
  onNotify,
}: ShareCardModalProps) {
  const [imageDataUrl, setImageDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setImageDataUrl('');
    setCopied(false);

    const sampleText = collectShareCardText(payload);
    void waitForCardFonts(sampleText).then(() => {
      if (cancelled) {
        return;
      }
      const canvas = renderShareCardCanvas(payload);
      setImageDataUrl(canvas.toDataURL('image/png'));
    });

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, payload, onClose]);

  if (!open) {
    return null;
  }

  const fileName = `cn-elec-rank-${payload.selected.province.code.toLowerCase()}-${Math.round(payload.monthlyKwh)}kwh-${payload.mode}.png`;

  const handleDownload = (): void => {
    if (!imageDataUrl) {
      return;
    }
    const link = document.createElement('a');
    link.href = imageDataUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    onNotify?.('高清海报已保存');
  };

  const handleCopyText = async (): Promise<void> => {
    const text = buildTextSummary(payload);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      onNotify?.('已复制文字摘要');
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      onNotify?.('已复制文字摘要');
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-label="电费排名分享卡片预览"
        data-testid="share-card-modal"
      >
        <div className="modal-header">
          <div>
            <h2 className="modal-title">高清分享卡片（1080 × 1440 PNG）</h2>
            <p className="modal-sub">
              本地 Canvas 原生绘制 · {payload.selected.province.province} · {getModeLabel(payload.mode)} ·{' '}
              {payload.monthlyKwh} 度
            </p>
          </div>
          <button
            type="button"
            className="drawer-close-btn"
            aria-label="关闭分享卡片弹窗"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="modal-preview-wrap">
          {imageDataUrl && (
            <img
              src={imageDataUrl}
              alt={`${payload.selected.province.province}电费排名分享卡片`}
              className="share-card-preview"
              data-testid="share-card-image"
            />
          )}
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className="primary-cta-btn"
            data-testid="download-share-card-btn"
            onClick={handleDownload}
          >
            下载高清图片 (PNG)
          </button>
          <button
            type="button"
            className="ghost-btn"
            data-testid="modal-copy-link-btn"
            onClick={onCopyLink}
          >
            复制此页链接
          </button>
          <button type="button" className="ghost-btn" onClick={handleCopyText}>
            {copied ? '已复制文字摘要 ✓' : '复制文字摘要'}
          </button>
        </div>
      </div>
    </div>
  );
}

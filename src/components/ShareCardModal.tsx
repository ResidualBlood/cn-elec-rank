import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { copyShareText, renderShareQr, type ShareImage } from '../lib/share-image';
import './share-card-modal.css';

const FONT_WAIT_TIMEOUT_MS = 1200;

async function waitForCardFonts(sample: string): Promise<void> {
  if (!('fonts' in document)) {
    return;
  }
  const jobs = [
    document.fonts.ready,
    document.fonts.load('700 40px "Noto Serif SC"', sample),
    document.fonts.load('700 22px "Noto Serif SC"', sample),
    ...[400, 500, 600, 700].map((weight) => document.fonts.load(`${weight} 20px "Noto Sans SC"`, sample)),
    document.fonts.load('600 24px "JetBrains Mono"', '0123456789.¥°#/-'),
  ];
  let timer: number | undefined;
  try {
    await Promise.race([
      Promise.allSettled(jobs),
      new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, FONT_WAIT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

interface ShareCardModalProps {
  card: ShareImage;
  onClose: () => void;
}

interface PreparedImage {
  src: string;
  blob: Blob;
  shareData: ShareData | null;
}

function getPngShareData(blob: Blob, fileName: string): ShareData | null {
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return null;
  }
  const data = { files: [new File([blob], fileName, { type: blob.type })] };
  try {
    return navigator.canShare(data) ? data : null;
  } catch {
    return null;
  }
}

export function ShareCardModal({ card, onClose }: ShareCardModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="share-sheet"
      aria-labelledby={headingId}
      data-testid="share-card-modal"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          const bounds = event.currentTarget.getBoundingClientRect();
          const { clientX, clientY } = event;
          if (clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) {
            onClose();
          }
        }
      }}
    >
      <div className="share-sheet-header">
        <div>
          <h2 id={headingId}>{card.title}</h2>
          <p>{card.subtitle}</p>
        </div>
        <button type="button" className="drawer-close-btn" aria-label="关闭分享卡片弹窗" onClick={onClose}>
          ✕
        </button>
      </div>
      <ShareImageContent key={`${card.url}|${card.fileName}`} card={card} />
    </dialog>
  );
}

function ShareImageContent({ card }: { card: ShareImage }) {
  const [image, setImage] = useState<PreparedImage | null>(null);
  const [decodedSrc, setDecodedSrc] = useState('');
  const [sharing, setSharing] = useState(false);
  const [qr, setQr] = useState('');
  const [renderFailed, setRenderFailed] = useState(false);
  const [status, setStatus] = useState('');
  const [manualText, setManualText] = useState<{ label: string; value: string } | null>(null);
  const manualRef = useRef<HTMLTextAreaElement>(null);
  const actionRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | undefined;
    const prepare = async (): Promise<void> => {
      try {
        await waitForCardFonts(card.fontText);
        if (cancelled) {
          return;
        }
        const canvas = card.render();
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (cancelled) {
          return;
        }
        if (!blob) {
          throw new Error('Cannot encode share PNG');
        }
        objectUrl = URL.createObjectURL(blob);
        setImage({ src: objectUrl, blob, shareData: getPngShareData(blob, card.fileName) });
      } catch {
        if (!cancelled) {
          setRenderFailed(true);
        }
      }
    };

    try {
      setQr(renderShareQr(card.url));
    } catch {
      setQr('');
    }
    void prepare();
    return () => {
      cancelled = true;
      actionRef.current += 1;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [card]);

  useEffect(() => {
    if (manualText) {
      manualRef.current?.focus();
      manualRef.current?.select();
    }
  }, [manualText]);

  const beginAction = (): number => {
    setManualText(null);
    setStatus('');
    actionRef.current += 1;
    return actionRef.current;
  };

  const copyImage = async (): Promise<void> => {
    if (!image) {
      return;
    }
    const action = beginAction();
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': image.blob })]);
      if (action === actionRef.current) {
        setStatus('已复制图片');
      }
    } catch {
      if (action === actionRef.current) {
        setStatus('复制图片不可用。可下载 PNG，或在手机上长按预览保存。');
      }
    }
  };

  const copyText = async (label: string, value: string): Promise<void> => {
    const action = beginAction();
    const didCopy = await copyShareText(value);
    if (action !== actionRef.current) {
      return;
    }
    if (didCopy) {
      setStatus(`已复制${label}`);
    } else {
      setManualText({ label, value });
      setStatus(`自动复制不可用，请手动复制${label}。`);
    }
  };

  const sharePng = async (): Promise<void> => {
    if (!image?.shareData || sharing) {
      return;
    }
    const action = beginAction();
    setSharing(true);
    try {
      if (!navigator.canShare(image.shareData)) {
        throw new Error('Cannot share PNG');
      }
      await navigator.share(image.shareData);
    } catch (error) {
      if (action === actionRef.current && !(error instanceof DOMException && error.name === 'AbortError')) {
        setStatus('系统分享未能打开。可复制图片到聊天、下载 PNG 或长按海报保存。');
      }
    } finally {
      setSharing(false);
    }
  };

  return (
    <div className="share-sheet-body">
      <div className="share-sheet-preview">
        {image ? (
          <img
            src={image.src}
            alt={card.alt}
            width={1080}
            height={1440}
            className={`share-sheet-image${decodedSrc === image.src ? ' share-sheet-image-ready' : ''}`}
            onLoad={() => setDecodedSrc(image.src)}
            data-testid="share-card-image"
          />
        ) : (
          <p className="share-sheet-placeholder" role="status">
            {renderFailed ? '图片生成失败。仍可复制链接或文字摘要。' : '正在生成海报…'}
          </p>
        )}
      </div>
      <div className="share-sheet-side">
        <p className="share-sheet-instructions">
          <span className="share-sheet-longpress">长按海报可保存。 </span>
          复制图片或链接后，可粘贴到聊天。
        </p>
        <div className="share-sheet-actions">
          <button type="button" className="primary-cta-btn" disabled={!image} onClick={() => void copyImage()}>
            复制图片
          </button>
          {image ? (
            <a href={image.src} download={card.fileName} className="ghost-btn" data-testid="download-share-card-btn">
              下载 PNG
            </a>
          ) : (
            <button type="button" className="ghost-btn" data-testid="download-share-card-btn" disabled>下载 PNG</button>
          )}
          <button
            type="button"
            className="ghost-btn"
            data-testid="modal-copy-link-btn"
            onClick={() => void copyText('链接', card.url)}
          >
            复制链接
          </button>
          <button
            type="button"
            className="ghost-btn share-sheet-copy-summary"
            onClick={() => void copyText('文字摘要', card.summary)}
          >
            复制文字摘要
          </button>
          {image?.shareData && (
            <button
              type="button"
              className="ghost-btn share-sheet-native"
              disabled={sharing}
              onClick={() => void sharePng()}
            >
              分享图片
            </button>
          )}
        </div>
        <figure className="share-sheet-qr">
          {qr && (
            <img src={qr} alt="当前分享内容的二维码" width={172} height={172} data-testid="share-card-qr" />
          )}
          <figcaption>{qr ? '扫码或打开链接' : '打开链接'}回到{card.destination}，复现上方条件。</figcaption>
        </figure>
        <p className="share-sheet-status" role="status">{status}</p>
        {manualText && (
          <label className="share-sheet-manual">
            {manualText.label}
            <textarea ref={manualRef} readOnly value={manualText.value} rows={3} />
          </label>
        )}
      </div>
    </div>
  );
}

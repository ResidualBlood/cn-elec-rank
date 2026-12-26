import {
  useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent, type PointerEvent,
} from 'react';
import { formatKwh, formatYuan, getModeLabel, getRegionCompactLabel } from '../lib/format';
import type { CalculationMode, RankedProvinceResult } from '../lib/tariff-calc';
import { ProvinceBillDistribution } from './ProvinceBillDistribution';
import { matchesPickerQuery, normalizePickerQuery, PICKER_AREAS } from './province-picker-data';
import './province-picker.css';

interface ProvincePickerModalProps {
  ranked: readonly RankedProvinceResult[];
  monthlyKwh: number;
  mode: CalculationMode;
  reference: RankedProvinceResult;
  selectedProvinceCode: string | null;
  disabledCode?: string;
  onSelect: (code: string) => void;
  onClose: () => void;
}

interface TouchChoice {
  id: number;
  x: number;
  y: number;
  startCode: string;
  previousCode: string | null;
  moved: boolean;
}

function optionAt(target: Element | null): HTMLButtonElement | null {
  return target?.closest<HTMLButtonElement>('.picker-option:not(:disabled)') ?? null;
}

export function ProvincePickerModal({
  ranked,
  monthlyKwh,
  mode,
  reference,
  selectedProvinceCode,
  disabledCode,
  onSelect,
  onClose,
}: ProvincePickerModalProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const directoryRef = useRef<HTMLDivElement>(null);
  const touchRef = useRef<TouchChoice | null>(null);
  const suppressTouchClick = useRef(false);
  const composingRef = useRef(false);
  const [query, setQuery] = useState('');
  const [pointedCode, setPointedCode] = useState<string | null>(selectedProvinceCode);
  const [navigated, setNavigated] = useState(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const normalized = normalizePickerQuery(query);
  const groups = useMemo(() => PICKER_AREAS.map(([key, name]) => ({
    key,
    name,
    items: ranked.filter(({ province }) =>
      province.area === name && matchesPickerQuery(province.code, province.province, normalized),
    ).sort((a, b) => a.province.province.localeCompare(b.province.province, 'zh-CN')),
  })).filter(group => group.items.length > 0), [ranked, normalized]);
  const matches = groups.flatMap(group => group.items);
  const eligible = matches.filter(item => item.province.code !== disabledCode);
  const preview = eligible.find(item => item.province.code === pointedCode) ?? eligible[0];
  const previewCode = preview?.province.code;
  const ambiguous = Boolean(normalized && matches.length > 1 && !navigated);
  const equalBills = preview
    ? ranked.filter(item => formatYuan(item.monthlyBill) === formatYuan(preview.monthlyBill)).length
    : 0;
  const optionId = (code: string): string => id + '-province-' + code;

  function select(code: string): void {
    if (eligible.some(item => item.province.code === code)) {
      onSelect(code);
    }
  }

  function onDialogKeyDown(event: KeyboardEvent<HTMLDialogElement>): void {
    if (event.key !== 'Tab') return;
    const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-picker-tab]:not(:disabled)'));
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (event.shiftKey && event.target === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && event.target === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function navigate(event: KeyboardEvent<HTMLInputElement | HTMLDivElement>): void {
    if (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    const fromSearch = event.currentTarget === searchRef.current;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!ambiguous && previewCode) select(previewCode);
      return;
    }

    const key = event.key;
    const up = key === 'ArrowUp' || (!fromSearch && key === 'ArrowLeft');
    const down = key === 'ArrowDown' || (!fromSearch && key === 'ArrowRight');
    if (!up && !down && (fromSearch || (key !== 'Home' && key !== 'End'))) return;
    event.preventDefault();
    if (!eligible.length) return;
    const active = eligible.findIndex(item => item.province.code === previewCode);
    const target = key === 'Home' ? 0 : key === 'End' ? eligible.length - 1
      : (active + (up ? -1 : 1) + eligible.length) % eligible.length;
    const code = eligible[target].province.code;
    setPointedCode(code);
    setNavigated(true);
    document.getElementById(optionId(code))?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>): void {
    const option = optionAt(event.target instanceof Element ? event.target : null);
    if (!option || !event.isPrimary || event.button !== 0) return;
    suppressTouchClick.current = false;
    if (event.pointerType === 'mouse') return;
    const code = option.dataset.pickProvince!;
    touchRef.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startCode: code,
      previousCode: previewCode ?? null,
      moved: false,
    };
    option.setPointerCapture(event.pointerId);
    setPointedCode(code);
    setNavigated(false);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>): void {
    if (event.pointerType === 'mouse') {
      const code = optionAt(event.target instanceof Element ? event.target : null)?.dataset.pickProvince;
      if (code && code !== previewCode) {
        setPointedCode(code);
        setNavigated(false);
      }
      return;
    }
    const touch = touchRef.current;
    if (!touch || touch.id !== event.pointerId) return;
    const code = optionAt(document.elementFromPoint(event.clientX, event.clientY))?.dataset.pickProvince;
    touch.moved ||= code !== touch.startCode || Math.hypot(event.clientX - touch.x, event.clientY - touch.y) >= 7;
    if (code) setPointedCode(code);
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>): void {
    const touch = touchRef.current;
    if (!touch || touch.id !== event.pointerId) return;
    touchRef.current = null;
    const code = optionAt(document.elementFromPoint(event.clientX, event.clientY))?.dataset.pickProvince;
    if (code === touch.startCode && !touch.moved) return;
    suppressTouchClick.current = true;
    if (code) select(code);
    else setPointedCode(touch.previousCode);
  }

  function cancelTouch(event: PointerEvent<HTMLDivElement>): void {
    const touch = touchRef.current;
    if (!touch || touch.id !== event.pointerId) return;
    touchRef.current = null;
    suppressTouchClick.current = true;
    setPointedCode(touch.previousCode);
  }

  return (
    <dialog
      ref={dialogRef}
      className="picker-dialog"
      aria-labelledby={id + '-title'}
      aria-describedby={id + '-instructions'}
      data-testid="province-picker-modal"
      onKeyDown={onDialogKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        if (!composingRef.current) onClose();
      }}
    >
      <div className="picker-sheet">
        <header className="picker-header">
          <h2 id={id + '-title'}>{disabledCode ? '选择对比省份' : '选择你的省份'}</h2>
          <button
            type="button"
            className="picker-close"
            aria-label="关闭省份选择弹窗"
            data-picker-tab
            onClick={onClose}
          >×</button>
          <div className="picker-search-wrap">
            <input
              ref={searchRef}
              className="picker-search"
              type="text"
              role="combobox"
              placeholder="搜索省名、拼音或首字母"
              aria-label="搜索省份"
              aria-expanded="true"
              aria-autocomplete="list"
              aria-controls={id + '-list'}
              aria-activedescendant={previewCode && optionId(previewCode)}
              autoComplete="off"
              enterKeyHint="go"
              spellCheck={false}
              data-picker-tab
              value={query}
              onCompositionStart={() => { composingRef.current = true; }}
              onCompositionEnd={() => { composingRef.current = false; }}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setPointedCode(null);
                setNavigated(false);
                directoryRef.current?.scrollTo({ top: 0 });
              }}
              onKeyDown={navigate}
            />
            {normalized && (
              <span className="picker-search-feedback" role="status">
                {matches.length ? `${matches.length} 个省份匹配` : '无匹配结果'}
                {ambiguous && '，请选择一项'}
              </span>
            )}
          </div>
          <div className="picker-reading-row">
            <div aria-live="polite" aria-atomic="true" data-testid="picker-readout" data-preview-province={previewCode}>
              <div className="picker-context">每月 {formatKwh(monthlyKwh)} 度 · {getModeLabel(mode)}</div>
              {preview ? (
                <>
                  <div className="picker-reading">
                    <span className="picker-reading-name">{preview.province.province}</span>
                    <span className="picker-reading-bill tnum">¥{formatYuan(preview.monthlyBill)}</span>
                    <span className="picker-month-unit">/ 月</span>
                  </div>
                  <div className="picker-reading-detail">
                    {preview.province.regions.length > 1 && getRegionCompactLabel(preview.region)}
                    {preview.province.regions.length > 1 && equalBills > 1 && ' · '}
                    {equalBills > 1 && `${equalBills} 省同额`}
                  </div>
                </>
              ) : (
                <div className="picker-reading picker-reading-empty">{matches.length ? '主省已选，不能与自身对比' : '没有匹配的省份'}</div>
              )}
            </div>
            {preview && (
              <button
                type="button"
                className="picker-confirm"
                data-picker-tab
                aria-label={`确认选择${preview.province.province}`}
                onClick={() => select(preview.province.code)}
              >选{preview.province.province}</button>
            )}
          </div>
          <p className="picker-instructions" id={id + '-instructions'}>
            <span className="picker-instructions-mouse">悬停或用方向键试算，点击或按回车选定</span>
            <span className="picker-instructions-touch">轻点选省，或按住滑动，松手选定</span>
          </p>
        </header>
        <div
          ref={directoryRef}
          className="picker-directory"
          data-testid="picker-directory"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={cancelTouch}
          onLostPointerCapture={cancelTouch}
          onContextMenu={(event) => {
            if (optionAt(event.target instanceof Element ? event.target : null)) event.preventDefault();
          }}
        >
          <div
            id={id + '-list'}
            className="picker-regions"
            data-filtered={Boolean(normalized)}
            data-single={matches.length === 1}
            role="listbox"
            aria-label="按大区选择省份"
            aria-activedescendant={previewCode && optionId(previewCode)}
            tabIndex={0}
            data-picker-tab
            onKeyDown={navigate}
          >
            {groups.map(group => (
              <div className="picker-region" data-area={group.key} role="group" aria-label={group.name} key={group.key}>
                <span className="picker-region-name" aria-hidden="true">{group.name}</span>
                <div className="picker-provinces" role="presentation">
                  {group.items.map(({ province }) => (
                    <button
                      key={province.code}
                      id={optionId(province.code)}
                      type="button"
                      role="option"
                      aria-selected={province.code === previewCode}
                      tabIndex={-1}
                      disabled={province.code === disabledCode}
                      data-pick-province={province.code}
                      data-preview={province.code === previewCode}
                      data-current={province.code === selectedProvinceCode}
                      className="picker-option"
                      onClick={(event) => {
                        if (event.detail && suppressTouchClick.current) {
                          suppressTouchClick.current = false;
                          return;
                        }
                        select(province.code);
                      }}
                    >
                      <span>{province.province}</span>
                      {province.regions.length > 1 && <small>{province.regions.length} 区</small>}
                      {province.code === disabledCode && <small>主省</small>}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
        <ProvinceBillDistribution
          ranked={ranked}
          reference={reference}
          referenceLabel={disabledCode && !selectedProvinceCode ? '主省' : '当前'}
          preview={preview}
        />
      </div>
    </dialog>
  );
}

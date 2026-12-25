import { useEffect } from 'react';
import { formatPrice } from '../lib/format';
import type { ProvinceTariff } from '../lib/tariff-calc';

interface ProvincePickerModalProps {
  open: boolean;
  provinces: readonly ProvinceTariff[];
  selectedProvinceCode: string;
  disabledCode?: string;
  title?: string;
  kicker?: string;
  onSelect: (code: string) => void;
  onClose: () => void;
}

const AREA_ORDER = ['华北', '东北', '华东', '华中', '华南', '西南', '西北'];

export function ProvincePickerModal({
  open,
  provinces,
  selectedProvinceCode,
  disabledCode,
  title = '选择你的省份',
  kicker = '31 省居民电价目录',
  onSelect,
  onClose,
}: ProvincePickerModalProps) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const grouped = AREA_ORDER.map((area) => ({
    area,
    items: provinces.filter((prov) => prov.area === area),
  })).filter((group) => group.items.length > 0);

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
        className="picker-modal"
        role="dialog"
        aria-modal="true"
        aria-label="选择 31 省"
        data-testid="province-picker-modal"
      >
        <div className="picker-modal-header">
          <div>
            <p className="editorial-kicker">{kicker}</p>
            <h2 className="picker-modal-title">{title}</h2>
          </div>
          <button
            type="button"
            className="icon-close-btn"
            aria-label="关闭省份选择弹窗"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="picker-modal-body">
          {grouped.map((group) => (
            <div key={group.area} className="picker-area-group">
              <div className="picker-area-label">{group.area}</div>
              <div className="picker-area-grid">
                {group.items.map((prov) => {
                  const defaultRegion =
                    prov.regions.find((item) => item.isDefault) ?? prov.regions[0];
                  const basePrice = defaultRegion.seasons[0].tiers[0].price;
                  const active = prov.code === selectedProvinceCode;
                  const disabled = prov.code === disabledCode;
                  return (
                    <button
                      key={prov.code}
                      type="button"
                      disabled={disabled}
                      data-pick-province={prov.code}
                      className={`picker-prov-btn${active ? ' picker-prov-btn-active' : ''}${disabled ? ' picker-prov-btn-disabled' : ''}`}
                      onClick={() => {
                        if (disabled) {
                          return;
                        }
                        onSelect(prov.code);
                        onClose();
                      }}
                    >
                      <span className="picker-prov-name">
                        {prov.province}
                        {prov.regions.length > 1 && (
                          <em className="picker-zone-count">{prov.regions.length}区</em>
                        )}
                      </span>
                      <span className="picker-prov-price tnum">{formatPrice(basePrice)}元</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

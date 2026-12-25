import { useState } from 'react';
import { formatPrice } from '../lib/format';
import type { TariffDataset } from '../lib/tariff-calc';

interface MethodologySectionProps {
  dataset: TariffDataset;
  onOpenProvinceDetail: (code: string) => void;
}

export function MethodologySection({
  dataset,
  onOpenProvinceDetail,
}: MethodologySectionProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <footer className="card methodology-card" aria-label="口径与官方来源说明">
      <div className="methodology-header">
        <div>
          <h2 className="section-title">计算口径与官方数据来源说明</h2>
          <p className="section-sub">
            核验日期：{dataset.verifiedAt} · {dataset.coverage}
          </p>
        </div>
        <button
          type="button"
          className="ghost-btn"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? '收起 31 省来源索引' : '展开全部 31 省来源概要'}
        </button>
      </div>

      <div className="methodology-grid">
        <div className="methodology-item">
          <h3>主榜口径与多价区处理</h3>
          <p>
            本榜统一采用不满 1kV 居民「一户一表」非峰谷基础阶梯电价，不含各地自愿峰谷分时电价与一户多人口增容（相关细则可在任意省份详情抽屉查阅）。广东（9 价区）、内蒙古（4 电网）、河北（2 档）、陕西（2 电网）、新疆（3 区）默认以代表价区参与排名，顶部切换子价区后实时按所选价区参与 31 省重排。
          </p>
        </div>

        <div className="methodology-item">
          <h3>三种计费口径说明</h3>
          <p>
            <strong>全年均摊（默认）</strong>按全年 12 个月均匀用电折算月均电费（按年累计省按 12 倍电量套年度档位后除以 12，分季省对 12 个月逐月计费后求均）。<strong>7 月夏季 / 1 月冬季</strong>呈现分季省在当月的真实单月账单，按年累计省按年度折算月均标注。
          </p>
        </div>

        <div className="methodology-item methodology-item-notice">
          <h3>显式边界：严格不做家庭用电排名</h3>
          <p>
            本页不提供「你家超过全国 X% 家庭」等家庭分位排名。顶部「人均×3 折算参考」仅据
            <a
              href={dataset.yearbookSource.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-link"
            >
              《{dataset.yearbookSource.title}》{dataset.yearbookSource.table}
            </a>
            （2023 年全国人均 <span className="tnum">{dataset.yearbookSource.national2023}</span>{' '}
            千瓦时/人）作月度用电量标尺参考，纯前端本地计算，不采集任何用户数据。
          </p>
        </div>
      </div>

      {expanded && (
        <div className="sources-index-wrap">
          <table className="sources-index-table">
            <thead>
              <tr>
                <th>省份</th>
                <th>计费机制</th>
                <th>默认首档单价</th>
                <th>来源数</th>
                <th>最新核验依据</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {dataset.provinces.map((prov) => {
                const defaultReg = prov.regions.find((r) => r.isDefault) ?? prov.regions[0];
                const basePrice = defaultReg.seasons[0].tiers[0].price;
                return (
                  <tr key={prov.code}>
                    <td>
                      <strong>{prov.province}</strong>
                    </td>
                    <td>{prov.tags.join(' · ')}</td>
                    <td className="tnum">{formatPrice(basePrice)} 元/度</td>
                    <td className="tnum">{prov.officialSources.length} 条</td>
                    <td className="source-summary-cell">{prov.latestConfirmedDate}</td>
                    <td>
                      <button
                        type="button"
                        className="table-link-btn"
                        onClick={() => onOpenProvinceDetail(prov.code)}
                      >
                        查来源
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </footer>
  );
}

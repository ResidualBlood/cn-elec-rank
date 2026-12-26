import { formatPrice } from '../lib/format';
import type { TariffDataset } from '../lib/tariff-calc';

interface MethodologySectionProps {
  dataset: TariffDataset;
  sourcesExpanded: boolean;
  onToggleSources: () => void;
  onExpandSourcesAndScroll: () => void;
  onOpenProvinceDetail: (code: string, trigger: HTMLButtonElement) => void;
}

export function MethodologySection({
  dataset,
  sourcesExpanded,
  onToggleSources,
  onExpandSourcesAndScroll,
  onOpenProvinceDetail,
}: MethodologySectionProps) {
  return (
    <>
      <section
        className="methodology-section"
        id="methodology"
        aria-label="计算口径与官方数据来源说明"
      >
        <div className="editorial-container">
          <div className="methodology-head">
            <p className="editorial-kicker">口径与来源 · 核验于 {dataset.verifiedAt}</p>
            <h2 className="methodology-title">我们如何计算这 31 条折线</h2>
          </div>

          <div className="methodology-columns">
            <div className="methodology-col">
              <h3>1. 基准口径：&lt;1kV 单表居民</h3>
              <p>
                统一采用各省发改委公布的「不满 1 千伏（&lt;1kV）城乡居民生活用电」一户一表非峰谷基础阶梯电价，不混入各地峰谷分时电价与一户多人口追加基数（相关政策细则可在任意省份详情抽屉完整查阅）。广东 9 价区、内蒙古 4 电网、河北 2 档、陕西 2 电网、新疆 3 区支持在顶部实时切换并参与 31 省重排。
              </p>
            </div>

            <div className="methodology-col">
              <h3>2. 年度与分季加权</h3>
              <p>
                北京、上海、江苏等实行「按年累计」的省份，按每月均匀用电折算全年 12 倍电量套年度分档后再除以 12 呈现；广东、湖南、海南、四川、西藏等「分季按月」省份，在「全年均摊」下按 12 个月逐月计费后求均，在「7 月夏季 / 1 月冬季」下直接展示当月真实单月账单。
              </p>
            </div>

            <div className="methodology-col">
              <h3>3. 严格边界与年鉴参考</h3>
              <p>
                本观察只比较电价制度本身，严格不做「你家在全国家庭中排第几」等家庭分位排名。顶部「人均×3 折算参考」仅据
                <a
                  href={dataset.yearbookSource.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="editorial-ext-link"
                >
                  《{dataset.yearbookSource.title}》{dataset.yearbookSource.table}
                </a>
                （2023 年全国人均{' '}
                <span className="tnum">{dataset.yearbookSource.national2023}</span>{' '}
                千瓦时/人）作为月度用电标尺参考；所有计算与分享卡片导出均在本地完成，不采集任何用户数据。
              </p>
            </div>
          </div>

          <div className="sources-accordion" id="source-index">
            <button
              type="button"
              className="sources-accordion-trigger"
              aria-expanded={sourcesExpanded}
              data-testid="toggle-sources-index-btn"
              onClick={onToggleSources}
            >
              <span>展开 31 省发改委与电网官方文件索引（{dataset.provinces.length} 省已核验）</span>
              <span className="sources-accordion-chevron" aria-hidden="true">
                {sourcesExpanded ? '收起 −' : '展开 +'}
              </span>
            </button>

            {sourcesExpanded && (
              <div className="sources-index-grid" data-testid="sources-index-grid">
                {dataset.provinces.map((prov) => {
                  const defaultReg =
                    prov.regions.find((item) => item.isDefault) ?? prov.regions[0];
                  const basePrice = defaultReg.seasons[0].tiers[0].price;
                  const firstSource = prov.officialSources[0];
                  return (
                    <div key={prov.code} className="source-index-item">
                      <div className="source-index-top">
                        <strong>{prov.province}</strong>
                        <span className="source-index-price tnum">
                          首档 {formatPrice(basePrice)} 元/度
                        </span>
                      </div>
                      <p className="source-index-meta">
                        {prov.tags.join(' · ')} · {prov.officialSources.length} 条一手来源
                      </p>
                      <p className="source-index-doc">
                        {firstSource?.docNumber || firstSource?.issuer || prov.latestConfirmedDate}
                      </p>
                      <button
                        type="button"
                        className="source-index-open-btn"
                        onClick={(event) => onOpenProvinceDetail(prov.code, event.currentTarget)}
                      >
                        查看{prov.province}官方文件 →
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      <footer className="editorial-footer">
        <div className="editorial-container editorial-footer-inner">
          <p className="editorial-footer-note">
            中国 31 省电价观察 · 2026-12 官方文件核验 · 纯前端静态计算
          </p>
          <div className="editorial-footer-links">
            <a href="#curve">折线</a>
            <a href="#ranking">31 省榜</a>
            <a href="#methodology">口径与来源</a>
            <button
              type="button"
              className="footer-link-btn"
              onClick={onExpandSourcesAndScroll}
            >
              官方来源索引
            </button>
            <a
              href="https://www.ndrc.gov.cn/"
              target="_blank"
              rel="noopener noreferrer"
            >
              国家发改委 ↗
            </a>
          </div>
        </div>
      </footer>
    </>
  );
}

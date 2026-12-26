# 31 省电费排名单页（cn-elec-rank）

## 负责人与工作方式
- 负责人：Personal bot（接需求、派 worker、独立复核、上线、交接 Studio）。
- 数据唯一可信源：`data/tariffs-31.json` 与 `data/yearbook-2024.json`（核验过程与一手官方链接见 `docs/DATA-SOURCES.md`）。任何修改电价数字必须同步更新 `docs/DATA-SOURCES.md` 与 `data/tariffs-31.json` 并跑通 `pnpm test`。
- 计算契约：`specs/CALC-SPEC.md`（函数：`src/lib/tariff-calc.ts` 中的 `calcTieredBill`、`calcProvinceBill`、`rankProvinces`）。

## 开发、测试与部署
- 技术栈：Vite + React + TypeScript（纯静态单页，无后端，本地 Canvas 原生导出分享卡片 PNG）。
- 本地检查：`pnpm test`（计算引擎单元 + 属性 + 回归测试）、`pnpm build`（TypeScript 校验 + 生产构建）。
- 浏览器验收在 124 用同一条 `test-run` 命令构建和检查生产产物，入口、依赖和截图回传见 [浏览器验收](docs/ui/browser-acceptance.md)。
- 线上部署：GitHub Pages（`ResidualBlood/cn-elec-rank`，`.github/workflows/deploy.yml` 推送 `main` 自动构建发布至 `https://residualblood.github.io/cn-elec-rank/`）。
- 回滚：`git revert <commit>` 后推 `main` 触发自动重新部署。

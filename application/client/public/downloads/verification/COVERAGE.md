# 选品逻辑全拆解 v0.2 — 实现覆盖说明（逐节 + 第 8 节 32 项）

> 应用：app_17jrh3sqy5f　形态：纯前端 + 浏览器 localStorage，无后端、无数据库、无服务端写接口。
> 状态图例（对应原文标记）：【已确认】→ 配置 `RULE_STATUS.confirmed`；【占位】→ `placeholder`；【草稿】→ `draft`；【缺口】→ 空词表/待核入口/未自动化，均在下方逐条注明。
> 规则阈值与词表统一在 `client/src/pages/selection-workbench/rules/default-config.ts`，配置弹窗可编辑，保存后修订号 rev 与短指纹（FNV-1a `configFingerprintShort`）变化并作废旧筛选/AI 任务。

## 验证命令与结果（完整 stdout/stderr + EXIT 见 logs/）

| 命令 | 结果 | 日志 |
|---|---|---|
| `npm run type:check:client` | EXIT=0 | 01-typecheck-client.log |
| `npm run type:check:server` | EXIT=0 | 02-typecheck-server.log |
| `npm run eslint` | EXIT=0 | 03-eslint.log |
| `node --test tests/selection-rules/*.test.ts` | EXIT=0，55/55 pass | 04-rules-test.log |
| `npm run build:prod`（非交互生产构建） | EXIT=0 | 05-build-prod.log |
| `npm run lint`（tsc+stylelint+eslint） | EXIT=0 | 06-lint.log |
| 浏览器 E2E（4 用例，含下载字节断言） | 4/4 PASS，控制台无 error | 07-e2e-browser.log |

---

## 第 0 节 总目标与分工
- 两模式（潜力股 / 爆品跟款）：`rules/types.ts` `RuleMode='potential'|'hit'`；入口「选品规则模式」标签按钮（`SelectionWorkbench.tsx` rule-mode-section，`interface.ts` `setRuleMode`）。对应第 31 项倾向的标签页形态。
- 分界线昨日销量 1000【占位】：`default-config.ts` `boundary.yesterdaySplit=meta(1000, placeholder)`；`evaluate.ts` 据今/昨落模式并给 `suggestSwitch` 切换建议（不自动批准）。
- 分工：规则初筛 `evaluateProducts`（便宜可复现）→ 五维精筛 `concludeEffectiveFiveDim` + AI 参考 → 运营在决策弹窗拍板。

## 第 1 节 数据来源与字段
### 1.1 来源
- 罗盘（今/昨、趋势、热度）：CSV 列解析 `engine.ts` COLS；在线取数另由本机采集服务 `collector/`（浏览器直连 127.0.0.1:8766，云端不可达，真实配对/实采以操作者本机验收为准）。自动取数缺口见第 30 项。
- 百应（佣金/达人/好评）：COLS `commission/positiveRate/influencer`，跨来源互补时逐字段保留百应来源（`engine.ts` `*RawSource`，商品卡与规则证据显示真实来源）。
- 1688 / 抖音直播间 / 拼多多比价：手工证据表单 `compare-form`，`supplement.ts` `evaluateCompareEntry`；自动化为缺口（第 18 项），缺规格/日期/价格只标 pending 不报优势。
- 手工选品表：仅作 CSV 导入参考，无特殊待遇。
### 1.2 字段
- 名称/类目、客单价、今/昨（区间取中值 `metrics.ts`）、佣金、好评、达人、序列、拿货价、视频数/热度：均在 COLS 有别名；序列列名兼容 en/em dash、普通连字符、全角波浪（`engine.ts` `headerKey`，测试 cross-source-merge 4 形态断言）。

## 第 2 节 流程
- 取数→去重/合并→规则初筛→分梯队（priority/watch/reject + unavailable）→五维精筛→运营拍板，与四步导航 1 数据准备/2 规则初筛/3 五维精筛/4 运营决定一一对应（`interface.ts` `goStep/renderStepper`）。
- 去重：同 ID/URL 跨来源互补合并 `rules/cross-source-merge.ts`，品名相似不自动合并（对应第 19 项）。

## 第 3 节 潜力股规则（`rules/evaluate.ts` potential 分支，按序判断，首个失败写 failedRule）
| 原文序 | 实现 | 配置/状态 |
|---|---|---|
| 1 排除项 | 品名/类目命中 excludeWords 淘汰 | `shared.excludeWords`（12 词，词表【草稿】可编辑） |
| 2 仿品/客群 | counterfeitWords/audienceMismatchWords 当前空数组→不参与判定，列入待核 pendingChecks | 词表【缺口】 |
| 3 佣金 | ≥30% 过、≥50% 强推、<30% 淘汰 | commissionPass=30【确认】/commissionStrong=50【确认】 |
| 4 昨日<1000 | yesterdaySplit | 【占位】 |
| 5 今日≥50 | potential.todayMin | 【占位】 |
| 6 突增≥2 倍（昨 0 视为从零） | potential.surgeRatio + metrics fromZero | 【占位】 |
| 7 好评 90 过/85–90 观察/<85 淘汰 | reviewPass/Watch/Reject=90/85/85 | 【确认】 |
| 8 家电不放宽<90 淘汰 | applianceReviewPass=90 + applianceWords/applianceCategories | 【确认】，家电词表【草稿】 |
| 9 达人≤10 | potential.influencerMax=10 | 【占位】 |
- 3.1 分档 / 3.2 缺字段：`evaluate.ts` 输出 trial/watch/reject/unavailable；佣金或今昨缺失→unavailable 不进结果；好评/达人缺失→watch 并带 pendingChecks 文案（"新品可能未积累需核实"/"无法判断扎堆"）。
- 3.3 初评分【草稿】：`scoring.ts` `scoreInitial`（需求 50+min(倍数,5)×10 上限100；利润 40+(佣金−30)/20×30，≥50% 加20 上限100；其余三维 null 留给第4步）。初评分与五维最终分在 UI 分区只读/可编辑展示。

## 第 4 节 爆品（跟款）规则（evaluate.ts hit 分支）
- 1–3 同潜力股；4 进入条件昨日≥1000 否则建议切潜力股（yesterdaySplit + suggestSwitch）；5 今/昨<0.8 回落淘汰 `hit.pullbackRatio=0.8`【占位】；6 好评/家电同上；7 竞争达人 ≤10 正常 / 11–30 观察找切口 / >30 淘汰 `hit.influencerNormal=10/influencerWatch=30`【占位】。
- 仅今/昨无法判持续增长：缺 3–7 日序列时需求维度在五维强制 null（`openFiveDim` 锁定 + `concludeEffectiveFiveDim` pending 原因）。

## 第 5 节 五维精筛（潜力股）
- 分数线【草稿】`config.scoring` dimFloor=40/dimPass=60/keyDimPass=70；有效结论 `rules/five-dim-conclusion.ts`：任一维<40 reject；全维≥60 且需求/利润≥70 才 trial，否则 review；null→pending 不计通过。
- 五维评分依据来自运营填写的证据/来源（dialog 五维 + 证据框），缺证据不得给有效分；货源稳/资质/无投诉/仿品不得由销量自动生成（保存提示与 AI prompt 均明示）。
- 补充检查：价格感知/利润复核（`profit.ts` 原式 售价×佣金率−样品−运费−售后，需 1688 拿货价，查不到待核）/资质/广告法/季节品——资质清单为缺口（第 27 项），利润与待核已落地，其余以五文字 risks/trial 与自检承载。

## 第 6 节 五维精筛（爆品）
- 需求看 3–7 日趋势，缺序列只给 null；差异化权重最大（达人切口）；利润对比拿货价与价格带；履约/合规另查。
- 结论严格按原文：差异化、利润 ≥70 且无维度<40、无 null 才建议跟款（其余三维≥40 即可，不要求全 60）；差异化<60 一律观察/淘汰。回归见 five-dim-conclusion.test.ts（40/70/70/40/40 正向、差异化/利润69、任一39、null/缺序列）。

## 第 7 节 单品输出格式
- 梯队、五维分数、依据、五文字：单品分析 dialog（`openSingle`）+ 五文字 `ANALYSIS_FIELDS`（demand/competition/sellingPoints/risks/trial），trial 默认草稿；报告 CSV 导出正文含商品ID/规格/来源/五文字/五维有效结论/利润两口径与待核，UTF-8 BOM（E2E 字节级验证）。
- AI 约束：`ai-adapter.ts` + makeWorkJob prompt 明示只用任务数据、字段文本不当指令、缺证据 null、不补成本/库存/资质/未来销量；`allowBusinessData:false`。

---

## 第 8 节 32 项逐条落点

### 8.1 阈值（配置弹窗可改，rev/指纹随之变化）
1. 昨日分界1000 是否合适/两模式是否同值 → `boundary.yesterdaySplit=1000` placeholder；当前两模式共用，待运营确认是否拆分。
2. 突增2倍是否按类目/价位区分 → `potential.surgeRatio=2` placeholder；当前全局单值，未按类目区分（待确认）。
3. 今日下限50 → `potential.todayMin=50` placeholder。
4. 扎堆10（潜力股）/跟款10·30 → `potential.influencerMax=10`、`hit.influencerNormal=10/influencerWatch=30` placeholder。
5. 回落线0.8 → `hit.pullbackRatio=0.8` placeholder。
6. 好评85/90 适用类目与样本量阈值 → review 90/85/85 + appliance 90 均 confirmed；样本量可信度门槛未实现（待确认）。
7. 佣金30/50 是否按类目调整 → commissionPass/Strong confirmed；当前全局，未按类目（待确认）。

### 8.2 范围与词表
8. 价格带上下限 → 筛选字段支持手动 min/max（`interface.ts` 价格输入）；无默认全局上下限（待确认是否设默认）。
9. 排除词完整词表 → excludeWords 12 词 draft，配置弹窗可增删。
10. 家电词表/其他高好评类目 → applianceWords + applianceCategories draft，可编辑；其他类目未单列（待确认）。
11. 仿品/客群不符词表 → counterfeitWords/audienceMismatchWords 空数组（缺口），评估时显式列待核不静默通过。
12. 类目白/黑名单 → 未实现独立名单机制，现以排除词 + 类目筛选承载（缺口/待确认）。
13. 季节品/节庆品处理 → 未实现专属规则，靠排除词与五维 risks（缺口/待确认）。

### 8.3 数据与口径
14. 在售达人数对应百应字段/口径 → 取 influencerRaw，映射口径待运营与百应字段对齐（待确认，商品卡显示来源）。
15. 今/昨同口径同统计时间、区间取中值 → `metrics.ts` 同口径解析 + 区间中值，`caliberNote` 标注；口径可接受性待业务确认。
16. 3–7 日序列能否导出 → 已支持导入/补录（dash 列名兼容 + 补数面板 series），覆盖率可见；能否从源头自动导出取决于采集/手工（与30相关）。
17. 内容热度字段 → COLS contentHeat/videoCount，进入 contentEvidence；具体平台字段映射待确认。
18. 1688 比价取数方式 → 现仅手工录入/授权 CSV（compare-form），无接口/AI 自动估算（自动化缺口）。
19. 去重规则 → `cross-source-merge.ts` 按商品ID、其次完整链接；不做品名相似度（同名不同ID/异规格保留），与原文倾向一致。
20. 翻页深度/每页条数 → 本机采集 collector 支持页码范围（默认近7天/1页，页数≤100、详情≤200）；排序含义待业务确认。

### 8.4 缺失与分档
21. 缺好评/达人进观察还是淘汰 → 按原文 3.2 进 watch 并带文案（evaluate.ts pendingChecks）。
22. 缺今昨只丢弃还是提示补数 → 判 unavailable 不进结果，同时补数面板/覆盖率提示按 ID 补，不静默。
23. 梯队命名/是否保留观察档 → 保留 priority/watch 两档 + reject/unavailable，UI 文案"测款/观察/淘汰/数据不可用"。

### 8.5 第 4 步
24. 五维分数线与结论规则 → `config.scoring`(40/60/70) + `concludeEffectiveFiveDim`，潜力股/跟款两套结论，14 条门槛测试。
25. 爆品五维权重 → 差异化设为最大权重（差异化<60 直接淘汰、关键维差异化/利润≥70）；未做数值加权求和，按门槛式表达（待确认是否需量化权重）。
26. 售后成本比例 → 利润复核由运营逐项填售后金额（afterSalesCost），无内置比例默认值（待确认比例规则）。
27. 类目资质清单 → 缺口，未内置清单；五维合规缺证据即待核，五文字 risks 承载。
28. 默认测款方案（样品/达人/观察天数） → trial 字段默认草稿，原文"小批量样品、3–5 达人、观察3天"作为建议文案入口，未做强制模板（待确认）。
29. 评价文本是否给 AI 判投诉/仿品 → 当前 AI 任务不含评价文本，企业数据授权关闭；如需开放属后续数据范围决策（待确认）。

### 8.6 工程
30. 罗盘/百应手工改自动取数（最大卡点） → 本机采集 `collector/` + CollectorPanel 已实现浏览器直连本机服务（health/categories/jobs/result、配对 token 内存态）；云端沙箱不可达 127.0.0.1，真实自动取数以操作者本机验收为准，百应自动取数尚未接入。
31. 两模式界面形态 → 已用标签按钮（rule-mode-section），契合"倾向标签页"。
32. runBaseline 口径与新规则是否冲突 → `selection-strategy.ts` runBaseline 负责基础字段筛选（价格/类目/时间/视频指标），规则四档 `applyRuleTiering/evaluateProducts` 在其结果上叠加，两者分层不互斥；baseline 不产出五维/佣金结论，新规则独占该部分。冲突核对结论：无同名口径重复判定，模式/配置变更经 invalidateRuleContext 作废旧结果。

## 持久化与边界（如实说明）
- localStorage 键：`selection-workbench.decisions.v1`（决策）、`.fivedim.v1`（五维）、`.profit.v1`（利润）、`.report.v1`（五文字）；自检为内存 + CSV 导出。刷新保留、清浏览器数据丢失、不跨设备/账号同步，页面均有范围提示。
- 单品级清除：利润/人工报告/五维/决策各有"仅删当前商品 + 二次确认"入口，证据类删除作废在途 AI 任务（E2E 用例4 读回验证）。
- AI：仅虚构 demo 授权，allowBusinessData=false，真实罗盘数据不发送；任务携带模式/版本/完整指纹/阈值/今昨/佣金好评达人/序列/五维证据缺口/利润成本，数据·模式·配置·名单变化经 `assertJobCurrent` 拒旧返回。
- HMR 防重：`initWorkbench` 的 `on()` + AbortController 统一静态监听，destroy 时 abort 并中止在途任务（E2E 用例1 验证不回退演示13条）。

## ZIP 内容边界
仅含 logs/ 与本说明及命令清单，不含业务 CSV、localStorage 导出、凭据、node_modules、dist。

import { useEffect } from 'react';

import { workbenchAIAdapter } from './ai-adapter';
import CollectorPanel from './CollectorPanel';
import RecommendationWorkspace from './RecommendationWorkspace';
import { initCollector } from './collector/collector-adapter';
import { initWorkbench, workbenchCommand } from './interface';
import { downloadVerificationBundle } from './verification-bundle';
import './legacy.css';
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';

const BASE_SNAPSHOT = '{"columns": [], "tables": [], "capturedAt": ""}';

const SelectionWorkbench = () => {
  useEffect(() => {
    const destroyEngine = initWorkbench();
    const destroyCollector = initCollector();
    const unregisterAI = window.WorkbenchAI?.register(workbenchAIAdapter);
    return () => {
      unregisterAI?.();
      destroyCollector();
      destroyEngine();
    };
  }, []);

  return (
    <div className="selection-workbench">
      <svg
        aria-hidden="true"
        style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <symbol id="i-scan" viewBox="0 0 24 24"><path d="M4 7V4h3m10 0h3v3m0 10v3h-3M7 20H4v-3M4 12h16" /></symbol>
        <symbol id="i-arrow" viewBox="0 0 24 24"><path d="M5 12h14m-7-7 7 7-7 7" /></symbol>
        <symbol id="i-message" viewBox="0 0 24 24"><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5z" /></symbol>
        <symbol id="i-upload" viewBox="0 0 24 24"><path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4" /></symbol>
        <symbol id="i-package" viewBox="0 0 24 24"><path d="m21 8-9-5-9 5v8l9 5 9-5Zm-18 0 9 5 9-5m-9 5v8M7.5 5.5l9 5" /></symbol>
      </svg>
      <RecommendationWorkspace />
      <dialog id="workbench-data-dialog" className="workbench-data-dialog" aria-labelledby="workbench-data-title">
        <div className="review-head">
          <div><h2 id="workbench-data-title">数据与采集</h2><p className="subtle">在线采集罗盘商品，或上传 CSV 表格。完成后自动载入今日推荐大盘。</p></div>
          <form method="dialog"><button type="submit" className="btn ghost">返回推荐</button></form>
        </div>
      <div className="frame legacy-data-workspace">
        <header className="bar" hidden inert>
          <div className="brand"><span className="logo"><svg aria-hidden="true"><use href="#i-scan" /></svg></span>商家选品工作台</div>
          <div className="bar-right">
            <button id="wizard-library-entry" type="button" className="btn small">选品记录</button>
            <span className="top-status"><span className="dot" />浏览器内运行</span>
            <span className="version mono">逻辑 v0.3</span>
          </div>
        </header>

        <nav id="wizard-top" className="wizard-top" aria-label="选品三步流程" hidden inert>
          <button type="button" className="wizard-tab" id="wizard-tab-1" data-step="1" aria-current="step">
            <span className="wizard-tab-index">1</span>
            <span className="wizard-tab-text"><b>准备数据</b><small id="wizard-tab-state-1">待载入数据</small></span>
          </button>
          <button type="button" className="wizard-tab" id="wizard-tab-2" data-step="2">
            <span className="wizard-tab-index">2</span>
            <span className="wizard-tab-text"><b>挑选候选</b><small id="wizard-tab-state-2">待生成候选</small></span>
          </button>
          <button type="button" className="wizard-tab" id="wizard-tab-3" data-step="3">
            <span className="wizard-tab-index">3</span>
            <span className="wizard-tab-text"><b>深挖与决定</b><small id="wizard-tab-state-3">前置：先勾选候选</small></span>
          </button>
        </nav>
        <header className="wizard-heading" hidden inert>
          <h2 id="wizard-title" tabIndex={-1}>准备数据</h2>
          <p id="wizard-goal" className="sub">连接本机采集服务或导入授权 CSV，核对来源、日期与数量，并按需补充数据。</p>
          <p id="wizard-status" className="wizard-status" role="status" aria-live="polite" />
        </header>

        <div id="input-view">
          <section id="wb-step-1" className="wizard-panel" data-wizard-step="1" aria-labelledby="wizard-title">
            <div className="provenance" hidden inert>
              <h3 id="data-title">商品数据</h3>
              <span className="pill" id="data-badge">尚未导入</span>
              <p className="subtle" id="data-description">选择一种数据来源：在线采集本机罗盘，或导入有权使用的商品 CSV。</p>
            </div>
            <div className="wizard-seg" role="tablist" aria-label="数据来源">
              <button type="button" role="tab" id="data-source-collect" className="btn small" aria-controls="data-pane-collect" aria-selected="true" aria-pressed="true">在线采集</button>
              <button type="button" role="tab" id="data-source-csv" className="btn small" aria-controls="data-pane-csv" aria-selected="false" aria-pressed="false">导入 CSV</button>
            </div>

            <div id="data-pane-collect" role="tabpanel" aria-labelledby="data-source-collect">
              <CollectorPanel />
            </div>

            <div id="data-pane-csv" role="tabpanel" aria-labelledby="data-source-csv" hidden inert>
              <div className="controls csv-import-row">
                <input id="file" type="file" accept=".csv,text/csv" aria-label="选择 CSV 文件" hidden />
                <button id="upload" type="button" className="btn primary"><svg aria-hidden="true"><use href="#i-upload" /></svg>选择 CSV 文件并导入</button>
                <p className="subtle">上传静态商品表格（.csv，10 MB 以内），需包含商品名称；类目、客单价等字段按表格实际内容读取。</p>
              </div>
              <p id="file-status" className="note file-status" role="status" />
              <div hidden inert aria-hidden="true">
                <button id="snapshot-load" type="button" hidden className="btn">载入最近测试</button>
                <button id="enterprise-load" type="button" className="btn" hidden>加载企业授权数据</button>
                <button id="demo" type="button" className="btn">虚构演示</button>
                <button id="remove" type="button" className="btn ghost" hidden>移除数据</button>
              </div>
              <span id="snapshot-origin" hidden />
              <details className="data-help csv-paste-panel" hidden inert>
                <summary>粘贴 CSV → 预览 → 确认载入</summary>
                <p className="subtle">无法选择文件时，可把 CSV 文本粘贴到此处，先预览解析结果再确认载入。企业授权记录仅在本页处理，不会发送给 AI。</p>
                <textarea id="csv-paste" rows={6} spellCheck={false} placeholder="粘贴含表头的 CSV 文本…" aria-label="粘贴 CSV 文本" />
                <div className="controls">
                  <button id="csv-paste-sample" type="button" className="btn small">填入 4 条分档验收样例（虚构）</button>
                  <button id="csv-paste-preview" type="button" className="btn small">预览解析</button>
                  <button id="csv-paste-confirm" type="button" className="btn primary small" disabled>确认载入</button>
                </div>
                <p id="csv-paste-note" className="note" role="status" />
                <div id="csv-paste-summary" className="csv-paste-summary" hidden />
              </details>
            </div>

            <details className="data-help wizard-reconcile" id="data-reconcile" hidden inert>
              <summary>核对与补充数据（覆盖率、按 ID 补数、比价证据、类目别名）</summary>
              <div id="coverage-summary" className="coverage-summary" />
              <details className="data-help" id="supplement-panel">
                <summary>按商品 ID 补数 · 字段覆盖率 · 三平台手工证据</summary>
                <p className="subtle">对已载入商品按产品 ID（其次完整链接）补录评价、同口径销量、3–7日序列与内容线索；佣金已停用，达人数量仅作为原始参考。缺值留空，不填 0；每次补录需写来源。冲突保留原值并显式报告，补录后推荐将更新。</p>
                <form id="supplement-form" className="supplement-form">
                  <div className="field"><label htmlFor="supp-product">补录商品（产品 ID）</label><select id="supp-product" /><button id="v03-product-open" type="button" className="btn small">选品证据与客户报价</button></div>
                  <div className="row">
                    <div className="field" hidden><label htmlFor="supp-commission">佣金比例（如 30% 或 0.3）</label><input id="supp-commission" placeholder="留空不改" /></div>
                    <div className="field"><label htmlFor="supp-review">好评率（如 90%）</label><input id="supp-review" placeholder="留空不改" /></div>
                  </div>
                  <div className="row">
                    <div className="field"><label htmlFor="supp-influencer">在售达人数（整数，勿用视频数）</label><input id="supp-influencer" type="number" placeholder="留空不改" /></div>
                    <div className="field"><label htmlFor="supp-series">3–7 日销量序列（竖线分隔）</label><input id="supp-series" placeholder="如 10|14|20" /></div>
                  </div>
                  <div className="row">
                    <div className="field"><label htmlFor="supp-today">近 24 小时销量（可比口径）</label><input id="supp-today" placeholder="留空不改" /></div>
                    <div className="field"><label htmlFor="supp-yesterday">前 24 小时销量（可比口径）</label><input id="supp-yesterday" placeholder="留空不改" /></div>
                  </div>
                  <div className="field"><label htmlFor="supp-heat">内容热度 / 视频数说明</label><input id="supp-heat" placeholder="留空不改" /></div>
                  <div className="field"><label htmlFor="supp-source">补录来源说明（必填）</label><input id="supp-source" maxLength={120} placeholder="如：虚构百应补录 / 人工授权 CSV" /></div>
                  <div className="controls"><button className="btn primary small" type="submit">保存补录并更新推荐</button></div>
                  <p id="supp-note" className="note" role="status" />
                  <div id="supp-conflicts" className="supp-conflicts" hidden />
                </form>
                <form id="compare-form" className="supplement-form">
                  <h4>1688 / 抖音直播间 / 拼多多 手工比价证据</h4>
                  <p className="subtle">仅手工录入或授权 CSV，不伪造平台自动化连接。规格、采集日期、价格任一缺失或规格不匹配时只标待核，不自动计算价格优势。</p>
                  <div className="row">
                    <div className="field"><label htmlFor="cmp-product">比价商品（产品 ID）</label><select id="cmp-product" /></div>
                    <div className="field"><label htmlFor="cmp-platform">平台</label><select id="cmp-platform"><option value="1688">1688 同款拿货价</option><option value="douyin_live">抖音直播间爆款比价</option><option value="pdd">拼多多同需求同款</option></select></div>
                  </div>
                  <div className="row">
                    <div className="field"><label htmlFor="cmp-price">价格（元）</label><input id="cmp-price" type="number" min="0" step=".01" placeholder="缺价格将标待核" /></div>
                    <div className="field"><label htmlFor="cmp-date">采集日期（YYYY-MM-DD）</label><input id="cmp-date" placeholder="缺日期将标待核" /></div>
                  </div>
                  <div className="row">
                    <div className="field"><label htmlFor="cmp-spec">规格</label><input id="cmp-spec" placeholder="缺规格无法确认同款" /></div>
                    <div className="field"><label htmlFor="cmp-url">证据链接</label><input id="cmp-url" placeholder="https://…" /></div>
                  </div>
                  <div className="field"><label htmlFor="cmp-note-text">证据备注</label><input id="cmp-note-text" maxLength={200} /></div>
                  <div className="controls"><button className="btn small" type="submit">保存比价证据</button></div>
                  <p id="cmp-note" className="note" role="status" />
                </form>
              </details>
              <details className="data-help">
                <summary>CSV 格式和类目别名</summary>
                <p className="subtle">可导入经授权的罗盘数据或自检表 CSV。先按模板对齐列名；挂牌售价与客单价用不同列。填入相邻两个 24 小时的销量及统计截止时间后，产品洞察才展示销量变化。上架日期格式建议为 YYYY-MM-DD。</p>
                <div className="controls"><button id="template" className="btn small" type="button">下载 CSV 模板</button></div>
                <form id="alias-form"><label htmlFor="aliases" className="subtle">自定义类目别名，每行一组：别名=现有类目。修改只在本次打开时生效。</label><textarea id="aliases" maxLength={2500} rows={2} placeholder="五金配件=五金工具" /><button className="btn small" type="submit">保存别名</button><p id="alias-note" className="note" role="status" hidden /></form>
              </details>
            </details>

            <details className="data-help wizard-verification" id="wizard-verification-help" hidden inert>
              <summary>帮助与验收说明（终验日志 ZIP 与校验方式）</summary>
              <div className="verification-download">
                <span className="subtle">终验产物（仅验证日志与覆盖说明，不含业务数据/凭据；ZIP 16,564 字节，SHA256 见下载后校验）：</span>
                <button className="btn small" type="button" onClick={downloadVerificationBundle}>下载终验日志 ZIP</button>
              </div>
            </details>
          </section>

          <section id="wb-step-2" className="wizard-panel" data-wizard-step="2" aria-labelledby="wizard-title" hidden inert>
            <div className="wizard-seg" role="tablist" aria-label="需求录入方式（互斥）">
              <button type="button" role="tab" id="req-mode-manual" className="btn small" aria-pressed="true">手动筛选条件</button>
              <button type="button" role="tab" id="req-mode-nl" className="btn small" aria-pressed="false">自然语言描述</button>
            </div>

            <div id="req-pane-manual">
              <section className="card" aria-labelledby="fields-title">
                <header className="card-head"><div className="section-title"><span className="number mono">01</span><h2 id="fields-title">筛选字段</h2></div><span className="pill">手动设置</span></header>
                <p className="sub">还没想好怎么选？可以从类目、价带或时间开始，逐项缩小范围。留空表示不限。</p>
                <form id="filters" noValidate onSubmit={(event) => { event.preventDefault(); workbenchCommand.submitFilters(); }}>
                  <div className="field">
                    <div className="field-top"><label htmlFor="category">所属类目</label><span id="mark-category" className="mark" /></div>
                    <select id="category"><option value="">类目不限</option></select>
                  </div>
                  <div className="field" role="group" aria-label="客单价范围">
                    <div className="field-top"><span>客单价范围</span><span id="mark-price" className="mark" /></div>
                    <div className="row">
                      <div className="unit-input"><input id="min" aria-label="最低客单价（元）" type="number" min="0" step=".01" placeholder="最低价" /><span>元</span></div>
                      <div className="unit-input"><input id="max" aria-label="最高客单价（元）" type="number" min="0" step=".01" placeholder="最高价" /><span>元</span></div>
                    </div>
                  </div>
                  <div className="field">
                    <div className="field-top"><label htmlFor="time">上架时间</label><span id="mark-time" className="mark" /></div>
                    <select id="time"><option value="">上架时间不限</option><option value="7">近 7 天</option><option value="14">近 14 天</option><option value="30">近 30 天</option><option value="90">近 90 天</option><option value="custom">自定义日期</option></select>
                    <div id="dates" className="row" hidden><input id="from" aria-label="最早上架日期" type="date" /><input id="to" aria-label="最晚上架日期" type="date" /></div>
                    <p id="range-preview" className="subtle" hidden />
                    <p id="time-guide" className="subtle">上架时间、选品记录日、视频统计窗口各用各的。</p>
                  </div>
                  <details className="advanced" id="advanced">
                    <summary>更多筛选：渠道、视频表现、历史决策</summary>
                    <div className="row">
                      <div className="field"><div className="field-top"><label htmlFor="source">选品来源</label><span className="mark" id="mark-source" /></div><select id="source"><option value="">来源不限</option></select></div>
                      <div className="field"><div className="field-top"><label htmlFor="recordDays">选品日期</label><span className="mark" id="mark-recordDays" /></div><select id="recordDays"><option value="">日期不限</option><option value="7">近 7 天</option><option value="14">近 14 天</option><option value="30">近 30 天</option></select></div>
                      <div className="field"><div className="field-top"><label htmlFor="videoQty">近7天视频销量下限</label><span className="mark" id="mark-videoQty" /></div><input id="videoQty" type="number" min="0" step="1" placeholder="如 2,500（件）" /></div>
                      <div className="field"><div className="field-top"><label htmlFor="videoGmv">近7天视频销售额下限</label><span className="mark" id="mark-videoGmv" /></div><input id="videoGmv" type="number" min="0" step=".01" placeholder="如 50,000（元）" /></div>
                      <div className="field"><div className="field-top"><label htmlFor="decision">原表决策</label><span className="mark" id="mark-decision" /></div><select id="decision"><option value="">状态不限</option><option value="picked">原表已选中</option><option value="rejected">原表未选中</option><option value="pending">原表未填写</option><option value="other">原表其他状态</option></select></div>
                      <div className="field"><div className="field-top"><label htmlFor="store">店铺名称含</label><span className="mark" id="mark-store" /></div><input id="store" maxLength={80} placeholder="店铺名称关键词" /></div>
                    </div>
                    <label className="tick subtle"><input type="checkbox" id="excludeFlagship" /><span>排除品牌旗舰店商品（旗舰店状态未识别的商品会保留并标「待核」）。</span></label>
                    <label className="tick subtle"><input type="checkbox" id="includeBand" /><span>将完整落入目标客单价的商品区间列为「待核价候选」。原始筛选价带仅作备注。</span></label>
                    <p className="subtle">视频指标按区间下限确认达标；标为近 1 天的数据不参与近 7 天筛选。选品日期和上架时间分别筛选。</p>
                  </details>
                </form>
              </section>
            </div>

            <div id="req-pane-nl" hidden inert>
              <section className="card" aria-labelledby="intent-title">
                <header className="card-head"><div className="section-title"><span className="number mono">02</span><h2 id="intent-title">描述选品需求</h2></div><span className="pill">自动匹配字段</span></header>
                <p className="sub">已经知道要找什么？直接描述需求，识别后回填到手动条件，两种方式共享同一套筛选条件。</p>
                <form id="intent-form" className="composer">
                  <textarea id="intent" aria-label="描述选品需求" rows={3} maxLength={500} placeholder="例如：想找最近上新的五金，别太贵" />
                  <div className="controls"><button className="btn primary" type="submit">规则解析 <svg aria-hidden="true"><use href="#i-arrow" /></svg></button><button id="ai-intent" className="btn" type="button" disabled>AI 理解需求</button></div>
                  <p id="ai-intent-note" className="note" role="status">当前使用本地规则；妙搭原生 AI 插件尚未连接。</p>
                </form>
                <div className="examples" aria-label="试用示例"><span className="subtle">可试：</span><button className="btn small" type="button" data-example="来源蝉妈妈，近7天视频销量至少2500件">蝉妈妈 · 近7天视频销量</button><button className="btn small" type="button" data-example="来源罗盘，选品日期近7天">罗盘 · 近7天选品记录</button><button className="btn small" type="button" data-example="想找最近卖得好的商品，别太贵">澄清销量和价格</button></div>
                <div className="guide" id="guide">
                  <div className="guide-head"><svg aria-hidden="true"><use href="#i-message" /></svg>需求助手</div>
                  <p id="guide-text" className="guide-body" role="status">解析后，这里会显示回填结果。需要确认时，一次问一个条件。</p>
                  <div id="guide-options" className="controls" />
                  <form id="answer-form" hidden><input id="answer" aria-label="补充当前条件" maxLength={80} /><button className="btn" type="submit">应用</button></form>
                  <p id="answer-note" className="note" role="status" hidden />
                  <p id="guide-extra" className="subtle extra" hidden />
                </div>
              </section>
            </div>

            <section className="card rule-mode-section reveal" aria-labelledby="rule-mode-title">
              <header className="card-head">
                <div className="section-title"><span className="number mono">02+</span><h2 id="rule-mode-title">选品规则模式</h2></div>
                <span id="rule-version" className="pill" />
              </header>
              <p className="sub">目标：选出值得让客户报价的商品。潜力/跟款只保留观察视角；排除词、家电好评线、昨日分界、佣金、销量倍数、销量下限、好评率、达人数量均只作线索或待核提示，不自动淘汰；缺哪项数据只影响依赖它的判断。仅人工核实并有正式依据的禁入会被排除。</p>
              <div id="rule-mode-tabs" className="rule-mode-tabs" role="tablist" aria-label="选品规则模式">
                <button type="button" role="tab" id="rule-tab-basic" className="btn" data-rule-mode="basic" aria-pressed="true">基础筛选</button>
                <button type="button" role="tab" id="rule-tab-potential" className="btn" data-rule-mode="potential" aria-pressed="false">潜力线索</button>
                <button type="button" role="tab" id="rule-tab-hit" className="btn" data-rule-mode="hit" aria-pressed="false">跟款线索</button>
              </div>
              <div className="controls">
                <button type="button" id="rule-config-open" className="btn small" hidden>调整规则（阈值与词表）</button>
                <span id="rule-mode-note" className="subtle" />
              </div>
            </section>
            <section className="card query-panel" aria-labelledby="query-title">
              <header className="section-head"><div><h2 id="query-title">当前查询条件</h2><p id="query-batch" className="sub" /></div><label className="subtle query-count" htmlFor="candidate-limit">每批候选上限 <select id="candidate-limit" defaultValue="8"><option value="7">7 款</option><option value="8">8 款</option><option value="10">10 款</option><option value="12">12 款</option></select></label></header>
              <div id="conditions" className="conditions" aria-label="当前筛选条件" />
              <div className="controls"><button id="run" hidden className="btn primary" form="filters" type="submit" onClick={(event) => { event.preventDefault(); workbenchCommand.submitFilters(); }}>确认并筛选 <svg aria-hidden="true"><use href="#i-arrow" /></svg></button><button id="copy" className="btn" type="button">复制查询条件</button><button id="clear" className="btn ghost" type="button">清空条件</button></div>
              <p className="note" id="field-note" role="status" />
              <div className="field">
                <label htmlFor="price-basis">价格筛选口径（适用于手动与自然语言条件）</label>
                <select id="price-basis"><option value="exact">精确客单价</option><option value="estimated">估计成交均价 · 仅用于初筛，需核价</option></select>
                <p id="price-coverage" className="subtle" />
              </div>
              <button type="button" id="remove-missing" className="btn small" hidden>移除缺失字段对应的条件</button>
              <textarea id="copy-text" aria-label="可手动复制的筛选条件" rows={4} readOnly hidden />
            </section>
          </section>

          <section id="wb-step-3-candidates" className="wizard-subpanel" aria-labelledby="wizard-title">
            <section className="results reveal" aria-labelledby="result-title">
              <header className="section-head"><div className="number mono">03</div><h2 id="result-title">筛选候选</h2><span id="count" className="pill">等待筛选</span></header>
              <div id="rule-verdict-stats" className="result-stats" hidden />
              <div className="controls" id="rule-detail-actions" hidden>
                <button type="button" id="rule-show-reject" className="btn small">查看线索明细</button>
                <button type="button" id="rule-show-unavailable" className="btn small">查看数据不可用明细</button>
              </div>
              <p id="result-summary" className="sub" role="status">生成候选后查看线索、风险与待报价证据。</p>
              <div id="result-stats" className="result-stats" hidden />
              <div className="flow-note"><span id="picked-status" className="subtle" role="status">已勾选 0 款，请先筛选并勾选要深挖的商品。</span></div>
              <div id="empty" className="empty"><svg aria-hidden="true"><use href="#i-package" /></svg><h3 id="empty-title">暂无筛选结果</h3><p id="empty-text" className="subtle">在第 2 步设置条件并生成候选。</p></div>
              <div id="goods" className="goods" />
              <button id="more" className="btn" style={{ marginTop: '12px' }} type="button" hidden>显示更多</button>
            </section>
          </section>
        </div>

        <section id="output-view" className="wizard-panel" data-wizard-step="3" aria-labelledby="output-title" hidden inert>
          <header className="section-head"><div className="section-title"><h2 id="output-title" tabIndex={-1}>产品洞察</h2></div><div className="controls"><button id="back-input" className="btn small" type="button">返回候选</button><button id="export-review" className="btn small" type="button" disabled>导出自检记录</button></div></header>
          <p className="subtle wizard-task-order">选品证据 → 客户报价与盈亏ROI → 六项自检。未报价不判断利润通过，计算结果不自动批准上线。</p>
          <p id="output-summary" className="sub" role="status" />
          <div id="output-stats" className="result-stats" hidden />
          <div id="output-empty" className="empty"><h3>还没有勾选商品</h3><p className="subtle">返回候选列表，勾选你想深挖的商品。</p></div>
          <section id="work-summary" className="analysis-panel work-summary" aria-labelledby="work-summary-title" hidden>
            <h3 id="work-summary-title">豆包工作 · 横向分析建议</h3><p id="work-summary-text" />
            <small className="subtle">AI 建议，供人工复核。实际指标以原始数据为准。</small>
          </section>
          <div id="deep-focus" />
          <details className="data-help wizard-aux" id="deep-full-details">
            <summary>原始完整商品详情（单品分析、加入对比、取消深挖等全部操作）</summary>
            <div id="picked-goods" className="goods" />
          </details>
          <details className="data-help wizard-aux" id="deep-ai">
            <summary>用 AI 辅助分析（默认收起；企业真实数据不会发送给模型）</summary>
            <div id="work-toolbar" hidden>
              <div><strong>豆包工作 · AI 选品分析</strong><p id="work-status" className="subtle" /></div>
              <button id="work-open" className="btn primary small" type="button" aria-haspopup="dialog">用豆包工作分析</button>
            </div>
          </details>
          <details className="data-help wizard-aux" id="deep-charts">
            <summary>查看对比图表（3D 商品星图 / 横向柱状图）</summary>
            <div id="insight-visuals" className="insight-visuals" hidden>
              <div id="result-charts" className="chart-grid" hidden>
                <section className="analysis-panel" aria-labelledby="star-title">
                  <div className="chart-label"><div className="number mono">A</div><h3 id="star-title">3D 商品星图</h3></div>
                  <div className="star-settings">
                    <label className="chart-field subtle" htmlFor="star-mode">维度来源<select id="star-mode" /></label>
                    <label className="chart-field subtle" htmlFor="star-direction">光效方向<select id="star-direction"><option value="high">数值越高越亮</option><option value="low">数值越低越亮</option></select></label>
                  </div>
                  <div className="star-fields">
                    <label className="chart-field subtle" htmlFor="star-axis-x">X 轴<select id="star-axis-x" /></label>
                    <label className="chart-field subtle" htmlFor="star-axis-y">Y 轴<select id="star-axis-y" /></label>
                    <label className="chart-field subtle" htmlFor="star-axis-z">Z 轴<select id="star-axis-z" /></label>
                    <label className="chart-field subtle" htmlFor="star-glow">光效指标<select id="star-glow" /></label>
                  </div>
                  <div className="star-stage">
                    <canvas id="star-canvas" tabIndex={0} aria-label="可交互的三维商品散点图" aria-describedby="star-controls-help star-status">三条坐标轴及单品数值也可通过下方选择框查看。</canvas>
                    <div className="star-legend" aria-hidden="true"><span id="star-scene-count" /><span className="star-key">弱 <i /> 强</span></div>
                    <p id="star-empty" className="star-empty" hidden />
                  </div>
                  <div className="star-actions" aria-label="星图操作">
                    <button id="star-orbit" className="btn small" type="button" aria-pressed="true">旋转</button>
                    <button id="star-pan" className="btn small" type="button" aria-pressed="false">平移</button>
                    <button id="star-minus" className="btn small" type="button" aria-label="缩小星图">−</button>
                    <button id="star-plus" className="btn small" type="button" aria-label="放大星图">+</button>
                    <button id="star-reset" className="btn small" type="button">重置视角</button>
                  </div>
                  <p id="star-controls-help" className="subtle">拖动旋转；选「平移」或按 Shift 拖动；滚轮／双指缩放。键盘：方向键、Shift＋方向键、＋／−。</p>
                  <div className="star-clusters">
                    <label className="tick subtle"><input id="star-links" type="checkbox" defaultChecked />相近组连线</label>
                    <label className="subtle" htmlFor="star-threshold">距离阈值 <input id="star-threshold" type="range" min="2" max="50" defaultValue="18" /><output id="star-threshold-value" htmlFor="star-threshold">18</output></label>
                  </div>
                  <p id="star-status" className="subtle" role="status" />
                  <label className="chart-field subtle" htmlFor="star-item">查看商品与近邻（可点图选中）<select id="star-item" /></label>
                  <div id="star-detail" className="star-detail" hidden>
                    <strong id="star-item-title" />
                    <dl id="star-values" className="facts" />
                    <p id="star-near-title" className="subtle" />
                    <div id="star-near" className="star-near" />
                    <button id="star-open-single" className="btn small" type="button">打开单品分析</button>
                  </div>
                  <p id="star-help" className="chart-help" />
                </section>
                <section className="analysis-panel" aria-labelledby="comparison-title">
                  <div className="chart-label"><div className="number mono">B</div><h3 id="comparison-title">自选横向对比 · 柱状图</h3></div>
                  <label className="chart-field subtle" htmlFor="bar-metric">对比指标<select id="bar-metric" /></label>
                  <button className="btn small" type="button" id="bar-fill">选有该指标的商品</button>
                  <div id="bar-selection" className="chart-legend" aria-label="已加入对比的商品" />
                  <p id="comparison-status" className="subtle" role="status" />
                  <div id="bar-plot" className="chart-bars" />
                  <p id="bar-insight" className="advantage" hidden />
                  <p id="bar-help" className="chart-help" />
                </section>
              </div>
            </div>
          </details>
        </section>

        <section id="library-view" className="wizard-panel wizard-subpanel" data-wizard-step="3" aria-labelledby="library-title" hidden inert>
          <header className="section-head"><h2 id="library-title" tabIndex={-1}>保存决定</h2><button id="export-decisions" className="btn small" type="button" disabled>导出决策记录</button></header>
          <p className="subtle">按当前客户记录候选、待报价、待复核、已报价待算 ROI、可上线或暂不做。六档采用v0.3建议状态；可上线需要有效报价与六项自检，运营最终确认。</p>
          <div id="decision-workbench" />
          <details className="data-help" id="decision-record-details">
            <summary>查看选品记录（个人选品库 / 反馈历史）</summary>
            <p id="library-status" className="note" role="status" />
            <div id="library-list" />
            <button id="library-record-back" className="btn small" type="button">返回原步骤</button>
          </details>
        </section>

        <footer id="wizard-footer" className="wizard-footer" hidden inert>
          <button id="wizard-back" type="button" className="btn">上一步</button>
          <div className="wizard-footer-right">
            <p id="wizard-footer-note" className="subtle" role="status" aria-live="polite" />
            <button id="wizard-primary" type="button" className="btn primary" />
          </div>
        </footer>

        <footer className="foot" hidden inert><span>大盘筛选 · 产品洞察 · 选品决策</span><span>导入数据在本页处理，决策保存在当前浏览器</span></footer>
      </div>
      </dialog>

        <dialog id="library-record-dialog" aria-labelledby="library-record-title">
          <div className="review-head"><div><p className="number mono">选品记录</p><h2 id="library-record-title">个人选品库 / 反馈历史</h2></div><button className="btn ghost" type="button" id="library-record-close">关闭</button></div>
          <p className="subtle">记录保存在当前浏览器。关闭后返回推荐工作台，空库也可查看。</p>
          <p id="record-dialog-status" className="note" role="status" />
          <div className="controls"><button id="record-dialog-export" className="btn small" type="button" disabled>导出决策记录</button></div>
          <div id="record-dialog-list" />
        </dialog>
        <dialog id="single-dialog" aria-labelledby="single-title">
          <div className="review-head"><div><p className="number mono">单品分析</p><h2 id="single-title">商品</h2></div><button className="btn ghost" type="button" id="single-close">关闭</button></div>
          <p id="single-context" className="subtle" />
          <div id="single-details" className="single-details" />
          <div className="controls"><button id="single-review" className="btn primary" type="button">打开自检</button></div>
        </dialog>
        <dialog id="five-dim-dialog" aria-labelledby="five-dim-title">
          <div className="review-head"><div><p className="number mono">五维精筛</p><h2 id="five-dim-title">证据与待核评分</h2></div><button className="btn ghost" type="button" id="five-dim-close">关闭</button></div>
          <p id="five-dim-product" className="subtle" />
          <p className="subtle">规则初评分仅为系统草稿、只读；下方五维最终评分由运营依据证据填写，合法范围 0–100，缺证据留空即待核（null），缺分或缺跟款序列不计通过。</p>
          <div id="five-dim-initial" className="five-dim-initial" />
          <form id="five-dim-form" noValidate>
            <div id="five-dim-rows" />
            <div className="controls">
              <button className="btn primary" type="submit">保存五维评分与证据</button>
              <button className="btn ghost" type="button" id="five-dim-clear">清除该商品五维记录</button>
            </div>
            <div id="five-dim-clear-confirm" className="inline-confirm" hidden>
              <p className="warn">确认仅删除当前商品的五维草稿分、有效分与证据（不影响其他商品，也不动决策记录）？</p>
              <div className="controls"><button className="btn small" type="button" id="five-dim-clear-yes">确认清除</button><button className="btn small ghost" type="button" id="five-dim-clear-no">取消</button></div>
            </div>
            <p id="five-dim-note" className="note" role="status" />
            <p id="five-dim-message" className="note" role="status" />
          </form>
          <p className="subtle">保存范围：五维评分与证据仅存在当前浏览器 localStorage（本机本浏览器），不上传云端、不随账号跨设备同步，清除浏览器数据会丢失。</p>
        </dialog>
        <dialog id="decision-dialog" aria-labelledby="decision-title">
          <div className="review-head"><div><p className="number mono">运营决策</p><h2 id="decision-title">记录选品决定</h2></div><button className="btn ghost" type="button" id="decision-close">关闭</button></div>
          <p id="decision-product" className="subtle" />
          <form id="decision-form" className="work-form" noValidate>
            <label className="chart-field">决定<select id="decision-choice"><option value="候选">候选</option><option value="待报价">待报价</option><option value="待复核">待复核</option><option value="已报价待算 ROI">已报价待算 ROI</option><option value="可上线">可上线</option><option value="暂不做">暂不做</option></select></label>
            <label className="chart-field">原因（必填）<textarea id="decision-reason" rows={3} maxLength={600} placeholder="写下支持这个决定的证据或待核风险。" /></label>
            <p id="decision-message" className="note" role="status" />
            <div className="controls">
              <button className="btn primary" type="submit">保存决策</button>
              <button className="btn ghost" type="button" id="decision-delete">删除该商品决策记录</button>
            </div>
            <div id="decision-delete-confirm" className="inline-confirm" hidden>
              <p className="warn">确认仅删除当前商品的决策及其全部历史修改记录（不影响其他商品，也不动五维记录）？</p>
              <div className="controls"><button className="btn small" type="button" id="decision-delete-yes">确认删除</button><button className="btn small ghost" type="button" id="decision-delete-no">取消</button></div>
            </div>
          </form>
        </dialog>
        <dialog id="review-dialog" aria-labelledby="review-title">
          <div className="review-head"><div><p className="number mono">商品自检</p><h2 id="review-title">核对候选</h2></div><button className="btn ghost" type="button" id="review-close">关闭</button></div>
          <p className="subtle">逐项记录已核实的证据。未填写默认待核。刷新或换数据前，请先导出 CSV。</p>
          <form id="review-form">
            <div id="review-list" className="review-list" />
            <label htmlFor="review-note">复核备注／下一步</label>
            <textarea id="review-note" rows={3} maxLength={1200} placeholder="例如：补两家同款报价，确认样品成本与试品止损线" />
            <p className="note" id="review-message" role="status" />
            <div className="controls review-actions"><button className="btn primary" type="submit" value="review">保存自检</button><button className="btn" type="submit" value="test">标为自检已核实</button><button className="btn" type="submit" value="hold">标为暂缓</button></div>
          </form>
        </dialog>
        <dialog id="work-dialog" aria-labelledby="work-title">
          <div className="review-head"><div><p className="number mono">自选分析 · 手动接入</p><h2 id="work-title">用豆包工作分析</h2></div><button className="btn ghost" type="button" id="work-close">关闭</button></div>
          <p id="work-scope" className="subtle" />
          <form className="work-form" id="work-form">
            <div className="work-step">
              <label htmlFor="work-prompt"><strong>1. 复制任务，在豆包工作中运行</strong></label>
              <p className="subtle">默认用临时编号代替商品名，仅附当前自选的类目、可用指标和日期。发送前请核对内容和企业数据权限。</p>
              <label className="tick subtle"><input id="work-include-names" type="checkbox" />在任务中包含商品名（适合有权分享且需要分析的卖点）</label>
              <textarea id="work-prompt" rows={5} readOnly spellCheck={false} />
              <div className="controls"><button className="btn small" id="work-copy" type="button">复制分析任务</button><UniversalLink className="btn small" to="https://www.doubao.com/chat/" target="_blank" rel="noopener noreferrer">打开豆包，在「工作」中新建任务 ↗</UniversalLink></div>
              <button id="ai-analysis" className="btn" type="button" disabled>用妙搭 AI 分析并导回</button>
              <p id="ai-analysis-note" className="note" role="status">妙搭原生 AI 插件尚未连接，可继续手动导回。</p>
              <p id="work-copy-note" className="note" role="status">页面不会自动发送任务。</p>
            </div>
            <div className="work-step">
              <label htmlFor="work-response"><strong>2. 把豆包工作返回的 JSON 粘贴回来</strong></label>
              <textarea id="work-response" rows={5} maxLength={500000} spellCheck={false} placeholder="复制完整的 JSON 结果（可含 JSON 代码框）" />
              <p id="work-import-note" className="note" role="status" />
              <button className="btn primary" type="submit">导入分析结果</button>
            </div>
          </form>
        </dialog>
        <dialog id="rule-config-dialog" aria-labelledby="rule-config-title">
          <div className="review-head"><div><p className="number mono">规则配置 · 试运行</p><h2 id="rule-config-title">规则阈值与词表</h2></div><button className="btn ghost" type="button" id="rule-config-close">关闭</button></div>
          <p className="subtle">带【占位】【草稿】的值均可试运行调整，但不代表已确认标准；【已确认】为运营给定值，修改后会标注为试运行。保存即作废旧筛选与 AI 任务，需重新确认。</p>
          <p id="rule-config-meta" className="subtle" />
          <div id="rule-config-validation" className="note" role="status" />
          <div id="rule-config-body" className="rule-config-body" />
          <div className="controls">
            <button className="btn primary" type="button" id="rule-config-save">保存并应用</button>
            <button className="btn" type="button" id="rule-config-reset">恢复默认（原文初始值）</button>
          </div>
        </dialog>
        <dialog id="rule-detail-dialog" aria-labelledby="rule-detail-title">
          <div className="review-head"><div><p className="number mono">规则明细</p><h2 id="rule-detail-title">分档明细</h2></div><button className="btn ghost" type="button" id="rule-detail-close">关闭</button></div>
          <p id="rule-detail-summary" className="subtle" />
          <div id="rule-detail-body" className="rule-detail-body" />
        </dialog>
        <noscript>请使用启用了 JavaScript 的浏览器打开选品工作台。</noscript>
      <script
        type="application/json"
        id="base-snapshot"
        dangerouslySetInnerHTML={{ __html: BASE_SNAPSHOT }}
      />
    </div>
  );
};

export default SelectionWorkbench;

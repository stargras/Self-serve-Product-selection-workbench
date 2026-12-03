import {
  COLLECTOR_DEFAULT_ENDPOINT,
  COLLECTOR_MAX_PAGE,
  COLLECTOR_MIN_PAGE,
  COLLECTOR_POTENTIAL_START_PAGE,
  COLLECTOR_WINDOWS,
  WINDOW_LABELS,
} from './collector/collector-types';
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';
import { resolveAppUrl } from '@lark-apaas/client-toolkit/utils/resolveAppUrl';

const UPGRADE_ZIP_NAME = '罗盘采集服务_分页升级_无凭据.zip';

// 运营默认只需要：连接本机服务 → 选店铺 → 选类目 → 采集。
// 服务地址、口令、页码、统计窗口、详情补采等放进「高级设置」，默认折叠。
// 所有元素 id 保持不变，collector-adapter.ts 的绑定无需改动。
const CollectorPanel = () => {
  const upgradeZipUrl = resolveAppUrl(`/downloads/${encodeURIComponent(UPGRADE_ZIP_NAME)}`);
  return (
    <details className="data-help collector-panel">
      <summary>在线采集（罗盘，需本机采集服务）</summary>
      <form id="collector-form" className="collector-form" noValidate aria-busy="false">
        <div className="collector-conn">
          <div className="collector-conn-status">
            <span className="subtle">本机服务</span>
            <span id="collector-connection" className="collector-conn-text" role="status">
              尚未连接
            </span>
          </div>
          <div className="controls">
            <button id="collector-pair" className="btn small" type="button">
              连接本机服务
            </button>
            <button id="collector-connect" className="btn small" type="button">
              刷新
            </button>
          </div>
        </div>
        <div className="collector-recovery">
          <div className="controls">
            <button id="collector-pair-cancel" className="btn small" type="button" hidden>
              取消连接
            </button>
            <button id="collector-pair-open" className="btn small" type="button" hidden>
              打开本机授权页
            </button>
          </div>
          <p id="collector-pair-note" className="note" role="status" aria-live="polite">
            点「连接本机服务」会打开本机服务窗口完成配对；内置浏览器无回传时，可改用「打开本机授权页」。口令不会写入本地存储、日志或服务端。
          </p>
        </div>

        <div className="collector-main">
          <div className="field">
            <label htmlFor="collector-account">授权店铺</label>
            <select id="collector-account" disabled>
              <option value="">请先连接服务</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="collector-search">查找类目</label>
            <input
              id="collector-search"
              type="search"
              placeholder="例如：收纳、家具、五金"
              autoComplete="off"
            />
          </div>
          <div className="field">
            <label htmlFor="collector-category">采集类目</label>
            <select
              id="collector-category"
              disabled
              aria-describedby="collector-search-hint collector-category-empty collector-category-error"
            >
              <option value="">请先连接服务</option>
            </select>
            <p id="collector-search-hint" className="subtle">先搜索，再选具体类目</p>
            <p id="collector-category-empty" className="subtle" role="status" hidden>没有匹配的类目，请换个关键词。</p>
            <p id="collector-category-error" className="note" role="alert" aria-live="polite" hidden />
          </div>
        </div>

        <div className="collector-quick">
          <button id="collector-quick-potential" className="btn small" type="button">
            潜力股快捷（第 {COLLECTOR_POTENTIAL_START_PAGE}–{COLLECTOR_MAX_PAGE} 页）
          </button>
          <button id="collector-quick-full" className="btn small" type="button">
            完整榜单（第 {COLLECTOR_MIN_PAGE}–{COLLECTOR_MAX_PAGE} 页）
          </button>
        </div>

        <div className="controls collector-actions">
          <button id="collector-start" type="submit" className="btn primary" disabled>
            采集并载入工作台
          </button>
          <button id="collector-cancel" type="button" className="btn" hidden>
            取消采集
          </button>
          <button id="collector-json" type="button" className="btn small" disabled>
            下载完整 JSON
          </button>
          <button id="collector-csv" type="button" className="btn small" disabled>
            下载工作台 CSV
          </button>
        </div>
        <p id="collector-progress" className="note" role="alert" aria-live="assertive">
          默认近 7 天、单页采集。失败或取消都会保留工作台原数据。
        </p>

        <details className="collector-advanced" id="collector-connection-settings">
          <summary>高级设置（一般无需修改）</summary>

          <div className="row">
            <div className="field">
              <label htmlFor="collector-platform">采集服务</label>
              <select id="collector-platform" defaultValue="mac">
                <option value="mac">Mac 本地服务</option>
                <option value="windows">Windows 服务</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="collector-endpoint">服务地址</label>
              <input
                id="collector-endpoint"
                type="url"
                defaultValue={COLLECTOR_DEFAULT_ENDPOINT}
                required
                autoComplete="off"
              />
            </div>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="collector-token">连接口令</label>
              <input
                id="collector-token"
                type="password"
                autoComplete="off"
                placeholder="可手动填写，或用「连接本机服务」配对"
              />
            </div>
            <div className="field">
              <label htmlFor="collector-keyword">商品关键词（可选）</label>
              <input
                id="collector-keyword"
                maxLength={100}
                placeholder="空白时按榜单默认范围"
              />
            </div>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="collector-page-start">榜单起始页</label>
              <input
                id="collector-page-start"
                type="number"
                min={COLLECTOR_MIN_PAGE}
                max={COLLECTOR_MAX_PAGE}
                defaultValue={1}
                required
                aria-describedby="collector-page-error"
              />
            </div>
            <div className="field">
              <label htmlFor="collector-page-end">榜单结束页</label>
              <input
                id="collector-page-end"
                type="number"
                min={COLLECTOR_MIN_PAGE}
                max={COLLECTOR_MAX_PAGE}
                defaultValue={1}
                required
                aria-describedby="collector-page-error"
              />
            </div>
          </div>
          <p id="collector-page-error" className="note" role="alert" aria-live="polite" hidden />
          <p id="collector-page-note" className="note" role="status">
            罗盘短视频榜单可采第 {COLLECTOR_MIN_PAGE}–{COLLECTOR_MAX_PAGE} 页。当前本机服务仅支持从第 1 页起采；起始页 {COLLECTOR_POTENTIAL_START_PAGE} 页及以上需先升级采集服务，未升级前会拦截，不会伪装成已采到。
          </p>
          <p className="subtle collector-upgrade-row">
            本机服务需在原电脑安装更新后才具备起始页能力，原授权配置请保留。
            <UniversalLink
              className="btn small"
              to={upgradeZipUrl}
              download={UPGRADE_ZIP_NAME}
            >
              下载分页升级包
            </UniversalLink>
          </p>

          <fieldset className="collector-windows" aria-describedby="collector-window-error">
            <legend>统计窗口（中国时区）</legend>
            <p id="collector-window-error" className="note" role="alert" aria-live="polite" hidden />
            <div className="controls">
              {COLLECTOR_WINDOWS.map((windowKey) => (
                <label className="tick" key={windowKey}>
                  <input
                    type="checkbox"
                    name="collector-window"
                    value={windowKey}
                    defaultChecked={windowKey === 'week'}
                  />
                  {WINDOW_LABELS[windowKey]}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="collector-enrich">
            <span className="subtle">详情补采（可选，默认关闭）</span>
            <label className="tick">
              <input id="collector-enrich" type="checkbox" />
              上架日期、差评率、7 天日曲线
            </label>
            <label className="tick">
              <input id="collector-compare" type="checkbox" />
              今日 / 昨日小时曲线及近 4 小时对比
            </label>
            <div className="field collector-detail-limit">
              <label htmlFor="collector-detail-limit">最多补采商品数</label>
              <input
                id="collector-detail-limit"
                type="number"
                min={0}
                max={200}
                defaultValue={20}
                required
                aria-describedby="collector-detail-error"
              />
              <p id="collector-detail-error" className="note" role="alert" aria-live="polite" hidden />
            </div>
          </div>

        </details>
      </form>
    </details>
  );
};

export default CollectorPanel;

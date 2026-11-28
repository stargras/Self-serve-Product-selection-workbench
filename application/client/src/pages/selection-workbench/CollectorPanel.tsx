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

const CollectorPanel = () => {
  const upgradeZipUrl = resolveAppUrl(`/downloads/${encodeURIComponent(UPGRADE_ZIP_NAME)}`);
  return (
  <details className="data-help collector-panel">
    <summary>罗盘在线采集 · Mac / Windows</summary>
    <p className="subtle">
      使用已登录且有数据权限的店铺。授权 Cookie 仅填写在你本机采集服务的配置中，浏览器只发送采集条件，不上传任何会话凭据；所有请求都由当前浏览器直连本机服务，不经过妙搭云端。
    </p>
    <form id="collector-form" style={{ maxWidth: 840 }} noValidate aria-busy="false">
      <details className="data-help collector-settings" id="collector-connection-settings" open>
        <summary>连接设置（服务地址、连接口令、授权店铺）</summary>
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
            placeholder="可手动填写，或用下方按钮配对（口令仅留本页内存）"
          />
        </div>
        <div className="field">
          <label htmlFor="collector-account">授权店铺</label>
          <select id="collector-account" disabled>
            <option value="">请先连接服务</option>
          </select>
        </div>
      </div>
      <div className="controls collector-pair-row">
        <button id="collector-pair" className="btn small" type="button">
          连接本机服务
        </button>
        <button id="collector-pair-cancel" className="btn small" type="button" hidden>
          取消连接
        </button>
        <button id="collector-connect" className="btn small" type="button">
          连接 / 刷新服务
        </button>
        <span id="collector-connection" className="subtle" role="status">
          尚未连接
        </span>
      </div>
      <button
        id="collector-pair-open"
        className="btn small"
        type="button"
        hidden
      >
        打开本机授权页
      </button>
      <p id="collector-pair-note" className="note" role="status" aria-live="polite">
        点「连接本机服务」会打开本机服务窗口完成配对；内置浏览器无弹窗回传时，可改用「打开本机授权页」，工作台会自动轮询授权结果。也可以手动填写连接口令。口令不会写入本地存储、日志或服务端。
      </p>
      </details>
      <div className="row">
        <div className="field">
          <label htmlFor="collector-search">查找采集类目</label>
          <input
            id="collector-search"
            type="search"
            placeholder="例如：收纳、家具、五金"
            autoComplete="off"
          />
          <p id="collector-search-hint" className="subtle">搜索后，请在下方选择具体采集类目</p>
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
          <p id="collector-category-empty" className="subtle" role="status" hidden>没有匹配的采集类目，请更换搜索关键词后再选择。</p>
          <p id="collector-category-error" className="note" role="alert" aria-live="polite" hidden />
        </div>
      </div>
      <div className="row">
        <div className="field">
          <label htmlFor="collector-keyword">商品关键词（可选）</label>
          <input
            id="collector-keyword"
            maxLength={100}
            placeholder="空白时按榜单默认范围"
          />
        </div>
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
      <div className="row collector-page-shortcuts">
        <button id="collector-quick-potential" className="btn small" type="button">
          潜力股快捷 · 第 {COLLECTOR_POTENTIAL_START_PAGE}–{COLLECTOR_MAX_PAGE} 页
        </button>
        <button id="collector-quick-full" className="btn small" type="button">
          完整榜单 · 第 {COLLECTOR_MIN_PAGE}–{COLLECTOR_MAX_PAGE} 页
        </button>
      </div>
      <p id="collector-page-note" className="note" role="status">
        罗盘短视频榜单可采第 {COLLECTOR_MIN_PAGE}–{COLLECTOR_MAX_PAGE} 页，起始页不能大于结束页。当前本机服务仅支持从第 1 页起采；选择起始页 {COLLECTOR_POTENTIAL_START_PAGE} 页及以上需升级采集服务，未升级前会拦截并保留原取数路径，不会伪装成已采到该范围。
      </p>
      <p className="subtle collector-upgrade-row">
        本机服务需在原电脑安装更新后才具备起始页能力，云端更新不会自动升级本机服务，原授权配置请保留。
        <UniversalLink
          className="btn small"
          to={upgradeZipUrl}
          download={UPGRADE_ZIP_NAME}
        >
          下载无凭据分页升级包（含升级说明与测试）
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
      <details className="data-help collector-settings" id="collector-enrich-settings">
        <summary>详情补采设置（可选，默认关闭）</summary>
      <div className="row">
        <div className="field">
          <span>详情补采</span>
          <label className="tick">
            <input id="collector-enrich" type="checkbox" />
            上架日期、差评率、7 天日曲线
          </label>
          <label className="tick">
            <input id="collector-compare" type="checkbox" />
            今日 / 昨日小时曲线及近 4 小时对比
          </label>
        </div>
        <div className="field">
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
          <span className="subtle">详情请求逐条执行，命中当天缓存时不重复请求。</span>
          <p id="collector-detail-error" className="note" role="alert" aria-live="polite" hidden />
        </div>
      </div>
      </details>
      <div className="controls">
        <button
          id="collector-start"
          type="submit"
          className="btn primary"
          disabled
        >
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
        先连接服务，再选择类目。默认近 7 天、单页、关闭详情；采集范围受页数上限限制，失败或取消都会保留工作台原数据。
      </p>
    </form>
  </details>
  );
};

export default CollectorPanel;

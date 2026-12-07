import { Input } from '@client/src/components/ui/input';

import ShopBrowserPanel from './ShopBrowserPanel';
import {
  COLLECTOR_DEFAULT_ENDPOINT,
  COLLECTOR_WINDOWS,
  WINDOW_LABELS,
} from './collector/collector-types';
// 运营默认只需要：连接本机服务 → 授权罗盘店铺 → 采集。
// 服务连接与新版店铺区在旧表单外，旧账号区按可用账号显隐（无 ready 账号时整组 hidden/inert）。
const CollectorPanel = () => {
  return (
    <section className="collector-panel" aria-label="在线采集">
      <div className="collector-conn">
        <div className="collector-conn-status">
          <span className="subtle">本机服务</span>
          <span id="collector-connection" className="collector-conn-text" role="status">
            尚未连接
          </span>
        </div>
        <div className="controls collector-connect-actions">
          <div className="field collector-platform-field">
            <label htmlFor="collector-platform">电脑系统</label>
            <select id="collector-platform" defaultValue="mac">
              <option value="windows">Windows</option>
              <option value="mac">Mac</option>
            </select>
          </div>
          <button id="collector-desktop-download" className="btn small" type="button">
            下载安装包
          </button>
          <button id="collector-pair" className="btn small" type="button">
            连接本机服务
          </button>
          <button id="collector-connect" className="btn small" type="button">
            刷新
          </button>
          <button
            id="collector-open-top"
            className="btn small"
            type="button"
            aria-describedby="collector-env-note"
          >
            独立预览
          </button>
        </div>
        <p className="subtle collector-install-note">
          解压安装后，打开“选品工作台”，再连接本机服务。
        </p>
        <p id="collector-env-note" className="subtle">
          「独立预览」只解除页面嵌入（iframe）限制；仍连不上时，先确认本机服务已启动、地址端口正确、来源已加入白名单。
        </p>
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
          连接会先做 5 秒无口令可达性检查，再打开授权页；失败会在此给出排查步骤。口令只保存在本页内存，不写入本地存储、日志或服务端。
        </p>
      </div>

      {/* 新版店铺区紧随配对区域，位于旧表单之外，避免嵌套 form。 */}
      <ShopBrowserPanel />

      <form id="collector-form" className="collector-form" noValidate aria-busy="false">
        <div id="collector-legacy" hidden inert>
          <div className="collector-main">
            <div className="field">
              <label htmlFor="collector-account">
                已有可用账号
                <span id="collector-account-count" className="subtle" />
              </label>
              <select id="collector-account" disabled>
                <option value="">请先连接服务</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="collector-category-group">一级类目</label>
              <select id="collector-category-group" disabled>
                <option value="">请先连接服务</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="collector-search">搜索商品类目</label>
              <input
                id="collector-search"
                type="search"
                placeholder="例如：收纳、家具、五金"
                autoComplete="off"
              />
            </div>
            <div className="field">
              <label htmlFor="collector-category">本批商品类目</label>
              <select
                id="collector-category"
                disabled
                aria-describedby="collector-search-hint collector-category-empty collector-category-error"
              >
                <option value="">请先连接服务</option>
              </select>
              <p id="collector-search-hint" className="subtle">名称与层级以罗盘目录为准。</p>
              <p id="collector-category-empty" className="subtle" role="status" hidden>没有匹配的类目，请换个关键词。</p>
              <p id="collector-category-error" className="note" role="alert" aria-live="polite" hidden />
            </div>
          </div>

          <div className="controls collector-actions">
            <button id="collector-start" type="submit" className="btn primary" disabled>
              采集并载入工作台
            </button>
            <button id="collector-cancel" type="button" className="btn" hidden>
              取消采集
            </button>
            <div className="controls">
              <button id="collector-json" type="button" className="btn small" disabled>
                下载完整 JSON
              </button>
              <button id="collector-csv" type="button" className="btn small" disabled>
                下载工作台 CSV
              </button>
            </div>
          </div>
          <p id="collector-progress" className="note" role="alert" aria-live="assertive">
            默认采集近 7 天，自动读取所选商品类目的榜单，直到没有更多结果或达到本次范围上限。失败或取消都会保留工作台原数据。
          </p>
        </div>

        <details className="collector-advanced" id="collector-connection-settings">
          <summary>高级设置（一般无需修改）</summary>

          <div className="row">
            <div className="field">
              <label htmlFor="collector-endpoint">服务地址</label>
              <Input
                id="collector-endpoint"
                type="url"
                defaultValue={COLLECTOR_DEFAULT_ENDPOINT}
                required
                autoComplete="off"
              />
            </div>
            <div className="field">
              <label htmlFor="collector-token">连接口令</label>
              <Input
                id="collector-token"
                type="password"
                autoComplete="off"
                placeholder="可手动填写，或用「连接本机服务」配对"
              />
            </div>
          </div>

          <div id="collector-legacy-advanced" hidden inert>
            <div className="field">
              <label htmlFor="collector-keyword">商品关键词（可选）</label>
              <input
                id="collector-keyword"
                maxLength={100}
                placeholder="空白时按榜单默认范围"
              />
            </div>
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
          </div>
        </details>
      </form>
    </section>
  );
};

export default CollectorPanel;

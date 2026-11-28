# 罗盘采集服务 · Mac / Windows

已将用户提供的 Windows 安装包中的罗盘采集协议迁入本地选品工作台。服务使用 Node.js 22+，无第三方运行依赖；Mac 和 Windows 共用代码、配置格式和 HTTP 接口。现有妙搭选品工作台已接入本机服务。

## 启动与授权配置

1. Mac 双击 `启动采集-Mac.command`，或在此目录运行 `node server.mjs --open`。默认打开 `http://127.0.0.1:8766`。
2. 首次启动生成 `.local/config.json`。在自己已获授权的罗盘浏览器会话中，从开发者工具的真实罗盘请求核对 `Cookie`、`User-Agent`、`msToken`、`verifyFp` 和 `_lid`，填入对应店铺。使用同一会话的值；Mac 不照搬安装包的 Windows UA 或样例令牌。配置留在本机，服务不提供读取凭据的接口。
可使用 `python3 configure-account.py` 在本机终端逐项输入上述五项会话参数；输入不回显，不写入命令历史，全部字段通过检查后才保存。保留启动服务的终端，在另一个终端运行配置工具。配置文件仅本机用户可读写；工具不验证平台权限，保存后仍需实际取数验证。

3. 在妙搭第1步「准备数据」选择「在线采集」，展开罗盘采集面板并点「连接本机服务」。在本机授权页点「连接此工作台」，返回妙搭确认已连接；已有连接时使用「连接 / 刷新服务」。选择店铺、搜索并选择类目、设置统计窗口与页码范围，再点击「采集并载入工作台」。
4. 采集成功后，按类目或视频指标筛选，再人工勾选深挖。JSON 保留四窗口、点击、视频数、排名、原始金额区间、店铺列表、视频列表和补采曲线；CSV 可直接导入工作台。

可配置多个 `accounts`，每个店铺使用不同 `id`。账号配置每次连接和启动任务时重新读取，改完不必重启。`host`、`port`、`accessToken`、`allowedOrigins` 修改后需要重启服务。设置 `COLLECTOR_CONFIG` 可使用另一个配置文件。关闭启动终端或按 Ctrl+C 会停止服务。

配置示例在 `config.example.json`，所有真实授权值初始为空。服务不会自动寻找、读取或导出其他软件的登录信息。

## Windows 切换

把源码目录复制到 Windows，安装 Node.js 22+，运行 `启动采集-Windows.cmd`，按上述步骤配置该电脑上的授权会话。Windows 返回 `platform: "windows"`，Mac 返回 `platform: "mac"`；页面核对实际系统，选择 Windows 时无法误用 Mac 地址。

在 Windows 同机打开工作台，可直接使用它自己的服务入口。Mac 页面连接另一台 Windows 时，在页面切换「Windows 服务」，填目标地址和连接口令；该口令仅在当前页面内存保存。Windows 服务配置 `host: "0.0.0.0"`、至少 24 位 `accessToken`，并将 Mac 工作台的精确来源（例如 `http://127.0.0.1:8766`）加入 `allowedOrigins`。服务不会允许所有来源跨域读取结果。

当前已在 Mac 验证真实 Node 运行和平台识别；尚未在 Windows 真机验证启动脚本与实采。

## 迁移范围与口径

| 能力 | 实现 |
| --- | --- |
| 视频带货榜 | 真实 `video_bring_good` GET、安装包签名函数、关键词、类目、分页，按商品 ID 去重与合并 |
| 四窗口 | 今日 `date_type=1`；昨日 `20`；昨日结束的 7 天 `21`、30 天 `23`，均按中国时区 |
| 商品信息 | 商品/店铺 ID、名称、平台价带、详情链接、原始店铺与带货视频列表 |
| 榜单指标 | 成交件数、销售额、商品点击、带货视频数；区间与中值分别保存 |
| 详情补采 | `basic_info` 的首次上架与差评率；`index_trend` 的 7 天自然日曲线 |
| 实时对比 | 分别请求销量、金额的今日/昨日累计小时曲线；保留小时点，计算近 4 小时及昨日同段差额 |
| 服务控制 | 同机进程锁、串行请求、至少 1.05 秒间隔、任务进度、取消、失败与权限状态 |
| 缓存 | 店铺与会话隔离；详情按中国日期缓存，实时曲线按请求整点缓存；无权限按接口独立冷却 24 小时 |

榜单 `pay_amt.value_range` 的原值单位是分，转成元保留小数，缺失值不填 0。详情趋势里的金额 `value` 已是元；小时曲线的金额 `lower/upper` 才除以 100，销量上下界不除。

「估计成交均价」= 销售额区间中值 ÷ 成交件数区间中值，单位元/件，并不证明真实客单价。CSV 的「客单价」留空，页面单独展示估计值，它不参与精确客单价筛选。未补到上架日期时留空；快照日期记录采集日，「选品日期」不以采集日期代填。

页数上限、重复分页、未补采的详情均明示。商品缺少某个窗口时保留空值。某详情接口无权限不会阻止另一个详情接口。遇到登录失效、验证码、风控、HTTP 429、连接异常或超时会停止本轮，不自动补刷；中止结果可由结果接口取回，但不会覆盖工作台原数据。

`data/categories.json` 是安装包的类目快照，不是当前平台实时类目目录。协议和签名同样来自该包；平台变更时需更新。这次未运行 Windows EXE。`vendor/ab.js` 只保留原签名函数，移除了尾部样例 URL、令牌、UA 与调用，来源摘要见 `data/provenance.json`。

## HTTP 接口

所有 `/api/` 请求必须带：

```http
Authorization: Bearer <本服务连接口令>
X-Workbench-Client: 1
```

本机从服务入口打开时，页面自动配对；妙搭通过本机授权页配对，其他客户端也可使用配置中的 `accessToken`。请求体仅包含采集条件，账号 Cookie 不通过浏览器发送。

### 本机授权协议（2026-11-26 更新）

`GET /pair?origin=<工作台来源>&state=<随机连接标识>` 显示本机授权页，要求回环访问、精确来源白名单和16–128位合法标识。页面不预先嵌入服务口令。

工作台使用 `GET /pair/status?origin=...&state=...` 等待结果；不带 Bearer，必须带 `X-Workbench-Client: 1`，请求 Origin 与查询来源和白名单一致。授权前只返回 `waiting` 或 `pending`。用户在本机页批准后，返回 `approved` 和原 `workbench-collector-pair` 消息字段，结果仅领取一次；后续返回 `consumed`。取消、过期分别返回 `cancelled`、`expired`。

本机页通过 `POST /pair/approve` 或 `/pair/cancel` 提交 `state` 和服务器随机生成的 `approvalKey`。请求必须来自本机页自身 Origin，且匹配未过期会话的 key；白名单中的远端网页也不能直接批准。会话有效期180秒，刷新授权页不延长有效期，终态后重新连接须生成新标识。

有 `window.opener` 时仍发送原 postMessage；没有 opener 时，工作台通过轮询收到结果。浏览器隔离授权窗口不会阻断批准。服务保留 CSP、来源白名单、PNA 和 `/api/` 鉴权。

| 请求 | 用途 |
| --- | --- |
| `GET /api/health` | `{version:1, platform, accounts:[{id,name,ready,notices}], activeJobId}`，不返回账号凭据 |
| `GET /api/categories` | `{version:1, categories:[{key,label,industryId,categoryId,...}], snapshot:true}` |
| `POST /api/jobs` | 创建任务，返回 `202` 与任务 ID；另有任务在运行时返回 `409 BUSY` |
| `GET /api/jobs/:id` | `running/completed/failed/cancelled`、进度、错误、结果数量及范围说明 |
| `DELETE /api/jobs/:id` | 中止该任务，前端随后保留原数据 |
| `GET /api/jobs/:id/result` | `{version:1,name,csv,products,metadata}`；`metadata.complete=false` 表示中止结果 |

任务请求：

```json
{
  "accountId": "my-shop",
  "categoryKeys": ["7/1000005069/1000005074"],
  "windows": ["realtime", "day", "week", "month"],
  "maxPages": 3,
  "keyword": "",
  "enrich": true,
  "compare": false,
  "detailLimit": 20
}
```

HTTP/CLI 每次支持至多 10 个类目、100 页/窗口、200 个详情商品。页面一次选一个类目。任务在服务内存中保留最近 20 次，重启即清空；需保留结果时下载 JSON/CSV。缓存与账号配置位于 `.local`，源码 ZIP 不包含它们。

## 命令行

```sh
node cli.mjs --list-categories 收纳
node cli.mjs --account my-shop --category 7/1000005069/1000005074 --pages 3 --enrich --compare
node --test test/*.test.mjs
```

CLI 默认输出到 `exports/`，可用 `--output` 指定目录。`--windows week,month` 可限制窗口。取消时不输出冒充完整成功的文件。

若上次进程被强制终止而留下 `.local/collection.lock`，服务会确认对应 PID 已退出并提示移走锁文件；正常停止会自动清理锁。仍有采集进程在运行时不会删除它的锁。

## 妙搭工程接入

`../collector-client.js` 已通过 `window.WorkbenchData.register({version:1,load})` 接线，采集结果转换为工作台 CSV。重新生成的妙搭导入源码包含相同面板、适配器和本接口说明，去除了 177 条历史业务记录；采集服务需在有授权会话的电脑上单独运行。

妙搭 HTTPS 页面若直连本机 HTTP 服务，实际浏览器可能要求本地网络访问权限或阻止请求。跨网场景应使用企业控制的 HTTPS 采集网关，再将妙搭应用的精确来源加入 `allowedOrigins`。当前服务仅提供本机 HTTP，不自动部署网关、开放公网或覆盖云端应用。部署在云端的服务也无法使用 `127.0.0.1` 访问开发者的 Mac。

## 验证状态

已通过 15 项协议编码、分转元、日期窗口、分页去重、JSON/CSV 与现有 Engine 的集成、独立权限缓存、风控停止、取消、超时和 HTTP 认证测试。Mac 浏览器用独立的虚构上游响应跑通采集→载入→筛选→四窗口/详情展示和取消保留原数据；实际服务缺凭据时的提示、Windows 系统误选拦截也已验证。

2026-11-25，用户在罗盘登录页完成扫码登录后，已将页面当前授权会话通过加密传输写入本机配置，未在聊天中回显明文令牌。本机真实请求成功：收纳整理工具、近7天（11月18–24日）、第一页10款，接口报告总数200；再次通过工作台的「采集并载入」真实请求，并按类目筛选展示。此次不是全榜采集。

实采确认 `value_range` 是 `[{unit,value}, ...]` 对象数组，现已兼容并加入回归测试；仍支持数字数组。首款商品原始金额区间为 50000000–75000000 分，标准化为 500000–750000 元，销量为 10000–25000 件，商品 ID 以字符串保存。完整原始区间同时保留。

此次真实验证仅覆盖近7天视频榜的单类目第一页和工作台载入/筛选。今日、昨日、30天窗口及详情接口仍仅完成协议恢复与模拟测试，未用当前账号实采；Windows 真机与妙搭云端连接也尚未验证。源码包不含本机授权配置，其他电脑仍需自行登录配置。当前本机会话过期时重新登录并更新配置即可。

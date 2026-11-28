# 罗盘采集服务 · 分页升级说明（第 1–20 页 / 潜力股第 3–20 页）

2026-11-26 补充：下文记录分页升级当时的配对行为。当前源码另已加入无 opener 授权轮询、180秒会话有效期和一次领取；授权页不再预先嵌入口令。协议与当前操作说明见 [README](README.md#本机授权协议2026-11-26-更新)。当前本机回归为36项全部通过，包含原分页、鉴权和PNA检查。

本升级在**不改动鉴权、配对、取消、失败处理与串行限速**的前提下，为本机 Node 采集服务增加可选的起始页/结束页能力。协议主版本仍是 `version: 1`，旧接口完全兼容。

## 一、这次改了什么

1. `POST /api/jobs` 新增可选字段 `startPage`、`endPage`：
   - 新范围严格为第 `1–20` 页，且 `startPage <= endPage`，非法范围返回 `INVALID_OPTIONS`。
   - 服务**真正从 `startPage` 开始请求罗盘 `page_no`**，不是先取 1–20 再丢弃前几页。
   - 不传 `startPage/endPage`、只传旧的 `maxPages` 时，行为与旧版完全一致（从第 1 页取 N 页，旧上限 100 保留）。
2. `GET /api/health` 新增**可选**能力声明（不含任何凭据）：
   ```json
   { "version": 1, "capabilities": { "pageRange": { "supported": true, "minPage": 1, "maxPage": 20 } } }
   ```
   旧服务不返回 `capabilities`，前端会继续拦截“起始页 > 1”并提示升级，不会伪装成已支持。
3. 采集结果 `metadata.reports[]` 增加 `startPage/endPage/requestedPages/pageSequence/stopReason`，每件商品增加 `sourcePages` 与窗口 `sourcePage`，记录真实请求页序列、来源页和分页截断原因：
   - `range_end`：到达请求范围末页但榜单还有更多（`bounded=true`，不等于全榜完成）。
   - `duplicate_or_empty`：分页重复或无有效商品，提前停止。
   - `empty_page`：空页提前停止。
   - `rank_exhausted`：榜单在请求范围内自然穷尽（`bounded=false`）。
   - 每个 report 另含 `rangeComplete`（指定范围是否实际走完：实际请求到 `endPage` 的 `range_end`，或已知 total 自然穷尽的 `rank_exhausted` 才为 true；重复/异常空页提前中止 `duplicate_or_empty`/`empty_page` 为 false）与 `fullRankCovered`（是否覆盖完整榜单）；`metadata.pageRange` 含汇总的 `rangeComplete/fullRankCovered/omittedPages`。
   - 汇总带 guard：仅当任务成功（`complete=true`）且 `reports.length>0` 时汇总标记才可能为 true，取消/失败的 partialResult 与空报告一律为 false，避免把未完成结果显示为全榜覆盖。
   - **起始页 > 1 时 `fullRankCovered` 恒为 false**，`omittedPages` 标明被省略的 `1 至 startPage-1` 页；即使走到榜尾（`rank_exhausted`）也只代表“指定范围已到榜尾”，不代表第 1–20 页全榜覆盖。原 `bounded/truncated/stopReason` 语义保持不变。
4. 配对与私有网络访问（PNA）**完全保留旧行为**：`GET /pair` 仍限本机访问、校验 `allowedOrigins` 白名单与 16–128 位 `state`、使用 nonce CSP；OPTIONS 预检仅对白名单来源且声明 `Access-Control-Request-Private-Network: true` 时返回 `Access-Control-Allow-Private-Network: true`。协议主版本仍为 `version: 1`。

## 二、升级步骤（在原来运行采集服务的那台电脑上操作）

> 云端应用更新**不会**自动升级你本机的服务。本机授权配置只保存在该电脑，务必先备份，不要删除。

1. 停止当前采集服务（终端 `Ctrl+C`，或关闭启动窗口）。
2. 备份授权配置文件：
   - Mac/Windows 均为采集目录下的 `.local/config.json`（包含本机授权会话及口令配置，由操作者手动导入）。把它复制到采集目录之外留档。
3. 用本升级包内的 `collector/` 目录**覆盖**旧的 `collector/` 目录，但：
   - 不要覆盖、不要删除已备份的 `.local/config.json`；如覆盖流程会清除 `.local/`，请在覆盖后把备份的 `.local/config.json` 放回原位。
   - 本包不含任何真实凭据，`config.example.json` 内字段均为空。
4. 重新启动：
   - Mac：双击 `启动采集-Mac.command`；
   - Windows：双击 `启动采集-Windows.cmd`；
   - 或在 `collector/` 目录执行 `node server.mjs`（需 Node.js >= 22）。
5. 回到选品工作台「罗盘在线采集」，点「连接 / 刷新服务」。连接成功后选择起始页 3、结束页 20 即可启用潜力股范围；若仍提示“服务不支持起始页”，说明本机运行的还是旧版本，请确认覆盖的目录与实际启动目录一致并重启。

## 三、验证升级生效

- 连接后查看服务 `GET http://127.0.0.1:8766/api/health`（需带连接口令与 `X-Workbench-Client: 1`），返回中应包含：
  `capabilities.pageRange.supported === true` 且 `maxPage === 20`。
- 跑一次第 3–20 页采集，采集完成提示会列出“实际请求页 [3,4,…,20]”；下载的 JSON 中 `metadata.reports[].pageSequence` 应以 3 开头、不含 1、2。

## 四、兼容性与安全

- 旧版工作台只发 `maxPages` 的请求仍从第 1 页开始，升级后照常工作。
- 健康检查与所有接口均不返回 Cookie、msToken、verifyFp、_lid、accessToken；本升级不改变配对口令的内存保存方式，口令不写入 localStorage、日志或云端。
- 串行限速（默认每次请求间隔约 1.05s）、租约锁、取消（DELETE 任务）、失败保留工作台原数据等行为保持不变。
- 服务零第三方运行时依赖（`package.json` 无 dependencies），拷贝即可运行，无需 `npm install`。

## 五、自测

在 `collector/` 目录执行：

```
node --test test/*.test.mjs
```

应全部通过（含旧合同从第 1 页、新合同只取 3–20、非法范围拒绝、重复/空页/总榜结束停止、取消保留 partialResult、health 不泄露凭据等用例）。

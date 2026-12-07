# 选品工作台 · GitHub 管理基线

本仓库保存妙搭选品工作台和罗盘本机采集器，用于后续按轮修改、查看差异和恢复版本。

远端基线：[baseline/v0.3-20261128](https://github.com/stargras/Self-serve-Product-selection-workbench/tree/baseline/v0.3-20261128)，提交 `d4d662d`。原本地归档标签为 `baseline-v0.3-20261128`。来源为 `miaoda-customer-handoff-v03-20261126.zip`。

完整基线已保存到此仓库；原本地与远端提交编号不同，文件树哈希一致。后续从远端 `main` 建立工作分支，见 [GitHub 同步记录](docs/baseline/GITHUB_SYNC.md)。
这是交付包快照，不代表已核实 11 月 28 日线上应用或用户电脑的最新状态。原交付包没有 Git 历史，本仓库建立新的初始提交；历史云端提交仅记录在来源说明中。

## 工作台版本与回滚

当前源码包含 2026-12-07 保存的 Windows / Mac 安装入口和本仓库的下载地址。标签 `collector-desktop-v1.1.0` 对应双平台安装包，`miaoda-v72-20261204` 对应 12 月 4 日的 V72 草稿。可用 `git switch --detach <标签>` 查看对应版本。

今日推荐大盘支持按商品完整价格区间筛选和导出全部匹配商品，小盘可生成八章报告。新版工作台内可以连接本机服务、授权店铺并载入罗盘短视频榜。店铺会话和业务数据保存在用户自己的设备上。

## 本轮界面重构

今日推荐工作台已将类目与价格筛选、排行批次、小盘细筛和报告集中到一个页面；具体口径、保存范围与验证方式见 [本轮说明](docs/iterations/daily-recommendations-20261203.md)。以下基线状态保留为历史记录，不能视为本轮验收结果。

## 运行方式

| 部分 | 使用方式 |
| --- | --- |
| 妙搭工作台 | 打开已发布应用；日常使用不需要在本机启动整个工程 |
| 在线采集 | 需要本机采集器运行，并配置自己的罗盘授权会话 |
| CSV 导入 | 不依赖在线采集器 |
| GitHub | 管理代码与测试；不会自动发布妙搭，也不备份业务数据 |

### 安装 Windows 或 Mac 采集服务

在工作台「数据与采集」选择电脑系统，点击「下载安装包」。[Windows 安装包](https://github.com/stargras/Self-serve-Product-selection-workbench/releases/download/collector-desktop-v1.1.0/selection-collector-windows.zip) · [Mac 安装包](https://github.com/stargras/Self-serve-Product-selection-workbench/releases/download/collector-desktop-v1.1.0/selection-collector-macos.zip)

完整解压并双击 Install-Windows.cmd 或 Install-Mac.command，完成后返回网页连接本机服务。日常打开桌面快捷方式（Windows）或个人“应用程序”中的「选品工作台」（Mac），会自动启动或复用本机服务。两种安装包均内置 x64 和 ARM64 运行时。店铺登录使用 Chrome，Windows 也支持 Edge。安装目录和卸载方法见 [使用说明](local-collector/desktop/操作说明.txt)。

### 从源码启动采集服务

1. 首次使用先运行 `npm install --prefix local-collector/collector`。Mac 使用新版妙搭时双击 `local-collector/启动妙搭联调-Mac.command` 并按提示确认来源。其他启动入口为：Mac 双击 `local-collector/collector/启动采集-Mac.command`；Windows 双击同目录的 `启动采集-Windows.cmd`。也可在仓库根目录运行 `npm run collector:start`。
2. 保留启动终端，打开妙搭工作台右上方“数据与采集 → 在线采集”。
3. 连接 `http://127.0.0.1:8766`，在本机授权页确认工作台来源，返回检查店铺和类目。
4. 设置店铺、类目、时间和页码后采集；保存需要保留的 JSON/CSV。

首次安装使用 Node.js 22+；本仓库回归环境固定为 `.nvmrc` 中的 Node 24.22.3。首次启动生成 `local-collector/collector/.local/config.json`，在自己设备上配置凭据和精确的 `allowedOrigins`。不要将真实配置提交到 Git。登录失效时更新会话，不需要每日重装程序。

官方店铺登录窗口使用本机 Chrome 和 playwright-core。其授权与网络约束详见 [采集器说明](local-collector/collector/README.md)。任务只保留最近 20 项内存记录，重启即清空。

### 开发与测试

以下回归不需要安装应用依赖，也不调用真实罗盘或 AI：

```bash
npm run test:application
npm run test:collector
npm run test:deployment
# 或执行三组测试，任何一组失败均返回非零状态
npm test
python3 scripts/check-secrets.py
```

应用和部署脚本回归同时在 Node 24.22.3、26.14.0 下验证。已下载 r2 包若因 Node 26 测试兼容问题停止，可使用临时 Node 24 从原现场继续，见 [续跑说明](docs/iterations/node26-deploy-recovery-20261203.md)。

应用的完整开发/构建仍需妙搭环境、平台权限和依赖；见 [部署操作手册](docs/客户部署与操作手册.md)。原 `application/scripts/dev.sh` 会调用平台同步命令，可能更新平台依赖；基线保留这一行为。不要将 `npm run dev` 当作日常采集入口，也不要认为源码根目录的 `npm start` 已是可用生产部署方案。

## 目录

| 路径 | 内容 |
| --- | --- |
| `application/` | 工作台前后端、平台脚本、锁文件、已有测试与必要下载附件 |
| `local-collector/` | 本机采集器、兼容页面及启动入口；完整保留相对目录 |
| `reference/` | v0.2 / v0.3 选品逻辑历史资料，含待核假设 |
| `docs/archive/` | 原交付说明、清单和历史验收记录 |
| `docs/baseline/` | 本次来源、文件哈希、验证结果和已知限制 |
| `.github/workflows/checks.yml` | 推送后运行凭据模式检查及三组完整回归，不部署 |
| `scripts/miaoda-deploy/` | 已审核妙搭迁移脚本模板、打包说明和离线发布保护测试；未冻结模板不能直接发布 |
| `scripts/` | 仓库级测试与凭据检查入口 |

## 基线状态

本次只整理仓库，`application/` 与 `local-collector/` 文件内容保持原交付包一致；补齐启动脚本的可执行权限。工作台 96 项回归通过，采集器 38 项中 27 项通过，11 项在读取系统网络接口时被当前环境阻断，未完成 HTTP 断言。完整构建、实采、Windows 真机及 GitHub Actions 尚未在本轮验证。

详见 [本轮验证](docs/baseline/VALIDATION.md)、[来源与变更](docs/baseline/BASELINE.md)、[后续交接](HANDOFF.md)。

仓库当前公开，尚未指定开源许可证。第三方签名代码来源保留在 [provenance.json](local-collector/collector/data/provenance.json)，不能把本次归档理解为获得再分发授权。

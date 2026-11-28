# GitHub 管理方式

## 首次推送

当前已导入私有仓库 `zweixin798/Self-serve-Product-selection-workbench`；基线提交为 `d4d662d88fdd2d677a906069efe9f3078af2988e`，另有 `baseline/v0.3-20261128` 分支。下面首次导入步骤保留供迁移到其他空仓库参考，不要对现有仓库重复执行或强推。

正常后续开发应先用自己有权限的 GitHub 账号克隆远端，再从 `main` 建立工作分支。原归档 bundle 与远端的文件内容一致，但提交历史不同，不应直接将原 bundle 的 `main` 推送覆盖远端。

如果接收的是交付 ZIP，解压后用内附 Git bundle 恢复提交（不要在源码副本里重新初始化而丢失基线提交）：

```bash
git clone selection-platform.bundle selection-platform
cd selection-platform
git remote remove origin
git status
git log -1 --oneline
git tag --list
```

如果已在原本的本地 Git 仓库中，跳过上面的恢复步骤。目标**空仓库**确定后再执行；将占位符替换为实际地址：

```bash
git remote add origin <目标私有仓库地址>
git remote -v
git push -u origin main
git push origin baseline-v0.3-20261128
```

GitHub 身份验证使用 Git 凭据管理器或 SSH，不在 remote URL、源码或聊天中粘贴 Token。

## 提交前检查

```bash
git status --short
git diff
git add <本轮需要的文件>
git diff --cached --stat
python3 scripts/check-secrets.py
npm test
```

凭据检查读取 Git 索引中的内容，包括被追踪的 ZIP 和内嵌 ZIP；不打印匹配值。它是有限模式检查，不能代替人工审查，也不审计新增提交之前的完整历史。`.gitignore` 无法移除已经被追踪的秘密；发现实际泄露需撤销凭据并另行处理历史。

不要提交 `.local/`、真实 `.env`、导出业务数据、浏览器会话、运行缓存、依赖目录。配置示例允许提交。历史日志有明确的保留例外，不应将其目录作为新增运行日志位置。

## 后续修改和恢复

每轮修改使用独立分支，例如 `iteration/01-single-product`；通过 PR 查看问题、差异、验证结果和遗留事项。远端 `baseline/v0.3-20261128` 保留为初始参考，不移动该分支。原本地标签 `baseline-v0.3-20261128` 仍在先前归档中。

若只需检查旧版，用 `git switch --detach origin/baseline/v0.3-20261128`；先保存当前未提交工作。需要正式回退共享分支时优先用 `git revert` 生成回退提交。代码回退后仍需单独完成妙搭发布、采集器更新及数据格式兼容检查。

## 自动检查

已准备 GitHub Actions 工作流：凭据模式检查、96 项应用回归及38项采集回归分别报告。采集回归不跳过 HTTP 测试，不使用 `continue-on-error`。工作流已上传 GitHub，但本次尚未取得可确认的 Actions 执行结果。普通 commit status 列表为空不能解释为测试已通过；应在仓库 Actions 页面核实。

回归仅依赖 Node 内置能力，不执行妙搭 `postinstall`，不使用罗盘登录凭据，不发布应用。完整类型检查与生产构建需要平台环境，未在此工作流中冒充已覆盖。

Actions 配置依据：[checkout 官方文档](https://github.com/actions/checkout)、[setup-node 官方文档](https://github.com/actions/setup-node)。版本引用为 v7，Node 测试版本固定在 `.nvmrc`；后续升级应作为独立变更复验。

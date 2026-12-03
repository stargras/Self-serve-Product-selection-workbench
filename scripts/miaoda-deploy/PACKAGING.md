# 选品工作台增量迁移包（schema 5，保留 schema 4 约束）

此目录是未冻结的部署模板，清单指纹尚未固定时默认拒绝运行。测试只使用本地临时 Git 仓库和模拟 CLI，不调用云服务。

## 当前 schema 5 清单

本轮以已发布提交 `01d4e4b8ff72f129be494def8990477b2314b118` 为唯一内容基线，完整 tree 为 `c56ed2d43f8848ba9650f67041e49fdfc9271d43`。该 tree 从已冻结部署材料确定性重建；运行时仍读取固定提交并再次校验，不把推算替代现场检查。

```json
{
  "schema": 5,
  "appId": "app_17jrh3sqy5f",
  "baseSha": "01d4e4b8ff72f129be494def8990477b2314b118",
  "baseTree": "c56ed2d43f8848ba9650f67041e49fdfc9271d43",
  "publishedBaselines": [
    {
      "sha": "01d4e4b8ff72f129be494def8990477b2314b118",
      "tree": "c56ed2d43f8848ba9650f67041e49fdfc9271d43"
    }
  ],
  "reviewedEditorChanges": [],
  "githubHeadSha": "最终已审核 GitHub 提交的40位SHA",
  "minimumTests": 156,
  "patchFile": "collection-repair.patch",
  "patchSha256": "补丁SHA-256",
  "files": [
    {
      "path": "application/client/src/pages/selection-workbench/CollectorPanel.tsx",
      "platform_path": "client/src/pages/selection-workbench/CollectorPanel.tsx",
      "status": "modified",
      "base_blob": "de0a117ef69699ad8c0cf2226aa95893c9900c46",
      "head_blob": "最终审核文件Git blob SHA"
    }
  ]
}
```

`files` 只填写本轮真实增量，修改文件的 `base_blob` 必须取自已发布01d4版本。除本次修复外，也要包括GitHub已修改但原r2没有部署的Node26兼容测试调整。已存在的官方依赖、锁文件及平台配置保持原内容，不能把GitHub与妙搭原有配置差异直接带入补丁。

schema 5 的 `reviewedEditorChanges` 必须为空，不继承schema 4的四个editor路径；发布范围仅限本轮 `files`，每项仍核验最终blob与文件模式。`collector-presentation.ts`及`tests/collector/*.ts/.mjs`属于已有允许范围；`tests/browser/*.mjs`供Git归档和本地E2E，不放入部署补丁。

本轮清单的`minimumTests`应填写最终全部应用测试数（当前156）；执行时按冻结清单的该值验收，保留通用143下限是为了兼容历史schema 4，不会降低新包门槛。schema 5的提交/发布理由固定为“修复采集入口、类目选择与推荐大盘自动载入”，schema 4保留原理由。

新包使用新的独立解压目录。用户可沿用已验证的临时Node24进程，不更改全局安装：

```bash
npm exec --yes --package=node@24.22.3 -- node /path/to/new-package/deploy-selection.cjs
```

仅本包自身未完成的运行可使用同一包的`--resume`；不能把旧r2目录的checkpoint带入本包。

## 历史 schema 4 清单（不用于本轮更新）

以下四条 `reviewedEditorChanges` 及两份 `publishedBaselines` 是已审核的固定值，可以原样取自同目录 `reviewed-baselines.json`。`files` 必须替换成最终完整补丁清单；示例只展示一条。

```json
{
  "schema": 4,
  "appId": "app_17jrh3sqy5f",
  "baseSha": "d11f061512c8d692d789ee6c57787f55a7001787",
  "baseTree": "96d82e1932a58cbf688bcb8036f1e92e9de173d7",
  "publishedBaselines": [
    {
      "sha": "23239a0a6d2e83db0082d8c87e56aacb00bb4a20",
      "tree": "c91c56d021afdedba1581a8d0c10b6467fffd5a1"
    },
    {
      "sha": "d11f061512c8d692d789ee6c57787f55a7001787",
      "tree": "96d82e1932a58cbf688bcb8036f1e92e9de173d7"
    }
  ],
  "reviewedEditorChanges": [
    {
      "platform_path": "client/src/pages/selection-workbench/interface.ts",
      "published_blob": "2f40a466c864d87fde9bc3a9aa865c73b13d51c8",
      "source_blob": "bae68b88aeea43f3bf2788f40ef39572e7678a7e"
    },
    {
      "platform_path": "client/src/pages/selection-workbench/wizard-state.ts",
      "published_blob": "56a238042d1a1b04c7c74557ecb93d82d61b8811",
      "source_blob": "8011944ae6a1862330ed29c83205f90b9390c1d8"
    },
    {
      "platform_path": "package-lock.json",
      "published_blob": "aafd84fa2e88f0d476e6e0c91d808ba7d486dd90",
      "source_blob": "885d0cb27b8982cabd9d1a47ce89088529faba33"
    },
    {
      "platform_path": "package.json",
      "published_blob": "2e12c963b8f3beb5503be39acf8c8d8e5dacda97",
      "source_blob": "88abd8bf096ef854f9d96ff4daf7a8a447365dc4"
    }
  ],
  "githubHeadSha": "最终已审核 GitHub 提交的 40 位 SHA",
  "minimumTests": 143,
  "patchFile": "recommendation.patch",
  "patchSha256": "补丁的 SHA-256",
  "files": [
    {
      "path": "application/client/src/pages/selection-workbench/interface.ts",
      "platform_path": "client/src/pages/selection-workbench/interface.ts",
      "status": "modified",
      "base_blob": "bae68b88aeea43f3bf2788f40ef39572e7678a7e",
      "head_blob": "最终已审核文件 Git blob SHA"
    }
  ]
}
```

- `baseSha` / `baseTree` 是此次迁移源底稿 d11f061。补丁必须从它生成，修改文件的 `base_blob` 必须来自该提交。
- `publishedBaselines` 为两份可接受的已发布内容。每个固定 SHA 的 tree 必须在运行时再次验证；线上 main 可以是相同完整 tree 的平台合并提交。
- `reviewedEditorChanges` 精确记录 23239a0 → d11f061 的四条变更。`published_blob` 来自 23239a0，`source_blob` 来自 d11f061；运行时校验两个提交里的 blob 和完整差异路径集合。
- 最终允许上线范围是 `files` 和四条编辑器变更的并集，但并非只检查路径。每条最终期望内容取 `files.head_blob`；没有本轮补丁的编辑器文件取 `source_blob`。因此没有修改的 `package.json` 也必须严格保留已审核 d11f061 内容。
- `minimumTests` 使用最终全部应用回归数，本版不能少于 143。
- 新文件填写 `status: added`、`base_blob: null`。只允许工作台 `.ts/.tsx/.css`、应用单测 `.ts/.mjs/.cjs`，以及本次补全跨平台可选依赖所需的 `package-lock.json`；不允许修改 `package.json`、环境或平台配置，不允许删除/重命名。
- 补丁使用 `a/application/...`、`b/application/...` 路径和 `git diff --full-index` 格式，不含二进制或模式变更。无需附带完整仓库或旧三方合并底稿。

## 打包步骤

1. 在新的独立包目录准备最终 `manifest.json`、补丁、使用说明；不要复制旧 `runs/`。
2. 执行 `node /path/to/freeze-bundle.cjs /path/to/new-package`。冻结工具先校验完整 schema，再将清单 SHA-256 固定到输出 runner，打印源/发布基线及四条 editor blob 供复核。
3. 核对输出指纹、完整文件清单与测试门槛，执行 `node --check /path/to/new-package/deploy-selection.cjs`。
4. ZIP 只含新 runner、manifest、补丁和使用说明；不包括诊断、运行现场、依赖或 Git 目录。

## 运行保护

schema 5开发分支只接受01d4本身，或完整tree相同且至少有两个父提交的合并提交；main必须与01d4完整tree一致。历史schema 4继续固定d11f061源树和232/d11两份发布树及四条editor变更，不随schema 5放宽。任何未知代码/配置内容先导出诊断并停止，不做三方合并或覆盖。

每次发布范围检查还会验证 HEAD 相对本包固定迁移源 仅有本轮补丁文件变化，且每个变化 blob 等于最终审核版本。所有范围 diff 关闭重命名折叠，避免旧路径删除被新路径遮住。提交后再次验证所有补丁和已有 editor 文件的最终 blob 与 Git 文件模式：修改文件保留底稿模式，新增文件只能是普通非执行文件 100644，避免允许路径夹带其他内容或模式。

默认在新隔离副本中精确应用补丁，安装锁定依赖（`--ignore-scripts`）、类型检查、全部测试、生产构建，再提交和非强推到 `sprint/default`。远端开发分支发生任何并发移动都会停止；从不推送 main。

回归测试的 stdout/stderr 会完整脱敏后保存到本次 `runs/deploy-*/application-tests-*.log`，同时记录 Node 版本和退出码。失败摘要优先显示 TAP 的 `not ok`、模块导入异常及 error/location/stack，并给出完整日志路径。完整日志功能仅适用于非敏感 Node 测试命令，不用于 CLI 或 Git 响应。

运行状态绑定本包schema和manifest指纹；schema 5拒绝schema 4或不同清单的旧checkpoint，也不改写旧运行状态。创建发布前先落盘状态；结果不明时不重发。已有 release_id 时只查询同一发布，只有 `finished` 且 commit_id 与本轮提交一致才报告成功，审批等待立即停止。

允许归档到 GitHub 的内容是模板、冻结工具、离线测试、本文和 `reviewed-baselines.json`。不要归档生成的重复业务补丁、诊断、运行状态或凭据。

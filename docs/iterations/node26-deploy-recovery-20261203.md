# Node 26 测试兼容与部署续跑（2026-12-03）

## 故障证据

用户使用 Node 26.14.0 运行 r2 部署包。版本核对、13文件补丁、依赖安装及客户端/服务端类型检查通过，应用测试输出136项：134通过、2失败，发布尚未开始。

使用官方 npm 提供且校验完整性的独立 Node 26.14.0 二进制，在原 r2 源码上精确复现同一结果。`recommendation-bridge.test.ts` 和 `wizard-layout.test.ts` 在模块加载阶段报 `ERR_INVALID_ARG_VALUE`：`stripTypeScriptTypes` 不再接受 `mode: 'transform'`。这两个文件原本包含5项和4项测试，加载失败后计为两个失败文件，因此总数从143变成136。

[Node 官方文档](https://nodejs.org/api/module.html#modulestriptypescripttypescode-options)记录，Node 26.0.0 移除了该接口的 `transform` 与 `sourceMap` 选项。弃用提示和未声明模块类型的 warning 并非这次失败原因。

## 修复与验证

- 两个测试文件的3处 `mode: 'transform'` 改为 `mode: 'strip'`。被测试的真实代码只需擦除类型，不依赖枚举等转换；保留全部断言。
- Node 24.22.3 与 Node 26.14.0 各自运行全部143项应用测试，均通过，无跳过。
- CI 增加 Node 26.14.0 的应用与部署脚本回归，原 Node 24.22.3 基线保留。
- 部署模板补充完整脱敏测试日志和优先显示失败块的错误摘要，避免只有成功用例尾部、看不到真正失败位置。

本轮没有修改业务源码、依赖锁或143项发布门槛，也没有修改已交付 r2 包的清单、指纹或运行状态。

## 已准备的 r2 现场如何继续

原 r2 在 Node 24.22.3 下的143项测试、类型检查及生产构建已通过。对已经停在 `prepared` 的 r2 现场，可以只对本次进程使用 Node 24.22.3，从原目录续跑：

```bash
npm exec --yes --package=node@24.22.3 --registry=https://registry.npmjs.org -- node "/path/to/r2/deploy-selection.cjs" --resume "/path/to/r2/runs/deploy-..."
```

该方式不替换全局 Node，也不改原包文件。脚本仍会重新核对远端、安装锁定依赖、执行类型检查、全部143项测试及生产构建，通过后才提交、推送、创建发布。若远端已变或现场不匹配，原保护规则仍会停止。

本次续跑发布的是原 r2 已审核业务版本；仓库中的 Node 26 测试兼容与诊断改良供后续包使用。只有终端报告相同发布编号完成、且发布提交号匹配，才能认定妙搭部署成功。

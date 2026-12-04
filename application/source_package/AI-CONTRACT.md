# 妙搭原生 AI 插件接入状态

当前 `index.html` 已提供需求解析、结果校验和商品分析回填的接入口，未安装或连接真实妙搭插件。页面默认使用规则解析，AI 按钮禁用；不再请求 aily OpenAPI。

## 源码迁入包已准备

`selection-workbench-miaoda-import.zip` 是可导入妙搭的前端源码工程。复用当前页面，默认载入 13 条虚构商品，已移除全部 177 条历史业务记录与飞书原表链接。原版 `index.html` 和其中的历史记录保持不变。

导入包包含 `index.html`、Vite 工程配置、依赖锁文件、`AI-CONTRACT.md` 和 `README.md`。已完成依赖安装与 `vite build`，生成 `miaoda-import/dist/index.html`。构建通过只证明前端可构建，不代表原生 AI 插件已连接。

当前阻塞在源码上传：妙搭内嵌浏览器的上传工具无法打开文件选择器；普通 Chrome 已弹出原生文件窗口，但桌面工具无法稳定操作其中的控件。未创建选品应用、插件实例，未发布。

下一步：在 <https://miaoda.feishu.cn/import> 选择「上传 .zip 文件」，上传本目录的 `selection-workbench-miaoda-import.zip`，保留应用为未发布状态。拿到新选品应用的开发态链接后，读取其项目插件指引，配置该应用自己的真实 AI 实例，再完成两个模型回填验证。不能复用其他应用的实例。

可用 `python3 prepare-miaoda-import.py` 重新生成迁入源码与 ZIP。脚本会核对历史记录编号和原表链接已移除；ZIP 只包含指定源码文件，不包含 `node_modules`、构建日志或本地业务数据。

## 必要前提

需将页面纳入实际的妙搭应用项目，获取该应用的插件目录、插件实例与运行环境。当前目录没有 `.spark/meta.json`、`package.json` 或 `.agents/skills/plugin-guide/SKILL.md`，独立的 `file://` 页面无法自行取得妙搭的插件执行权限。

已在当前账号的另一个既有妙搭应用中，只读核实原生插件可用：结构化提取配置可选择 `Doubao-Seed-2.1-Turbo`。该应用的实例和调用权限不属于选品工作台，因此不能直接借用；新的选品应用须根据自己的 `plugin-guide` 安装并配置实例。

## 两个插件任务

### 需求转字段

输入为 `text`（需求，最多 500 字）、`categories`（当前允许的类目）。配置约束：仅提取明确条件，类目使用列表中的原名，客单价不等于挂牌售价，不把“最近卖得好”当上架日期，不猜数值门槛；不清楚的项通过 `questions` 返回。

适配器应返回：

```json
{
  "filters": {
    "category": null,
    "min": null,
    "max": null,
    "listingDays": null,
    "recordDays": null,
    "source": null,
    "videoQty": null,
    "videoGmv": null
  },
  "questions": []
}
```

`min/max` 是客单价（元），数值非负。`listingDays` 是上架天数（1–365 整数），`recordDays` 是选品记录天数（7/14/30/90）。`videoQty/videoGmv` 仅是近 7 天视频指标的下限，销量为整数件数。`source` 可用抖音电商罗盘、蝉妈妈、抖音百应。未提及的字段省略或为 `null`。`questions` 可包含 `category/price/time/recordDays/source/videoQty/videoGmv`。插件返回平铺字段时，由应用适配器整理为该对象后交给页面。

页面核对字段类型、范围和枚举后统一回填；冲突交给运营确认，按下「确认并筛选」才执行选品规则。

### 商品分析

输入为页面生成的 `prompt`、`jobId`，只包含当前勾选商品的限定字段。适配器返回对象或完整 JSON 文本，使用同一任务中的版本、编号及字段。现有手动报告弹窗中的任务文本已包含输出要求。

返回格式：

```json
{
  "version": 1,
  "jobId": "保持任务原值",
  "summary": null,
  "items": [{
    "id": "保持商品原编号",
    "reason": "引用原始指标的一句话验证建议",
    "analysis": {
      "demand": null,
      "competition": null,
      "sellingPoints": null,
      "risks": null,
      "trial": null
    },
    "dimensionScores": {
      "demand": null,
      "differentiation": null,
      "profit": null,
      "supply": null,
      "compliance": null
    }
  }]
}
```

必须覆盖当前任务全部商品且每个编号一次。评分只能为有证据的 0–100 数字或 `null`；不得编造利润、趋势或竞争。页面整体校验通过才写入，原始指标、筛选梯队和人工决定保持独立。

## 页面与原生插件的连接点

妙搭项目按自身 `plugin-guide` 创建、调用真实插件，再用 `window.WorkbenchAI.register({ version: 1, name, interpret, analyze, allowBusinessData })` 连接页面。

- `interpret({ text, categories, mode, signal })` 返回上面的筛选对象。
- `analyze({ prompt, jobId, mode, signal })` 返回报告对象或完整 JSON 文本。
- 适配器须传递 `signal` 中止请求；页面丢弃名单、数据、输入或适配器变更后的旧结果。
- `allowBusinessData` 默认不启用，只允许虚构演示数据联调。确认企业允许哪些字段进入模型后才启用。
- 注册后返回卸载函数，调用即恢复未连接状态。不要把应用密钥、令牌或其他应用的插件实例写进 HTML。

真实调用完成一次「需求回填」和一次「商品报告导回」后，才可标记插件接入成功。目前仅已完成页面接口准备和本地模拟校验。

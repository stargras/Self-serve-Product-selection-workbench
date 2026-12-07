# GitHub 同步记录

首次归档使用的仓库：https://github.com/zweixin798/Self-serve-Product-selection-workbench

用户在基线归档完成后提供该仓库地址，授权将已整理基线保存到此仓库。本轮未修改业务源码或部署应用。

| 项目 | 值 |
| --- | --- |
| 原本地提交 | f7a6dcfce99316f6c3f0f765ce9d9a5f08a2afe8 |
| 远端初始化提交 | 2f58bd9b84baa9f5cb7781956ea04f82de93cff9 |
| 完整远端基线提交 | d4d662d88fdd2d677a906069efe9f3078af2988e |
| 完整基线文件数 | 358 |
| 本地与远端共同文件树 | b0f85d7e7004c69b231b8ddf297a0eea18b66958 |
| 远端基线分支 | baseline/v0.3-20261128 |
| 后续维护分支 | main |

通过 GitHub 连接分批创建 Git 对象并建立远端提交；本地命令行没有可用的 GitHub 认证，因此未直接传输原 commit/tag 对象。全目录 tree SHA 一致证明文件内容、路径和可执行模式一致；不宣称提交历史相同。远端保存基线分支，原本地标签仍在先前归档 bundle 中。

本次 main 在完整基线上仅更新 README、HANDOFF、GitHub 管理说明和本记录，以反映实际仓库状态。历史基线验证记录中的“未推送”保留为当时状态，现状以本记录为准。

应用回归96通过；采集器27通过、11项受本地网络接口限制；这些是已有本地结果。CI工作流已上传，尚未取得GitHub Actions成功结果，不将空commit status列表当作CI通过。

后续用正常Git凭据克隆远端main后开发；不要用本地原始归档历史强推远端。没有修改妙搭发布、账号会话或线上采集器。

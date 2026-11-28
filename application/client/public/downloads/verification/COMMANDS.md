# 终验实际执行命令清单（工作目录为项目根）

npm run type:check:client
npm run type:check:server
npm run eslint
node --test tests/selection-rules/*.test.ts
npm run build:prod
npm run lint

# 浏览器 E2E：经平台浏览器验收器执行计划 tmp/e2e-test/selection-workbench-final.json（4 用例），无独立 shell 命令
# 每个命令的完整 stdout/stderr 与 EXIT 退出码见同目录 logs/01..07

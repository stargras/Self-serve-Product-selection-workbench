// 仅用于 Node 原生 test runner 加载浏览器侧 TS：相对无扩展名导入补 .ts。
// 业务构建走 Vite，不受此钩子影响；不改变任何源码导入写法。
export async function resolve(specifier, context, nextResolve) {
  const isRelative = specifier.startsWith('./') || specifier.startsWith('../');
  if (isRelative && !/\.[a-zA-Z0-9]+$/.test(specifier)) {
    try {
      return await nextResolve(`${specifier}.ts`, context);
    } catch {
      // 落到默认解析，保留原始报错
    }
  }
  return nextResolve(specifier, context);
}

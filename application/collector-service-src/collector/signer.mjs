import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('./vendor/ab.js', import.meta.url), 'utf8');
export function createSigner(ua) {
  const context = vm.createContext({ console: { log() {} } }, { codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(source, context, { timeout: 1000 });
  return query => {
    context.__query = query;
    context.__ua = ua;
    const signature = vm.runInContext('getABogus(__query, "", __ua)', context, { timeout: 1000 });
    if (typeof signature !== 'string' || !signature || /[\r\n]/.test(signature)) throw new Error('本地签名生成失败');
    return signature;
  };
}

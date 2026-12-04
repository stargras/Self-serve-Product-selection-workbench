import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const defaultPreview = 'https://bytedance-app_17jrh3sqy5f-1882746854227066.aiforce.run';
const published = 'https://bytedance.doubaoapps.com';

export function previewOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^bytedance-app_17jrh3sqy5f-[a-z0-9-]+\.aiforce\.run$/.test(url.hostname))
    throw new Error('请输入本选品工作台的 HTTPS 开发预览地址。');
  return url.origin;
}

// Grants apply to this process only. The operator sees and approves the exact origins.
export async function configureMiaodaSession(config) {
  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    const answer = await prompt.question('开发预览来源（回车使用 ' + defaultPreview + '，地址变更时可粘贴新预览网址）：\n');
    const preview = previewOrigin(answer.trim() || defaultPreview);
    stdout.write('本次启动允许以下页面申请配对：\n' + preview + '\n' + published + '\n');
    const ok = await prompt.question('确认这两个来源属于你的工作台？输入 y 后回车：');
    if (ok.trim().toLowerCase() !== 'y') throw new Error('已取消启动。');
    return { ...config, host: '127.0.0.1', allowedOrigins: [...new Set([...config.allowedOrigins, preview, published])] };
  } finally { prompt.close(); }
}

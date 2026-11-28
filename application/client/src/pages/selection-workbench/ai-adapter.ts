import { capabilityClient } from '@lark-apaas/client-toolkit';
import { logger } from '@lark-apaas/client-toolkit/logger';
import type {
  SelectAiStructuredJsonOneInput,
  SelectAiStructuredJsonOneOutput,
} from '@shared/plugin-types';

const PLUGIN_INSTANCE_ID = 'select_ai_structured_json_1';
const ACTION_TEXT_TO_JSON = 'textToJson';
const AI_SOURCE_OPTIONS = ['抖音电商罗盘', '蝉妈妈', '抖音百应'];
const RECORD_DAY_OPTIONS = [7, 14, 30, 90];
const QUESTION_FIELDS = [
  'category',
  'price',
  'time',
  'recordDays',
  'source',
  'videoQty',
  'videoGmv',
];

export interface WorkbenchInterpretInput {
  text: string;
  categories: string[];
  mode?: string;
  signal?: AbortSignal;
}

export interface WorkbenchAnalyzeInput {
  prompt: string;
  jobId: string;
  mode?: string;
  signal?: AbortSignal;
}

let capability: ReturnType<typeof capabilityClient.load> | undefined;
const getCapability = () =>
  (capability ??= capabilityClient.load(PLUGIN_INSTANCE_ID));

function raceSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException('AI 请求已取消', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('AI 请求已取消', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

async function callStructured(
  taskText: string,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const input: SelectAiStructuredJsonOneInput = { task_text: taskText };
  try {
    const response = await raceSignal(
      getCapability().call<SelectAiStructuredJsonOneOutput>(
        ACTION_TEXT_TO_JSON,
        input,
      ),
      signal,
    );
    const result = response?.result;
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new Error('插件返回的 result 不是有效对象');
    }
    return result;
  } catch (error) {
    logger.error('选品 AI 结构化处理调用失败', {
      pluginInstanceId: PLUGIN_INSTANCE_ID,
      actionKey: ACTION_TEXT_TO_JSON,
      outputMode: 'unary',
      inputKeys: ['task_text'],
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

function buildInterpretTask(text: string, categories: string[]): string {
  const categoryList = categories.length ? categories.join('、') : '（当前无可用类目，category 只能为 null）';
  return [
    '【任务】把运营的选品需求解析为结构化筛选条件，结果放入 result 对象。',
    '',
    '【运营需求原文】',
    text,
    '',
    `【允许的类目】category 只能取以下名称之一，无法确定或需求不限制时为 null：${categoryList}`,
    `【选品来源 source 取值】只能是 ${AI_SOURCE_OPTIONS.join(' / ')} 之一，否则为 null。`,
    `【选品记录天数 recordDays 取值】只能是 ${RECORD_DAY_OPTIONS.join(' / ')} 之一，否则为 null。`,
    '',
    '【result 的 JSON 合同】',
    JSON.stringify(
      {
        filters: {
          category: null,
          min: null,
          max: null,
          listingDays: null,
          recordDays: null,
          source: null,
          videoQty: null,
          videoGmv: null,
        },
        questions: [],
      },
      null,
      2,
    ),
    '',
    '【字段口径】',
    '1. min/max 是客单价（元，非负数值），不等于挂牌售价、零售价或单价；只出现“便宜/别太贵/经济”等模糊说法而无具体数字时不要猜数值，对应字段保留 null，并在 questions 加入 "price"。',
    '2. listingDays 是上架天数（1–365 整数）；“最近卖得好/热销/销量好/爆款”描述的是销量而非上架时间，不得据此填 listingDays；时间范围表达模糊或无法确定时，在 questions 加入 "time"。',
    `3. videoQty 是近 7 天视频销量下限（非负整数，单位件），videoGmv 是近 7 天视频销售额下限（非负数，单位元）；未给出明确数字门槛时保留 null，并在 questions 加入 "videoQty" 或 "videoGmv"。`,
    '4. 仅提取需求中明确表达的条件，未提及的字段一律 null；不臆造数值、不补全门槛、不把销售统计窗口当上架日期。',
    `5. questions 仅在条件模糊、冲突或需要运营澄清时填写字段名，可取值仅限 ${QUESTION_FIELDS.join(' / ')}；无需澄清时返回空数组。`,
    '',
    '【约束】当前处理的是虚构演示数据，仅用于联调。只输出 result 对象，不要附加解释、Markdown 或代码块。',
  ].join('\n');
}

function buildAnalysisTask(prompt: string, jobId: string): string {
  return [
    '【任务】对已勾选的虚构演示商品生成选品分析报告，完整报告对象放入 result。',
    '',
    `【jobId】${jobId}`,
    '【硬性要求】result.version 固定为 1；result.jobId 必须原样回填上面的 jobId；result.items 必须覆盖任务数据中的全部商品 id，每个 id 恰好出现一次，不得新增或遗漏；dimensionScores 各维度只能是 0–100 的数字或 null，缺少可解释证据时一律 null，禁止编造利润、趋势、竞争或未来销量。',
    '',
    '【以下为完整分析任务与数据，请严格遵循其输出结构】',
    prompt,
  ].join('\n');
}

export const workbenchAIAdapter = {
  version: 1,
  name: '选品 AI · 结构化处理',
  allowBusinessData: false,
  interpret: ({
    text,
    categories,
    signal,
  }: WorkbenchInterpretInput): Promise<Record<string, unknown>> =>
    callStructured(buildInterpretTask(text, categories), signal),
  analyze: ({
    prompt,
    jobId,
    signal,
  }: WorkbenchAnalyzeInput): Promise<Record<string, unknown>> =>
    callStructured(buildAnalysisTask(prompt, jobId), signal),
};

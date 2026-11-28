// ---- plugin:select_ai_structured_json_1 ----
// ============================================================
// 插件 select_ai_structured_json_1 (选品 AI · 结构化处理) 的类型定义
// 由 get_plugin_ai_json 自动生成
// ============================================================

export type SelectAiStructuredJsonOneInput = {
  /** 完整任务文本，含允许字段及输出合同，仅用于虚构数据联调。 */
  task_text: string;
};

/**
 * const input: SelectAiStructuredJsonOneInput = { task_text };
 * capabilityClient.load('select_ai_structured_json_1').call<SelectAiStructuredJsonOneOutput>('textToJson', input)
 * 直接返回此类型，无 .data 包装，直接解构使用：
 * const { result } = result;
 * 返回值形如：
 *   {"result":{}}
 */
export type SelectAiStructuredJsonOneOutput = {
  /** 严格遵循输入任务要求的完整对象。需求解析：{filters:{category,min,max,listingDays,recordDays,source,videoQty,videoGmv},questions:[]}。商品分析：{version:1,jobId,summary,items:[{id,reason,analysis:{demand,competition,sellingPoints,risks,trial},dimensionScores:{demand,differentiation,profit,supply,compliance}}]}。未知字段为null；商品编号及任务编号保持原值。 */
  result: Record<string, unknown>;
};
// ---- end:select_ai_structured_json_1 ----
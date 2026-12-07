export class CollectionError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'CollectionError'; this.code = code; this.details = details; }
}
// 罗盘短视频榜单可采范围固定为第 1–20 页；第 3–20 页用于挖掘潜力股。
export const MIN_PAGE = 1;
export const MAX_PAGE = 20;

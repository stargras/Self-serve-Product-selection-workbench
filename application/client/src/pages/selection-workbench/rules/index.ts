// 选品规则领域层统一出口。规则为独立纯函数，不依赖 DOM 与 engine。
export * from './types.ts';
export * from './default-config.ts';
export * from './metrics.ts';
export * from './dedup.ts';
export * from './scoring.ts';
export * from './evaluate.ts';
export * from './five-dim-conclusion.ts';

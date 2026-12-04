// Public entry of the 服务商格式 report reader.
// The parent decides when to render it (new structured reports only) and owns
// the Markdown download, saving and quote flow.
export {
  default,
  ServiceReportView,
  type ServiceReportViewProps,
} from './ServiceReportView';
export { isServiceReport } from './types.ts';

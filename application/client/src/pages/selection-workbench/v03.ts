// Business contract from 选品思路_整合版.md v0.3. No inherited v0.2 numeric gates.
export const V03_VERSION = 'v0.3';
export const V03_STATES = ['候选','待报价','待复核','已报价待算 ROI','可上线','暂不做'] as const;
export type V03Status = typeof V03_STATES[number];
export type Range = {lo:number;hi:number};
export type Rates = {d:number|null;t:number|null;f:number|null;g:number|null;x:number|null};
export type PackageQuote = {name:string;price:number|null;purchase:number|null;shipping:number|null;share:number|null};
export type Quote = {packages:PackageQuote[];rates:Rates;source:string;date:string;spec:string;targetRoi:number|null;reserve:number|null;reservePct:number|null;actualAd:number|null;confirmed:boolean};
export type Evidence = {customer:string;group:string;rankHistory:string;trend:string;videos:string;newness:string;similarLinks:string;sellingPoints:string;competition:string;qualification:string;fulfillment:string;fit:string;banBasis:string;banConfirmed:boolean;uncertainties:string;feedback:string};
export function numberOrNull(value:unknown):number|null {
  if(value===null||value===undefined||String(value).trim()==='')return null;
  const n=Number(value);return Number.isFinite(n)&&n>=0?n:null;
}
export function compareRanges(today:Range|null,yesterday:Range|null,aligned:boolean):string {
  if(!today||!yesterday)return '缺同口径今昨销量；仅作待核线索，不淘汰。';
  if(!aligned)return '时间窗口未校齐，未结束的今日不与昨日全天比较。';
  if(today.lo<=yesterday.hi&&yesterday.lo<=today.hi)return '今昨区间重叠，不能确认增幅；不取中值。';
  if(today.lo>yesterday.hi)return yesterday.hi===0?'从零出现成交，需结合低基数与卖点核实。':`今区间整体高于昨区间；最低可确认倍数 ${(today.lo/yesterday.hi).toFixed(2)}，仅为线索。`;
  return '今区间整体低于昨区间；回落线索，交运营复核，不自动淘汰。';
}
export function cluesFor(row:any):{signals:string[];risks:string[];review:string} {
  const signals:string[]=[];
  signals.push(compareRanges(row.qty24h??null,row.previous24h??null,!!row.statsEnd));
  const windows=row.compassWindows??{};
  for(const [key,value] of Object.entries(windows) as [string,any][]){
    const period=`${value.window?.begin??'日期待核'} 至 ${value.window?.end??'日期待核'} / ${value.window?.label??key}`;
    if(value.newOnRank)signals.push(`${period}：首次上榜线索，须搜同款排除旧品换链接。`);
    if(Number.isFinite(value.rank))signals.push(`${period}：当前排名 ${value.rank}；需留存首次观察排名和日期，不以单次排名证明增长。`);
    if(Number.isFinite(value.rankChange))signals.push(`${period}：平台排名变化原值 ${value.rankChange}，方向口径待核。`);
  }
  if(row.videoQty||row.videoGmv)signals.push(`近${row.videoWindow??7}天短视频成交指标，截止 ${row.statsEnd||'未知'}；不替代商品全渠道销量或今昨对比。`);
  if(row.seriesRaw)signals.push(`连续日销量原值：${row.seriesRaw}；具体日期见原始趋势，单独判断，不套固定倍数。`);
  const text=`${row.name??''} ${row.category??''}`,risks:string[]=[];
  if(/食品|儿童|电器|家电|美妆|护肤/.test(text))risks.push('需资质确认：交专业负责人核对，关键词命中不等于已具备资质。');
  if(/玻璃|陶瓷|瓷|液体|精油|香水|洗发水|沐浴露|洗衣液|镜子|异形/.test(text))risks.push('履约风险：报价时确认包装、货损和客户承接能力，可由客户提出例外。');
  risks.push('明确禁入：必须有正式依据并经人工确认；不使用“五黑”等未定义词自动判定。','客户不适配：按当前客户类目、价格带记录，不设公司统一线。');
  return {signals,risks,review:row.positiveRateRaw?`好评率 ${row.positiveRateRaw}，仅作提示，不套85/90淘汰线；样本量与同款评价适用性待核。`:'无评价数据（是否确无评价待核）；新品不因缺评价淘汰。'};
}
export function quoteCalculation(q:Quote) {
  const errors:string[]=[];
  const values=Object.values(q.rates);
  if(values.some(v=>v===null||!Number.isFinite(v)||v<0||v>100))errors.push('五项费率需分别填写0–100%的有效值，未知不能按0。');
  const {d,t,f,g,x}=q.rates;
  if(f!==null&&g!==null&&f+g>=100)errors.push('未发货与发货后退款率之和须小于100%。');
  if(!q.packages.length)errors.push('至少填写一个套餐。');
  let share=0;
  for(const p of q.packages){
    if([p.price,p.purchase,p.shipping,p.share].some(v=>v===null||!Number.isFinite(v)||v<0)||!(p.price!>0)||!(p.share!>0))errors.push('各套餐需有效售价、拿货价、快递价和正订单占比。');
    share+=p.share??0;
  }
  if(Math.abs(share-100)>0.000001)errors.push('套餐订单占比之和必须为100%。');
  if(!q.source.trim()||!q.spec.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(q.date)||Number.isNaN(Date.parse(q.date+'T00:00:00Z'))||new Date(q.date+'T00:00:00Z').toISOString().slice(0,10)!==q.date)errors.push('请填写报价来源、规格和有效报价日期。');
  if(!q.confirmed)errors.push('请核实客户报价及共用费率口径后勾选确认。');
  for(const [label,v] of [['目标ROI',q.targetRoi],['固定利润',q.reserve],['利润率',q.reservePct],['实际广告成本',q.actualAd]] as [string,number|null][]){if(v!==null&&(!Number.isFinite(v)||v<0))errors.push(`${label}无效。`);}
  if(q.targetRoi!==null&&q.targetRoi<=0)errors.push('目标ROI必须大于0。');
  if(q.reservePct!==null&&q.reservePct>100)errors.push('预留利润率不得超过100%。');
  if(q.reserve!==null&&q.reservePct!==null)errors.push('固定利润与利润率只填写一种，避免重复预留。');
  if(errors.length)return {errors,ready:false,adBudget:null,payRoi:null,netRoi:null,maxCost:null,requiredRoi:null,profit:null,profitRate:null,details:[]};
  const D=d!/100,T=t!/100,F=f!/100,G=g!/100,X=x!/100;
  const details=q.packages.map(p=>{
    const P=p.price!,A=p.purchase!,K=p.shipping!;
    const contribution=P*(1-F)-A*(1-F)-K*(1-F)-G*P-P*(1-F-G)*T;
    const adBudget=contribution/(1+D);
    const maxCost=q.targetRoi===null?null:(P*(1-F)-G*P-P*(1-F-G)*T-(P/q.targetRoi)*(1+D))/(1-F);
    return {...p,contribution,adBudget,payRoi:adBudget>0?P/adBudget:null,maxCost};
  });
  const weighted=(field:string)=>details.reduce((sum,p)=>sum+(p[field]??0)*p.share!/100,0);
  const price=weighted('price'),contribution=weighted('contribution'),adBudget=weighted('adBudget');
  const payRoi=adBudget>0?price/adBudget:null;
  const reserve=q.reserve??(q.reservePct===null?null:price*q.reservePct/100);
  const reservedBudget=reserve===null?null:(contribution-reserve)/(1+D);
  const profit=q.actualAd===null?null:contribution-q.actualAd*(1+D);
  return {errors,ready:adBudget>0,adBudget,payRoi,netRoi:payRoi===null?null:payRoi*(1-X),maxCost:q.targetRoi===null?null:weighted('maxCost'),requiredRoi:reservedBudget!==null&&reservedBudget>0?price/reservedBudget:null,profit,profitRate:profit===null?null:profit/price*100,details};
}
// Quote request must work before A/K are known. Uses an explicit planned sale price and assumptions.
export function quoteCeiling(price:number|null,target:number|null,r:Rates):number|null {
  if(price===null||price<=0||target===null||target<=0||![price,target,...Object.values(r)].every(v=>v!==null&&Number.isFinite(v)))return null;
  if(Object.values(r).some(v=>v!<0||v!>100)||r.f!+r.g!>=100)return null;
  const f=r.f!/100,g=r.g!/100,t=r.t!/100,d=r.d!/100;
  return (price*(1-f)-g*price-price*(1-f-g)*t-price/target*(1+d))/(1-f);
}
export function statusBlock(status:string,e:Evidence,q:Quote|null,checks:string[]):string {
  if(!V03_STATES.includes(status as V03Status))return '请选择v0.3状态。';
  if(e.banConfirmed&&!e.banBasis.trim())return '明确禁入必须附正式依据，不能仅凭关键词。';
  if(e.banConfirmed&&status!=='暂不做')return '已确认正式禁入依据，只能标记暂不做。';
  if(status==='待报价'&&(!e.customer.trim()||!e.sellingPoints.trim()||!e.newness.trim()))return '待报价需记录客户、卖点与新品核对情况（允许明确写待核）。';
  if(status==='已报价待算 ROI'&&(!q||!q.source||!q.date||q.packages.some(p=>p.purchase===null||p.shipping===null)))return '请先保存客户报价来源、日期、拿货价和快递价。';
  if(status==='可上线'){
    if(!q||!quoteCalculation(q).ready)return '客户报价、费率及盈亏ROI尚未完成有效复核。';
    if(checks.length!==6||checks.some(v=>v!=='pass'))return '可上线需六项自检全部核实通过；ROI试算不等于允许上线。';
    if(!e.customer.trim()||!e.newness.trim()||!e.sellingPoints.trim())return '请补齐客户、新品核对与卖点证据。';
  }
  return '';
}

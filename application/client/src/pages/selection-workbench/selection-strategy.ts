// Single integration point for selection rules. The current workbench stays offline.
import { Engine } from './engine';

export const ANALYSIS_FIELDS={demand:'需求或起量信号',competition:'同类竞争',sellingPoints:'差异化卖点',risks:'待核实风险',trial:'下一步报价或复核建议'};
export const STRATEGY_DIMENSIONS={demand:'需求潜力',differentiation:'差异化',profit:'报价后盈亏ROI',supply:'履约能力',compliance:'合规把握'};
export const SelectionStrategy = (() => {
  const version=1;
  const diagnosticKeys=['unusable','uncertain','differentWindow'];
  const fieldKeys=new Set(['category','price','date','source','recordDate','videoQty','videoGmv','decision','store']);
  let adapter=null;

  function register(strategy){
    if(strategy?.version!==version||typeof strategy.select!=='function')throw new TypeError('Unsupported selection strategy interface');
    const select=strategy.select.bind(strategy);
    adapter=select;
    return ()=>{if(adapter===select)adapter=null;};
  }

      async function run({data,filters,referenceDate=Engine.today(),signal}): Promise<any> {
    signal?.throwIfAborted();
    const filterSnapshot=structuredClone({...filters,tableId:''});
    const scope=data.rows;
    const rowId=row=>String(row.sourceRow);
    const byId=new Map(scope.map(row=>[rowId(row),row]));
    const runBaseline=()=>{
      signal?.throwIfAborted();
      const baseline=Engine.selectRows(data,filterSnapshot,referenceDate);
      return {matches:(baseline.rows??[]).map(row=>({id:rowId(row)})),missingFields:baseline.missing??[],
        diagnostics:Object.fromEntries(diagnosticKeys.map(key=>[key,baseline[key]??0]))};
    };
    const select=adapter;
    const result=select ? await select({
      version,filters:structuredClone(filterSnapshot),
      candidates:structuredClone(scope.map(row=>({...row,id:rowId(row)}))),
      dataset:{mode:data.mode,columns:[...data.columns],dates:[...data.dates]},
      referenceDate,signal,runBaseline
    }) : runBaseline();
    signal?.throwIfAborted();
    if(!Array.isArray(result?.matches))throw new TypeError('Selection result must contain matches');
    const missing=result.missingFields??[];
    if(!Array.isArray(missing)||missing.some(key=>!fieldKeys.has(key))||missing.length&&result.matches.length)
      throw new TypeError('Invalid missingFields');
    const diagnostics={};
    for(const key of diagnosticKeys){
      const count=result.diagnostics?.[key]??0;
      if(!Number.isSafeInteger(count)||count<0)throw new TypeError('Invalid selection diagnostic');
      diagnostics[key]=count;
    }
    const seen=new Set();
    const items=result.matches.map(match=>{
      const id=match?.id;
      if(!byId.has(id)||seen.has(id)||match.reason!==undefined&&typeof match.reason!=='string')
        throw new TypeError('Invalid candidate match');
      seen.add(id);
      const {tier,analysis,imageUrl,dimensionScores}=match;
      if(tier!==undefined&&!['priority','watch'].includes(tier))throw new TypeError('Invalid recommendation tier');
      if(imageUrl!==undefined&&typeof imageUrl!=='string')throw new TypeError('Invalid product image URL');
      const details={},scores={};
      for(const key of Object.keys(ANALYSIS_FIELDS)){
        const value=analysis?.[key];
        if(value!==undefined&&typeof value!=='string')throw new TypeError('Invalid single-product analysis');
        if(value?.trim())details[key]=value.trim();
      }
      for(const key of Object.keys(STRATEGY_DIMENSIONS)){
        const score=dimensionScores?.[key];
        if(score===null||score===undefined)continue;
        if(!Number.isFinite(score)||score<0||score>100)throw new TypeError('Invalid strategy dimension score');
        scores[key]=score;
      }
      return {row:byId.get(id),reason:match.reason?.trim()??'',tier:tier??'',analysis:details,imageUrl:imageUrl?.trim()??'',scores};
    });
    return {items,missing:[...new Set(missing)],...diagnostics};
  }
  return {version,register,run};
})();
window.WorkbenchSelection=Object.freeze({version:SelectionStrategy.version,register:SelectionStrategy.register});
  

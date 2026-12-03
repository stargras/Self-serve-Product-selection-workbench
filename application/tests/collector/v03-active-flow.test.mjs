import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../../client/src/pages/selection-workbench/interface.ts',import.meta.url),'utf8');
const body=source.slice(source.indexOf('function applyRuleTiering('),source.indexOf('async function runFilters(')).replace('items:any[]','items');
test('真实主流程停用v0.2自动淘汰，仅人工核实正式禁入可排除',()=>{
 const context=vm.createContext({state:{},$:()=>({hidden:false}),orderedItems:x=>x,parseFlagship:v=>v===undefined||v===''?null:/旗舰/.test(v),mapRowsToRuleProducts:rows=>rows.map(r=>({row:r})),evaluateProduct:(p)=>({verdict:'watch',missingFields:['今日销量'],pendingChecks:[]}),logger:{info(){}},cluesFor:()=>({signals:[]}),v03:{get:item=>({evidence:item.e})}});vm.runInContext(body,context);
 const items=[{row:{name:'玻璃',commissionRaw:'1%',positiveRateRaw:'40%'},tier:'priority',scores:{profit:90},ruleEvaluation:{verdict:'reject'},e:{banConfirmed:false,banBasis:''}},{row:{},e:{banConfirmed:true,banBasis:'正式依据和核实人'}}];
 const result=context.applyRuleTiering(items);assert.equal(result.length,1);assert.equal(result[0].row.name,'玻璃');assert.equal(result[0].tier,'');assert.equal(result[0].ruleEvaluation,undefined);assert.equal(Object.keys(result[0].scores).length,0);assert.equal(context.state.v03Excluded,1);
});

test('旗舰店筛选只排除已识别旗舰店，未知保留并标待核；缺数提示写入商品',()=>{
 const context=vm.createContext({state:{excludeFlagship:true},$:()=>({hidden:false}),orderedItems:x=>x,cluesFor:()=>({signals:[]}),parseFlagship:v=>v===undefined||v===''?null:/旗舰/.test(v),mapRowsToRuleProducts:rows=>rows.map(r=>({row:r})),evaluateProduct:()=>({verdict:'watch',missingFields:['今日销量'],pendingChecks:[]}),logger:{info(){}},v03:{get:()=>({evidence:{banConfirmed:false,banBasis:''}})}});vm.runInContext(body,context);
 const r=context.applyRuleTiering([{row:{flagshipRaw:'某品牌官方旗舰店'}},{row:{flagshipRaw:'小店'}},{row:{}}]);
 assert.equal(r.length,2);assert.equal(r[0].flagship,false);assert.equal(r[1].flagship,null);assert.equal(context.state.flagshipExcluded,1);assert.deepEqual(r[1].v03Rule.missingFields,['今日销量']);
});

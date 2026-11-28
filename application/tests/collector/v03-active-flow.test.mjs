import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../../client/src/pages/selection-workbench/interface.ts',import.meta.url),'utf8');
const body=source.slice(source.indexOf('function applyRuleTiering('),source.indexOf('async function runFilters(')).replace('items:any[]','items');
test('真实主流程停用v0.2自动淘汰，仅人工核实正式禁入可排除',()=>{
 const context=vm.createContext({state:{},$:()=>({hidden:false}),orderedItems:x=>x,cluesFor:()=>({signals:[]}),v03:{get:item=>({evidence:item.e})}});vm.runInContext(body,context);
 const items=[{row:{name:'玻璃',commissionRaw:'1%',positiveRateRaw:'40%'},tier:'priority',scores:{profit:90},ruleEvaluation:{verdict:'reject'},e:{banConfirmed:false,banBasis:''}},{row:{},e:{banConfirmed:true,banBasis:'正式依据和核实人'}}];
 const result=context.applyRuleTiering(items);assert.equal(result.length,1);assert.equal(result[0].row.name,'玻璃');assert.equal(result[0].tier,'');assert.equal(result[0].ruleEvaluation,undefined);assert.equal(Object.keys(result[0].scores).length,0);assert.equal(context.state.v03Excluded,1);
});

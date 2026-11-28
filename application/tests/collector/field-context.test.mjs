import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../../client/src/pages/selection-workbench/interface.ts',import.meta.url),'utf8');
const start=source.indexOf('function assertJobCurrent(');
const end=source.indexOf('\nfunction parseWorkResult(',start);
const callback=source.slice(start,end).replace('(job:any)','(job)');
const current={filterSignature:'{"priceBasis":"exact"}',configSignature:'same',allowBusinessData:false,importId:1,dataName:'fixture',rowCount:1,pickedIds:['A']};
const context=vm.createContext({currentJobContext:()=>current});
vm.runInContext(callback,context);
test('价格口径/筛选条件改变后，同商品同模式的旧AI任务也被拒绝',()=>{
  assert.throws(()=>context.assertJobCurrent({context:{...current,filterSignature:'{"priceBasis":"estimated"}'}}),/筛选条件或价格口径已变更/);
});
test('当前相同条件的任务仍可导回',()=>{
  assert.doesNotThrow(()=>context.assertJobCurrent({context:{...current}}));
});

const snapStart=source.indexOf('function currentSnapshot(){');
const snapEnd=source.indexOf('\nfunction focusWizardTitle()',snapStart);
const snapSource=source.slice(snapStart,snapEnd);
function snapshot(decisions,output={type:'rows'}){
  const env=vm.createContext({state:{data:{rows:[{}]},output,selectionRun:null,picked:new Map([['A',{key:'A'}]]),decisions},buildSnapshot:v=>v,decisionInfo:item=>item});
  vm.runInContext(snapSource,env);return env.currentSnapshot();
}
test('历史其他商品决定不计入当前已选进度',()=>{assert.equal(snapshot(new Map([['B',{}]])).decisionCount,0);});
test('当前已选商品的已保存决定计入进度',()=>{assert.equal(snapshot(new Map([['A',{}],['B',{}]])).decisionCount,1);});
test('筛选失效后不显示本次已完成决定',()=>{assert.equal(snapshot(new Map([['A',{}]]),null).decisionCount,0);});
test('v0.3客户/证据/报价修订后拒绝旧AI任务',()=>{assert.throws(()=>context.assertJobCurrent({context:{...current,evidenceRevision:1}}),/客户、证据或报价已变更/);});

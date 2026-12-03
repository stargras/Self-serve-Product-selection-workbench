import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Exercise the production form callback, including persistence and render calls.
const source = readFileSync(new URL('../../client/src/pages/selection-workbench/interface.ts', import.meta.url), 'utf8');
const body = source.split("on($('decision-form'), 'submit',event=>{")[1].split('\n});')[0].replace('const key: string=', 'const key=');
function setup({old, editing = false, failStorage = false} = {}) {
  const info = {key:'test-1', name:'虚构商品', batch:'测试批次', source:'测试', evidence:'待核'};
  const elements = {
    'decision-dialog': {dataset:{targetKey:info.key, editing:String(editing)}, open:true, close(){this.open=false;}},
    'decision-reason': {value:'明确标注的测试原因', focus(){}},
    'decision-choice': {value:'暂不做'},
    'library-record-dialog': {open:true},
  };
  let stored, message = '', renders = 0, publications = 0;
  const state = {picked:new Map(),decisions:new Map(old ? [[info.key, {...info,...old}]] : []), decisionTarget:info, view:'library'};
  const context = {V03_VERSION:'v0.3',V03_STATES:['候选','待报价','待复核','已报价待算 ROI','可上线','暂不做'],state, $:id=>elements[id], event:{preventDefault(){}}, DECISION_STORAGE:'test',
    window:{localStorage:{setItem(_key,value){if(failStorage)throw Error('quota'); stored=JSON.parse(value);}}},
    note(_id,text){message=text;}, renderWizard(){renders++;},renderRecordDialog(){renders++;},renderLibrary(){renders++;},renderOutput(){renders++;},publishRecommendations(){publications++;}};
  return {state,elements,run(){runInNewContext('(function(){'+body+'})()',context);},get stored(){return stored;},get message(){return message;},get renders(){return renders;},get publications(){return publications;}};
}
test('首次决定保存完整商品信息并可从持久记录恢复',()=>{
  const h=setup();h.run();assert.equal(h.stored.length,1);assert.equal(h.stored[0].name,'虚构商品');
  assert.equal(h.stored[0].choice,'暂不做');assert.equal(h.stored[0].history.length,0);assert.ok(h.renders>=2);
  assert.equal(h.elements['decision-dialog'].open,false);
  assert.equal(h.publications,1);
});
test('历史修改保存旧决定与原因',()=>{
  const h=setup({old:{choice:'做',reason:'旧原因',at:'2026-01-01'},editing:true});h.run();
  assert.equal(h.stored[0].history[0].reason,'旧原因');assert.equal(h.stored[0].reason,'明确标注的测试原因');
});
test('历史记录已不存在时拒绝错误重建',()=>{
  const h=setup({editing:true});h.run();assert.equal(h.stored,undefined);assert.match(h.message,/已不存在/);
});
test('存储失败保持原决定与输入可重试',()=>{
  const h=setup({failStorage:true});h.run();assert.equal(h.state.decisions.size,0);
  assert.equal(h.elements['decision-dialog'].open,true);assert.match(h.message,/保存失败/);
  assert.equal(h.publications,0);
});

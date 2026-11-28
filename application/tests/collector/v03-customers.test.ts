import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createV03UI} from '../../client/src/pages/selection-workbench/v03-ui.ts';
// Run the actual production dialog callbacks with an isolated document/storage.
// No user browser storage or real product data is used.
function setup(fail=false){
  const ids=new Map<string,any>(),storage=new Map<string,string>();
  class Element {
    children:any[]=[];value='';checked=false;hidden=false;open=false;dataset={};textContent='';onclick:any;_id='';listeners:any={};
    set id(v:string){this._id=v;ids.set(v,this);}get id(){return this._id;}
    setAttribute(){}append(...nodes:any[]){this.children.push(...nodes);}replaceChildren(...nodes:any[]){this.children=nodes;}addEventListener(k:string,f:any){this.listeners[k]=f;}
    showModal(){this.open=true;}close(){this.open=false;}remove(){}click(){this.onclick?.();}
  }
  const body=new Element();Object.assign(globalThis,{document:{body,querySelector:()=>body,createElement:()=>new Element(),getElementById:(id:string)=>ids.get(id)},localStorage:{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>{if(fail)throw Error('quota');storage.set(k,v);}}});
  const calls:any[]=[];const ui=createV03UI({onChange:(item,kind)=>calls.push({item,kind})});
  const item={row:{sourceKey:'fixture',productId:'SYN-V03',name:'虚构商品',store:'测试'}};
  const set=(id:string,v:string)=>ids.get(id).value=v,click=(id:string)=>ids.get(id).click();
  return {ui,item,set,click,ids,calls,storage};
}
test('客户A报价保存后，客户B从空报价开始，回到A准确恢复；同商品跨客户独立',()=>{
  const h=setup();h.ui.open(h.item);h.set('v03-customer','测试A');h.set('v03-newness','已搜同款');h.set('v03-sellingPoints','虚构证据');h.click('v03-save-evidence');
  for(const [id,v] of [['v03-package-0-price','39.9'],['v03-package-0-purchase','16'],['v03-package-0-shipping','3'],['v03-quote-source','虚构测试'],['v03-quote-spec','测试'],['v03-quote-date','2026-11-26']])h.set(id,v);
  h.click('v03-example-rates');h.ids.get('v03-quote-confirmed').checked=true;h.click('v03-save-quote');assert.equal(h.ui.get(h.item).quote!.packages[0].purchase,16);
  h.set('v03-customer','测试B');h.click('v03-load-customer');h.click('v03-save-evidence');assert.equal(h.ui.get(h.item).evidence.customer,'测试B');assert.equal(h.ui.get(h.item).quote,null);assert.equal(h.ids.get('v03-package-0-purchase').value,'');
  h.set('v03-customer','测试A');h.click('v03-load-customer');assert.equal(h.ui.get(h.item).quote!.packages[0].purchase,16);assert.equal(h.ids.get('v03-package-0-purchase').value,'16');assert.equal(h.calls.at(-1).kind,'switch');
});
test('更改客户未保存时不能进入旧报价；持久化失败保留输入不谎报保存成功',()=>{
  const h=setup(true);h.ui.open(h.item);h.set('v03-customer','测试失败');h.click('v03-tab-quote');assert.match(h.ids.get('v03-message').textContent,/先保存或载入/);h.click('v03-save-evidence');assert.match(h.ids.get('v03-message').textContent,/保存失败/);assert.equal(h.ids.get('v03-customer').value,'测试失败');assert.equal(h.ui.get(h.item).evidence.customer,'');assert.equal(h.calls.length,0);
});

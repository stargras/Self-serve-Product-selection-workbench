import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { ShopBrowser, pageResult } from '../shop-browser.mjs';
import { createCollectorServer } from '../server.mjs';

const A='https://workbench.example', B='https://second.example';
function browserFixture() {
  const tabs={'实时':'realtime','近1天':'day','近7天':'week','近30天':'month'};
  const state={shopName:'',category:'家装建材',windowKey:'realtime',page:1,board:true,busy:false,hasNext:true,empty:false,rows:[]};
  const row=(id,rank)=>({productId:id,name:'同名商品',rank,shopName:'测试来源店铺',priceBand:'¥13.93-¥46.1',imageUrl:'',detailUrl:'',
    change:rank===1?'持平':'上升4',covers:[{cover_url:'https://example.com/cover'}],overlay:'+6',pay:'¥2.5万-¥5万',clicks:'7,500-1万',qty:'0-25',videos:'75-100'});
  const page={url:()=>'https://compass.jinritemai.com/shop/chance/product-rank',goto:async()=>{},bringToFront:async()=>{},
    evaluate:async(fn,rows)=>({...state,rows:rows?[row(String(state.page),state.page)]:[]}),
    getByRole:(_,opts)=>({getAttribute:async()=>state.windowKey===tabs[opts.name]?'true':'false',click:async()=>{state.windowKey=tabs[opts.name];}}),
    locator:selector=>({click:async()=>{state.page=selector.includes('next')?state.page+1:1;state.hasNext=state.page===1;}})};
  let closed;
  const context={pages:()=>[page],on:(_,cb)=>{closed=cb;},close:async()=>closed()};
  const browser=new ShopBrowser(async()=>context);
  return {browser,state,row};
}
test('登录身份来自官网，待登录、确认、换店与按来源隔离',async()=>{
  const {browser,state}=browserFixture();
  assert.equal((await browser.status(A)).state,'idle');
  assert.equal((await browser.open(A)).state,'waiting');
  await assert.rejects(browser.confirm(A,'假店'));
  state.shopName='测试甲店';
  assert.equal((await browser.status(A)).state,'detected');
  assert.equal((await browser.status(B)).state,'idle');
  await assert.rejects(browser.confirm(B,state.shopName));
  assert.equal((await browser.confirm(A,state.shopName)).state,'authorized');
  state.shopName='测试乙店';
  assert.equal((await browser.status(A)).state,'detected');
  await assert.rejects(browser.collect(A,{windowKey:'realtime',maxPages:1}));
  state.shopName='';
  assert.equal((await browser.status(A)).state,'waiting');
  await browser.close();assert.equal((await browser.status(A)).state,'idle');
});
test('已授权店铺正常翻页和导入；保留真实价格、封面、叠层与窗口',async()=>{
  const {browser,state}=browserFixture();
  await browser.open(A);state.shopName='测试甲店';await browser.confirm(A,state.shopName);
  const result=await browser.collect(A,{windowKey:'realtime',maxPages:2});
  assert.equal(result.products.length,2);
  assert.equal(result.metadata.bounded,false);
  assert.deepEqual(result.metadata.reports[0].pageSequence,[1,2]);
  const product=result.products[1],m=product.windows.realtime;
  assert.equal(m.rankChangeText,'上升4');assert.equal(m.clicks.hi,10000);
  assert.equal(m.gmv.lo,25000);assert.equal(m.qty.lo,0);
  assert.equal(m.rankProduct.topVideos[0].cover_url,'https://example.com/cover');assert.equal(m.videoOverlay,'+6');
  assert.match(result.csv,/视频叠层标记/);assert.match(result.csv,/上升4/);
  await assert.rejects(browser.collect(A,{windowKey:'realtime',maxPages:21}));
});
test('未知商品指标留空，首屏带有后页时标注范围上限',()=>{
  const {row}=browserFixture(),r=row('1234567890123456789',1);r.pay='--';
  const result=pageResult([{page:1,category:'家装建材',hasNext:true,rows:[r]}],'week','2026-12-04','甲店');
  assert.equal(result.products[0].windows.week.gmv,null);assert.equal(result.metadata.bounded,true);
  assert.deepEqual(Object.keys(result.products[0].windows),['week']);
});
test('新版接口需已配对的允许来源；空账号也可使用浏览器确认/采集',async t=>{
  const {browser,state}=browserFixture();
  const {server,token}=await createCollectorServer({config:{accounts:[],allowedOrigins:[A]},categories:[],shopBrowser:browser});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(done=>server.close(done)));
  const base='http://127.0.0.1:'+server.address().port;
  const headers={Origin:A,Authorization:'Bearer '+token,'X-Workbench-Client':'1','Content-Type':'application/json'};
  const post=(action,body={})=>fetch(base+'/api/shop-browser/'+action,{method:'POST',headers,body:JSON.stringify(body)});
  assert.equal((await fetch(base+'/api/shop-browser/status')).status,401);
  assert.equal((await fetch(base+'/api/shop-browser/status',{headers:{...headers,Origin:B}})).status,403);
  assert.equal((await fetch(base+'/api/health',{headers}).then(r=>r.json())).capabilities.shopBrowser.version,1);
  assert.equal((await post('open').then(r=>r.json())).state,'waiting');
  state.shopName='甲店';assert.equal((await post('confirm',{shopName:'乙店'})).status,400);
  assert.equal((await post('confirm',{shopName:'甲店'}).then(r=>r.json())).state,'authorized');
  assert.equal((await post('collect',{windowKey:'realtime',maxPages:1}).then(r=>r.json())).products.length,1);
  const root=await fetch(base+'/').then(r=>r.text());
  assert.ok(!root.includes(token));assert.ok(!root.includes('<html'));
});

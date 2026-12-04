import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../client/src/pages/selection-workbench/engine.ts';
import { completeCollectorCsv } from '../../client/src/pages/selection-workbench/collector/collector-csv.ts';
import { mapRowToRuleProduct } from '../../client/src/pages/selection-workbench/rule-mapper.ts';
import { createDefaultConfig } from '../../client/src/pages/selection-workbench/rules/index.ts';

const csv = (headers: string[], ...values: unknown[][]) => [headers,...values].map(row => row.map(v => '"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\n');
const filters = () => ({category:'',min:'0',max:'999.93',time:{kind:'',from:'',to:''},source:'',recordDays:'',videoQty:'',videoGmv:'',decision:'',store:'',includeBand:false,priceBasis:'exact'});
test('Engine只按精确客单价筛选，不把估价冒充精确价',()=>{
  const data=Engine.parseCSV(csv(['商品名称','客单价','估计成交均价'],['测试商品','','99']),'fixture');
  const result=Engine.selectRows(data,filters());
  assert.deepEqual(result.missing,['price']);
  assert.equal('rows' in result,false,'缺字段时不返回候选行');
  assert.equal(Engine.missingMessage(['price'],filters()),'当前数据缺少可用字段：客单价。客单价需精确值；原表有区间价的可勾选「待核价区间」扩容，或移除价格条件。');
  assert.equal(data.rows[0].price,null);
  assert.equal(data.rows[0].estimatedPrice,99);
  // Engine 没有估价切换：即使条件里写 estimated，也不会拿估价当精确价筛选
  assert.deepEqual(Engine.selectRows(data,{...filters(),priceBasis:'estimated'}).missing,['price']);
});
test('精确0有效且缺价提示沿用现有合同；估价选择由推荐模型独立保留',()=>{
  const exact=Engine.parseCSV(csv(['商品名称','客单价'],['A','0']),'fixture');
  assert.equal(Engine.selectRows(exact,filters()).rows.length,1);
  assert.equal(Engine.selectRows(exact,{...filters(),max:'0'}).rows.length,1,'0–0闭区间含端点');
  assert.equal(Engine.selectRows(exact,{...filters(),min:'0.01'}).rows.length,0);
  const estimate=Engine.parseCSV(csv(['商品名称','估计成交均价'],['A','0']),'fixture');
  assert.deepEqual(Engine.selectRows(estimate,filters()).missing,['price']);
  const message=Engine.missingMessage(['price'],filters());
  assert.ok(message.includes('客单价需精确值'));
  assert.ok(message.includes('待核价区间'));
  assert.ok(message.includes('移除价格条件'));
});
test('缺日期与视频字段有明确解释；快照日期不等于上架或选品日期',()=>{
  const data=Engine.parseCSV(csv(['商品名称','快照日期'],['A','2026-11-26']),'fixture');
  const result=Engine.selectRows(data,{...filters(),min:'',max:'',time:{kind:'7'},recordDays:'7',videoQty:'1'});
  assert.deepEqual(result.missing,['date','recordDate','videoQty']);
  const message=Engine.missingMessage(result.missing,filters());
  for(const label of ['上架日期','选品日期','近7天视频销量'])assert.ok(message.includes(label));
});
test('近1天视频数据不能进入7天筛选',()=>{
  const data=Engine.parseCSV(csv(['商品名称','近7天视频销量','选品理由'],['A','1000','【近1天·罗盘短视频】']),'fixture');
  assert.deepEqual(Engine.selectRows(data,{...filters(),min:'',max:'',videoQty:'1'}).missing,['videoQty']);
});
test('销量序列拒绝空项、无效、负数和错误天数，保留真实0',()=>{
  for(const value of ['1||3','1|错误|3','1|-1|3','1|2','1|2|3|4|5|6|7|8'])assert.equal(Engine.parseSeries(value),null);
  assert.deepEqual(Engine.parseSeries('0|2|3'),[0,2,3]);
});
const details=()=>({basic:{status:'ready',data:{listingDate:'2026-11-01',badCommentRate:0.1}},weekTrend:{status:'ready',data:{valueKind:'自然日值',units:{qty:'件'},points:[{date:'2026-11-20',qty:0},{date:'2026-11-21',qty:20},{date:'2026-11-22',qty:30}]}}});
test('详情已采集的日期与连续日销量接入规则；差评率不冒充好评率',()=>{
  const data=Engine.parseCSV(csv(['商品名称','罗盘详情数据','罗盘窗口数据'],['A',JSON.stringify(details()),JSON.stringify({week:{sourcePage:3}})]),'fixture');
  const row=data.rows[0];
  assert.equal(row.date,'2026-11-01');assert.equal(row.seriesRaw,'0|20|30');assert.ok(data.columns.includes('date'));
  assert.equal(row.sourcePage,'week 第3页');assert.equal(row.positiveRateRaw,'');
  assert.deepEqual(mapRowToRuleProduct(row,createDefaultConfig()).series3to7,[0,20,30]);
});
test('断日或失败详情不生成销量序列；不覆盖已有字段',()=>{
  const d=details();d.weekTrend.data.points[1].date='2026-11-19';
  const parse=(value:unknown)=>Engine.parseCSV(csv(['商品名称','罗盘详情数据'],['A',JSON.stringify(value)]),'fixture').rows[0];
  assert.equal(parse(d).seriesRaw,'');d.weekTrend.status='failed';assert.equal(parse(d).seriesRaw,'');
  assert.equal(Engine.parseCSV(csv(['商品名称','上架日期','罗盘详情数据'],['A','2026-10-01',JSON.stringify(details())]),'fixture').rows[0].date,'2026-10-01');
});
test('采集结果按商品ID补齐窗口JSON：已有值不覆盖，空窗口补入，嵌套rankProduct无损',()=>{
  const existing=JSON.stringify({week:{qty:{lo:1,hi:2},rankProduct:{priceBand:'9-10'}},month:{}});
  const source={csv:csv(['商品名称','商品ID','罗盘窗口数据'],['同名','101',existing],['同名','102','']),
    products:[
      {name:'同名',productId:'101',windows:{week:{qty:{lo:99,hi:100},rank:4,rankProduct:{priceBand:'1-2',shopName:'A店'}},month:{rank:7}}},
      {name:'同名',productId:'999',windows:{week:{rank:1}}},
    ]} as Parameters<typeof completeCollectorCsv>[0];
  const out=completeCollectorCsv(source);
  const rows=Engine.parseCSV(out,'fixture').rows;
  const first=rows.find(row=>row.productId==='101'),second=rows.find(row=>row.productId==='102');
  assert.ok(first&&second);
  assert.equal(first.compassWindows.week.qty.lo,1);
  assert.equal(first.compassWindows.week.qty.hi,2);
  assert.equal(first.compassWindows.week.rank,4);
  assert.equal(first.compassWindows.week.rankProduct.priceBand,'9-10');
  assert.equal(first.compassWindows.week.rankProduct.shopName,'A店');
  assert.equal(first.compassWindows.month.rank,7);
  assert.equal(second.compassWindows,null);
  assert.equal(completeCollectorCsv({...source,csv:out}),out);
});

test('采集结果的主图与来源页按ID进入CSV，不按同名商品串联',()=>{
  const result={csv:csv(['商品名称','商品ID'],['A','101']),products:[{name:'A',productId:'102',imageUrl:'https://example.com/wrong.png'},{name:'A',productId:'101',imageUrl:'https://example.com/right.png',sourcePages:[{window:'week',page:5}]}]} as Parameters<typeof completeCollectorCsv>[0];
  const out=completeCollectorCsv(result),row=Engine.parseCSV(out,'fixture').rows[0];
  assert.equal(row.image,'https://example.com/right.png');assert.equal(row.sourcePage,'week 第5页');
  assert.equal(completeCollectorCsv({...result,csv:out}),out);
});

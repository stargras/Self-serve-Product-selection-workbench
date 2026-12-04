import { dedupeProducts } from './rules/dedup.ts';
import { mergeRecordsByIdentity } from './rules/cross-source-merge.ts';
import {
  COMPASS_RANK_SOURCE_ALIASES,
  COMPASS_RANK_SOURCE_FIELDS,
  bindCompassRankSource,
  mergeCompassRankWindow,
  type CompassRankSourceField,
} from './compass-rank-source.ts';

const hasOwn = (obj: object, key: PropertyKey): boolean =>
Object.prototype.hasOwnProperty.call(obj, key);

export const Engine = (() => {
  const DAY = 86400000;
  const LABEL = {category:'所属类目',price:'客单价',time:'上架时间',source:'选品来源',recordDays:'选品日期',videoQty:'近7天视频销量',videoGmv:'近7天视频销售额',decision:'原表决策',store:'店铺名称'};
  const SOURCES=['抖音电商罗盘','蝉妈妈','抖音百应'];
  const DECISIONS={picked:'原表已选中',rejected:'原表未选中',pending:'原表未填写',other:'原表其他'};
  const BASE = {'五金工具':['五金','工具类'], '节庆用品':['节庆礼品','春节礼品','节日礼品','礼品','年货'],
    '家居收纳':['收纳','家居'], '厨房用品':['厨具','厨房'], '运动户外':['户外用品','户外'], '数码配件':['数码','手机配件']};
  const COLS = {name:['产品名称','商品名称','商品名','商品标题','商品','名称','title','name'],
    category:['产品所属类目','所属类目','商品类目','一级类目','类目','所属类别','类别','category'],
    price:['客单价','客单价（元）','客单价元','平均客单价','aov','average_order_value'],
    date:['上架日期','上架时间','商品上架时间','上线日期','listing_date','listed_at','date'],
    sales:['销量','销售量','成交件数','sales'],url:['产品链接','商品链接','商品URL','链接','url'],
    image:['商品主图','产品主图','主图链接','image_url'],
    source:['选品来源','数据来源','source'],store:['店铺名称','店铺','store'],
    recordDate:['选品日期','选品记录日期','record_date'],videoQty:['近7天视频销量（区间）','近7天视频销量','video_sales_7d'],
    videoGmv:['近7天视频销售额（区间）','近7天视频销售额','近7天视频GMV','video_gmv_7d'],
    reason:['选品理由','reason'],decision:['是否选中及原因','选品结论','decision'],
    salePrice:['商品售价','挂牌售价','sale_price'],intro:['商品介绍','商品描述','description'],
    qty24h:['近24小时销量','sales_24h'],previous24h:['前24小时销量','sales_previous_24h'],
    statsEnd:['统计截止时间','统计截至','stats_end'],peerPlay:['同行打法','peer_tactics'],reviewSummary:['评价摘要','review_summary'],
    snapshot:['快照日期','数据日期','snapshot_date'],
    productId:['商品ID','产品ID','商品id','产品id','product_id','spu_id'],estimatedPrice:['估计成交均价'],
    compassWindows:['罗盘窗口数据'],compassDetails:['罗盘详情数据'],
    commission:['佣金比例','佣金率','佣金（%）','佣金(%)','佣金百分比','佣金','commission_rate','commission'],
    positiveRate:['好评率','好评率（%）','好评率(%)','商品好评率','店铺好评率','positive_rate','review_rate'],
    influencer:['在售达人数','带货达人数','推广达人数','合作达人数','influencer_count','promoter_count'],
    flagship:['是否品牌旗舰店','旗舰店','是否旗舰店','flagship_store','is_flagship'],
    series:['3-7日销量序列','3–7日销量序列','3—7日销量序列','3～7日销量序列','3到7日销量序列','近7天销量序列','销量序列','sales_series'],
    purchasePrice:['1688拿货价','拿货价','供货价','进货价','成本价','purchase_price'],
    videoCount:['视频数','带货视频数','推广视频数','内容视频数','video_count'],
    contentHeat:['内容热度','热度指数','内容热度值','content_heat'],
    sourcePage:['来源页','榜单页','记录来源页','页码','来源页码','source_page','page_no'],
    livePrice:['直播间比价价','抖音直播间价格','直播间价格','live_price'],
    liveUrl:['直播间链接','直播间商品链接','live_url'],liveSpec:['直播间规格','直播间商品规格','live_spec'],
    pddPrice:['拼多多价格','拼多多同款价','pdd_price'],pddUrl:['拼多多链接','拼多多商品链接','pdd_url'],pddSpec:['拼多多规格','pdd_spec'],
    spec:['商品规格','产品规格','规格','spec'],
    sourceNote:['来源说明','数据来源说明','证据来源说明','source_note']};
  const parseJsonCell=value=>{
    const text=norm(value);
    if(!text)return null;
    try{const parsed=JSON.parse(text);return parsed&&typeof parsed==='object'&&Object.keys(parsed).length?parsed:null;}catch{return null;}
  };
  const norm = value => String(value ?? '').normalize('NFKC').trim();
  const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const iso = n => new Date(n * DAY).toISOString().slice(0,10);
  const day = v => {
    const m = norm(v).match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})(?:日)?(?:$|[T\s])/);
    if (!m || +m[1] < 1900 || +m[1] > 9999) return null;
    const value = Date.UTC(+m[1],+m[2]-1,+m[3])/DAY;
    return iso(value) === `${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}` ? value : null;
  };
  const shift = (date,delta) => iso(day(date)+delta);
  const amount = v => {
    const s = norm(v).replace(/^[¥￥]\s*/,'').replace(/\s*(?:元|块(?:钱)?)$/,'').replace(/(?<=\d),(?=\d{3}(?:\D|$))/g,'');
    return /^\d+(?:\.\d+)?$/.test(s) && Number.isFinite(+s) ? +s : null;
  };
  const abbreviateSource=v=>/蝉妈妈|蝉选/.test(v)?'蝉妈妈':/罗盘/.test(v)?'抖音电商罗盘':/百应/.test(v)?'抖音百应':norm(v);
  const decisionKey=v=>!v?'pending':/^(?:未选中|不选|淘汰)/.test(norm(v))?'rejected':/^(?:已选中|选中)/.test(norm(v))?'picked':'other';
  const metricNumber=v=>{
    const m=norm(v).replace(/^[¥￥]\s*/,'').replace(/,/g,'').replace(/\s*(?:元|件|单)$/,'').match(/^(\d+(?:\.\d+)?)\s*([wWkK万千]?)$/);
    if(!m)return null;
    const n=+m[1]*({w:10000,万:10000,k:1000,千:1000,'':1}[m[2].toLowerCase()]);
    return Number.isFinite(n)?n:null;
  };
  function metricRange(v){
    const text=norm(v);
    if(!text)return null;
    const parts=text.split(/\s*(?:-|–|—|~|至|到)\s*/);
    if(parts.length>2)return null;
    let a=metricNumber(parts[0]),b=parts.length===2?metricNumber(parts[1]):a;
    if(a===null||b===null)return null;
    if(parts.length===2&&a<100&&b>=1000&&/[wW万kK千]/.test(parts[1])&&!/[wW万kK千]/.test(parts[0])){
      const unit=parts[1].match(/[wW万kK千]/)[0];a=metricNumber(`${parts[0]}${unit}`);
    }
    return a<=b?{lo:a,hi:b}:null;
  }
  function priceBand(v,reason){
    if(/筛选价带|检索价带|仅展示|不参与运算/.test(norm(v)))return null;
    if(/(?:仅展示|不参与运算)/.test(norm(reason)))return null;
    const raw=norm(v).replace(/[¥￥]/g,'');
    if(/[wWkK万千]/.test(raw))return null;
    const band=metricRange(raw);
    return band?.lo<band?.hi?band:null;
  }
  const qty = v => {
    const s=norm(v);
    if (/^\d+$/.test(s)) return +s;
    const nums='零一二三四五六七八九';
    const digit=c=>c==='两'?2:nums.indexOf(c);
    if (/^[零一二两三四五六七八九]$/.test(s)) return digit(s);
    if (/^[一二两三四五六七八九]?十[一二三四五六七八九]?$/.test(s)) {
      const [a,b]=s.split('十'); return 10*(a?digit(a):1)+(b?digit(b):0);
    }
    return null;
  };
  function csvRows(text) {
    const rows=[]; let row=[], cell='', quoted=false, ended=false;
    text=String(text).replace(/^\uFEFF/,'');
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;ended=true;}}else{cell+=c;}continue;}
      if(c==='"'&&!cell&&!ended){quoted=true;continue;}
      if(c===','||c==='\n'||c==='\r'){
        row.push(cell); cell=''; ended=false;
        if(c!==','){if(row.some(value=>value.trim()))rows.push(row);row=[];if(c==='\r'&&text[i+1]==='\n')i++;}
      }else if(ended && /\s/.test(c)){continue;}
      else if(ended || c==='"'){throw Error('CSV 引号格式不正确，请从表格工具重新导出。');}
      else{cell+=c;}
    }
    if(quoted)throw Error('CSV 有未闭合的引号，请重新导出。');
    row.push(cell);if(row.some(value=>value.trim()))rows.push(row);
    return rows;
  }
  const headerKey = v=>norm(v).replace(/\s/g,'').replace(/[\u2010-\u2015\uFF5E~]/g,'-').toLowerCase();
  function parseSeries(raw){
    const parts=norm(raw).split(/[|,，]/);
    if(parts.length<3||parts.length>7||parts.some(p=>amount(p)===null))return null;
    return parts.map(p=>amount(p));
  }
  function detailSeries(details){
    const entry=details?.weekTrend, data=entry?.data;
    if(entry?.status!=='ready'||data?.valueKind!=='自然日值'||data?.units?.qty!=='件'||!Array.isArray(data.points))return '';
    const points=[...data.points].sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    if(points.length<3||points.length>7||points.some((p,i)=>day(p.date)===null||day(p.date)>=day(today())||typeof p.qty!=='number'||!Number.isFinite(p.qty)||p.qty<0||(i>0&&day(p.date)!==day(points[i-1].date)+1)))return '';
    return points.map(p=>p.qty).join('|');
  }
  function compassPriceBand(details){
    const basic=details?.basic?.data;
    if(!basic||typeof basic!=='object')return null;
    const candidates=['priceBand','priceRange','price'];
    for(const key of candidates){
      const v=basic[key];
      if(v==null)continue;
      if(typeof v==='number'&&Number.isFinite(v))return {lo:v,hi:v};
      if(typeof v==='string'){
        const band=priceBand(v,'');
        if(band)return band;
        const n=amount(v);
        if(n!==null)return {lo:n,hi:n};
      }
      if(typeof v==='object'){
        const lo=typeof v.lo==='number'?v.lo:typeof v.min==='number'?v.min:null;
        const hi=typeof v.hi==='number'?v.hi:typeof v.max==='number'?v.max:null;
        if(lo!==null&&hi!==null&&Number.isFinite(lo)&&Number.isFinite(hi)&&lo<=hi)return {lo,hi};
      }
    }
    return null;
  }
  function compassColumnValues(columnCells: Record<string,string> | null | undefined): Partial<Record<CompassRankSourceField, string>>{
    const values: Partial<Record<CompassRankSourceField, string>>={};
    if(!columnCells)return values;
    for(const field of COMPASS_RANK_SOURCE_FIELDS){
      for(const alias of COMPASS_RANK_SOURCE_ALIASES[field]){
        const key=headerKey(alias);
        if(hasOwn(columnCells,key)){values[field]=columnCells[key];break;}
      }
    }
    return values;
  }
  function windowPageText(windows){
    if(!windows||typeof windows!=='object')return '';
    const parts=[];
    for(const key of Object.keys(windows)){
      const entry=windows[key];
      if(!entry||typeof entry!=='object')continue;
      const page=Number(entry.sourcePage);
      if(Number.isInteger(page)&&page>0)parts.push(`${key} 第${page}页`);
    }
    return parts.join('；');
  }
  function normaliseRow(get,origin,columnCells){
    const read=key=>String(get(key)??'').trim();
    // 跨来源互补字段的真实来源（不同于商品主来源）；仅互补进来的字段有记录，基线字段回退主来源。
    const originSourceFor=colKey=>{
      const fieldOrigins=origin?.crossSource?.fieldOrigins;
      if(!Array.isArray(fieldOrigins)||!fieldOrigins.length)return undefined;
      const aliasSet=new Set(COLS[colKey].map(headerKey));
      const hit=fieldOrigins.find(fo=>aliasSet.has(headerKey(fo.field)));
      return hit?.source||undefined;
    };
    const compassWindows=parseJsonCell(read('compassWindows')),compassDetails=parseJsonCell(read('compassDetails'));
    const compassWindowKeys=compassWindows&&typeof compassWindows==='object'?Object.keys(compassWindows):[];
    const compassBinding=bindCompassRankSource({values:compassColumnValues(columnCells),windowKeys:compassWindowKeys});
    const mergedWindows=compassBinding.window&&compassBinding.metrics
      ?mergeCompassRankWindow(compassWindows,compassBinding.window,compassBinding.metrics)
      :compassWindows;
    const recordDate=day(read('date')||(compassDetails?.basic?.status==='ready'?compassDetails.basic.data?.listingDate:'')), pickDate=day(read('recordDate'));
    const priceRaw=read('price'), reason=read('reason'), videoQty=read('videoQty'), videoGmv=read('videoGmv'), source=read('source');
    const oneDay=!!(videoQty||videoGmv)&&/^【\s*近\s*[1一]\s*[天日]\s*·[^】]*短视频[^】]*】/.test(norm(reason));
    return {name:read('name'),category:read('category'),price:amount(priceRaw),priceRaw,priceBand:priceBand(priceRaw,reason),date:recordDate===null?'':iso(recordDate),
      recordDate:pickDate===null?'':iso(pickDate),source,sourceKey:abbreviateSource(source),store:read('store'),
      videoQty,videoGmv,videoWindow:oneDay?1:7,qtyBand:oneDay?null:metricRange(videoQty),gmvBand:oneDay?null:metricRange(videoGmv),
      reason,decision:read('decision'),sales:read('sales'),url:read('url'),image:read('image'),
      salePrice:metricRange(read('salePrice')),intro:read('intro'),qty24h:metricRange(read('qty24h')),previous24h:metricRange(read('previous24h')),
      statsEnd:read('statsEnd'),peerPlay:read('peerPlay'),reviewSummary:read('reviewSummary'),
      productId:read('productId'),estimatedPrice:amount(read('estimatedPrice')),compassPriceBand:compassPriceBand(compassDetails),
      compassWindows:mergedWindows,compassDetails,compassRankRaw:compassBinding.metrics,compassRankBindingIssue:compassBinding.issue,
      commissionRaw:read('commission'),positiveRateRaw:read('positiveRate'),influencerRaw:read('influencer'),flagshipRaw:read('flagship'),
      seriesRaw:read('series')||detailSeries(compassDetails),purchasePriceRaw:read('purchasePrice'),videoCountRaw:read('videoCount'),contentHeatRaw:read('contentHeat'),
      sourcePage:read('sourcePage')||windowPageText(mergedWindows),livePriceRaw:read('livePrice'),liveUrlRaw:read('liveUrl'),liveSpecRaw:read('liveSpec'),
      pddPriceRaw:read('pddPrice'),pddUrlRaw:read('pddUrl'),pddSpecRaw:read('pddSpec'),specRaw:read('spec'),sourceNoteRaw:read('sourceNote'),
      commissionRawSource:originSourceFor('commission'),positiveRateRawSource:originSourceFor('positiveRate'),influencerRawSource:originSourceFor('influencer'),...origin};
  }
  function parseCSV(text,filename) {
    const [header,...body]=csvRows(text);
    if(!header||!body.length)throw Error('CSV 需要表头和至少一条商品数据。');
    const headers=header.map(headerKey);
    const indexes=Object.fromEntries(Object.entries(COLS).map(([k,options])=>[k,options.map(headerKey).map(key=>headers.indexOf(key)).find(i=>i>=0)??-1]));
    if(indexes.name<0)throw Error('缺少「商品名称」列。请比照 CSV 模板补列后重试。');
    if(body.some(row=>row.length!==header.length))throw Error('CSV 行列数不一致。含逗号的内容需要加引号，或从表格工具重新导出。');
    const read=(row,k)=>indexes[k]<0?'':String(row[indexes[k]]??'').trim();
    const readRecord=(record,k)=>indexes[k]<0?'':String(record[headers[indexes[k]]]??'').trim();
    const dates=new Set();
    // 同商品 ID/链接的多来源行先做跨来源互补合并，再结构化；冲突保留基线原值并显式报告，不静默丢弃。
    const nameHeader=headers[indexes.name];
    const rawRecords=body.map(row=>Object.fromEntries(headers.map((h,j)=>[h,row[j]??''])))
      .filter(record=>String(record[nameHeader]??'').trim());
    const passthroughSet=new Set([...COLS.source,...COLS.sourceNote,...COLS.productId,...COLS.url].map(headerKey));
    const passthroughFields=headers.filter(h=>passthroughSet.has(h));
    const merged=mergeRecordsByIdentity(rawRecords,{
      idOf:record=>readRecord(record,'productId'),
      urlOf:record=>readRecord(record,'url'),
      sourceOf:record=>readRecord(record,'source'),
      noteOf:record=>readRecord(record,'sourceNote'),
      rowOf:(_record,index)=>index+1,
      passthroughFields,
    });
    // sourceRow 必须在合并后仍全局唯一（下游 SelectionStrategy 以它为行身份去重）；原始物理行号保留在 crossSource.origins 可追溯。
    const parsed=merged.map(({record,report},idx)=>{
      const snapshot=day(readRecord(record,'snapshot'));if(snapshot!==null)dates.add(iso(snapshot));
      return normaliseRow(key=>readRecord(record,key),{sourceRow:idx+1,crossSource:report},record);
    }).filter(row=>row.name);
    if(!parsed.length)throw Error('「商品名称」列没有可用商品。');
    const mergeGroups=merged.map(m=>m.report);
    const mergedAway=mergeGroups.reduce((sum,report)=>sum+(report.mergedRows-1),0);
    const conflictCount=mergeGroups.reduce((sum,report)=>sum+report.conflicts.length,0);
    const sourcePages=[...new Set(parsed.map(row=>row.sourcePage).filter(Boolean))].sort();
    return {mode:'import',name:filename,columns:Object.keys(indexes).filter(k=>indexes[k]>=0||k==='date'&&parsed.some(r=>!!r.date)||k==='series'&&parsed.some(r=>!!r.seriesRaw)||k==='sourcePage'&&parsed.some(r=>!!r.sourcePage)),dates:[...dates].sort(),rows:parsed,skipped:body.length-rawRecords.length,duplicates:mergedAway,conflictCount,mergeGroups,mergeStrategy:'同商品ID优先、其次完整链接；缺字段跨来源互补，冲突保留首个来源原值并标记核对；同名不同ID不合并。',sourcePages};
  }
  function fromSnapshot(snapshot){
    const columns=snapshot.columns??[];
    const rawRows=snapshot.tables.flatMap(table=>table.rows.map((values,i)=>{
      const cells=Object.fromEntries(columns.map((key,j)=>[key,values[j+1]]));
      const columnCells=Object.fromEntries(columns.map((key,j)=>[headerKey(key),String(values[j+1]??'')]));
      return normaliseRow(key=>cells[key],{sourceRow:`${table.id}-${i+1}`,recordId:values[0],tableId:table.id,tableName:table.name},columnCells);
    })).filter(row=>row.name).sort((a,b)=>b.recordDate.localeCompare(a.recordDate));
    const deduped=dedupeRows(rawRows);
    return {mode:'snapshot',name:'最近测试',columns,dates:[...new Set(deduped.rows.map(row=>row.recordDate).filter(Boolean))].sort(),rows:deduped.rows,
      duplicates:deduped.duplicateCount,dedupGroups:deduped.groups,capturedAt:snapshot.capturedAt};
  }
  function dedupeRows(rows){
    const mapped=rows.map(row=>({...row,productUrl:row.url}));
    const result=dedupeProducts(mapped);
    return {rows:result.rows as typeof rows,duplicateCount:result.duplicateCount,groups:result.groups};
  }
  function demo(ref=today()){
    const entries=[
      ['棘轮螺丝刀套装','五金工具',39,2],['迷你卷尺双件组','五金工具',28,4],['磁吸批头收纳套装','五金工具',46,5],
      ['多功能折叠内六角组','五金工具',49,6],['家用维修组合工具箱','五金工具',89,1],['精密镊子五件套','五金工具',22,35],
      ['抽屉式零件整理盒','家居收纳',36,3],['可叠放衣物收纳袋','家居收纳',49,24],['新春立体红包礼盒','节庆用品',56,8],
      ['窗花与福字组合包','节庆用品',32,12],['不锈钢厨房夹三件套','厨房用品',38,13],['折叠露营灯挂扣','运动户外',31,4],
      ['桌面理线收纳套装','数码配件',27,2]
    ];
    return {mode:'demo',name:'内置演示商品（虚构）',columns:['name','category','price','date','source','recordDate','videoQty','videoGmv','store','reason','decision'],dates:[ref],rows:entries.map(([name,category,price,age],i)=>{
      const source=i%3===1?'抖音电商罗盘':'蝉妈妈',videoQty=i%3===1?'':i%3===2?'1000~2500':'2500~5000',videoGmv=i%3===1?'':i%3===2?'2.5w~5w':'5w~10w';
      return {name,category,price,priceRaw:`¥${price}`,date:shift(ref,-age),recordDate:shift(ref,-i%6),store:`演示店铺 ${i%3+1}`,source,sourceKey:source,videoQty,videoGmv,qtyBand:metricRange(videoQty),gmvBand:metricRange(videoGmv),reason:'演示理由：可用对比场景展示商品，试品前核实需求与进货成本。',decision:i===0?'选中（演示）':i===4?'未选中：超预算（演示）':'',sales:'',url:'',sourceRow:i+1};
    })};
  }
  // 虚构规则演示样例：覆盖两套模式与四档，字段齐全可真实走通规则解析（不代表任何真实罗盘/百应数据）。
  function rulesDemo(){
    const header=['商品名称','所属类目','客单价','商品链接','商品ID','佣金比例','好评率','在售达人数','近24小时销量','前24小时销量','3-7日销量序列','1688拿货价','视频数','内容热度','统计截止时间','近7天视频销量'];
    const lines=[
      ['棘轮螺丝刀套装','五金工具','39','https://demo.example/i/1001','D-1001','40%','92%','5','200','50','10|14|20|26|35','12','60','上升','2026-11-24 23:59','2500~5000'],
      ['磁吸批头收纳盒','五金工具','46','https://demo.example/i/1002','D-1002','35%','88%','6','180','60','8|10|13|15|18','15','40','平稳','2026-11-24 23:59','1800~3000'],
      ['迷你卷尺双件组','五金工具','28','https://demo.example/i/1003','D-1003','25%','93%','4','160','40','','','30','','2026-11-24 23:59','1000~2000'],
      ['桌面理线套装','数码配件','27','https://demo.example/i/1004','D-1004','','','','','','','','','2026-11-24 23:59','1200~2400'],
      ['折叠露营灯挂扣','运动户外','31','https://demo.example/i/1005','D-1005','38%','90%','8','60','0','','10','55','从零起量','2026-11-24 23:59','800~1500'],
      ['迷你洗衣机','家用电器','599','https://demo.example/i/1006','D-1006','32%','95%','7','300','120','20|24|30|34|40','420','48','上升','2026-11-24 23:59','3000~6000'],
      ['桌面加湿器','生活电器','89','https://demo.example/i/1007','D-1007','34%','88%','9','260','110','','','36','','2026-11-24 23:59','2000~4000'],
      ['多功能折叠工具箱','五金工具','89','https://demo.example/i/1008','D-1008','42%','91%','12','1200','1200','60|70|82|95|110','30','70','稳定','2026-11-24 23:59','8000~12000'],
      ['家用收纳推车','家居收纳','129','https://demo.example/i/1009','D-1009','36%','90%','20','800','1200','100|98|95|90|84','55','65','回落','2026-11-24 23:59','9000~14000'],
      ['高佣清洁刷','家居收纳','19','https://demo.example/i/1010','D-1010','55%','93%','6','220','70','12|15|18|22|28','6','50','上升','2026-11-24 23:59','2200~4000'],
      ['重复链接螺丝刀','五金工具','40','https://demo.example/i/1001','D-1001','40%','92%','5','200','50','10|14|20|26|35','12','60','上升','2026-11-24 23:59','2500~5000']
    ];
    const csv=[header.join(','),...lines.map(cells=>cells.map(value=>/[,"]/.test(value)?`"${value.replace(/"/g,'""')}"`:value).join(','))].join('\n');
    const parsedData=parseCSV(csv,'规则演示样例（虚构）');
    return {...parsedData,mode:'demo',isRulesDemo:true};
  }
  const TEMPLATE_HEADERS=['商品名称','所属类目','客单价','商品链接','商品ID','佣金比例','好评率','在售达人数','近24小时销量','前24小时销量','3-7日销量序列','1688拿货价','视频数','内容热度','统计截止时间','上架日期','近7天视频销量'];
  const TEMPLATE_GUIDE='补数 CSV 要点：1) 佣金比例、好评率可用百分号（30%）或小数（0.3），导入后请核对单位，缺值留空，不要填 0；2) 在售达人数取百应口径，不要用「带货视频数」顶替；3) 近24小时/前24小时是连续两个24小时，可直接算今/昨；日历今日/昨日需自行确认统计时间已校齐；近7天视频销量不能当今/昨；4) 区间销量写成 100~200，规则按区间中值试算并保留上下界；5) 3-7日序列用竖线分隔，如 10|14|20；6) 去重优先商品ID，其次完整商品链接，仅品名相似不会合并不同规格。';
  function csvTemplate(){return {headers:TEMPLATE_HEADERS,guide:TEMPLATE_GUIDE,csv:TEMPLATE_HEADERS.join(',')+'\n'};}
  // 完全虚构的 4 条分档/补数验收样例：今昨为人工构造的连续两个完整 24 小时同口径，不代填真实窗口。
  function acceptanceSampleCsv(){
    return ['商品ID,产品名称,产品所属类目,客单价,上架日期,选品来源,佣金比例,好评率,在售达人数,近24小时销量,前24小时销量,来源说明',
      'SYN-A,虚构A候选收纳盒,家居收纳,39,2026-11-20,抖音百应,30%,90%,10,300,100,虚构同口径完整24小时验收',
      'SYN-B,虚构B观察收纳盒,家居收纳,39,2026-11-20,抖音百应,30%,85%,10,300,100,虚构同口径完整24小时验收',
      'SYN-C,虚构C低佣金收纳盒,家居收纳,39,2026-11-20,抖音百应,29.9%,90%,10,300,100,虚构同口径完整24小时验收',
      'SYN-D,虚构D缺佣金收纳盒,家居收纳,39,2026-11-20,抖音百应,,90%,10,300,100,虚构同口径完整24小时验收'].join('\n');
  }
  function categoryMatches(text,categories,custom){
    const hay=norm(text).toLowerCase(); const found=new Map();
    const add=(alias,category)=>{
      const key=norm(alias).toLowerCase();
      if(key&&hay.includes(key)){
        if(!found.has(key))found.set(key,new Set());
        found.get(key).add(category);
      }
    };
    for(const category of categories){
      add(category,category);
      for(const part of category.split(/\s*\/\s*/))if(part.length>=2)add(part,category);
          for(const alias of hasOwn(BASE,category)?BASE[category]:[])add(alias,category);
    }
    for(const [alias,category] of custom) if(categories.includes(category)) add(alias,category);
    const tokens=[...found.keys()];
    return [...new Set(tokens.filter(key=>!tokens.some(other=>other!==key&&other.includes(key))).flatMap(key=>[...found.get(key)]))];
  }
  const NUMBER='\\d+(?:\\.\\d+)?';
  const UNIT='(?:元|块(?:钱)?)';
  const SPAN='(?:-|–|—|~|～|至|到)';
  const AMBIG_PRICE=/便宜|别太贵|不要太贵|经济|低价|价格适中|高客单|低客单|别超预算|价格不限|客单价不限/;
  const NOMINAL=/售价|标价|零售价|(?<!客)单价/;
  const SALES=/卖得好|热销|销量|爆款|成交量|出单/;
  function priceFrom(text,allowBare=false){
    if(NOMINAL.test(text))return {unsupported:true};
    if(/(?:客单价|预算|价格|价位)(?:暂时)?不限/.test(text)||allowBare&&/^不限$/.test(norm(text)))return {min:'',max:''};
    const hasLabel=/客单价|预算|价格|价位/.test(text);
    if(!allowBare&&!hasLabel&&!new RegExp(UNIT).test(text))return null;
    const clean=text.replace(/[¥￥]\s*/g,'');
    const tail=clean.match(new RegExp(`(${NUMBER})\\s*${UNIT}?\\s*${SPAN}\\s*(${NUMBER})\\s*${UNIT}?`));
    if(tail)return +tail[1]>+tail[2]?{invalid:true}:{min:tail[1],max:tail[2]};
    const max=clean.match(new RegExp(`(?:不超过|不高于|最高(?:为|是)?|至多|小于等于|≤)\\s*(${NUMBER})\\s*${UNIT}?`))||
      clean.match(new RegExp(`(${NUMBER})\\s*${UNIT}?\\s*(?:以内|以下|封顶)`));
    const min=clean.match(new RegExp(`(?:不少于|不低于|最低(?:为|是)?|至少|大于等于|≥)\\s*(${NUMBER})\\s*${UNIT}?`))||
      clean.match(new RegExp(`(${NUMBER})\\s*${UNIT}?\\s*(?:以上|起)`));
    if(max||min)return max&&min&&+min[1]>+max[1]?{invalid:true}:{...(min?{min:min[1]}:{}),...(max?{max:max[1]}:{})};
    const approx=clean.match(new RegExp(`(${NUMBER})\\s*${UNIT}?\\s*(?:多|左右|上下|出头|附近|以内吧)`));
    if(approx)return {vague:true};
    if(allowBare){
      const exact=clean.match(new RegExp(`^\\s*(${NUMBER})\\s*${UNIT}?\\s*$`));
      if(exact)return {max:exact[1]};
    }
    return {vague:true};
  }
  const dateToken='\\d{4}[-/.年]\\d{1,2}[-/.月]\\d{1,2}(?:日)?';
  function timeFrom(text,allowBare=false){
    const isLaunch=/上架|上新|新品|新款|上市|新发布|上新的|新上/.test(text);
    if(/(?:上架时间|上新时间|时间)不限/.test(text)||allowBare&&/^不限$/.test(norm(text)))return {kind:''};
    if(!isLaunch&&!allowBare)return null;
    const interval=text.match(new RegExp(`(${dateToken})\\s*${SPAN}\\s*(${dateToken})`));
    if(interval){
      const [from,to]=[day(interval[1]),day(interval[2])];
      return from===null||to===null||from>to?{invalid:true}:{kind:'custom',from:iso(from),to:iso(to)};
    }
    const single=text.match(new RegExp(`(${dateToken})\\s*(以来|之后|之前|以前|起)?`));
    if(single){
      const d=day(single[1]);if(d===null)return {invalid:true};
      const sense=single[2];return {kind:'custom',from:/之前|以前/.test(sense??'')?'':iso(d),to:/以来|之后|起/.test(sense??'')?'':iso(d)};
    }
    const words='\\d+|[零一二两三四五六七八九十]{1,3}';
    const relative=text.match(new RegExp(`(?:最近|过去|近)?\\s*(${words})\\s*(天|周|星期|个月)(?:内)?`));
    if(relative){
      const n=qty(relative[1]);const count=n*({天:1,周:7,星期:7,个月:30}[relative[2]]);
      if(!n||count>3650)return {invalid:true};
      if(relative[2]==='个月')return {vague:true};
      return {kind:String(count)};
    }
    if(/(?:近|最近|过去)(?:一)?周/.test(text))return {kind:'7'};
    if(/今天/.test(text))return {kind:'1'};
    if(/昨天/.test(text))return {kind:'custom',from:shift(today(),-1),to:shift(today(),-1)};
    return {vague:true};
  }
  function threshold(text,key,allowBare=false){
    if(/^不限$/.test(norm(text))||/不限/.test(text)&&allowBare)return '';
    const metric=key==='videoQty'?'视频销量|视频卖出':'视频销售额|视频GMV';
    const split=norm(text).split(new RegExp(`(?:${metric})`,'i'));
    const tail=split.length>1?split.at(-1):allowBare?split[0]:'';
    if(!tail)return null;
    const n='(\\d[\\d,]*(?:\\.\\d+)?\\s*[wWkK万千]?)';
    const m=tail.match(new RegExp(`^\\s*[:：]?\\s*(?:至少|不低于|大于等于|最低|≥)\\s*${n}`))||
      tail.match(new RegExp(`^\\s*[:：]?\\s*${n}\\s*(?:元|件|单)?\\s*(?:以上|起)`))||
      (allowBare?tail.match(new RegExp(`^\\s*${n}\\s*(?:元|件|单)?\\s*$`)):null);
    const value=m?metricNumber(m[1]):null;
    return value!==null&&(key!=='videoQty'||Number.isInteger(value))?String(value):null;
  }
  function interpret(input,categories,custom){
    const text=norm(input), matches=categoryMatches(text,categories,custom);
    const actions=[], notes=[];
    const hasNegation=/(?:不要|排除|不选|不考虑|不限于|不是|非)\s*[^，。；,!！]{0,2}(?:五金|厨具|收纳|礼品|类目)/.test(text)||
          matches.some(category=>[category,...(hasOwn(BASE,category)?BASE[category]:[])].some(alias=>text.includes(`不要${alias}`)||text.includes(`排除${alias}`)||text.includes(`不选${alias}`)||text.includes(`不考虑${alias}`)));
    if(hasNegation)notes.push('类目排除暂不支持，请在左侧明确选择想要的类目。');
    const positive=hasNegation?[]:matches;
    if(/(?:类目|类别)不限/.test(text)&&!positive.length)actions.push({field:'category',value:''});
    else if(positive.length===1)actions.push({field:'category',value:positive[0]});
    const sales=SALES.test(text);
    const clauses=text.replace(/(?<=\d),(?=\d{3}(?:\D|$))/g,'').split(/[，。；,;!?！？\n]/);
    const demands=clauses.filter(part=>!/排除|不要|不看/.test(part)&&/蝉妈妈|罗盘|百应/.test(part));
    const sources=[...new Set(demands.flatMap(part=>[...part.matchAll(/蝉妈妈|罗盘|百应/g)].map(hit=>abbreviateSource(hit[0]))))];
    if(sources.length===1)actions.push({field:'source',value:sources[0]});
    const pickedDays=text.match(/(?:选品日期|选品记录)\s*(?:在|为)?\s*(?:最近|近|过去)\s*(7|14|30|90)\s*天/);
    if(pickedDays)actions.push({field:'recordDays',value:pickedDays[1]});
    if(/原表未选中|历史未选中/.test(text))actions.push({field:'decision',value:'rejected'});
    else if(/原表(?:已)?选中|历史(?:已)?选中/.test(text))actions.push({field:'decision',value:'picked'});
    else if(/原表未填写|历史未填写/.test(text))actions.push({field:'decision',value:'pending'});
    const shop=text.match(/店铺(?:名称)?(?:包含|含|是|为)\s*[「“"]?([^，。；,;!?！？」”"\n]{1,60})/);
    if(shop)actions.push({field:'store',value:shop[1].trim()});
    const metricQuestions=[];
    for(const [key,pattern] of Object.entries({videoQty:/视频销量|视频卖出/,videoGmv:/视频销售额|视频GMV/i})){
      const part=clauses.find(p=>pattern.test(p));
      if(!part)continue;
      const val=threshold(part,key);
      const window=part.match(/(?:最近|近|过去)?\s*(\d+|[一二两三四五六七八九十]+)\s*(天|日|小时|周|星期|个月)/);
      const explicit7=window&&(window[2]==='天'||window[2]==='日')&&qty(window[1])===7 || window&&['周','星期'].includes(window[2])&&qty(window[1])===1;
      if(val!==null&&(!window||explicit7)&&!/(?:昨天|今天|月销|本周|上周)/.test(part))
        actions.push({field:key,value:val});
      else metricQuestions.push({field:key,reason:'metric'});
    }
    if(/卖得好|热销|爆款/.test(text)&&!actions.some(a=>a.field==='videoQty'||a.field==='videoGmv')&&!metricQuestions.length)metricQuestions.push({field:'videoQty',reason:'metric'});
    const priceClauses=clauses.filter(part=>/客单价|预算|价格|价位/.test(part)&&!NOMINAL.test(part));
    const nominal=NOMINAL.test(text);
    const hasLaunch=part=>/上架|上新|新品|新款|上市|新发布|新上/.test(part);
    const launchParts=clauses.filter(hasLaunch), launchText=launchParts.map(part=>{
      if(!SALES.test(part))return part;
      // A time bound in a mixed sales/launch clause only applies if directly tied to launch.
      const explicit=part.match(new RegExp(`(?:(?:最近|近|过去)?\\s*[\\d零一二两三四五六七八九十]+\\s*(?:天|周|星期|个月)(?:内)?(?:刚)?上架|上架(?:时间)?(?:最近|近|过去|在)?\\s*[\\d零一二两三四五六七八九十]+\\s*(?:天|周|星期|个月))`));
      return explicit?.[0]??'上架';
    }).join('，');
    const splitWindow=launchParts.length===1&&!/(?:最近|近|过去)?\s*[\d零一二两三四五六七八九十]+\s*(?:天|周|星期|个月)|\d{4}[-/.年]\d{1,2}/.test(launchText)
      ? clauses[clauses.indexOf(launchParts[0])-1]||'' : '';
    const lead=/^(?:最近|近|过去)\s*[\d零一二两三四五六七八九十]+\s*(?:天|周|星期|个月)(?:内)?$/.test(splitWindow.trim())?splitWindow:'';
    const rawTime=timeFrom(lead+launchText||clauses.find(part=>/上架时间不限|上新时间不限/.test(part))||'');
    // Separate amount phrases from explicit date fragments. Do not promote a sales window into a launch window.
    const priceText=(nominal?priceClauses:clauses.filter(part=>!/销量|成交量|出单|视频销售额|视频GMV/i.test(part)||/客单价|预算|价格/.test(part))).join('，').replace(new RegExp(dateToken,'g'),'日期')
      .replace(/(?:近|过去|最近)\s*[\d零一二两三四五六七八九十]+\s*(?:天|周|星期|个月)/g,'时间');
    const rawPrice=priceFrom(priceText);
    if(rawTime && !rawTime.vague&&!rawTime.invalid)actions.push({field:'time',value:rawTime});
    if(rawPrice && !rawPrice.vague&&!rawPrice.invalid&&!rawPrice.unsupported)actions.push({field:'price',value:rawPrice});
    if((sales||metricQuestions.length)&&!actions.some(a=>a.field==='videoQty'||a.field==='videoGmv'))notes.push('这里只筛近7天的视频指标；普通销量、热销或其他窗口不会替代它，也不会当成上架时间。');
    if(nominal)notes.push('商品售价不等于客单价。未将这段价格条件应用到客单价。');
    const questions=[];
    if(positive.length>1)questions.push({field:'category',reason:'multiple',choices:positive});
    if(sources.length>1)questions.push({field:'source',reason:'multiple',choices:sources});
    if(rawTime&&(rawTime.vague||rawTime.invalid))questions.push({field:'time',reason:rawTime.invalid?'invalid':'vague'});
    if(rawPrice&&(rawPrice.vague||rawPrice.invalid)||!nominal&&!rawPrice&&AMBIG_PRICE.test(text))questions.push({field:'price',reason:rawPrice?.invalid?'invalid':'vague'});
    questions.push(...metricQuestions);
    if(!actions.length&&!questions.length&&!hasNegation&&!sales&&!nominal&&text)questions.push({field:'category',reason:'unknown',choices:categories.slice(0,5)});
    return {actions,questions,notes};
  }
  function interval(time,ref=today()){
    if(!time.kind)return {first:null,last:null};
    if(time.kind==='custom')return {first:day(time.from),last:day(time.to)};
    const last=day(ref);return {first:last-(Number(time.kind)-1),last};
  }
  function selectRows(data,filters,ref=today()){
    const used={category:!!filters.category,price:filters.min!==''||filters.max!=='',date:!!filters.time.kind,source:!!filters.source,
      recordDate:!!filters.recordDays,videoQty:!!filters.videoQty,videoGmv:!!filters.videoGmv,decision:!!filters.decision,store:!!filters.store};
    const available=(row,key)=>key==='price'?(Number.isFinite(row.price)||!!(filters.includeBand&&row.priceBand)):
      key==='videoQty'?!!row.qtyBand:key==='videoGmv'?!!row.gmvBand:key==='decision'?true:!!row[key];
    const missing=Object.keys(used).filter(key=>used[key]&&(!data.columns.includes(key==='price'?'price':key)||!data.rows.some(row=>available(row,key))));
    if(missing.length)return {missing};
    const {first,last}=interval(filters.time,ref);
    const record=interval({kind:filters.recordDays},data.mode==='snapshot'?(data.dates.at(-1)??ref):ref);
    const min=filters.min===''?-Infinity:+filters.min,max=filters.max===''?Infinity:+filters.max;
    let unusable=0, uncertain=0, differentWindow=0;
    const rows=data.rows.filter(row=>{
      const d=day(row.date), p=day(row.recordDate);
      if((used.category&&available(row,'category')&&row.category!==filters.category)||
        (used.source&&available(row,'source')&&row.sourceKey!==filters.source)||(used.store&&available(row,'store')&&!norm(row.store).toLowerCase().includes(norm(filters.store).toLowerCase()))||
        (used.decision&&decisionKey(row.decision)!==filters.decision)||
        (d!==null&&(first!==null&&d<first||last!==null&&d>last))||
        (p!==null&&(record.first!==null&&p<record.first||record.last!==null&&p>record.last)))return false;
      if(row.videoWindow===1&&(used.videoQty||used.videoGmv)){differentWindow++;return false;}
      if(Object.keys(used).some(key=>used[key]&&!available(row,key))){unusable++;return false;}
      const band=used.price?(row.price!==null?{lo:row.price,hi:row.price}:row.priceBand):null;
      if(band&&(band.lo>max||band.hi<min))return false;
      if(used.videoQty&&row.qtyBand.hi<+filters.videoQty||used.videoGmv&&row.gmvBand.hi<+filters.videoGmv)return false;
      if((band&&(band.lo<min||band.hi>max))||used.videoQty&&row.qtyBand.lo<+filters.videoQty||used.videoGmv&&row.gmvBand.lo<+filters.videoGmv){uncertain++;return false;}
      return true;
    });
    return {rows,unusable,uncertain,differentWindow};
  }
  function missingMessage(missing,filters){
    const labels={...LABEL,date:'上架日期',recordDate:'选品日期'};
    return `当前数据缺少可用字段：${missing.map(k=>labels[k]??k).join('、')}。`+
      (missing.includes('price')?'客单价需精确值；原表有区间价的可勾选「待核价区间」扩容，或移除价格条件。':'请补充对应字段后重新导入，或移除对应条件。')+
      (missing.includes('date')?'上架日期需详情补采；采集日期不能替代上架日期。':'')+
      (missing.includes('recordDate')?'选品日期需实际选品记录，采集快照日期不能替代。':'')+
      (missing.some(k=>k==='videoQty'||k==='videoGmv')?'近7天视频指标必须来自近7天窗口。':'');
  }
  return {csvRows,parseSeries,missingMessage,BASE,LABEL,SOURCES,DECISIONS,norm,day,today,iso,shift,qty,amount,metricRange,threshold,parseCSV,fromSnapshot,demo,rulesDemo,csvTemplate,acceptanceSampleCsv,priceFrom,timeFrom,interpret,interval,selectRows,compassPriceBand};
})();
  

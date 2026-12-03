import { cluesFor, numberOrNull, quoteCalculation, quoteCeiling, type Evidence, type Quote, type PackageQuote } from './v03.ts';

const STORAGE='selection-workbench.v03.customer-records';
const fields:[keyof Evidence,string][]=[
  ['customer','客户（不同客户分别保存）'],['group','同款商品组（人工核实后填写，保留各链接及价格）'],
  ['rankHistory','首次观察日期/排名、后续变化（注明来源和统计窗口）'],['trend','百应逐日趋势（注明日期；无数据留空）'],['videos','关联视频与素材线索（高播放不等于高成交）'],
  ['newness','新品判断：是否已搜同款，是否可能旧品换链接'],['similarLinks','同款链接、规格与各自价格（每行一条）'],
  ['sellingPoints','卖点：值得向客户要报价的理由'],['competition','竞争线索：同款链接数、价格带、素材重复度'],
  ['qualification','需资质确认：负责人、资质证据与未完成项'],['fulfillment','履约风险：包装、货损、异形和客户例外承诺'],
  ['fit','客户不适配：客户价格带、类目及处理理由'],['banBasis','明确禁入：正式依据、出处及核实人'],
  ['uncertainties','AI/运营不确定项与下一步'],['feedback','结果回流：投放日期、素材、支付/净成交ROI口径、广告费、观察结果与继续/停止决定'],
];
const emptyEvidence=():Evidence=>Object.fromEntries([...fields.map(([k])=>[k,'']),['banConfirmed',false]]) as unknown as Evidence;
const emptyPackage=():PackageQuote=>({name:'套餐1',price:null,purchase:null,shipping:null,share:100});
const emptyQuote=():Quote=>({packages:[emptyPackage()],rates:{d:null,t:null,f:null,g:null,x:null},source:'',date:'',spec:'',targetRoi:null,reserve:null,reservePct:null,actualAd:null,confirmed:false});
type RecordV03={evidence:Evidence;quote:Quote|null;updatedAt:string};
type ProductRecord={active:string;profiles:Record<string,RecordV03>};
const elem=(tag:string,text?:string,cls?:string):any=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const money=(v:number|null)=>v===null?'待核':v.toFixed(2);
export function createV03UI(options:{onChange:(item:any,kind?:string)=>void}){
  let db:Record<string,ProductRecord>={};let storageError='';
  try{const value=JSON.parse(localStorage.getItem(STORAGE)||'{}');if(value&&typeof value==='object'&&!Array.isArray(value))db=value;}catch{storageError='v0.3记录读取失败，请先导出备份并检查浏览器存储。';}
  const keyOf=(item:any)=>{
    const row=item.row;
    // Keep existing ID/link profiles compatible; an anonymous name is not a cross-import identity.
    let link='';try{const parsed=new URL(row.url);if(['http:','https:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password)link=row.url;}catch{}
    if(row.productId||link||!row.recommendationBatchId)return JSON.stringify([row.sourceKey??'',row.productId||link||row.name,row.store??'']);
    return JSON.stringify([row.sourceKey??'','anonymous',row.recommendationBatchId,row.sourceRow??'',row.name??'',row.store??'',row.specRaw??'']);
  };
  const get=(item:any):RecordV03=>{
    const product=db[keyOf(item)];const profile=product?.profiles?.[product.active];
    return profile?.evidence?profile:{evidence:emptyEvidence(),quote:null,updatedAt:''};
  };
  function store(item:any,record:RecordV03){
    if(storageError)throw Error(storageError);
    const key=keyOf(item),customer=record.evidence.customer.trim()||'未指定客户';
    const next={...db,[key]:{active:customer,profiles:{...(db[key]?.profiles??{}),[customer]:record}}};
    localStorage.setItem(STORAGE,JSON.stringify(next));db=next;options.onChange(item);
  }
  const dialog=elem('dialog');dialog.id='v03-dialog';dialog.setAttribute('aria-labelledby','v03-title');
  const head=elem('div',undefined,'review-head'),title=elem('h2','选品证据与客户报价');title.id='v03-title';
  const close=elem('button','关闭','btn ghost');close.type='button';close.id='v03-close';close.onclick=()=>dialog.close();head.append(title,close);
  const body=elem('div');dialog.append(head,body);(document.querySelector('.selection-workbench')??document.body).append(dialog);
  const control=(parent:any,label:string,id:string,value:string,type='text')=>{
    const wrap=elem('label',undefined,'field');wrap.append(elem('span',label));
    const input=elem(type==='textarea'?'textarea':'input');input.id=id;input.setAttribute('aria-label',label);
    if(type==='textarea'){input.rows=2;input.maxLength=2400;}else{input.type=type;if(type==='number'){input.min='0';input.step='any';}}
    input.value=value;wrap.append(input);parent.append(wrap);return input;
  };
  const button=(parent:any,text:string,id:string,fn:()=>void)=>{const b=elem('button',text,'btn small');b.id=id;b.type='button';b.onclick=fn;parent.append(b);return b;};
  const download=(text:string,name:string,type='text/plain;charset=utf-8')=>{const url=URL.createObjectURL(new Blob([text],{type})),a=elem('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  function open(item:any,section='evidence'){
    body.replaceChildren();title.textContent=`v0.3 · ${item.row.name}`;
    const saved=get(item),e={...emptyEvidence(),...saved.evidence},q=structuredClone(saved.quote??emptyQuote());
    const note=elem('p',storageError||'选品只判断是否值得报价。记录保存在本机本浏览器，不随账号跨设备同步，请导出备份。报价未核实前不判利润通过。','note');note.id='v03-message';note.setAttribute('role','status');body.append(note);
    const report=cluesFor(item.row),facts=elem('div',undefined,'card');
    for(const line of [...report.signals,...report.risks,report.review])facts.append(elem('p',line,'subtle'));
    body.append(facts);
    const tabs=elem('div',undefined,'controls'),evidence=elem('section'),quote=elem('section');evidence.id='v03-evidence';quote.id='v03-quote';
    const choose=(s:string)=>{evidence.hidden=s!=='evidence';quote.hidden=s!=='quote';};
    button(tabs,'选品证据与结果回流','v03-tab-evidence',()=>choose('evidence'));
    button(tabs,'客户报价与盈亏 ROI','v03-tab-quote',()=>{if(inputs.customer.value.trim()!==e.customer.trim()){note.textContent='客户已更改，请先保存或载入该客户证据，再打开报价。';return;}choose('quote');});body.append(tabs,evidence,quote);choose(section);
    evidence.append(elem('h3','证据记录（不使用v0.2评分线）'));
    const inputs:Record<string,any>={};
    for(const [key,label] of fields)inputs[key]=control(evidence,label,`v03-${key}`,String(e[key]??''),key==='customer'||key==='group'?'text':'textarea');
    const banWrap=elem('label',undefined,'tick'),ban=elem('input');ban.type='checkbox';ban.id='v03-ban-confirmed';ban.checked=e.banConfirmed;banWrap.append(ban,elem('span','已由负责人核实上述正式禁入依据'));evidence.append(banWrap);
    const customerList=Object.keys(db[keyOf(item)]?.profiles??{});
    evidence.append(elem('p',`已保存客户：${customerList.join('、')||'无'}。切换客户先填写客户名再点“载入客户记录”；新客户以空白报价开始。`,'subtle'));
    const readEvidence=():Evidence=>({...Object.fromEntries(fields.map(([k])=>[k,inputs[k].value.trim()])),banConfirmed:ban.checked}) as Evidence;
    const feedback=(text:string,error=false)=>{note.textContent=text;note.dataset.error=String(error);};
    button(evidence,'载入客户记录','v03-load-customer',()=>{
      const customer=inputs.customer.value.trim()||'未指定客户',key=keyOf(item),profile=db[key]?.profiles?.[customer];
      if(!profile){quote.hidden=true;evidence.hidden=false;for(const [k] of fields)if(k!=='customer')inputs[k].value='';ban.checked=false;feedback('新客户：证据已清空。保存证据后，该客户报价为空，不沿用其他客户成本。');return;}
      db={...db,[key]:{...db[key],active:customer}};options.onChange(item,'switch');open(item,'evidence');
    });
    button(evidence,'保存选品证据','v03-save-evidence',()=>{
      const next=readEvidence();if(next.banConfirmed&&!next.banBasis){feedback('请填写正式禁入依据，或取消已核实标记。',true);return;}
      const customer=next.customer||'未指定客户',previous=db[keyOf(item)]?.profiles?.[customer];
      try{store(item,{evidence:next,quote:previous?.quote??null,updatedAt:new Date().toISOString()});open(item,'evidence');document.getElementById('v03-message')!.textContent='已按商品与客户保存证据；报价未完成不代表利润通过。';}
      catch{feedback('保存失败，输入仍保留，请检查本地存储。',true);}
    });
    quote.append(elem('h3',`客户报价：${e.customer||'请先在证据页填写客户并保存'}`));
    quote.append(elem('p','费率单位均为百分数。多套餐明确共用下列费率，按订单占比汇总成交额/可投广告成本；不是各套餐ROI的简单平均。原工作簿未附，费率引用方式与ROI/0.8仍待确认。','subtle'));
    const rates:Record<string,any>={};
    for(const [k,label] of [['d','运营手续费（%）'],['t','类目手续费（%）'],['f','未发货退款率（%）'],['g','发货后退款率（%）'],['x','1小时内退款率（%）']])rates[k]=control(quote,label,`v03-rate-${k}`,q.rates[k]===null?'':String(q.rates[k]),'number');
    button(quote,'填入文档示例费率（待确认）','v03-example-rates',()=>{for(const [k,v] of Object.entries({d:5,t:8,f:13,g:2,x:8}))rates[k].value=String(v);confirmed.checked=false;feedback('已填示例费率，仅为假设；请核实当前客户适用性后确认。');});
    const packages=elem('div');quote.append(packages);let packageInputs:any[]=[];
    function renderPackages(){packages.replaceChildren();packageInputs=q.packages.map((p,i)=>{
      const box=elem('fieldset',undefined,'card');box.append(elem('legend',`套餐 ${i+1}`));const input:any={};
      for(const [k,label] of [['name','套餐/规格名'],['price','售价（元，须核价）'],['purchase','客户拿货价（元）'],['shipping','客户快递价（元）'],['share','订单占比（%）']])input[k]=control(box,`${label} ${i+1}`,`v03-package-${i}-${k}`,p[k]===null?'':String(p[k]),k==='name'?'text':'number');
      if(q.packages.length>1)button(box,'移除此套餐',`v03-remove-${i}`,()=>{capturePackages();q.packages.splice(i,1);renderPackages();confirmed.checked=false;result.replaceChildren(elem('p','套餐已变更，请重新核实与计算。'));});packages.append(box);return input;
    });}
    function capturePackages(){q.packages=packageInputs.map(p=>({name:p.name.value.trim(),price:numberOrNull(p.price.value),purchase:numberOrNull(p.purchase.value),shipping:numberOrNull(p.shipping.value),share:numberOrNull(p.share.value)}));}
    renderPackages();button(quote,'添加套餐','v03-add-package',()=>{capturePackages();q.packages.push({...emptyPackage(),name:`套餐${q.packages.length+1}`,share:null});renderPackages();confirmed.checked=false;result.replaceChildren(elem('p','套餐已变更，请重新核实与计算。'));});
    const spec=control(quote,'报价商品规格','v03-quote-spec',q.spec||item.row.specRaw||'');
    const source=control(quote,'客户报价来源/依据','v03-quote-source',q.source);
    const date=control(quote,'报价日期','v03-quote-date',q.date,'date');
    const targetROI=control(quote,'目标盈亏支付 ROI（由运营填写，不预设）','v03-target-roi',q.targetRoi===null?'':String(q.targetRoi),'number');
    const reserve=control(quote,'每单预留固定利润（元，可选）','v03-reserve',q.reserve===null?'':String(q.reserve),'number');
    const reservePct=control(quote,'或预留利润率（%，二选一）','v03-reserve-pct',q.reservePct===null?'':String(q.reservePct),'number');
    const actualAd=control(quote,'实际每单广告成本（元，可选）','v03-ad',q.actualAd===null?'':String(q.actualAd),'number');
    const confirmed=elem('input');confirmed.type='checkbox';confirmed.id='v03-quote-confirmed';confirmed.checked=q.confirmed;
    const confirmLabel=elem('label',undefined,'tick');confirmLabel.append(confirmed,elem('span','客户报价、售价及所有套餐共用费率已核实'));quote.append(confirmLabel);
    const result=elem('div',undefined,'card');result.id='v03-roi-result';result.setAttribute('role','status');quote.append(result);
    quote.addEventListener('input',(event:any)=>{if(event.target!==confirmed){confirmed.checked=false;result.replaceChildren(elem('p','输入已变更，请重新核实并计算；下方不会沿用旧结果。'));}});
    function readQuote():Quote {capturePackages();return {...q,rates:Object.fromEntries(Object.keys(rates).map(k=>[k,numberOrNull(rates[k].value)])) as Quote['rates'],spec:spec.value.trim(),source:source.value.trim(),date:date.value,targetRoi:numberOrNull(targetROI.value),reserve:numberOrNull(reserve.value),reservePct:numberOrNull(reservePct.value),actualAd:numberOrNull(actualAd.value),confirmed:confirmed.checked};}
    function calculate(){
      const value=readQuote(),r=quoteCalculation(value);result.replaceChildren();
      if(r.errors.length)result.append(elem('p',r.errors.join('；'),'warn'));
      else{
        for(const [label,v] of [['每单可用广告成本',r.adBudget],['盈亏支付 ROI',r.payRoi],['预估净成交 ROI',r.netRoi],['拿货+快递上限（目标ROI假设）',r.maxCost],['预留利润所需支付 ROI',r.requiredRoi],['实际每单利润',r.profit],['实际利润率（%）',r.profitRate]] as [string,number|null][])result.append(elem('p',`${label}：${money(v)}`));
        if(!r.ready)result.append(elem('p','可用广告成本≤0，没有可用的正盈亏ROI，不得标可上线。','warn'));
        result.append(elem('p','支付ROI与预估净成交ROI口径不同，不直接横比。ROI/0.8含义未确认，本版不用于准入。','subtle'));
      }
      return value;
    }
    button(quote,'计算盈亏 ROI','v03-calculate',()=>{calculate();feedback('仅试算，尚未保存；上线状态由运营另行确认。');});
    button(quote,'保存客户报价','v03-save-quote',()=>{
      const value=calculate(),record=get(item);
      if(!record.evidence.customer.trim()){feedback('请先在证据页填写客户并保存，再保存对应报价。',true);return;}
      // A partial quote is allowed and remains pending; never fill missing cost with zero.
      try{store(item,{...record,quote:value,updatedAt:new Date().toISOString()});feedback(quoteCalculation(value).ready?'客户报价与ROI已保存；仍需自检和运营确认才能可上线。':'报价草稿已保存，尚有缺项，不能判定利润或可上线。');}
      catch{feedback('保存失败，输入仍保留。',true);}
    });
    button(quote,'生成报价请求（不发送）','v03-request',()=>{
      const value=readQuote(),record=get(item),lines=[`商品：${item.row.name}`,`商品链接：${item.row.url||'待补'}`,`客户：${record.evidence.customer||'待指定'}`,`规格：${value.spec||'待报价确认'}`];
      for(const p of value.packages){const cap=quoteCeiling(p.price,value.targetRoi,value.rates);lines.push(`${p.name}：计划售价 ${p.price??'待核'}；目标盈亏支付ROI ${value.targetRoi??'待指定'}；拿货+快递上限 ${cap===null?'待补售价/目标ROI/费率':cap<0?'当前假设无可行正成本上限':cap.toFixed(2)+'元（假设，不是客户报价）'}`);}
      lines.push(`费率假设（%）：${JSON.stringify(value.rates)}`,'请分别提供拿货价、快递价、规格、报价有效期、包装货损和资质材料。');
      const text=elem('textarea');text.id='v03-request-text';text.rows=8;text.readOnly=true;text.value=lines.join('\n');result.replaceChildren(text);button(result,'下载报价请求','v03-request-download',()=>download(text.value,'客户报价请求.txt'));feedback('请求草稿已生成，未发送给任何客户。');
    });
    button(body,'导出当前客户完整记录','v03-export-record',()=>{
      const record=get(item);download(JSON.stringify({version:'v0.3',product:{id:item.row.productId,name:item.row.name,url:item.row.url},...record},null,2),'选品与报价记录_v03.json','application/json');
    });
    if(!dialog.open)dialog.showModal();
  }
  return {get,open,changed:(item:any,kind:string)=>options.onChange(item,kind),summary:(item:any)=>{
    const record=get(item);if(!record.quote)return '报价后盈亏 ROI：待客户报价';
    const r=quoteCalculation(record.quote);return r.ready?`盈亏支付ROI ${money(r.payRoi)} · 净成交ROI ${money(r.netRoi)}（估算）`:'报价后盈亏 ROI：待补齐报价/费率或修正无效成本';
  },destroy:()=>{dialog.remove();},keyOf};
}

import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { CollectionError } from './service-contract.mjs';
import { band, chinaDate, productsToCsv, windowRange } from './protocol.mjs';
import { readShopPage } from './shop-page.mjs';

const origin = 'https://compass.jinritemai.com';
const boardUrl = origin + '/shop/chance/product-rank';
const labels = { realtime: '实时', day: '近1天', week: '近7天', month: '近30天' };
const fail = (code, msg) => { throw new CollectionError(code, msg); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const fingerprint = s => JSON.stringify(s.rows.map(r => [r.productId,r.name,r.shopName,r.pay,r.clicks,r.rank]));
const profile = process.env.COLLECTOR_PROFILE_DIR || fileURLToPath(new URL('./.local/shop-browser-profile/', import.meta.url));

async function launch() {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    fail('SHOP_BROWSER_START', '请在 local-collector/collector 目录运行 npm install，然后重新打开罗盘登录窗口。');
  }
  await mkdir(profile, {recursive:true,mode:0o700});
  try {
    const options = { headless: false, chromiumSandbox: true, viewport: null, timeout: 20000, acceptDownloads: false };
    try {
      return await chromium.launchPersistentContext(profile, { ...options, channel: 'chrome' });
    } catch (error) {
      if (process.platform !== 'win32' || !/not found|doesn.t exist/i.test(error.message)) throw error;
      return await chromium.launchPersistentContext(profile + '-edge', { ...options, channel: 'msedge' });
    }
  } catch {
    fail('SHOP_BROWSER_START','无法打开罗盘浏览器。请安装 Chrome（Windows 也可使用 Edge），并关闭占用该采集目录的窗口后重试。');
  }
}
function metric(text) {
  const values = text.replace(/[¥￥,，\s]/g,'').split(/[-–—~至]/);
  if (!values.length || values.length > 2) return null;
  const nums = values.map(value => {
    const m = /^(\d+(?:\.\d+)?)(万|亿)?$/.exec(value);
    return m ? Number(m[1]) * (m[2] === '万' ? 1e4 : m[2] === '亿' ? 1e8 : 1) : NaN;
  });
  return nums.every(Number.isFinite) ? band(nums) : null;
}
export function pageResult(pages, key, date, shopName) {
  const window = windowRange(key,date);
  const products = pages.flatMap(s => s.rows.map(r => {
    const rankProduct = {priceBand:r.priceBand,imageUrl:r.imageUrl,shopName:r.shopName,detailUrl:r.detailUrl,topVideos:r.covers,videoOverlay:r.overlay};
    const change = /^(上升|下降)?(\d+)$/.exec(r.change);
    const rankChange = r.change === '持平' ? 0 : change ? Number(change[2]) * (change[1] === '下降' ? -1 : 1) : null;
    return { productId:r.productId,name:r.name,categoryName:s.category,categoryPaths:[s.category],imageUrl:r.imageUrl,shopName:r.shopName,
      priceBin:r.priceBand,detailUrl:r.detailUrl,topVideos:r.covers,details:{},sourcePages:[{window:key,page:s.page}],
      windows:{[key]:{window,rank:r.rank,rankChange,rankChangeText:r.change,newOnRank:r.change.includes('上榜') ? true : null,
        rankCategory:s.category,sourcePage:s.page,rankProduct,videoOverlay:r.overlay,gmv:metric(r.pay),clicks:metric(r.clicks),qty:metric(r.qty),videos:metric(r.videos),
        rawDisplay:{gmv:r.pay,clicks:r.clicks,qty:r.qty,videos:r.videos}}} };
  }));
  const bounded = pages.at(-1).hasNext;
  return {version:1,name:shopName+' · '+window.label+'短视频榜',csv:productsToCsv(products,date),products,
    metadata:{date,timezone:'Asia/Shanghai',collected:products.length,complete:true,bounded,
      reports:[{window:key,categoryName:pages[0].category,startPage:1,endPage:pages.length,pageSequence:pages.map(p=>p.page),
        collected:products.length,rangeComplete:true,fullRankCovered:!bounded}],warnings:[]}};
}
export class ShopBrowser {
  constructor(start = launch) { this.start=start; this.context=null; this.owner=''; this.approved=''; this.busy=false; }
  async exclusive(action) {
    if (this.busy) fail('BUSY','店铺窗口正在执行操作，请稍后重试。');
    this.busy=true;
    try { return await action(); } finally { this.busy=false; }
  }
  page() {
    const pages=this.context?.pages() || [];
    return pages.findLast(p=>p.url().startsWith(boardUrl)) || pages.findLast(p=>p.url().startsWith(origin+'/')) || pages.at(-1);
  }
  async snapshot(rows=false) {
    const p=this.page();
    if (!p || !p.url().startsWith(origin+'/')) return {shopName:'',category:'',windowKey:'',page:null,rows:[]};
    try { return await p.evaluate(readShopPage,rows); }
    catch { return {shopName:'',category:'',windowKey:'',page:null,rows:[]}; }
  }
  async status(owner) {
    const idle={state:'idle',shopName:'',category:'',windowKey:'',page:null};
    if (!this.context || owner!==this.owner) return idle;
    const s=await this.snapshot();
    if (!s.shopName || s.shopName!==this.approved) this.approved='';
    return {state:!s.shopName?'waiting':this.approved?'authorized':'detected',shopName:s.shopName,category:s.category,windowKey:s.windowKey,page:s.page};
  }
  async open(owner) {
    return this.exclusive(async()=>{
      if (this.context && owner!==this.owner) await this.close();
      if (!this.context) {
        const context=await this.start();
        this.context=context;this.owner=owner;this.approved='';
        context.on('close',()=>{if(this.context===context){this.context=null;this.approved='';this.owner='';}});
        const page=context.pages()[0]||await context.newPage();
        await page.goto(boardUrl,{waitUntil:'commit',timeout:20000}).catch(()=>{});
      }
      await this.page()?.bringToFront();
      return this.status(owner);
    });
  }
  async confirm(owner, shopName) {
    return this.exclusive(async()=>{
      const s=await this.status(owner);
      if (!s.shopName || s.shopName!==shopName) fail('SHOP_CHANGED','请先在罗盘官网完成登录，核对当前店名后重新确认。');
      this.approved=s.shopName; return this.status(owner);
    });
  }
  async close() {
    const c=this.context;this.context=null;this.approved='';this.owner='';
    if(c) await c.close().catch(()=>{});
  }
  async collect(owner,{windowKey='realtime',maxPages=1},signal) {
    if (!Object.hasOwn(labels,windowKey)||!Number.isInteger(maxPages)||maxPages<1||maxPages>20) fail('INVALID_OPTIONS','请选择有效统计窗口和 1 至 20 页。');
    return this.exclusive(async()=>{
      const initial=await this.status(owner);
      if(initial.state!=='authorized') fail('SHOP_APPROVAL_REQUIRED','请在工作台确认已登录的罗盘店铺。');
      const p=this.page(), account=initial.shopName, date=chinaDate(), pages=[];
      if(p.url().split(/[?#]/)[0]!==boardUrl) await p.goto(boardUrl,{waitUntil:'domcontentloaded',timeout:20000});
      const verify=async()=>{
        signal?.throwIfAborted();
        const s=await this.snapshot(true);
        if(!s.shopName||this.approved!==s.shopName||s.shopName!==account) {
          this.approved='';fail('SHOP_CHANGED','罗盘店铺已切换、已退出或要求验证，请重新确认店铺。');
        }
        return s;
      };
      const ready=async(expectedPage,previous='',category='')=>{
        const until=Date.now()+18000;
        while(Date.now()<until) {
          const s=await verify();
          if(category && s.category!==category) fail('RANK_CHANGED','采集中类目发生变化，请重新采集。');
          if(s.board && s.windowKey===windowKey && !s.busy && (s.page===expectedPage || (expectedPage===1 && s.empty)) &&
            (s.rows.length || s.empty) && (!previous || fingerprint(s)!==previous)) return {...s,page:expectedPage};
          await sleep(220);
        }
        fail('RANK_NOT_READY','罗盘尚未显示可核对的新榜单，请检查官方窗口中的权限、验证提示或加载状态后重试。');
      };
      let before=await verify(), changed=false;
      if (!before.board) {
        await p.getByRole('tab',{name:'短视频榜',exact:true}).click({timeout:8000}); changed=true;
      }
      const period=p.getByRole('tab',{name:labels[windowKey],exact:true});
      if(await period.getAttribute('aria-selected',{timeout:8000})!=='true') {
        await period.click({timeout:8000});changed=true;
      }
      const active=await this.snapshot();
      if(active.page>1) {await p.locator('.aurora-pagination-item-1').click({timeout:8000});changed=true;}
      let s=await ready(1,changed && before.rows.length?fingerprint(before):'');
      if(!s.category) fail('CATEGORY_MISSING','罗盘尚未显示行业类目，请在官方榜单选择类目。');
      const category=s.category, ids=new Set();
      for(let pageNo=1;pageNo<=maxPages;pageNo++) {
        if(s.rows.some(r=>!r.productId||ids.has(r.productId))) fail('RANK_CHANGED','榜单商品标识缺失或跨页重复，请重新采集。');
        s.rows.forEach(r=>ids.add(r.productId));pages.push(s);
        if(!s.hasNext || pageNo===maxPages) break;
        await p.locator('.aurora-pagination-next').click({timeout:6000});
        s=await ready(pageNo+1,fingerprint(s),category);
      }
      if(chinaDate()!==date) fail('RANK_CHANGED','采集跨越统计日，请重新采集。');
      return pageResult(pages,windowKey,date,account);
    });
  }
}

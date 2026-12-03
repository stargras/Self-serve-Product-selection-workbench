// Authorised data adapters provide data only; selection rules remain separate.
import { Engine } from './engine';

// Only source scope is carried across the adapter boundary; credentials and
// arbitrary response fields never become part of the recommendation dataset.
export function collectionScope(value: any) {
  if(value?.source!=='compass')return undefined;
  const text=(input:unknown,max=500)=>typeof input==='string'?input.trim().slice(0,max):'';
  return {
    source:'compass' as const,
    categoryKey:text(value.categoryKey),categoryLabel:text(value.categoryLabel),
    windows:Array.isArray(value.windows)?[...new Set(value.windows.filter((key:unknown)=>['realtime','day','week','month'].includes(String(key))))]:[],
    date:text(value.date,40),finishedAt:text(value.finishedAt,40),scopeNote:text(value.scopeNote,1200),
  };
}

export const WorkbenchSource=(()=>{
  let provider=null,notify:(ready:boolean)=>void=()=>{};
  function register(adapter){
    if(adapter?.version!==1||typeof adapter.load!=='function')throw new TypeError('Unsupported data adapter');
    const active={load:adapter.load.bind(adapter)};
    provider=active;notify(true);
    return ()=>{if(provider===active){provider=null;notify(false);}};
  }
  async function load(signal){
    if(!provider)throw new Error('No data adapter');
    signal?.throwIfAborted();
    const active=provider, result=await active.load({signal});
    signal?.throwIfAborted();
    if(active!==provider||typeof result?.csv!=='string'||!result.csv.trim()||typeof result.name!=='string'||!result.name.trim())
      throw new Error('Invalid data adapter response');
    return {...Engine.parseCSV(result.csv,result.name.trim()),mode:'enterprise',collection:collectionScope(result.collection)};
  }
  return {register,load,onChange(listener){notify=listener;notify(!!provider);}};
})();
window.WorkbenchData=Object.freeze({version:1,register:WorkbenchSource.register});
  

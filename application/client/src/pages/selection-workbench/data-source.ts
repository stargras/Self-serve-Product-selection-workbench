// Authorised data adapters provide data only; selection rules remain separate.
import { Engine } from './engine';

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
    return {...Engine.parseCSV(result.csv,result.name.trim()),mode:'enterprise'};
  }
  return {register,load,onChange(listener){notify=listener;notify(!!provider);}};
})();
window.WorkbenchData=Object.freeze({version:1,register:WorkbenchSource.register});
  

import path from 'node:path';
import {existsSync,readFileSync} from 'node:fs';

export function dataLocation(override:string|undefined,program:string,roaming:string){
  if(override){if(!path.isAbsolute(override))throw Error('MultiPublish 数据目录必须是绝对路径');return override}
  const fallback=path.join(roaming,'MultiPublish');
  const directory=path.dirname(program);
  if(path.basename(directory).toLowerCase()!=='app'||path.basename(path.dirname(directory)).toLowerCase()!=='multipublish')return fallback;
  const sibling=path.resolve(directory,'..','data');
  if(!existsSync(path.join(sibling,'multipublish-data.json')))return fallback;
  // The personal build kept its data beside its installation. Its marker identifies that exact root.
  try{
    const marker=JSON.parse(readFileSync(path.join(sibling,'storage-paths.json'),'utf8'));
    if(typeof marker.userData==='string'&&path.relative(sibling,marker.userData)==='')return sibling;
  }catch{/* A generic installation continues with its normal per-user data. */}
  return fallback;
}

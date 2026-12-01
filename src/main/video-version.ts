import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import type {Stats} from 'node:fs';
import type {PublishDraft} from '../shared/types';

const versions=new Map<string,{signature:string;value:Promise<NonNullable<PublishDraft['videoVersion']>>}>();
const identity=(s:Stats)=>[s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join('/');
export async function readVideoVersion(file:string){
  const before=await stat(file);
  if(!before.isFile()||!before.size)throw Error('视频文件不存在或为空');
  const signature=identity(before),prior=versions.get(file);
  if(prior?.signature===signature)return prior.value;
  const value=(async()=>{
    const hash=createHash('sha256');
    for await(const chunk of createReadStream(file))hash.update(chunk);
    if(identity(await stat(file))!==signature)throw Error('视频正在改写，请在导出结束后重试');
    return {sha256:hash.digest('hex'),modifiedAt:before.mtimeMs};
  })();
  if(versions.size>=64)versions.delete(versions.keys().next().value!);
  versions.set(file,{signature,value});
  try{return await value}catch(error){if(versions.get(file)?.value===value)versions.delete(file);throw error}
}

/** A paused publisher keeps its original editor and upload; no second upload on resume. */
export interface ReviewResult {status:string;message:string}
export const REVIEW_SHUTDOWN_MESSAGE='软件退出，未提交的高级编辑会话已结束，请重新准备并检查设置';
export interface ReviewHandle {
  show():Promise<void>;
  confirm():Promise<void>;
  release():Promise<void>;
  close():void;
}
type Entry = {account:string;state:'preparing'|'editing'|'approved'|'submitting';handle?:ReviewHandle;
  gate:()=>void;abort:(error:Error)=>void;done:Promise<ReviewResult>;ready:(r:ReviewResult)=>void};
export class ReviewSessions {
  private entries=new Map<string,Entry>();
  has(id:string){return this.entries.has(id)}
  accountTask(account:string){return [...this.entries].find(([,e])=>e.account===account)?.[0]}
  async start(id:string,account:string,run:(park:(h:ReviewHandle)=>Promise<void>)=>Promise<ReviewResult>):Promise<ReviewResult>{
    if(this.accountTask(account))throw Error('此账号已有高级编辑任务，请先完成或取消原任务');
    let gate!:()=>void,abort!:(e:Error)=>void,ready!:(r:ReviewResult)=>void;
    const wait=new Promise<void>((resolve,reject)=>{gate=resolve;abort=reject});
    // Cancellation during preparation must not create an unhandled rejection.
    void wait.catch(()=>{});
    const parked=new Promise<ReviewResult>(resolve=>{ready=resolve});
    const e:Entry={account,state:'preparing',gate,abort,ready,done:Promise.resolve({status:'failed',message:'未开始'})};
    this.entries.set(id,e);
    e.done=Promise.resolve().then(()=>run(async handle=>{
      if(this.entries.get(id)!==e){handle.close();throw Error('高级编辑已取消')}
      e.handle=handle;e.state='editing';
      ready({status:'awaiting_review',message:'上传完成。请打开高级编辑，检查封面、章节等设置，完成后点击“确认设置”，再统一发布。'});
      await wait;
      await handle.release();
    })).finally(()=>{if(this.entries.get(id)===e)this.entries.delete(id)});
    return Promise.race([parked,e.done]);
  }
  async show(id:string){const e=this.entries.get(id);if(!e?.handle||e.state==='submitting')throw Error('编辑会话不可用，请重新准备');
    // Reopening after approval invalidates approval, since settings may change.
    e.state='editing';await e.handle.show();
  }
  async approve(id:string){const e=this.entries.get(id);if(!e?.handle||!['editing','approved'].includes(e.state))throw Error('编辑会话不可用');await e.handle.confirm();e.state='approved'}
  async resume(id:string):Promise<ReviewResult>{const e=this.entries.get(id);if(!e)throw Error('软件已重启或编辑窗口已失效，请重新准备高级编辑');
    if(e.state==='submitting')return e.done;
    if(e.state!=='approved')throw Error('请先打开高级编辑并确认设置');
    await e.handle!.confirm();e.state='submitting';e.gate();return e.done;
  }
  async cancel(id:string){const e=this.entries.get(id);if(!e)return;if(e.state==='submitting')throw Error('正在提交，不能取消或重复发布');this.entries.delete(id);e.abort(Error('已取消高级编辑，未提交视频'));e.handle?.close();await e.done.catch(()=>{})}
  async shutdown(){
    const waiting:Promise<unknown>[]=[];
    for(const [id,e] of this.entries){
      if(e.state==='submitting')continue;
      this.entries.delete(id);e.abort(Error(REVIEW_SHUTDOWN_MESSAGE));e.handle?.close();
      if(e.handle)waiting.push(e.done.catch(()=>{}));else void e.done.catch(()=>{});
    }
    await Promise.all(waiting);
  }
}

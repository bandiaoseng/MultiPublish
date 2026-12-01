import type {AccountPublishFlow} from '../shared/publish-flow';

export interface FlowOutcome {accountId:string;started:boolean;message:string}
/** A per-account reservation covers asynchronous preflight; uploads themselves run independently. */
export class PublishFlowDispatcher {
  private reserved=new Set<string>();
  async dispatch(ids:string[],plan:(id:string)=>AccountPublishFlow,execute:(flow:AccountPublishFlow)=>Promise<void>):Promise<FlowOutcome[]> {
    return Promise.all([...new Set(ids)].map(async accountId=>{
      if(this.reserved.has(accountId))return {accountId,started:false,message:'此账号正在准备，请勿重复点击'};
      this.reserved.add(accountId);
      try {
        const flow=plan(accountId);
        if(!flow.action)return {accountId,started:false,message:[flow.label,...flow.issues].join('；')};
        await execute(flow);
        return {accountId,started:true,message:flow.action==='resume'?'已开始提交':'已开始上传 / 准备'};
      }catch(e){return {accountId,started:false,message:e instanceof Error?e.message:String(e)}}
      finally{this.reserved.delete(accountId)}
    }));
  }
}

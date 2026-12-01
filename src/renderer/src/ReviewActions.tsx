import {Button,Space,message} from 'antd';
import {useState} from 'react';
import type {AppData,PublishTask} from '../../shared/types';
export function ReviewActions({task,onData}:{task:PublishTask;onData:(data:AppData)=>void}){
  const [busy,setBusy]=useState(false);
  const action=async(fn:()=>Promise<AppData>)=>{if(busy)return;setBusy(true);try{onData(await fn())}catch(e){message.error(String(e));onData(await window.multiPublish.getData())}finally{setBusy(false)}};
  return <Space wrap>
    <Button data-action="review-open" disabled={busy} onClick={()=>action(()=>window.multiPublish.openReview(task.id))}>打开高级编辑</Button>
    <Button data-action="review-approve" type={task.status==='review_ready'?'default':'primary'} disabled={busy||task.status==='review_ready'} onClick={()=>action(()=>window.multiPublish.approveReview(task.id))}>{task.status==='review_ready'?'设置已确认，尚未提交':'确认设置（不提交）'}</Button>
    <Button data-action="review-cancel" danger disabled={busy} onClick={()=>action(()=>window.multiPublish.cancelReview(task.id))}>取消此编辑任务</Button>
  </Space>;
}

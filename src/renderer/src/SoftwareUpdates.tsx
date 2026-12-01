import {Button,Card,Popconfirm,Progress,Space,Typography} from 'antd';
import {useState} from 'react';
import type {SoftwareUpdate,UpdateAction} from '../../shared/software-update';

export function SoftwareUpdates({state}:{state:SoftwareUpdate}){
  const [error,setError]=useState('');
  const act=async(action:UpdateAction)=>{
    setError('');try{await window.multiPublish.updateAction(action)}catch(e){setError(String(e))}
  };
  const label={idle:'可检查更新',checking:'正在检查 GitHub Releases…',current:'当前已是最新版',available:'发现新版本',downloading:'正在下载更新',ready:'更新已下载',installing:'正在安装',error:'检查或下载未完成'}[state.phase];
  return <Card title="软件更新" style={{maxWidth:760,margin:'24px auto'}}>
    <Space direction="vertical" size="middle" style={{width:'100%'}}>
      <Typography.Text>当前版本 {state.current}</Typography.Text>
      <Typography.Title level={4} style={{margin:0}}>{label} {['available','downloading','ready'].includes(state.phase)?state.version:''}</Typography.Title>
      {state.notes&&<div style={{whiteSpace:'pre-wrap'}}>{state.notes}</div>}
      {state.phase==='downloading'&&<Progress percent={state.percent||0}/>}
      {(error||state.message)&&<Typography.Text>{error||state.message}</Typography.Text>}
      <Space>
        {state.phase==='available'&&<Button type="primary" onClick={()=>void act('download')}>下载新版</Button>}
        {state.phase==='ready'&&<Popconfirm title={'安装 '+state.version+' 并重启助手？'} description="账号登录和发布记录会保留在本机。" okText="确认安装" cancelText="稍后" onConfirm={()=>void act('install')}><Button type="primary">安装并重启</Button></Popconfirm>}
        <Button disabled={['checking','downloading','ready','installing'].includes(state.phase)} onClick={()=>void act('check')}>检查更新</Button>
      </Space>
      <Typography.Text type="secondary">更新来自 bandiaoseng/MultiPublish 的 GitHub Releases。助手启动后和运行期间会自动检查，你可以继续使用当前版本。</Typography.Text>
    </Space>
  </Card>;
}

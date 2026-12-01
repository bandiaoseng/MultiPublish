import { Button, Checkbox, Collapse, Input, Select, Space, Tag, Typography, message } from 'antd';
import type { Account, ContentType, Platform, PlatformOptions, PlatformPublishOptions } from '../../shared/types';
import { platformMap } from '../../shared/platforms';
import {advancedFeatures} from '../../shared/advanced-features';
import type {AppData,PublishTask} from '../../shared/types';
import {ReviewActions} from './ReviewActions';
import {baijiahaoDeclarations, selectedBaijiahaoDeclaration} from '../../shared/baijiahao-declaration';
import type {AccountPublishFlow} from '../../shared/publish-flow';

type Props = {
  accounts: Account[];
  value?: string[];
  onChange?: (ids: string[]) => void;
  options: PlatformOptions;
  onOptionsChange: (options: PlatformOptions) => void;
  type: ContentType;
  reviewTasks?:PublishTask[];
  onData?:(data:AppData)=>void;
  onPrepare?:(account:Account)=>Promise<void>;
  preparing?:boolean;
  flows?:AccountPublishFlow[];
  errors?:Record<string,string>;
  onContinue?:(ids:string[])=>void;
  common: {title: string; description: string; topics: string[]; coverPath?: string};
};

export function PlatformPublishSettings({accounts,value=[],onChange,options,onOptionsChange,type,common,reviewTasks=[],onData,onPrepare,preparing,flows=[],errors={},onContinue}: Props) {
  const platforms = [...new Set(accounts.map(account => account.platform))];
  const change = (platform: Platform, field: keyof PlatformPublishOptions, next: unknown) => {
    const updated = {...options[platform], [field]: next};
    if (next === undefined) delete updated[field];
    const all = {...options};
    if (Object.keys(updated).length) all[platform] = updated; else delete all[platform];
    onOptionsChange(all);
  };
  const textField = (platform: Platform, field: 'title'|'description', label: string) => {
    const current = options[platform]?.[field];
    const maxTitle = platform === 'xiaohongshu' ? 20 : platform === 'douyin' || platform === 'baijiahao' ? 30 : 80;
    return <div className="platform-option-field">
      <Checkbox data-field={field+'-override'} checked={current !== undefined} onChange={e=>change(platform,field,e.target.checked ? common[field] : undefined)}>单独设置{label}</Checkbox>
      {current !== undefined ? field === 'title' ? <Input data-field="platform-title" value={current} maxLength={maxTitle} showCount placeholder="填写这个平台的标题" onChange={e=>change(platform,field,e.target.value)} /> :
        <Input.TextArea data-field="platform-description" value={current} rows={3} placeholder="填写这个平台的简介，也可以留空" onChange={e=>change(platform,field,e.target.value)} /> :
        <Typography.Text className="platform-inherit" type="secondary">沿用统一{label}</Typography.Text>}
    </div>;
  };
  return <div className="platform-settings-list">
    {platforms.map(platform=>{
      const group = accounts.filter(account=>account.platform===platform);
      const selected = group.filter(account=>value.includes(account.id));
      const active = selected.length > 0, setting = options[platform] || {};
      const custom = ['title','description','topics','coverPath'].filter(field=>setting[field as keyof PlatformPublishOptions] !== undefined).length;
      return <section className={'platform-setting-card'+(active?' selected':'')} key={platform} data-platform={platform}>
        <div className="platform-setting-heading">
          <i style={{background:platformMap[platform].color}}>{platformMap[platform].name.slice(0,1)}</i>
          <strong>{platformMap[platform].name}</strong>
          <Space wrap>{group.map(account=><Checkbox key={account.id} data-account={account.id} checked={value.includes(account.id)} onChange={e=>onChange?.(e.target.checked?[...value,account.id]:value.filter(id=>id!==account.id))}>{account.name}</Checkbox>)}</Space>
          {active && <Tag color="blue">已选择</Tag>}
        </div>
        {active && <div className="platform-setting-body">
          {selected.map(account=>{
            const flow=flows.find(f=>f.accountId===account.id);if(!flow)return null;
            return <div className={'platform-flow-state flow-'+flow.state} key={account.id} data-flow-account={account.id} data-flow-state={flow.state}>
              <Space wrap><strong>{account.name}</strong><Tag color={flow.state==='submitted'?'success':flow.state==='ready'||flow.state==='review_ready'?'green':flow.state==='processing'?'processing':'warning'}>{flow.label}</Tag><Typography.Text strong>{flow.submitted}</Typography.Text></Space>
              {!!flow.issues.length&&<ul>{flow.issues.map((issue,i)=><li key={i}>{issue}</li>)}</ul>}
              {errors[account.id]&&<Typography.Paragraph type="danger" role="alert">本账号处理提示：{errors[account.id]}</Typography.Paragraph>}
              {flow.action&&<Button data-action="continue-account" type="primary" disabled={preparing} onClick={()=>onContinue?.([account.id])}>{flow.action==='reprepare'?'重新准备高级编辑':flow.state==='needs_edit'?'上传并编辑此平台':'发布此平台'}</Button>}
            </div>;
          })}
          {type==='video'&&advancedFeatures[platform]&&<div className="platform-advanced-options">
            <Typography.Text strong>这个平台的更多发布设置</Typography.Text>
            <Typography.Paragraph type="secondary" className="platform-setting-note">勾选需要进入平台编辑的项目；生成、选择和调整结果在高级编辑页完成。</Typography.Paragraph>
            <div className="platform-feature-grid">{advancedFeatures[platform]!.map(feature=><div className="platform-feature" key={feature.key}>
              <Checkbox data-feature={feature.key} checked={setting.advancedFeatures?.includes(feature.key)||false} onChange={e=>change(platform,'advancedFeatures',e.target.checked?[...(setting.advancedFeatures||[]),feature.key]:(setting.advancedFeatures||[]).filter(k=>k!==feature.key))}>{feature.name}</Checkbox>
              <Typography.Text type="secondary">{feature.description}</Typography.Text>
            </div>)}</div>
            {!!setting.advancedFeatures?.length&&!flows.length&&<>
              <Typography.Paragraph type="secondary" className="platform-setting-note">先上传，再打开平台高级编辑，预览并保存结果。确认设置后可统一发布；具体选项以当前账号权限为准。</Typography.Paragraph>
              <Space wrap>{selected.map(account=><Button data-action="prepare-review" key={account.id} loading={preparing} disabled={preparing||reviewTasks.some(t=>t.accountId===account.id)} onClick={()=>onPrepare?.(account)}>上传并编辑 · {account.name}</Button>)}</Space>
            </>}
            {reviewTasks.filter(t=>selected.some(a=>a.id===t.accountId)&&(!flows.length||flows.some(f=>f.task?.id===t.id&&['editing','review_ready'].includes(f.state)))).map(task=><div className="platform-review-task" key={task.id}>
              <Space wrap><Tag color={task.status==='review_ready'?'green':'blue'}>{task.status==='review_ready'?'设置已确认':task.status==='awaiting_review'?'待确认设置':'正在准备'}</Tag><strong>{task.title}</strong></Space>
              <Typography.Paragraph>{task.message}</Typography.Paragraph>
              {onData&&['awaiting_review','review_ready'].includes(task.status)&&<ReviewActions task={task} onData={onData}/>}
            </div>)}
            <Typography.Paragraph type="secondary" className="platform-setting-note">高级编辑使用平台原生页面。确认前不会提交；退出软件会结束未提交的编辑会话。</Typography.Paragraph>
          </div>}
          {type==='video' && (platform==='weixin'||platform==='xiaohongshu') && <Checkbox data-field="original" checked={setting.declareOriginal===true} onChange={e=>change(platform,'declareOriginal',e.target.checked)}>声明原创（仅用于{platformMap[platform].name}）</Checkbox>}
          {type==='video' && platform==='baijiahao' && <>
            <div className="platform-option-field">
              <Typography.Text strong>创作声明（必选）</Typography.Text>
              <Select data-field="baijiahao-declaration" value={selectedBaijiahaoDeclaration({platformOptions:{baijiahao:setting}})} options={[...baijiahaoDeclarations]} placeholder="请选择符合视频实际内容的声明" onChange={value=>change(platform,'baijiahaoDeclaration',value)} style={{width:'100%'}} />
              <Typography.Text type="secondary">按实际内容选择；未选择时会在上传前提醒。</Typography.Text>
            </div>
            <Typography.Paragraph className="platform-setting-note" type="secondary">标题需为 9～30 字；封面会自动适配横、竖版。可在下方为百家号单独选择封面。</Typography.Paragraph>
          </>}
          {type==='video' && platform==='douyin' && <Typography.Paragraph className="platform-setting-note" type="secondary">抖音当前网页发布页没有手动原创开关，原创标识以平台判定为准。</Typography.Paragraph>}
          <Collapse size="small" ghost items={[{key:'content',label:custom?`已单独设置 ${custom} 项内容`:'单独设置标题、简介、话题和封面',children:<>
            {textField(platform,'title','标题')}
            {textField(platform,'description','简介')}
            <div className="platform-option-field">
              <Checkbox data-field="topics-override" checked={setting.topics!==undefined} onChange={e=>change(platform,'topics',e.target.checked?[...common.topics]:undefined)}>单独设置话题</Checkbox>
              {setting.topics!==undefined ? <Select data-field="platform-topics" mode="tags" value={setting.topics} tokenSeparators={['，',',']} placeholder="输入话题后按回车；清空则不添加话题" onChange={tags=>change(platform,'topics',tags)} style={{width:'100%'}} /> : <Typography.Text className="platform-inherit" type="secondary">沿用统一话题</Typography.Text>}
            </div>
            {type==='video' && <div className="platform-option-field">
              <Space wrap>
                <Button data-action="pick-platform-cover" onClick={async()=>{try{const files=await window.multiPublish.pickFiles('cover');if(files[0])change(platform,'coverPath',files[0]);}catch(error){message.error(String(error))}}}>选择{platformMap[platform].name}封面</Button>
                {setting.coverPath ? <><Tag>{setting.coverPath.split(/[\\/]/).pop()}</Tag><Button type="link" data-action="reset-platform-cover" onClick={()=>change(platform,'coverPath',undefined)}>恢复统一封面</Button></> : <Typography.Text type="secondary">沿用统一封面</Typography.Text>}
              </Space>
            </div>}
          </>}]} />
        </div>}
      </section>;
    })}
  </div>;
}

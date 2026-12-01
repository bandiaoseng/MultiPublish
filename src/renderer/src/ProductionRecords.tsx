import {useMemo, useRef, useState} from 'react';
import {Button, Empty, Input, Modal, Popconfirm, Radio, Select, Space, Table, Tag, message} from 'antd';
import type {TableColumnsType} from 'antd';
import {PlusOutlined, TeamOutlined} from '@ant-design/icons';
import {blankProduction, matchProduction, productionIndex, productionLimits} from '../../shared/team-production';
import type {PostIdentity, Production, ProductionFields} from '../../shared/team-production';
import {metricNames, metricSample, showCount, teamPlatformNames} from '../../shared/team-stats';
import type {Metric, TeamPost, TeamView} from '../../shared/team-stats';
import {publicationSortTime} from '../../shared/team-window';

type Group = {record:Production; posts:TeamPost[]};
type Editor = {id?:string; post?:PostIdentity; fields:ProductionFields};
const displayFields: [keyof ProductionFields,string][] = [
  ['reference','原视频链接'],['format','视频形式'],['tool','制作平台'],['model','使用模型'],
  ['layout','版面'],['madeOn','制作日期'],['duration','时长'],['publisher','登记发布人'],['recordedPublishTime','登记发布时间'],['method','制作方法'],
  ['notes','备注'],['revisions','修改建议'],['publishTitles','其他发布标题'],
];
const textAreas = new Set(['method','notes','revisions','publishTitles']);
function localDate() {
  const date = new Date();
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}
const formatTime = (at:number) => new Date(at).toLocaleString('zh-CN',{
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,
});
const identity = ({sourceId,key}:TeamPost):PostIdentity => ({sourceId,key});
const excerpt = (error:unknown) => String(error).replace(/^Error: (?:Error invoking remote method '[^']+': )?(?:Error: )?/,'');

export function ProductionRecords({view,manageSources}:{view:TeamView;manageSources:()=>void}) {
  const [query,setQuery]=useState('');
  const [period,setPeriod]=useState<'latest'|'first'>('latest');
  const [expanded,setExpanded]=useState<React.Key[]>();
  const [editor,setEditor]=useState<Editor>();
  const [assigning,setAssigning]=useState<TeamPost>();
  const [destination,setDestination]=useState<string>();
  const [saving,setSaving]=useState(false);
  const inFlight=useRef(false);
  const sources=useMemo(()=>new Map(view.sources.map(s=>[s.id,s])),[view.sources]);
  const publicSources=view.sources.filter(s=>s.scope==='public');
  const {groups,unmatched}=useMemo(()=>{
    const groups=view.productions.map(record=>({record,posts:[] as TeamPost[]}));
    const byId=new Map(groups.map(g=>[g.record.id,g]));
    const index=productionIndex(view.productions);
    const unmatched:TeamPost[]=[];
    for(const post of view.posts){
      const id=matchProduction(post,index);
      const group=id?byId.get(id):undefined;
      if(group)group.posts.push(post);
      else unmatched.push(post);
    }
    const byTime=(a:TeamPost,b:TeamPost)=>publicationSortTime(b)-publicationSortTime(a);
    groups.forEach(g=>g.posts.sort(byTime));
    groups.sort((a,b)=>b.record.madeOn.localeCompare(a.record.madeOn)||b.record.createdAt-a.record.createdAt);
    unmatched.sort(byTime);
    return {groups,unmatched};
  },[view.posts,view.productions]);
  const needle=query.trim().toLowerCase();
  const matches=(s:string)=>s.toLowerCase().includes(needle);
  const matchesPost=(p:TeamPost)=>matches(p.title)||matches(sources.get(p.sourceId)?.name??'');
  const shown=groups.filter(g=>matches(g.record.title)||g.posts.some(matchesPost));
  const pending=unmatched.filter(matchesPost);
  const openKeys=expanded??(shown.length?[shown[0].record.id]:[]);

  async function action(run:()=>Promise<void>) {
    if(inFlight.current)return;
    inFlight.current=true;setSaving(true);
    try {await run()} catch(error){message.error(excerpt(error))}
    finally{inFlight.current=false;setSaving(false)}
  }
  function newRecord(post?:TeamPost){
    setEditor({post:post&&identity(post),fields:{...blankProduction,madeOn:localDate(),title:post?(post.title.split('#')[0].trim()||post.title):''}});
  }
  function editRecord(record:Production){
    setEditor({id:record.id,fields:{...blankProduction,...record}});
  }
  function setField(key:keyof ProductionFields,value:string){
    setEditor(prev=>prev&&({...prev,fields:{...prev.fields,[key]:value}}));
  }
  function assign(post:TeamPost){
    setAssigning(post);setDestination(undefined);
  }
  function showRecord(id:string) {
    setQuery('');
    setExpanded([...new Set([...openKeys,id])]);
  }
  function postTitle(post:TeamPost){
    const ref=sources.get(post.sourceId)?.refs?.find(r=>r.key===post.key);
    return ref
      ? <button type="button" className="production-link" onClick={()=>void window.multiPublish.openTeamWork(identity(post)).catch(e=>message.error(excerpt(e)))}>{post.title}</button>
      : post.title;
  }
  function postTable(rows:TeamPost[],attached:boolean) {
    const metrics:Metric[]=['likes','favorites','comments','shares'];
    if(rows.some(p=>metricSample(p,period)?.counts.plays!=null))metrics.push('plays');
    const columns:TableColumnsType<TeamPost>=[
      {title:'发布人 / 平台',key:'source',width:140,render:(_,p)=>{
        const s=sources.get(p.sourceId);return s?<>{s.name}<small>{teamPlatformNames[s.platform]}</small></>:'—';
      }},
      {title:'发布作品',key:'title',render:(_,p)=>postTitle(p)},
      {title:'发布时间',key:'published',width:145,render:(_,p)=>p.publicationTime?.label??(p.published?(p.preciseTime?formatTime(p.published):new Date(p.published).toLocaleDateString('zh-CN')):'—')},
      {title:period==='first'?'首次采集时间':'最近取得数据',key:'capture',width:150,render:(_,p)=>{
        const sample=metricSample(p,period);
        if(!sample)return <Tag>{period==='first'&&metricSample(p,'latest')?'尚无首次记录':'待取得公开数字'}</Tag>;
        return <>{formatTime(sample.at)}{period==='first'&&p.firstSample?.afterUpgrade&&<small>升级后首次记录</small>}</>;
      }},
      ...metrics.map(k=>({title:k==='shares'?'转发':metricNames[k],key:k,width:65,align:'right' as const,
        render:(_:unknown,p:TeamPost)=>{
          const sample=metricSample(p,period);
          const value=showCount(sample?.counts[k],sample?.approximate.includes(k));
          const lastSeen=period==='latest'?p.metricAt?.[k]:undefined;
          return lastSeen&&lastSeen!==p.observed?<span title={'上次可见 '+formatTime(lastSeen)}>{value}（旧）</span>:value;
        }})),
      {title:'关联',key:'assign',width:attached?72:108,render:(_,p)=><Space size={4} wrap>
        {view.productions.length>0&&<Button type="link" size="small" onClick={()=>assign(p)}>{attached?'调整':'关联'}</Button>}
        {!attached&&<Button type="link" size="small" onClick={()=>newRecord(p)}>建档</Button>}
      </Space>},
    ];
    return <Table className="production-posts" rowKey={p=>JSON.stringify([p.sourceId,p.key])} size="small"
      columns={columns} dataSource={rows} scroll={{x:940}} pagination={{pageSize:10,hideOnSinglePage:true,showSizeChanger:false}}/>;
  }
  const recordDetails=({record,posts}:Group)=><div className="production-detail">
    <details><summary>查看制作信息</summary><dl>{displayFields.map(([key,label])=>
      <div key={key}><dt>{label}</dt><dd>{record[key]||'—'}</dd></div>)}</dl></details>
    <div className="production-detail-heading">同事发布结果</div>
    {posts.length?postTable(posts,true):<p className="team-hint">等待发现同事发布的作品</p>}
  </div>;
  return <div className="production-records">
    <div className="production-accounts"><TeamOutlined/><div><strong>同事账号主页</strong><small>
      {publicSources.length?publicSources.map(s=>s.name+' · '+teamPlatformNames[s.platform]).join('，'):'每个同事的账号主页只需登记一次'}
    </small>{publicSources.some(s=>s.listLimited)&&<small>部分主页仅展示部分作品，可在「管理同事主页」查看。</small>}
    </div><Button onClick={manageSources}>{publicSources.length?'管理同事主页':'登记同事主页'}</Button></div>
    <div className="production-toolbar"><Input.Search value={query} allowClear placeholder="查找成片、发布作品或同事" onChange={e=>setQuery(e.target.value)}/>
      <Radio.Group value={period} onChange={e=>setPeriod(e.target.value)} optionType="button"
        options={[{value:'latest',label:'最新数据'},{value:'first',label:'首次采集'}]}/>
      <Button type="primary" icon={<PlusOutlined/>} onClick={()=>newRecord()}>新建制作记录</Button></div>
    {shown.length?<Table<Group> rowKey={g=>g.record.id} dataSource={shown} pagination={{pageSize:20,hideOnSinglePage:true}}
      expandable={{expandedRowRender:recordDetails,expandedRowKeys:openKeys,onExpandedRowsChange:keys=>setExpanded([...keys]),expandRowByClick:true}}
      columns={[
        {title:'制作记录',key:'title',render:(_,g)=><strong>{g.record.title}</strong>},
        {title:'制作日期',key:'date',width:120,render:(_,g)=>g.record.madeOn||'—'},
      {title:'近 5 天发布结果',key:'posts',width:135,render:(_,g)=>g.posts.length?g.posts.length+' 条作品':'暂无已关联作品'},
        {title:period==='first'?'已存首次记录':'已取得数据',key:'count',width:120,render:(_,g)=>g.posts.length?g.posts.filter(p=>metricSample(p,period)).length+' / '+g.posts.length:'—'},
        {title:'操作',key:'actions',width:115,render:(_,g)=><span onClick={e=>e.stopPropagation()}><Button type="link" size="small" onClick={()=>editRecord(g.record)}>编辑</Button>
          <Popconfirm title="删除这条制作记录？" description="同事的作品和已采集的数据会保留。" okText="删除" cancelText="取消"
            onConfirm={()=>action(async()=>{await window.multiPublish.removeProduction(g.record.id);message.success('制作记录已删除')})}>
            <Button type="text" size="small">删除</Button></Popconfirm></span>},
      ]}/>:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={needle?'没有相符的制作记录':'还没有制作记录，可新建或从下方已发现的作品建档'}/>}
    {unmatched.length>0&&<details className="production-unmatched" open={groups.length===0||undefined}>
      <summary>待关联作品（{pending.length}）</summary>
      <p className="team-hint">发布标题与制作记录唯一匹配时自动归入。同名或改名的作品可在这里关联。</p>
      {pending.length?postTable(pending,false):<p>没有相符的作品</p>}
    </details>}
    <Modal title={editor?.id?'编辑制作记录':'新建制作记录'} open={!!editor} destroyOnHidden width={720} okText="保存制作记录" cancelText="取消"
      confirmLoading={saving} okButtonProps={{disabled:!editor?.fields.title.trim()}} onCancel={()=>{if(!saving)setEditor(undefined)}}
      onOk={()=>action(async()=>{if(editor){const id=await window.multiPublish.saveProduction(editor);setEditor(undefined);showRecord(id);message.success('制作记录已保存')}})}>
      {editor&&<div className="production-form"><label className="wide">成片标题<Input autoFocus value={editor.fields.title} maxLength={productionLimits.title}
        placeholder="填写同事发布时使用的标题" onChange={e=>setField('title',e.target.value)}/></label>
        {displayFields.map(([key,label])=><label className={key==='reference'||textAreas.has(key)?'wide':''} key={key}>{label}
          {textAreas.has(key)?<Input.TextArea value={editor.fields[key]} maxLength={productionLimits[key]} autoSize={{minRows:1,maxRows:4}}
            placeholder={key==='publishTitles'?'同事使用其他标题时，可每行填一个':'选填'} onChange={e=>setField(key,e.target.value)}/>
          :<Input type={key==='madeOn'?'date':'text'} value={editor.fields[key]} maxLength={productionLimits[key]}
            placeholder={key==='reference'?'粘贴参考视频链接（选填）':key==='duration'?'例如 02:48':'选填'} onChange={e=>setField(key,e.target.value)}/>}
        </label>)}</div>}
    </Modal>
    <Modal title="关联到制作记录" open={!!assigning} okText="确认关联" cancelText="取消" confirmLoading={saving}
      okButtonProps={{disabled:!destination}} onCancel={()=>{if(!saving)setAssigning(undefined)}}
      onOk={()=>action(async()=>{if(assigning&&destination){await window.multiPublish.assignProduction(identity(assigning),destination);showRecord(destination);setAssigning(undefined);message.success('已关联制作记录')}})}>
      <p>{assigning?.title}</p><Select showSearch={{optionFilterProp:'label'}} style={{width:'100%'}} placeholder="选择对应的成片" value={destination}
        onChange={setDestination} options={groups.map(({record})=>({value:record.id,label:[record.title,record.madeOn,record.layout,record.duration].filter(Boolean).join(' · ')}))}/>
    </Modal>
  </div>;
}

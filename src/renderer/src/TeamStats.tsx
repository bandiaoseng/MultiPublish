import {useEffect,useMemo,useRef,useState} from 'react';
import {Alert,Button,Empty,Input,Modal,Radio,Select,Space,Table,Tag,message} from 'antd';
import type {InputRef} from 'antd';
import {EditOutlined,FolderOpenOutlined,LinkOutlined,ReloadOutlined} from '@ant-design/icons';
import {publicInterval} from '../../shared/public-team';
import {materialTitleKey,metricNames,metricSample,showCount,teamPlatformNames} from '../../shared/team-stats';
import type {Metric,SamplePeriod,TeamInvite,TeamPlatform,TeamPost,TeamSource,TeamView} from '../../shared/team-stats';
import './team-stats.css';
import {ProductionRecords} from './ProductionRecords';
import {publicationSortTime} from '../../shared/team-window';

const fmt=(t?:number|null)=>t?new Date(t).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
const statuses={waiting:'待手机确认',ready:'已更新',partial:'部分数据',login:'待授权',error:'同步异常'};
const platforms=Object.entries(teamPlatformNames).map(([value,label])=>({value,label}));
const metrics:Metric[]=['likes','comments','favorites','shares','plays'];
const cleanError=(e:unknown)=>String(e).replace(/^Error: (?:Error invoking remote method '[^']+': )?(?:Error: )?/,'');
type Invitation={id:string;name:string;invite:TeamInvite};

export function TeamStats(){
  const [view,setView]=useState<TeamView>(),[error,setError]=useState(''),[tab,setTab]=useState<'records'|'works'|'sources'>('records');
  const [name,setName]=useState(''),[adding,setAdding]=useState(false),[busy,setBusy]=useState(false);
  const [publicLink,setPublicLink]=useState(''),[publicName,setPublicName]=useState(''),[registering,setRegistering]=useState(false);
  const [invite,setInvite]=useState<Invitation>(),[removing,setRemoving]=useState<TeamSource>();
  const [editName,setEditName]=useState<{id:string;draft:string}>();
  const [savingName,setSavingName]=useState(false);
  const nameInput=useRef<InputRef>(null);
  const [pairing,setPairing]=useState(false),[address,setAddress]=useState(''),[key,setKey]=useState('');
  const [source,setSource]=useState<string>(),[platform,setPlatform]=useState<TeamPlatform>();
  const [query,setQuery]=useState(''),[period,setPeriod]=useState<SamplePeriod>('latest');
  useEffect(()=>{
    let seq=0,alive=true;
    async function update(){
      const id=++seq;
      try{const v=await window.multiPublish.getTeamStats();if(alive&&id===seq){setView(v);setError('')}}
      catch(e){if(alive&&id===seq)setError(cleanError(e))}
    }
    const off=window.multiPublish.onTeamStatsChanged(update);void update();
    const timer=window.setInterval(update,60000);
    return ()=>{alive=false;off();window.clearInterval(timer)};
  },[]);
  const sources=useMemo(()=>new Map((view?.sources||[]).map(s=>[s.id,s])),[view]);
  const posts=useMemo(()=>{
    const search=query.trim().toLowerCase();
    const matches=(view?.posts||[]).filter(post=>{
      const owner=sources.get(post.sourceId);
      if(!owner||(source&&post.sourceId!==source)||(platform&&owner.platform!==platform))return false;
      return !search||[post.title,post.materialTitle,owner.name,owner.publicNickname].some(value=>value?.toLowerCase().includes(search));
    }).sort((a,b)=>publicationSortTime(b)-publicationSortTime(a));

    // Keep releases of the same film adjacent. Each publication remains an independent table row.
    const byFilm=new Map<string,TeamPost[]>();
    for(const post of matches){
      const titleKey=materialTitleKey(post.title.split('#')[0]);
      const film=post.materialId||(
        sources.get(post.sourceId)?.scope==='public'&&titleKey.length>=4
          ?'public-title:'+titleKey:JSON.stringify([post.sourceId,post.key])
      );
      const related=byFilm.get(film);
      if(related)related.push(post);
      else byFilm.set(film,[post]);
    }
    return Array.from(byFilm.values()).flat();
  },[view,sources,platform,source,query]);
  const page=tab;
  const call=(op:Promise<unknown>)=>op.catch(e=>message.error(cleanError(e)));
  async function saveName(){
    if(!editName||!editName.draft.trim()||savingName)return;
    setSavingName(true);
    try{
      await window.multiPublish.renameTeamSource(editName.id,editName.draft);
      setEditName(undefined);
    }catch(e){message.error(cleanError(e))}
    finally{setSavingName(false)}
  }
  async function authorize(id:string,label:string){
    const result=await window.multiPublish.authorizeTeamSource(id);
    setInvite({id,name:label,invite:result});
  }
  async function add(){
    if(busy||!name.trim())return;
    setBusy(true);
    try{
      const id=await window.multiPublish.addTeamSource({name:name.trim(),platform:'kuaishou',scope:'materials'});
      setAdding(false);setTab('sources');await authorize(id,name.trim());
    }catch(e){message.error(cleanError(e))}finally{setBusy(false)}
  }
  async function register(){
    if(registering||!publicLink.trim())return;
    setRegistering(true);
    try{
      await window.multiPublish.addTeamSource({scope:'public',name:publicName.trim(),link:publicLink.trim()});
      setPublicLink('');setPublicName('');message.success('账号已登记，可在下方查看检查结果');
    }catch(e){message.error(cleanError(e))}finally{setRegistering(false)}
  }
  function openPair(){setAddress(view?.service.address||'');setKey('');setPairing(true)}
  async function pair(){
    if(busy)return;
    setBusy(true);
    try{await window.multiPublish.configureTeamService(address.trim(),key.trim());setPairing(false);setKey('');message.success('团队服务已配对')}
    catch(e){message.error(cleanError(e))}finally{setBusy(false)}
  }
  const linked=!!view?.service.usable;
  const inviteStatus=invite&&sources.get(invite.id);
  return <section className="team-stats">
    <div className="team-top"><div><h2>团队作品数据</h2><p>只统计最近 5 天发布的作品。发现作品时立即记录公开数据，之后自动更新。</p></div></div>
    <div className="team-tabs"><button className={page==='records'?'active':''} onClick={()=>setTab('records')}>制作记录</button><button className={page==='works'?'active':''} onClick={()=>setTab('works')}>作品表现</button><button className={page==='sources'?'active':''} onClick={()=>setTab('sources')}>平台与账号</button></div>
    {error&&<Alert type="error" showIcon title={error}/>}
    {page==='records'?(view&&<ProductionRecords view={view} manageSources={()=>setTab('sources')}/>):page==='sources'?<>
      <form className="team-register" onSubmit={e=>{e.preventDefault();void register()}}>
        <h3>登记同事的公开主页</h3>
        <div className="team-register-fields"><label>账号主页链接<Input value={publicLink} onChange={e=>setPublicLink(e.target.value)} maxLength={4096} placeholder="粘贴抖音、快手或视频号的官方主页链接或分享文字" /></label>
        <label>同事称呼（选填）<Input value={publicName} onChange={e=>setPublicName(e.target.value)} maxLength={60} placeholder="默认使用公开昵称"/></label>
        <Button type="primary" htmlType="submit" loading={registering} disabled={!publicLink.trim()}>登记并检查</Button></div>
        <p>主页能列出作品时，助手每 {publicInterval/60000} 分钟检查新视频。作品分享页只能显示单条视频时，助手会标明跟踪范围。退出后，下次启动会补查。</p>
        {(['douyin','kuaishou'] as const).map(platform=>{
          const douyin=platform==='douyin',name=teamPlatformNames[platform];
          const viewers=douyin?view?.viewers:view?.kuaishouViewers;
          const selected=douyin?view?.viewerAccountId:view?.kuaishouViewerAccountId;
          return <label key={platform} className="team-viewer">{name}访客列表不全时 <Select aria-label={name+'公开主页查看账号'} value={selected||''}
            options={[{value:'',label:'仅使用未登录的访客页面'},...(viewers||[]).map(a=>({value:a.id,label:'用 '+a.name+' 查看公开主页'}))]}
            onChange={id=>void call(window.multiPublish.setTeamViewer(id,platform))} style={{minWidth:230}}/></label>;
        })}
      </form>
      {!!view?.sources.length&&<div className="team-sources">{view.sources.map(s=><div key={s.id} className="team-source">
        <div><button type="button" className="team-name-button" title="修改名称" aria-label={'修改'+teamPlatformNames[s.platform]+'账号「'+s.name+'」的名称'} onClick={()=>setEditName({id:s.id,draft:s.name})}><strong>{s.name}</strong><EditOutlined aria-hidden="true"/></button>{s.publicNickname&&s.publicNickname!==s.name?'（'+s.publicNickname+'）':''} · {teamPlatformNames[s.platform]} <Tag color={s.status==='ready'?'green':s.status==='error'||s.status==='partial'?'gold':'default'}>{view.busy.includes(s.id)?'检查中':s.tracking==='single'&&s.status==='partial'?'仅跟踪单条作品':s.tracking==='needsProfile'?'待提供主页':s.scope==='public'&&s.status==='waiting'?'待检查':statuses[s.status]}</Tag></div>
        <div className="team-detail">{s.scope==='public'?<><div>主页 · {s.listNote||'待检查'}{s.listedAt?' · 上次读到列表 '+fmt(s.listedAt):''}</div><div>作品 · {s.note} · 近 5 天已核实 {view.posts.filter(p=>p.sourceId===s.id).length} 条</div><div>最近检查 {fmt(s.checkedAt)} · 最近取得数字 {fmt(s.syncedAt)}</div></>:<>{s.note}<br/>最近采样 {fmt(s.syncedAt)} · 本轮未匹配 {s.skipped} 条</>}</div>
        <Space>{s.scope!=='public'&&(['waiting','login'].includes(s.status)||s.inviteUntil)?<Button size="small" disabled={view.busy.includes(s.id)} onClick={()=>void call(authorize(s.id,s.name))}>生成新邀请</Button>:<Button size="small" icon={<ReloadOutlined/>} loading={view.busy.includes(s.id)} onClick={()=>void call(window.multiPublish.syncTeamSource(s.id))}>立即更新</Button>}
        {s.scope==='public'&&s.tracking!=='needsProfile'&&s.tracking!=='single'&&
          ((s.platform==='douyin'&&view.viewerAccountId)||(s.platform==='kuaishou'&&view.kuaishouViewerAccountId))&&
          <Button type="link" size="small" onClick={()=>void call(window.multiPublish.openTeamViewerProfile(s.id))}>打开{teamPlatformNames[s.platform]}主页</Button>}
        <Button type="text" size="small" onClick={()=>setRemoving(s)}>移除</Button></Space></div>)}</div>}
      <details className="team-service-options"><summary>开放平台授权服务</summary><div className="team-platforms">
        <div><strong>快手</strong><Tag color={linked?'green':'gold'}>{linked?'数据服务已配对':'待配置获批应用'}</Tag><p>{linked?'同事用手机确认一次作品数据授权。助手运行时每 30 分钟检查新作品和指标。':'管理员先在快手开放平台注册网站应用，申请作品查询权限。审核通过并配对服务后可邀请同事。'}</p>
        <Space wrap>{linked&&<Button type="primary" size="small" onClick={()=>{setName('');setAdding(true)}}>邀请快手同事</Button>}
        <Button size="small" onClick={openPair}>{linked?'更新服务配对':'配对数据服务'}</Button><Button type="link" size="small" onClick={()=>void call(window.multiPublish.teamGuide('kuaishou'))}>申请说明</Button></Space></div>
        <div><strong>抖音</strong><Tag>待确认经营授权资格</Tag><p>需取得适用于同事账号的作品列表和单条作品统计权限。普通个人号能否按此方式接入，须由开放平台确认。</p><Button type="link" size="small" onClick={()=>void call(window.multiPublish.teamGuide('douyin'))}>官方能力说明</Button></div>
        <div><strong>视频号</strong><Tag>暂缺只读接口</Tag><p>尚未核实普通个人视频号可单独授权第三方自动读取作品列表和数据的接口。</p></div>
      </div></details>
      <div className="team-folder"><FolderOpenOutlined/><div><strong>工作成片文件夹</strong><p>{view?.folder||'默认按助手发布记录中的片名和平台标题匹配。未通过助手发布的素材，可以放在同一个工作文件夹。'}</p></div><Button onClick={()=>void call(window.multiPublish.chooseTeamFolder())}>{view?.folder?'更换文件夹':'选择文件夹'}</Button></div>
    </>:<>
      <Space wrap className="team-filters"><Input.Search allowClear placeholder="查找作品或同事" value={query} onChange={e=>setQuery(e.target.value)} style={{width:220}}/>
        <Select allowClear placeholder="全部平台" value={platform} options={platforms} onChange={setPlatform} style={{width:125}}/>
        <Select allowClear placeholder="全部同事账号" value={source} options={view?.sources.map(s=>({value:s.id,label:s.name+' · '+teamPlatformNames[s.platform]}))} onChange={setSource} style={{minWidth:150}}/>
        <Radio.Group value={period} onChange={e=>setPeriod(e.target.value)} optionType="button" options={[{value:'latest',label:'最新数据'},{value:'first',label:'首次采集'},{value:'day',label:'发布后约 24 小时'}]}/></Space>
      {period==='day'&&<p className="team-hint">取发布满 24 至 25 小时内的首次采样。错过该时段的作品显示“—”。</p>}
      {view?.sources.some(s=>s.scope==='public'&&s.status!=='ready')&&<div className="team-sync-note">部分账号的公开主页或数字还未读全。<Button type="link" size="small" onClick={()=>setTab('sources')}>查看检查结果</Button></div>}
      {posts.length?<Table<TeamPost> className="team-performance" rowKey={p=>JSON.stringify([p.sourceId,p.key])}
        size="middle" dataSource={posts} scroll={{x:1050}} pagination={{defaultPageSize:25,hideOnSinglePage:true}}
        columns={[
          {title:'作品 / 工作成片',key:'title',render:(_,p)=><span>{p.title}
            {!p.materialId&&<small className="team-unmatched">未匹配成片</small>}
            {p.materialId&&p.materialTitle&&p.materialTitle!==p.title&&<small className="team-unmatched">工作成片 · {p.materialTitle}</small>}
          </span>},
          {title:'平台',key:'platform',width:78,render:(_,p)=>teamPlatformNames[sources.get(p.sourceId)!.platform]},
          {title:'发布账号',key:'account',width:132,render:(_,p)=>sources.get(p.sourceId)?.name},
          {title:'发布时间',key:'published',width:140,render:(_,p)=>p.publicationTime?.label??(p.published&&!p.preciseTime?new Date(p.published).toLocaleDateString('zh-CN'):fmt(p.published))},
          ...metrics.map(k=>({title:metricNames[k],key:k,width:76,align:'right' as const,render:(_:unknown,p:TeamPost)=>{
            const sample=metricSample(p,period);
            const value=showCount(sample?.counts[k],sample?.approximate.includes(k));
            const lastSeen=p.metricAt?.[k];
            return period==='latest'&&lastSeen&&lastSeen!==p.observed?<span title={'上次可见 '+fmt(lastSeen)}>{value}（旧）</span>:value;
          }})),
          {title:'采样时间',key:'sampled',width:126,render:(_,p)=><>{fmt(metricSample(p,period)?.at)}{period==='first'&&p.firstSample?.afterUpgrade&&<small>升级后首次记录</small>}</>},
        ]}/>:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={view?.posts.length?'没有符合筛选条件的作品':view?.sources.length?'当前还没有可显示的作品数字':'登记同事主页后，这里会显示作品数据'}>{!view?.posts.length&&<Button onClick={()=>setTab('sources')}>查看平台与账号</Button>}</Empty>}
    </>}
    <Modal title="修改账号名称" open={!!editName} okText="保存" cancelText="取消"
      confirmLoading={savingName} okButtonProps={{disabled:!editName?.draft.trim()}}
      onOk={()=>void saveName()} onCancel={()=>{if(!savingName)setEditName(undefined)}}
      afterOpenChange={open=>{if(open)nameInput.current?.focus({cursor:'all'})}}>
      <div className="team-form"><label>账号名称<Input ref={nameInput} value={editName?.draft??''} maxLength={60} disabled={savingName}
        onChange={e=>{if(editName)setEditName({...editName,draft:e.target.value})}}
        onPressEnter={e=>{if(!e.nativeEvent.isComposing&&e.nativeEvent.keyCode!==229){e.preventDefault();void saveName()}}}/></label></div>
    </Modal>
    <Modal title="配对团队数据服务" open={pairing} okText="验证并保存" confirmLoading={busy} okButtonProps={{disabled:!address.trim()||!key.trim()}} onOk={()=>void pair()} onCancel={()=>{setPairing(false);setKey('')}}>
      <div className="team-form"><p>由管理员在快手作品查询权限获批、团队数据服务部署完成后填写。</p><label>服务 HTTPS 地址<Input value={address} onChange={e=>setAddress(e.target.value)} placeholder="https://团队服务域名"/></label>
      <label>服务配对码<Input.Password autoComplete="off" value={key} onChange={e=>setKey(e.target.value)}/></label></div></Modal>
    <Modal title="邀请快手同事" open={adding} okText="生成作品数据邀请" confirmLoading={busy} okButtonProps={{disabled:!name.trim()}} onCancel={()=>setAdding(false)} onOk={()=>void add()}>
      <div className="team-form"><label>同事或账号称呼<Input maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label><p>同事用手机在快手官方页面确认作品数据权限。助手只保存匹配工作成片的标题、发布时间和指标。</p></div></Modal>
    <Modal title={'快手作品数据授权 · '+(invite?.name||'')} open={!!invite} footer={<Button onClick={()=>setInvite(undefined)}>关闭</Button>} onCancel={()=>setInvite(undefined)}>
      {invite&&<div className="team-form">{inviteStatus?.syncedAt&&inviteStatus.status!=='waiting'&&!inviteStatus.inviteUntil&&inviteStatus.status!=='login'?<Alert type="success" title="该账号已完成授权并开始同步" showIcon/>:<><p>同事在身边时可用快手 App 扫码，也可以复制授权链接给对方在手机上打开。邀请有效至 {fmt(invite.invite.expires)}。</p><Space wrap><Button type="primary" onClick={()=>void call(window.multiPublish.teamInviteAction(invite.id,'qr'))}>显示快手官方二维码</Button><Button icon={<LinkOutlined/>} onClick={()=>void call(window.multiPublish.teamInviteAction(invite.id,'copy').then(()=>{message.success('手机授权链接已复制')}))}>复制手机授权链接</Button></Space></>}</div>}
    </Modal>
    <Modal title="断开团队统计账号" open={!!removing} okText="断开并清除" okButtonProps={{danger:true}} onCancel={()=>setRemoving(undefined)} onOk={async()=>{if(removing)try{await window.multiPublish.removeTeamSource(removing.id);setRemoving(undefined)}catch(e){message.error(cleanError(e))}}}>
      {removing?.scope==='public'?'移除后会停止检查这个主页，并清除该账号在本机的团队统计历史。':'将清除本机统计历史，并从团队服务删除该账号的数据凭据。'}</Modal>
  </section>;
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  App as AntApp,
  Badge,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Radio,
  Empty,
  Form,
  Input,
  Layout,
  Menu,
  Modal,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from "antd";
import {
  AccountBookOutlined,
  BellOutlined,
  ArrowLeftOutlined,
  ArrowRightOutlined,
  CheckCircleOutlined,
  CloseOutlined,
  DeleteOutlined,
  FileImageOutlined,
  HomeOutlined,
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
  UploadOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import type {
  Account,
  AppData,
  ContentType,
  Platform,
  PlatformOptions,
  PublishDraft,
  PublishTask,
} from "../../shared/types";
import { platformMap, platforms } from "../../shared/platforms";
import { Inbox } from './Inbox';
import { TeamStats } from './TeamStats';
import { BarChartOutlined } from '@ant-design/icons';
import { PlatformPublishSettings } from './PlatformPublishSettings';
import {ReviewActions} from './ReviewActions';
import {accountPublishFlow, restorePublication, type PublishInput} from '../../shared/publish-flow';
import dayjs from 'dayjs';
import { scheduleText, validatePublishAt } from '../../shared/publish-schedule';
import type { InboxData } from '../../shared/inbox';
import {SoftwareUpdates} from './SoftwareUpdates';
import type {SoftwareUpdate} from '../../shared/software-update';
const { Header, Sider, Content } = Layout;
type Page = "updates" | "accounts" | "image" | "video" | "inbox" | "team";
const empty: AppData = {
  accounts: [],
  drafts: [],
  tasks: [],
  accountSelections: {},
};
const statusText = {
  checking: "检测中",
  logged_in: "已登录",
  logged_out: "未登录",
};
const statusColor = {
  checking: "#faad14",
  logged_in: "#20b26b",
  logged_out: "#ff4d4f",
};
function Main() {
  const [update,setUpdate]=useState<SoftwareUpdate>({current:'',phase:'idle'});
  const announced=useRef('');
  useEffect(()=>{
    const receive=(s:SoftwareUpdate)=>{
      setUpdate(s);
      if(s.phase==='available'&&s.version&&announced.current!==s.version){
        announced.current=s.version;
        message.info(<span>发现新版 {s.version}　<Button type="link" onClick={()=>setPage('updates')}>查看更新</Button></span>,10);
      }
    };
    let received=false;
    const stop=window.multiPublish.onUpdateChanged(s=>{received=true;receive(s)});
    void window.multiPublish.updateAction().then(s=>{if(!received)receive(s)}).catch(()=>{});
    return stop;
  },[]);
  const [inboxData,setInboxData]=useState<InboxData>();
  const [data, setData] = useState(empty),
    [page, setPage] = useState<Page>("accounts"),
    [active, setActive] = useState<string>(),
    [tabs, setTabs] = useState<string[]>([]),
    [addOpen, setAddOpen] = useState(false),
    [version, setVersion] = useState(""),
    host = useRef<HTMLDivElement>(null);
  const refresh = () => window.multiPublish.getData().then(setData);
  useEffect(()=>{
    let inboxRequest=0;
    const refreshInbox=()=>{
      const request=++inboxRequest;
      void window.multiPublish.getInbox().then(next=>{if(request===inboxRequest)setInboxData(next)}).catch(()=>undefined);
    };
    refreshInbox();const stop=window.multiPublish.onInboxChanged(refreshInbox),stopShow=window.multiPublish.onInboxShow(()=>setPage('inbox'));
    return ()=>{++inboxRequest;stop();stopShow()};
  },[]);
  useEffect(() => {
    refresh();
    window.multiPublish
      .getVersion()
      .then(setVersion)
      .catch(() => undefined);
    return window.multiPublish.onDataChanged(refresh);
  }, []);
  useEffect(() => {
    window.multiPublish
      .getRecovery()
      .then((status) => {
        if (status.warning) message.warning(status.warning, 8);
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (page !== "accounts") {
      window.multiPublish.hideBrowser();
      setActive(undefined);
    }
  }, [page]);
  useLayoutEffect(() => {
    if (page !== "accounts" || !active) return;
    const update = () => {
      const r = host.current?.getBoundingClientRect();
      if (r)
        window.multiPublish.setBrowserBounds({
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
        });
    };
    update();
    const ro = new ResizeObserver(update);
    if (host.current) ro.observe(host.current);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [page, active]);
  async function choose(a: Account) {
    if (!tabs.includes(a.id)) setTabs([...tabs, a.id]);
    setActive(a.id);
    await window.multiPublish.showBrowser(a.id);
  }
  async function closeTab(id: string) {
    await window.multiPublish.closeBrowser(id);
    const next = tabs.filter((x) => x !== id);
    setTabs(next);
    if (active === id) {
      const id2 = next.at(-1);
      setActive(id2);
      if (id2) await window.multiPublish.showBrowser(id2);
      else await window.multiPublish.hideBrowser();
    }
  }
  async function add(platform: Platform) {
    const result = await window.multiPublish.addAccount({ platform });
    const account = result.accounts.at(-1)!;
    setData(result);
    setAddOpen(false);
    await choose(account);
    message.info("请在平台官方页面扫码登录，登录后将自动读取账号名称");
  }
  return (
    <Layout className="app">
      <Header className="top">
        <div className="brand">
          <b>
            <em></em>
            <em></em>
          </b>
          <span>多平台发布助手</span>
          {version && <em className="app-version">v{version}</em>}
        </div>
        <Menu
          mode="horizontal"
          selectedKeys={[page]}
          onClick={(e) => setPage(e.key as Page)}
          items={[
            {
              key: "accounts",
              icon: <AccountBookOutlined />,
              label: "账号管理",
            },
            { key: "image", icon: <FileImageOutlined />, label: "图文发布" },
            { key: "video", icon: <VideoCameraOutlined />, label: "视频发布" },
            {key:'updates',icon:<ReloadOutlined/>,label:<Badge dot={['available','ready'].includes(update.phase)}>软件更新</Badge>},
            { key: 'inbox', icon: <BellOutlined/>, label: <span>消息中心 <Badge size="small" count={inboxData?.entries.filter(e=>e.unread).length||0} overflowCount={99}/></span> },
            { key: 'team', icon: <BarChartOutlined/>, label:'团队作品数据' },
          ]}
        />
      </Header>
      <Content className="main">
        {page === "accounts" ? (
          <Layout className="accounts">
            <Sider width={250} theme="light" className="account-side">
              <Button
                type="primary"
                icon={<PlusOutlined />}
                block
                onClick={async () => {
                  await window.multiPublish.hideBrowser();
                  setAddOpen(true);
                }}
              >
                添加账号
              </Button>
              <div className="account-list">
                {data.accounts.map((a) => (
                  <div
                    className={"account " + (active === a.id ? "active" : "")}
                    key={a.id}
                    onClick={() => choose(a)}
                  >
                    <span
                      className="status-dot"
                      style={{ background: statusColor[a.loginStatus] }}
                      title={statusText[a.loginStatus]}
                    />
                    <i style={{ background: platformMap[a.platform].color }}>
                      {platformMap[a.platform].name.slice(0, 1)}
                    </i>
                    <span>
                      <b>{a.name}</b>
                      <small>
                        {platformMap[a.platform].name} ·{" "}
                        {statusText[a.loginStatus]}
                      </small>
                    </span>
                    <Button
                      danger
                      type="text"
                      size="small"
                      icon={<DeleteOutlined />}
                      onClick={async (e) => {
                        e.stopPropagation();
                        await closeTab(a.id);
                        setData(await window.multiPublish.removeAccount(a.id));
                      }}
                    />
                  </div>
                ))}
              </div>
            </Sider>
            <Content className="browser-shell">
              {tabs.length > 0 && (
                <div className="browser-tabs">
                  {tabs.map((id) => {
                    const a = data.accounts.find((x) => x.id === id);
                    return a ? (
                      <div
                        key={id}
                        className={
                          "browser-tab " + (active === id ? "active" : "")
                        }
                        onClick={() => choose(a)}
                      >
                        <i
                          style={{ background: platformMap[a.platform].color }}
                        >
                          {platformMap[a.platform].name.slice(0, 1)}
                        </i>
                        <span>{a.name}</span>
                        <CloseOutlined
                          onClick={(e) => {
                            e.stopPropagation();
                            closeTab(id);
                          }}
                        />
                      </div>
                    ) : null;
                  })}
                </div>
              )}
              {active ? (
                <>
                  <div className="browser-bar">
                    <Space>
                      <Button
                        icon={<ArrowLeftOutlined />}
                        onClick={() =>
                          window.multiPublish.browserNavigate("back", active)
                        }
                      />
                      <Button
                        icon={<ArrowRightOutlined />}
                        onClick={() =>
                          window.multiPublish.browserNavigate("forward", active)
                        }
                      />
                      <Button
                        icon={<ReloadOutlined />}
                        onClick={() =>
                          window.multiPublish.browserNavigate("reload", active)
                        }
                      />
                      <Button
                        icon={<HomeOutlined />}
                        onClick={() =>
                          window.multiPublish.browserNavigate("home", active)
                        }
                      />
                    </Space>
                    <span>
                      {
                        platformMap[
                          data.accounts.find((a) => a.id === active)!.platform
                        ].homeUrl
                      }
                    </span>
                    <Button
                      type="primary"
                      icon={<UploadOutlined />}
                      onClick={() =>
                        window.multiPublish.showBrowser(active, "publish")
                      }
                    >
                      进入发布页
                    </Button>
                  </div>
                  <div ref={host} className="browser-host" />
                </>
              ) : (
                <Empty
                  className="center-empty"
                  description="点击添加账号，选择平台后直接扫码登录"
                />
              )}
            </Content>
          </Layout>
        ) : page === 'updates' ? <SoftwareUpdates state={update}/> : page === 'team' ? <TeamStats/> : page === 'inbox' ? (
          <Inbox accounts={data.accounts} data={inboxData}/>
        ) : (
          <Publish
            type={page === "video" ? "video" : "image_text"}
            data={data}
            setData={setData}
            openTask={async (task) => {
              setData(await window.multiPublish.openTask(task.id));
              if (!tabs.includes(task.accountId))
                setTabs([...tabs, task.accountId]);
              setPage("accounts");
              setActive(task.accountId);
              setTimeout(
                () =>
                  window.multiPublish.showBrowser(task.accountId, "publish"),
                80,
              );
            }}
          />
        )}
      </Content>
      <Modal
        title="添加账号"
        width={720}
        open={addOpen}
        footer={null}
        onCancel={async () => {
          setAddOpen(false);
          if (active) await window.multiPublish.showBrowser(active);
        }}
      >
        <Typography.Text type="secondary">
          点击平台后将直接进入官方扫码登录页面
        </Typography.Text>
        <div className="platform-picker">
          {platforms.map((p) => (
            <button key={p.id} onClick={() => add(p.id)}>
              <i style={{ background: p.color }}>{p.name.slice(0, 1)}</i>
              <span>{p.name}</span>
            </button>
          ))}
        </div>
      </Modal>
    </Layout>
  );
}
function Publish({
  type,
  data,
  setData,
  openTask,
}: {
  type: ContentType;
  data: AppData;
  setData: (d: AppData) => void;
  openTask: (task: PublishTask) => Promise<void>;
}) {
  const [section, setSection] = useState<"compose" | "records">("compose"),
    [submitting, setSubmitting] = useState(false),
    [media, setMedia] = useState<string[]>([]),
    [cover, setCover] = useState<string[]>([]),
    [coverPreview, setCoverPreview] = useState(""),
    [tags, setTags] = useState<string[]>([]),
    [tagInput, setTagInput] = useState(""),
    [platformOptions, setPlatformOptions] = useState<PlatformOptions>({}),
    [scheduleMode, setScheduleMode] = useState(false),
    [publishAt, setPublishAt] = useState<string>(),
    [flowErrors,setFlowErrors] = useState<Record<string,string>>({}),
    [loadedType,setLoadedType] = useState<string>(),
    [form] = Form.useForm();
  const [version,setVersion]=useState<{file:string;value:NonNullable<PublishInput['videoVersion']>}>();
  const currentVideo=type==='video'?media[0]:undefined;
  useEffect(()=>{
    if(!currentVideo){setVersion(undefined);return}
    let active=true,reading=false;
    const check=async()=>{
      if(reading)return;
      reading=true;
      try{
        const value=await window.multiPublish.videoVersion(currentVideo);
        if(active)setVersion(old=>old?.file===currentVideo&&old.value.sha256===value.sha256&&old.value.modifiedAt===value.modifiedAt?old:{file:currentVideo,value});
      }catch{if(active)setVersion(undefined)}finally{reading=false}
    };
    void check();
    window.addEventListener('focus',check);
    const interval=setInterval(check,5000);
    return ()=>{active=false;clearInterval(interval);window.removeEventListener('focus',check)};
  },[currentVideo]);
  const coverRequest = useRef(0);
  useEffect(() => () => { coverRequest.current++; }, [type]);
  const commonTitle = Form.useWatch('title', form) || '';
  const commonDescription = Form.useWatch('description', form) || '';
  const selectedAccountIds:string[]=Form.useWatch('accountIds',form)||[];
  const reviewTasks=data.tasks.filter(t=>['pending','opening','uploading','awaiting_review','review_ready'].includes(t.status)&&data.drafts.find(d=>d.id===t.draftId)?.platformOptions?.[t.platform]?.advancedFeatures?.length);
  const input:PublishInput={videoVersion:version&&version.file===currentVideo?version.value:undefined,type,title:commonTitle,description:commonDescription,topics:tags,mediaPaths:media,coverPath:cover[0],accountIds:selectedAccountIds,platformOptions,publishAt:scheduleMode?(publishAt||'请选择统一发布时间'):undefined};
  const flows=data.accounts.filter(a=>selectedAccountIds.includes(a.id)).map(a=>accountPublishFlow(data,input,a));
  const actionable=flows.filter(f=>f.action&&f.action!=='reprepare');
  const latestDraft=data.drafts.find(d=>d.type===type);
  const restore=(draft:PublishInput)=>{
    form.setFieldsValue({title:draft.title,description:draft.description,accountIds:draft.accountIds.filter(id=>data.accounts.some(a=>a.id===id))});
    coverRequest.current++;
    setMedia(draft.mediaPaths);setCover(draft.coverPath?[draft.coverPath]:[]);setCoverPreview('');setTags(draft.topics);
    const at=draft.publishAt&&Number.isFinite(Date.parse(draft.publishAt))?draft.publishAt:undefined;
    setPlatformOptions(draft.platformOptions||{});setScheduleMode((draft as PublishInput&{scheduleMode?:boolean}).scheduleMode??!!draft.publishAt);setPublishAt(at);setFlowErrors({});
  };
  const prepareReview=async(account:AppData['accounts'][number])=>{
    if(submitting)return;setSubmitting(true);
    try{
      const values=await form.validateFields();
      if(!media.length)throw Error('请先选择视频');
      if(scheduleMode&&!publishAt)throw Error('请选择统一发布时间');
      const options={...platformOptions[account.platform]};
      if(['weixin','xiaohongshu'].includes(account.platform))options.declareOriginal??=false;
      if(account.platform==='baijiahao')options.baijiahaoAiGenerated??=false;
      setData(await window.multiPublish.prepareReview({type,title:values.title,description:values.description||'',topics:tags,mediaPaths:media,coverPath:cover[0],accountIds:[account.id],platformOptions:{[account.platform]:options},publishAt:validatePublishAt(scheduleMode?publishAt:undefined,[account.platform],type)}));
      message.success('正在上传并准备高级编辑，完成后可在账号下方打开');
    }catch(error){message.error(String(error))}finally{setSubmitting(false)}
  };
  const extractCoverWithTimeout = (videoPath: string) =>
    Promise.race([
      window.multiPublish.extractCover(videoPath),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("封面提取超过20秒，请重试")), 20000),
      ),
    ]);
  useEffect(() => {
    form.resetFields();
    setMedia([]);
    setCover([]);
    setCoverPreview("");
    setTags([]);
    setPlatformOptions({});
    setScheduleMode(false);setPublishAt(undefined);
    const saved = data.accountSelections[type];
    if (data.accounts.length) {
      form.setFieldsValue({
        accountIds:
          saved === undefined
            ? data.accounts.map((account) => account.id)
            : saved.filter((id) =>
                data.accounts.some((account) => account.id === id),
              ),
      });
    }
    try{const saved=JSON.parse(localStorage.getItem('publish-composer-v1-'+type)||'null');if(saved?.type===type&&typeof saved.title==='string'&&typeof saved.description==='string'&&Array.isArray(saved.topics)&&Array.isArray(saved.mediaPaths)&&Array.isArray(saved.accountIds))restore(saved)}catch{/* Ignore an incomplete local draft; keep publication history. */}
    setLoadedType(type);
  }, [type]);
  useEffect(()=>{
    if(loadedType!==type)return;
    try{localStorage.setItem('publish-composer-v1-'+type,JSON.stringify({...input,publishAt:scheduleMode?publishAt:undefined,scheduleMode}))}catch{/* Publication history is still persisted by the main process. */}
  },[loadedType,type,commonTitle,commonDescription,media,cover,tags,platformOptions,publishAt,scheduleMode,selectedAccountIds]);
  const saveAccountSelection = async (accountIds: string[]) => {
    form.setFieldsValue({ accountIds });
    try {
      setData(await window.multiPublish.setAccountSelection(type, accountIds));
    } catch (error) {
      message.error(
        "保存账号选择失败：" +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  };
  async function continueAccounts(ids:string[]) {
    if(submitting||!ids.length)return;
    setSubmitting(true);setFlowErrors({});
    try {
      const result=await window.multiPublish.continuePublish({...input,accountIds:ids});
      setData(result.data);
      setFlowErrors(Object.fromEntries(result.outcomes.filter(o=>!o.started).map(o=>[o.accountId,o.message])));
      const count=result.outcomes.filter(o=>o.started).length;
      if(count)message.success(`已启动 ${count} 个账号，请在各账号卡片查看进度`);
      else message.info('没有重复提交；请查看各账号下方的具体原因');
    }catch(error){message.error(String(error))}finally{setSubmitting(false)}
  }
  async function submit(){await continueAccounts(actionable.map(f=>f.accountId))}
  return (
    <Layout className="publish-workspace">
      <Sider width={190} theme="light" className="publish-nav">
        <button
          className={section === "compose" ? "active" : ""}
          onClick={() => setSection("compose")}
        >
          <PlusOutlined /> {type === "video" ? "新建视频发布" : "新建图文发布"}
        </button>
        <button
          className={section === "records" ? "active" : ""}
          onClick={() => setSection("records")}
        >
          <SendOutlined /> 发布记录
        </button>
      </Sider>
      <Content className="publish-content">
        {section === "compose" ? (
          <Card
            title={type === "video" ? "新建视频发布" : "新建图文发布"}
            className="publish-card"
          >
            {latestDraft&&<div className="publish-resume-banner"><Typography.Text>继续最近的《{latestDraft.title}》：载入原内容后，可查看五个平台各自的进度。</Typography.Text><Button data-action="restore-latest" onClick={()=>restore(restorePublication(data,latestDraft))}>载入内容并查看进度</Button></div>}
            <Form form={form} layout="vertical">
              <Form.Item
                label={type === "video" ? "视频文件" : "图片素材"}
                required
              >
                <Button
                  icon={<UploadOutlined />}
                  onClick={async () => {
                    const files = await window.multiPublish.pickFiles(
                      type === "video" ? "video" : "images",
                    );
                    if (!files.length) return;
                    const request = ++coverRequest.current;
                    setMedia(files);
                    setCover([]);
                    setCoverPreview("");
                    setPlatformOptions({});
                    if (type === "video" && files[0]) {
                      const filename = files[0]
                        .split(/[\\/]/)
                        .pop()!
                        .replace(/\.[^.]+$/, "");
                      form.setFieldsValue({
                        title: filename,
                        description: filename,
                      });
                      try {
                        const generated = await extractCoverWithTimeout(
                          files[0],
                        );
                        if (generated && request === coverRequest.current) {
                          setCover([generated.path]);
                          setCoverPreview(generated.dataUrl);
                          message.success("已自动提取视频首帧封面");
                        }
                      } catch (error) {
                        if (request !== coverRequest.current) return;
                        message.error(
                          "封面提取失败：" +
                            (error instanceof Error
                              ? error.message
                              : String(error)),
                        );
                      }
                    }
                  }}
                >
                  选择本地{type === "video" ? "视频" : "图片"}
                </Button>
                {media.map((x) => (
                  <Tag
                    key={x}
                    closable
                    onClose={() => { coverRequest.current++; setMedia(media.filter(y => y !== x)); if (type === "video") { setCover([]); setCoverPreview(""); } }}
                  >
                    {x.split(/[\\/]/).pop()}
                  </Tag>
                ))}
              </Form.Item>
              <Form.Item
                name="title"
                label="标题"
                rules={[{ required: true, message: "请输入标题" }]}
              >
                <Input maxLength={80} showCount />
              </Form.Item>
              <Form.Item
                name="description"
                label={type === "video" ? "视频简介" : "正文内容"}
              >
                <Input.TextArea rows={4} />
              </Form.Item>
              <Form.Item label="话题标签">
                <Space.Compact style={{ width: "100%" }}>
                  <Input
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onPressEnter={() => {
                      const value = tagInput.trim();
                      if (value && !tags.includes(value))
                        setTags([...tags, value]);
                      setTagInput("");
                    }}
                    placeholder="输入标签后点击添加"
                  />
                  <Button
                    onClick={() => {
                      const value = tagInput.trim();
                      if (value && !tags.includes(value))
                        setTags([...tags, value]);
                      setTagInput("");
                    }}
                  >
                    添加
                  </Button>
                </Space.Compact>
                <div className="selected-tags">
                  {tags.map((tag) => (
                    <Tag
                      closable
                      key={tag}
                      onClose={() => setTags(tags.filter((x) => x !== tag))}
                    >
                      {tag}
                    </Tag>
                  ))}
                </div>
                <div className="history-tags">
                  <span>常用标签：</span>
                  {Array.from(new Set(data.drafts.flatMap((d) => d.topics)))
                    .slice(0, 20)
                    .map((tag) => (
                      <Tag
                        key={tag}
                        onClick={() => {
                          if (!tags.includes(tag)) setTags([...tags, tag]);
                        }}
                      >
                        {tag}
                      </Tag>
                    ))}
                </div>
              </Form.Item>
              {type === "video" && (
                <Form.Item label="视频封面">
                  <Typography.Paragraph type="secondary">自选封面会分别上传到各平台；需要横、竖封面时自动补边保留完整图片。封面保存未确认时会停止提交视频。</Typography.Paragraph>
                  <Space>
                    <Button
                      disabled={!media[0]}
                      onClick={async () => {
                        if (!media[0]) return;
                        const request = ++coverRequest.current;
                        const hide = message.loading("正在提取视频首帧…", 0);
                        try {
                          const generated = await extractCoverWithTimeout(
                            media[0],
                          );
                          if (generated && request === coverRequest.current) {
                            setCover([generated.path]);
                            setCoverPreview(generated.dataUrl);
                            message.success("首帧封面提取成功");
                          }
                        } catch (error) {
                          if (request !== coverRequest.current) return;
                          message.error(
                            "封面提取失败：" +
                              (error instanceof Error
                                ? error.message
                                : String(error)),
                          );
                        } finally {
                          hide();
                        }
                      }}
                    >
                      重新提取首帧
                    </Button>
                    <Button
                      onClick={async () => {
                        const request = coverRequest.current;
                        const selected = await window.multiPublish.pickFiles("cover");
                        if (selected.length && request === coverRequest.current) { coverRequest.current++; setCover(selected); setCoverPreview(""); }
                      }}
                    >
                      选择封面
                    </Button>
                  </Space>
                  {coverPreview && (
                    <img
                      className="cover-preview"
                      src={coverPreview}
                      alt="自动提取的视频封面"
                    />
                  )}
                  {cover[0] && <Tag>{cover[0].split(/[\\/]/).pop()}</Tag>}
                </Form.Item>
              )}
              <Form.Item label="发布账号">
                {!!flows.length&&<Table className="publish-flow-overview" data-testid="publish-flow-overview" size="small" rowKey="accountId" pagination={false} dataSource={flows} columns={[
                  {title:'平台',render:(_:unknown,f:typeof flows[number])=>platformMap[data.accounts.find(a=>a.id===f.accountId)!.platform].name,width:90},
                  {title:'当前状态',dataIndex:'label',width:205},
                  {title:'是否提交',dataIndex:'submitted',width:145},
                  {title:'还需处理',render:(_:unknown,f:typeof flows[number])=>f.state==='submitted'?'自动跳过，不会重复发布':f.issues.join('；')||'可以继续发布'},
                  {title:'查看',width:75,render:(_:unknown,f:typeof flows[number])=><Button type="link" onClick={()=>document.querySelector(`[data-flow-account="${f.accountId}"]`)?.scrollIntoView({block:'center',behavior:'smooth'})}>详情</Button>},
                ]}/>}
                <Form.Item noStyle shouldUpdate>
                  {() => {
                    const selected = form.getFieldValue("accountIds") || [];
                    return (
                      <Checkbox
                        checked={
                          data.accounts.length > 0 &&
                          selected.length === data.accounts.length
                        }
                        indeterminate={
                          selected.length > 0 &&
                          selected.length < data.accounts.length
                        }
                        onChange={(e) =>
                          void saveAccountSelection(
                            e.target.checked
                              ? data.accounts.map((a) => a.id)
                              : [],
                          )
                        }
                      >
                        全选（记住上次选择）
                      </Checkbox>
                    );
                  }}
                </Form.Item>
                <Form.Item
                  name="accountIds"
                  noStyle
                  rules={[{ required: true, message: "请选择账号" }]}
                >
                  <PlatformPublishSettings
                    accounts={data.accounts}
                    type={type}
                    options={platformOptions}
                    onOptionsChange={setPlatformOptions}
                    onChange={ids=>void saveAccountSelection(ids)}
                    reviewTasks={reviewTasks}
                    flows={flows}
                    errors={flowErrors}
                    onContinue={ids=>void continueAccounts(ids)}
                    onData={setData}
                    onPrepare={prepareReview}
                    preparing={submitting}
                    common={{title:commonTitle,description:commonDescription,topics:tags,coverPath:cover[0]}}
                  />
                </Form.Item>
              </Form.Item>
              {type==='video'&&<Form.Item label="统一发布时间">
                <Space direction="vertical" size={10} style={{width:'100%'}}>
                  <Radio.Group value={scheduleMode} onChange={e=>setScheduleMode(e.target.value)}>
                    <Radio value={false}>立即发布</Radio><Radio value={true}>平台定时发布</Radio>
                  </Radio.Group>
                  {scheduleMode&&<>
                    <DatePicker data-testid="publish-at" showTime={{format:'HH:mm'}} format="YYYY-MM-DD HH:mm" value={publishAt?dayjs(scheduleText(publishAt)):null}
                      onChange={value=>setPublishAt(value?new Date(value.format('YYYY-MM-DDTHH:mm:00')+'+08:00').toISOString():undefined)} placeholder="选择统一发布时间" />
                    <Typography.Text type="secondary">统一使用北京时间；至少提前 3 小时，暂支持未来 7 天。现在上传，全部平台显示“已提交定时”后即可关闭电脑。平台审核可能影响实际公开时间。</Typography.Text>
                    {publishAt&&<Typography.Text>计划发布：{scheduleText(publishAt)}（北京时间）</Typography.Text>}
                  </>}
                </Space>
              </Form.Item>}
              <div className="publish-flow-summary" data-testid="publish-flow-summary">
                <Typography.Paragraph strong>所选 {flows.length} 个账号：已提交 {flows.filter(f=>f.state==='submitted').length} · 可继续 {actionable.length} · 待确认 {flows.filter(f=>f.state==='editing').length} · 上传/提交中 {flows.filter(f=>f.state==='processing').length} · 其他待处理 {flows.filter(f=>f.action==='reprepare'||(!f.action&&!['submitted','editing','processing'].includes(f.state))).length}</Typography.Paragraph>
                <Button type="primary" size="large" data-action="continue-ready" icon={<SendOutlined />} onClick={submit} disabled={!actionable.length||submitting} loading={submitting}>继续可处理的 {actionable.length} 个账号</Button>
                <Typography.Paragraph type="secondary" style={{marginTop:12}}>只处理上方显示“可发布”“设置已确认”或“可上传并准备高级编辑”的账号。缺项、等待确认和已提交的账号自动跳过，不影响其他账号。高级编辑仅上传，确认后需再次点击发布。</Typography.Paragraph>
                {!actionable.length&&<Typography.Text>当前没有可直接继续的账号，请查看各账号卡片的缺项、编辑状态或提交结果。</Typography.Text>}
                {!!reviewTasks.length&&<Typography.Paragraph type="secondary">已准备的任务使用准备时的内容；修改上方内容不会改动平台编辑页。重新打开高级编辑会取消之前的确认。会话结束的账号请单独重新准备。</Typography.Paragraph>}
              </div>
            </Form>
          </Card>
        ) : (
          <PublishRecords
            type={type}
            data={data}
            setData={setData}
            openTask={openTask}
          />
        )}
      </Content>
    </Layout>
  );
}
function PublishRecords({
  type,
  data,
  setData,
  openTask,
}: {
  type: ContentType;
  data: AppData;
  setData: (d: AppData) => void;
  openTask: (task: PublishTask) => Promise<void>;
}) {
  const [detail, setDetail] = useState<PublishDraft>(),
    [failTask, setFailTask] = useState<PublishTask>(),
    [reason, setReason] = useState("");
  const drafts = useMemo(
    () => data.drafts.filter((d) => d.type === type),
    [data, type],
  );
  const tasksFor = (id: string) => data.tasks.filter((t) => t.draftId === id);
  const cols = [
    { title: type === "video" ? "视频标题" : "图文标题", dataIndex: "title" },
    { title: '计划发布', render: (_:unknown,d:PublishDraft)=>d.publishAt?scheduleText(d.publishAt)+'（北京时间）':'立即发布' },
    {
      title: "发布记录",
      render: (_: unknown, d: PublishDraft) => {
        const ts = tasksFor(d.id),
          ok = ts.filter((t) => t.status === "success").length,
          bad = ts.filter((t) => t.status === "failed").length,
          scheduled = ts.filter(t=>t.status==='scheduled').length;
        return (
          <Space>
            <Button
              type="link"
              className="result-ok"
              onClick={() => setDetail(d)}
            >
              ✓ {ok}
            </Button>
            <Button type="link" danger onClick={() => setDetail(d)}>
              × {bad}
            </Button>
            {scheduled>0&&<Tag color="blue">已提交定时 {scheduled}</Tag>}
            <span className="pending-count">待处理 {ts.length - ok - bad - scheduled}</span>
          </Space>
        );
      },
    },
    {
      title: "创建时间",
      dataIndex: "createdAt",
      render: (x: string) => new Date(x).toLocaleString("zh-CN"),
    },
    {
      title: "操作",
      render: (_: unknown, d: PublishDraft) => (
        <Button onClick={() => setDetail(d)}>查看详情</Button>
      ),
    },
  ];
  const detailTasks = detail ? tasksFor(detail.id) : [];
  const detailCols = [
    {
      title: "平台账号",
      width: 180,
      render: (_: unknown, t: PublishTask) => {
        const a = data.accounts.find((x) => x.id === t.accountId);
        return a ? platformMap[a.platform].name + " · " + a.name : "账号已删除";
      },
    },
    {
      title: "结果",
      width: 120,
      render: (_: unknown, t: PublishTask) =>
        t.status === "success" ? (
          <Tag color="success">✓ 发布成功</Tag>
        ) : t.status === 'scheduled' ? (
          <Tag color="blue">已提交定时</Tag>
        ) : t.status === 'schedule_unconfirmed' ? (
          <Tag color="warning">定时待核对</Tag>
        ) : t.status === 'submission_unconfirmed' ? (
          <Tag color="warning">提交待核对</Tag>
        ) : t.status === 'review_expired' ? (
          <Tag color="warning">会话已结束 · 未提交</Tag>
        ) : t.status === "failed" ? (
          <Tag color="error">× 发布失败</Tag>
        ) : t.status==='awaiting_review'||t.status==='review_ready' ? (
          <Tag color={t.status==='review_ready'?'green':'blue'}>{t.status==='review_ready'?'设置已确认':'待确认设置'}</Tag>
        ) : t.status === "uploading" ? (
          <Tag color="processing">正在上传</Tag>
        ) : t.status === "publishing" ? (
          <Tag color="processing">正在发布</Tag>
        ) : (
          <Tag color="warning">待处理</Tag>
        ),
    },
    {
      title: "说明/失败原因",
      dataIndex: "message",
      width: 330,
      render: (value: string) => (
        <span className="failure-message">{value}</span>
      ),
    },
    {
      title: "操作",
      width: 380,
      render: (_: unknown, t: PublishTask) => (
        <Space>
          {['awaiting_review','review_ready'].includes(t.status)&&<Space direction="vertical"><ReviewActions task={t} onData={setData}/>{t.status==='review_ready'&&<Button type="primary" onClick={async()=>{try{setData(await window.multiPublish.publishReviews([t.id]))}catch(e){message.error(String(e))}}}>使用设置发布</Button>}</Space>}
          {t.status === 'review_expired' && <Button onClick={async()=>{try{setData(await window.multiPublish.retryTask(t.id))}catch(e){message.error(String(e))}}}>重新准备高级编辑</Button>}
          {t.status === "failed" && (
            <Button
              type="primary"
              onClick={async () =>
                setData(await window.multiPublish.retryTask(t.id))
              }
            >
              重新发布
            </Button>
          )}
          {t.status === "pending" && (
            <Button
              type="primary"
              onClick={async () =>
                setData(await window.multiPublish.retryTask(t.id))
              }
            >
              重新发布
            </Button>
          )}
          {t.status==="manual_required" && (
            <Button type="primary" onClick={() => openTask(t)}>
              打开发布页
            </Button>
          )}
          {["manual_required","submission_unconfirmed","schedule_unconfirmed"].includes(t.status) && (
            <Button
              onClick={async () =>
                setData(await window.multiPublish.completeTask(t.id))
              }
            >
              标记成功
            </Button>
          )}
          {["manual_required","submission_unconfirmed","schedule_unconfirmed"].includes(t.status) && (
            <Button
              danger
              onClick={() => {
                setFailTask(t);
                setReason("");
              }}
            >
              标记失败
            </Button>
          )}
        </Space>
      ),
    },
  ];
  return (
    <>
      <Card title="发布记录">
        <Table
          rowKey="id"
          dataSource={drafts}
          columns={cols}
          pagination={{ pageSize: 8 }}
          locale={{ emptyText: "暂无发布记录" }}
        />
      </Card>
      <Modal
        title={"发布详情：" + (detail?.title || "")}
        width={1100}
        open={!!detail}
        footer={null}
        onCancel={() => setDetail(undefined)}
      >
        <Table
          rowKey="id"
          dataSource={detailTasks}
          columns={detailCols}
          pagination={false}
          tableLayout="fixed"
          scroll={{ x: 940 }}
        />
      </Modal>
      <Modal
        title="填写发布失败原因"
        open={!!failTask}
        okText="确认失败"
        cancelText="取消"
        onCancel={() => setFailTask(undefined)}
        onOk={async () => {
          if (!failTask) return;
          setData(await window.multiPublish.failTask(failTask.id, reason));
          setFailTask(undefined);
        }}
      >
        <Input.TextArea
          rows={4}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="例如：登录过期、平台审核拦截、上传超时"
        />
      </Modal>
    </>
  );
}
export default function App() {
  return (
    <AntApp>
      <Main />
    </AntApp>
  );
}

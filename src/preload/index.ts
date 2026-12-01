import { contextBridge, ipcRenderer } from "electron";
import type {TeamViewerPlatform} from '../shared/team-stats';
import type { InboxData, InboxKind } from '../shared/inbox';
import type {
  AccountInput,
  AccountSelections,
  BrowserBounds,
  ContentType,
  PublishDraft,
} from "../shared/types";
contextBridge.exposeInMainWorld("multiPublish", {
  getTeamStats: () => ipcRenderer.invoke('team:get'),
  saveProduction: (input:import('../shared/team-production').SaveProduction) => ipcRenderer.invoke('team:production:save',input),
  assignProduction: (post:import('../shared/team-production').PostIdentity,id:string) => ipcRenderer.invoke('team:production:assign',post,id),
  removeProduction: (id:string) => ipcRenderer.invoke('team:production:remove',id),
  openTeamWork: (post:import('../shared/team-production').PostIdentity) => ipcRenderer.invoke('team:work:open',post),
  teamGuide: (platform:'douyin'|'kuaishou') => ipcRenderer.invoke('team:guide',platform),
  configureTeamService: (address:string,key:string) => ipcRenderer.invoke('team:configure',address,key),
  teamInviteAction: (id:string,action:'qr'|'copy') => ipcRenderer.invoke('team:invite-action',id,action),
  setTeamViewer: (id:string,platform?:TeamViewerPlatform) => ipcRenderer.invoke('team:public-viewer',id,platform),
  openTeamViewerProfile: (id:string) => ipcRenderer.invoke('team:viewer-profile',id),
  addTeamSource: (input:import('../shared/team-stats').TeamConnect) => ipcRenderer.invoke('team:add',input),
  authorizeTeamSource: (id:string) => ipcRenderer.invoke('team:authorize',id),
  syncTeamSource: (id:string) => ipcRenderer.invoke('team:sync',id),
  renameTeamSource: (id:string,name:string) => ipcRenderer.invoke('team:rename',id,name),
  removeTeamSource: (id:string) => ipcRenderer.invoke('team:remove',id),
  chooseTeamFolder: () => ipcRenderer.invoke('team:folder'),
  onTeamStatsChanged: (callback:()=>void) => {const fn=()=>callback();ipcRenderer.on('team:changed',fn);return ()=>ipcRenderer.removeListener('team:changed',fn)},
  getData: () => ipcRenderer.invoke("data:get"),
  updateAction:(action?:import('../shared/software-update').UpdateAction)=>ipcRenderer.invoke('updates:action',action),
  onUpdateChanged:(fn:(s:import('../shared/software-update').SoftwareUpdate)=>void)=>{
    const listener=(_e:Electron.IpcRendererEvent,s:import('../shared/software-update').SoftwareUpdate)=>fn(s);
    ipcRenderer.on('updates:changed',listener);return ()=>ipcRenderer.removeListener('updates:changed',listener);
  },
  getVersion: () => ipcRenderer.invoke("app:version"),
  continuePublish: (draft:Omit<PublishDraft,'id'|'createdAt'>) => ipcRenderer.invoke('publish:continue',draft),
  prepareReview: (draft:Omit<PublishDraft,'id'|'createdAt'>) => ipcRenderer.invoke('review:prepare',draft),
  openReview: (id:string) => ipcRenderer.invoke('review:open',id),
  approveReview: (id:string) => ipcRenderer.invoke('review:approve',id),
  cancelReview: (id:string) => ipcRenderer.invoke('review:cancel',id),
  publishReviews: (ids:string[]) => ipcRenderer.invoke('review:publish',ids),
  getInbox: () => ipcRenderer.invoke('inbox:get'),
  syncInbox: (accountId?: string) => ipcRenderer.invoke('inbox:sync',accountId),
  setInboxSettings: (patch: Partial<InboxData['settings']>) => ipcRenderer.invoke('inbox:settings',patch),
  updateInboxEntry: (id: string, patch: {unread?:boolean;replyDraft?:string;resolveUncertain?:boolean}) => ipcRenderer.invoke('inbox:update',id,patch),
  markInboxRead: () => ipcRenderer.invoke('inbox:read-all'),
  openInboxEntry: (id: string) => ipcRenderer.invoke('inbox:open',id),
  openInboxChannel: (accountId: string, kind: InboxKind) => ipcRenderer.invoke('inbox:channel',accountId,kind),
  replyInbox: (id: string, text: string) => ipcRenderer.invoke('inbox:reply',id,text),
  onInboxChanged: (callback: () => void) => { const listener=()=>callback();ipcRenderer.on('inbox:changed',listener);return ()=>ipcRenderer.removeListener('inbox:changed',listener); },
  onInboxShow: (callback: () => void) => { const listener=()=>callback();ipcRenderer.on('inbox:show',listener);return ()=>ipcRenderer.removeListener('inbox:show',listener); },
  getRecovery: () => ipcRenderer.invoke("data:recovery"),
  addAccount: (x: AccountInput) => ipcRenderer.invoke("account:add", x),
  removeAccount: (id: string) => ipcRenderer.invoke("account:remove", id),
  setAccountSelection: (type: ContentType, accountIds: string[]) =>
    ipcRenderer.invoke("account:selection", type, accountIds),
  showBrowser: (id: string, target?: "home" | "publish") =>
    ipcRenderer.invoke("browser:show", id, target),
  hideBrowser: () => ipcRenderer.invoke("browser:hide"),
  closeBrowser: (id: string) => ipcRenderer.invoke("browser:close", id),
  setBrowserBounds: (b: BrowserBounds) =>
    ipcRenderer.invoke("browser:bounds", b),
  browserNavigate: (a: "back" | "forward" | "reload" | "home", id: string) =>
    ipcRenderer.invoke("browser:navigate", a, id),
  pickFiles: (k: "video" | "images" | "cover") =>
    ipcRenderer.invoke("file:pick", k),
  videoVersion: (file:string)=>ipcRenderer.invoke("video:version",file),
  extractCover: (videoPath: string) =>
    ipcRenderer.invoke("video:cover", videoPath).then((result) => {
      if (!result?.ok) throw new Error(result?.error || "封面提取失败");
      return { path: result.path, dataUrl: result.dataUrl };
    }),
  createPublish: (d: Omit<PublishDraft, "id" | "createdAt">) =>
    ipcRenderer.invoke("publish:create", d),
  autoPublish: (draftId: string) => ipcRenderer.invoke("publish:auto", draftId),
  openTask: (id: string) => ipcRenderer.invoke("task:open", id),
  retryTask: (id: string) => ipcRenderer.invoke("task:retry", id),
  completeTask: (id: string) => ipcRenderer.invoke("task:complete", id),
  failTask: (id: string, reason: string) =>
    ipcRenderer.invoke("task:fail", id, reason),
  onDataChanged: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("data:changed", listener);
    return () => ipcRenderer.removeListener("data:changed", listener);
  },
});

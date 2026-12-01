import type {
  AccountInput,
  AppData,
  BrowserBounds,
  ContentType,
  PublishDraft,
} from "../../shared/types";
import type { InboxData, InboxKind, InboxOpenResult, InboxReplyResult } from '../../shared/inbox';
declare global {
  interface Window {
    multiPublish: {
      updateAction(action?:import('../../shared/software-update').UpdateAction):Promise<import('../../shared/software-update').SoftwareUpdate>;
      onUpdateChanged(fn:(s:import('../../shared/software-update').SoftwareUpdate)=>void):()=>void;
      getData(): Promise<AppData>;
      getVersion(): Promise<string>;
      continuePublish(draft:Omit<PublishDraft,'id'|'createdAt'>):Promise<{data:AppData;outcomes:{accountId:string;started:boolean;message:string}[]}>;
      prepareReview(draft:Omit<PublishDraft,'id'|'createdAt'>):Promise<AppData>;
      openReview(id:string):Promise<AppData>;
      approveReview(id:string):Promise<AppData>;
      cancelReview(id:string):Promise<AppData>;
      publishReviews(ids:string[]):Promise<AppData>;
      getInbox(): Promise<InboxData>;
      getTeamStats():Promise<import('../../shared/team-stats').TeamView>;
      saveProduction(input:import('../../shared/team-production').SaveProduction):Promise<string>;
      assignProduction(post:import('../../shared/team-production').PostIdentity,id:string):Promise<void>;
      removeProduction(id:string):Promise<void>;
      openTeamWork(post:import('../../shared/team-production').PostIdentity):Promise<void>;
      teamGuide(platform:'douyin'|'kuaishou'):Promise<void>;
      configureTeamService(address:string,key:string):Promise<void>;
      teamInviteAction(id:string,action:'qr'|'copy'):Promise<void>;
      setTeamViewer(id:string,platform?:import('../../shared/team-stats').TeamViewerPlatform):Promise<void>;
      openTeamViewerProfile(id:string):Promise<void>;
      addTeamSource(input:import('../../shared/team-stats').TeamConnect):Promise<string>;
      authorizeTeamSource(id:string):Promise<import('../../shared/team-stats').TeamInvite>;
      syncTeamSource(id:string):Promise<void>;
      renameTeamSource(id:string,name:string):Promise<void>;
      removeTeamSource(id:string):Promise<void>;
      chooseTeamFolder():Promise<void>;
      onTeamStatsChanged(callback:()=>void):()=>void;
      syncInbox(accountId?: string): Promise<InboxData>;
      setInboxSettings(patch: Partial<InboxData['settings']>): Promise<InboxData>;
      updateInboxEntry(id: string, patch: {unread?:boolean;replyDraft?:string;resolveUncertain?:boolean}): Promise<InboxData>;
      markInboxRead(): Promise<InboxData>;
      openInboxEntry(id: string): Promise<InboxOpenResult>;
      openInboxChannel(accountId: string, kind: InboxKind): Promise<void>;
      replyInbox(id: string, text: string): Promise<InboxReplyResult>;
      onInboxChanged(callback: () => void): () => void;
      onInboxShow(callback: () => void): () => void;
      getRecovery(): Promise<{
        recovered: boolean;
        source: "primary" | "backup" | "temporary" | "empty";
        warning?: string;
      }>;
      addAccount(x: AccountInput): Promise<AppData>;
      removeAccount(id: string): Promise<AppData>;
      setAccountSelection(
        type: ContentType,
        accountIds: string[],
      ): Promise<AppData>;
      showBrowser(id: string, target?: "home" | "publish"): Promise<void>;
      hideBrowser(): Promise<void>;
      closeBrowser(id: string): Promise<void>;
      setBrowserBounds(b: BrowserBounds): Promise<void>;
      browserNavigate(
        a: "back" | "forward" | "reload" | "home",
        id: string,
      ): Promise<void>;
      pickFiles(k: "video" | "images" | "cover"): Promise<string[]>;
      videoVersion(file:string):Promise<{sha256:string;modifiedAt:number}>;
      extractCover(
        videoPath: string,
      ): Promise<{ path: string; dataUrl: string } | undefined>;
      createPublish(
        d: Omit<PublishDraft, "id" | "createdAt">,
      ): Promise<AppData>;
      autoPublish(draftId: string): Promise<AppData>;
      openTask(id: string): Promise<AppData>;
      retryTask(id: string): Promise<AppData>;
      completeTask(id: string): Promise<AppData>;
      failTask(id: string, reason: string): Promise<AppData>;
      onDataChanged(callback: () => void): () => void;
    };
  }
}
export {};

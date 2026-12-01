export type Platform =
  | "douyin"
  | "kuaishou"
  | "xiaohongshu"
  | "toutiao"
  | "weixin"
  | "bilibili"
  | "qqmedia"
  | "baijiahao";
export type LoginStatus = "checking" | "logged_in" | "logged_out";
export interface Account {
  id: string;
  platform: Platform;
  name: string;
  remark?: string;
  createdAt: string;
  lastOpenedAt?: string;
  loginStatus: LoginStatus;
}
export type ContentType = "video" | "image_text";
export type AccountSelections = Partial<Record<ContentType, string[]>>;
export type DouyinSyncTarget = "toutiao" | "fanqie" | "dongchedi";
export interface PlatformPublishOptions {
  title?: string;
  description?: string;
  topics?: string[];
  coverPath?: string;
  declareOriginal?: boolean;
  baijiahaoAiGenerated?: boolean;
  baijiahaoDeclaration?: import('./baijiahao-declaration').BaijiahaoDeclaration;
  advancedFeatures?: import('./advanced-features').AdvancedFeature[];
}
export type PlatformOptions = Partial<Record<Platform, PlatformPublishOptions>>;
export type TaskStatus =
  | "pending"
  | "awaiting_review"
  | "review_ready"
  | "review_expired"
  | "opening"
  | "uploading"
  | "publishing"
  | "manual_required"
  | "success"
  | "scheduled"
  | "schedule_unconfirmed"
  | "submission_unconfirmed"
  | "failed";
export interface PublishDraft {
  id: string;
  type: ContentType;
  title: string;
  description: string;
  topics: string[];
  mediaPaths: string[];
  videoVersion?: { sha256:string; modifiedAt:number };
  coverPath?: string;
  /** 百家号专用横版副本；其他平台继续使用 coverPath。 */
  baijiahaoCoverPath?: string;
  accountIds: string[];
  /** 抖音/小红书/视频号发布时勾选“声明原创” */
  declareOriginal?: boolean;
  /** 仅在用户主动勾选时设置百家号 AI 声明。 */
  baijiahaoAiGenerated?: boolean;
  /** 抖音发布时同步发送到的平台（需已在抖音绑定对应账号） */
  douyinSyncTargets?: DouyinSyncTarget[];
  /** Only explicitly customized values override the shared content. */
  platformOptions?: PlatformOptions;
  /** Absolute instant; uploaded now and scheduled by the platform, never a local timer. */
  publishAt?: string;
  createdAt: string;
}
export interface PublishTask {
  id: string;
  draftId: string;
  accountId: string;
  platform: Platform;
  title: string;
  submitStartedAt?: string;
  status: TaskStatus;
  message: string;
  createdAt: string;
  updatedAt: string;
}
export interface AppData {
  accounts: Account[];
  drafts: PublishDraft[];
  tasks: PublishTask[];
  accountSelections: AccountSelections;
}
export interface AccountInput {
  platform: Platform;
}
export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

import "./local-paths";
import {registerUpdates} from "./software-update";
import { app, BrowserWindow, dialog, ipcMain, Menu, shell, WebContentsView } from "electron";
import { validateBaijiahaoDraft } from "./baijiahao";
import {requireBaijiahaoDeclaration} from '../shared/baijiahao-declaration';
import { prepareBaijiahaoCover } from "./baijiahao-cover";
import { findSuccessfulPublication, recoverInterruptedTask, PublishTaskQueue } from "./publish-dedup";
import {readVideoVersion} from "./video-version";
import {accountPublishFlow, legacyVideoChanged, protectedStatuses, publicationIssues, type PublishInput} from '../shared/publish-flow';
import {PublishFlowDispatcher} from './publish-flow-dispatch';
import {REVIEW_SHUTDOWN_MESSAGE} from './review-sessions';
import { draftForPlatform, parsePlatformOptions } from '../shared/platform-options';
import { validatePublishAt } from '../shared/publish-schedule';
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegStatic from "ffmpeg-static";
import { resolveFfmpegBinary } from "./ffmpeg";
import { JsonStore } from "./store";
import { BrowserManager, chromeUserAgent } from "./browser-manager";
import { InboxManager } from './inbox-manager';
import { TeamStatsManager } from './team-manager';
import { TeamServiceClient } from './team-service-client';
import type { TeamConnect, TeamViewerPlatform } from '../shared/team-stats';
import type {PostIdentity,SaveProduction} from '../shared/team-production';
import { InboxTray } from './inbox-tray';
import type { InboxKind } from '../shared/inbox';
import { attachWindowDiagnostics } from "./runtime-guard";
import { platformMap } from "../shared/platforms";
import type {
  AccountInput,
  BrowserBounds,
  PublishDraft,
  PublishTask,
} from "../shared/types";
// The publisher intentionally stays off-screen. Keep its cover canvas painting
// on Windows; native occlusion otherwise stalls Douyin's cover export/save.
if (process.platform === "win32") {
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  const disabledFeatures = new Set(app.commandLine.getSwitchValue("disable-features").split(",").filter(Boolean));
  disabledFeatures.add("CalculateNativeWinOcclusion");
  app.commandLine.appendSwitch("disable-features", [...disabledFeatures].join(","));
}
const dir = path.dirname(fileURLToPath(import.meta.url));
let win: BrowserWindow | null = null;
let browsers: BrowserManager | null = null;
let inbox: InboxManager | null = null;
let team: TeamStatsManager | null = null;
let inboxTray: InboxTray | null = null;
let quittingAfterSessionFlush = false;
const store = new JsonStore();
const execFileAsync = promisify(execFile);
let verifiedFfmpegBinary: string | undefined;
async function getFfmpegBinary() {
  if (verifiedFfmpegBinary) return verifiedFfmpegBinary;
  const binary = resolveFfmpegBinary({
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    importedPath: ffmpegStatic,
    envPath: process.env.FFMPEG_PATH,
  });
  try {
    await execFileAsync(binary, ["-version"], {
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 1024 * 1024,
    });
    verifiedFfmpegBinary = binary;
    return binary;
  } catch (error) {
    throw new Error(
      "FFmpeg 启动失败：" +
        binary +
        "；" +
        (error instanceof Error ? error.message : String(error)),
    );
  }
}
async function extractVideoCover(videoPath: string) {
  const coverDir = path.join(app.getPath("userData"), "covers");
  await fs.mkdir(coverDir, { recursive: true });
  const output = path.join(coverDir, randomUUID() + ".jpg");
  const input = await fs.stat(videoPath).catch(() => undefined);
  if (!input?.isFile() || input.size <= 0)
    throw new Error("视频文件不存在或为空：" + videoPath);
  const binary = await getFfmpegBinary();
  let lastError: unknown;
  for (const position of ["0.1", "1"]) {
    try {
      await execFileAsync(
        binary,
        [
          "-y",
          "-ss",
          position,
          "-i",
          videoPath,
          "-frames:v",
          "1",
          "-update",
          "1",
          "-vf",
          "scale=1280:-2",
          "-q:v",
          "2",
          output,
        ],
        { windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 },
      );
      const stat = await fs.stat(output);
      if (stat.size > 0) {
        const bytes = await fs.readFile(output);
        return {
          path: output,
          dataUrl: "data:image/jpeg;base64," + bytes.toString("base64"),
        };
      }
    } catch (error) {
      lastError = error;
      await fs.rm(output, { force: true }).catch(() => undefined);
    }
  }
  throw new Error(
    "首帧封面提取失败：" +
      (lastError instanceof Error ? lastError.message : String(lastError)),
  );
}
async function runCoverSelfTest() {
  const videoPath = process.env.MULTIPUBLISH_COVER_SELF_TEST;
  if (!videoPath) return false;
  const reportPath =
    process.env.MULTIPUBLISH_COVER_SELF_TEST_RESULT ||
    path.join(app.getPath("temp"), "multipublish-cover-self-test.json");
  try {
    const binary = await getFfmpegBinary();
    const result = await extractVideoCover(videoPath);
    await fs.writeFile(
      reportPath,
      JSON.stringify(
        {
          ok: true,
          binary,
          videoPath,
          coverPath: result.path,
          coverBytes: (await fs.stat(result.path)).size,
          createdAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      "utf8",
    );
    app.exit(0);
  } catch (error) {
    await fs
      .writeFile(
        reportPath,
        JSON.stringify(
          {
            ok: false,
            videoPath,
            error: error instanceof Error ? error.message : String(error),
            createdAt: new Date().toISOString(),
          },
          null,
          2,
        ),
        "utf8",
      )
      .catch(() => undefined);
    app.exit(1);
  }
  return true;
}
async function runPublishSelfTest() {
  const platform = process.env.MULTIPUBLISH_PUBLISH_SELF_TEST_PLATFORM as
    PublishDraft["accountIds"][number] | undefined;
  if (!platform) return false;
  const reportPath =
    process.env.MULTIPUBLISH_PUBLISH_SELF_TEST_RESULT ||
    path.join(app.getPath("temp"), "multipublish-publish-self-test.json");
  const draftId = process.env.MULTIPUBLISH_PUBLISH_SELF_TEST_DRAFT_ID;
  const data = store.get();
  const account = data.accounts.find((item) => item.platform === platform);
  const draft = draftId
    ? data.drafts.find((item) => item.id === draftId)
    : data.drafts.find((item) => item.accountIds.includes(account?.id || ""));
  const progress: Array<{ status: string; message: string; at: string }> = [];
  let testWindow: BrowserWindow | undefined;
  let manager: BrowserManager | undefined;
  try {
    if (!account) throw new Error("找不到平台账号：" + platform);
    if (!draft) throw new Error("找不到可发布草稿");
    testWindow = new BrowserWindow({
      // 对照实验：显式显示并聚焦一个前台窗口，模拟用户 GUI 主窗口
      // 抢焦点的情况（离屏发布窗口因此失焦）
      show: process.env.MULTIPUBLISH_SELF_TEST_FOREGROUND === "1",
      width: 320,
      height: 240,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    if (process.env.MULTIPUBLISH_SELF_TEST_FOREGROUND === "1")
      testWindow.focus();
    manager = new BrowserManager(testWindow, async () => undefined);
    const result = await manager.autoPublish(
      account,
      draft,
      async (status, message) => {
        progress.push({ status, message, at: new Date().toISOString() });
        console.log("publish-self-test", platform, status, message);
      },
    );
    await fs.writeFile(
      reportPath,
      JSON.stringify(
        {
          ok: result.status === "success",
          platform,
          accountId: account.id,
          draftId: draft.id,
          result,
          progress,
          createdAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      "utf8",
    );
    app.exit(result.status === "success" ? 0 : 2);
  } catch (error) {
    await fs
      .writeFile(
        reportPath,
        JSON.stringify(
          {
            ok: false,
            platform,
            draftId,
            error: error instanceof Error ? error.message : String(error),
            progress,
            createdAt: new Date().toISOString(),
          },
          null,
          2,
        ),
        "utf8",
      )
      .catch(() => undefined);
    app.exit(1);
  } finally {
    manager?.destroy();
    if (testWindow && !testWindow.isDestroyed()) testWindow.destroy();
  }
  return true;
}
// 并发回归自测：同时开多个离屏发布窗口（与 publish:auto 的 3 worker
// 等价），用于复现/验证"单平台自测全绿、多平台并发失败"的环境差异。
async function runMultiPublishSelfTest() {
  const list = process.env.MULTIPUBLISH_PUBLISH_SELF_TEST_MULTI;
  if (!list) return false;
  const reportPath =
    process.env.MULTIPUBLISH_PUBLISH_SELF_TEST_RESULT ||
    path.join(app.getPath("temp"), "multipublish-multi-self-test.json");
  const draftId = process.env.MULTIPUBLISH_PUBLISH_SELF_TEST_DRAFT_ID;
  const platforms = list.split(",").map((item) => item.trim()).filter(Boolean);
  const data = store.get();
  const draft = draftId
    ? data.drafts.find((item) => item.id === draftId)
    : undefined;
  const results = await Promise.all(
    platforms.map(async (platform) => {
      const account = data.accounts.find((item) => item.platform === platform);
      let testWindow: BrowserWindow | undefined;
      let manager: BrowserManager | undefined;
      try {
        if (!account) throw new Error("找不到平台账号：" + platform);
        if (!draft) throw new Error("找不到草稿");
        testWindow = new BrowserWindow({
          show: false,
          width: 320,
          height: 240,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        });
        manager = new BrowserManager(testWindow, async () => undefined);
        const result = await manager.autoPublish(
          account,
          draft,
          async (status, message) =>
            console.log("multi-self-test", platform, status, message),
        );
        return { platform, ...result };
      } catch (error) {
        return {
          platform,
          status: "failed",
          message: String(error),
        };
      } finally {
        manager?.destroy();
        if (testWindow && !testWindow.isDestroyed()) testWindow.destroy();
      }
    }),
  );
  const report = {
    ok: results.every((item) => item.status === "success"),
    platforms,
    draftId,
    results,
    createdAt: new Date().toISOString(),
  };
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");
  app.exit(report.ok ? 0 : 2);
  return true;
}
async function runInspectSelfTest() {
  const platform = process.env.MULTIPUBLISH_INSPECT_SELF_TEST_PLATFORM;
  if (!platform) return false;
  const reportPath =
    process.env.MULTIPUBLISH_INSPECT_SELF_TEST_RESULT ||
    path.join(app.getPath("temp"), "multipublish-inspect-self-test.json");
  const data = store.get();
  const account = data.accounts.find((item) => item.platform === platform);
  const lastSuccessfulTask = account
    ? data.tasks.find(
        (item) =>
          item.accountId === account.id &&
          item.status === "success" &&
          item.title.trim(),
      )
    : undefined;
  const draft =
    (lastSuccessfulTask &&
      data.drafts.find((item) => item.id === lastSuccessfulTask.draftId)) ||
    data.drafts.find((item) => item.accountIds.includes(account?.id || ""));
  let inspectWindow: BrowserWindow | undefined;
  try {
    if (!account) throw new Error("找不到平台账号：" + platform);
    inspectWindow = new BrowserWindow({
      show: false,
      width: 1280,
      height: 900,
      webPreferences: {
        session: (await import("electron")).session.fromPartition(
          "persist:account-" + account.id,
        ),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    const wc = inspectWindow.webContents;
    wc.setUserAgent(chromeUserAgent);
    const inspectUrl =
      account.platform === "bilibili"
        ? "https://member.bilibili.com/platform/upload-manager/article"
        : account.platform === "douyin"
          ? "https://creator.douyin.com/creator-micro/content/manage"
          : account.platform === "weixin"
            ? "https://channels.weixin.qq.com/platform/post/list"
          : platformMap[account.platform].homeUrl;
    await wc.loadURL(inspectUrl).catch((error) => {
      if (!/ERR_ABORTED/.test(String(error))) throw error;
    });
    await new Promise((resolve) => setTimeout(resolve, 7000));
    if (account.platform === "xiaohongshu") {
      await wc.executeJavaScript(
        "(()=>{const visible=e=>!!e&&e.offsetParent!==null;const nodes=[...document.querySelectorAll('a,button,[role=button],div,span')].filter(e=>visible(e)&&(e.textContent||'').trim()==='笔记管理');nodes.sort((a,b)=>(a.getBoundingClientRect().width*a.getBoundingClientRect().height)-(b.getBoundingClientRect().width*b.getBoundingClientRect().height));const label=nodes[0];if(!label)return false;(label.closest('a,button,[role=button]')||label).click();return true})()",
      );
      await new Promise((resolve) => setTimeout(resolve, 7000));
    }
    const artifactDir = path.join(app.getPath("userData"), "task-artifacts");
    await fs.mkdir(artifactDir, { recursive: true });
    const screenshotPath = path.join(
      artifactDir,
      "inspect-" + account.platform + "-" + Date.now() + ".png",
    );
    await fs.writeFile(screenshotPath, (await wc.capturePage()).toPNG());
    const snapshot = await wc.executeJavaScript(
      "(()=>{const text=(document.body?.innerText||'').slice(0,30000);return{url:location.href,title:document.title,text,login:/扫码登录|手机号登录|验证码登录|短信登录|密码登录|立即登录/.test(text)||location.pathname.includes('/login')||location.pathname.includes('/auth')}})()",
    );
    const frameSnapshots = (await Promise.all(
      wc.mainFrame.framesInSubtree.map((frame) =>
        frame
          .executeJavaScript(
            "(()=>{const text=(document.body?.innerText||'').slice(0,30000);return{url:location.href,text,login:/扫码登录|手机号登录|验证码登录|短信登录|密码登录|立即登录/.test(text)||location.pathname.includes('/login')||location.pathname.includes('/auth')}})()",
          )
          .catch(() => ({ url: "", text: "", login: false })),
      ),
    )) as Array<{ url: string; text: string; login: boolean }>;
    const combinedText = [
      snapshot.text,
      ...frameSnapshots.map((frame) => frame.text),
    ].join("\n");
    const expectedTitle =
      process.env.MULTIPUBLISH_INSPECT_SELF_TEST_TITLE?.trim() ||
      lastSuccessfulTask?.title ||
      draft?.title ||
      "";
    const candidates =
      account.platform === "weixin"
        ? [expectedTitle]
        : [
            expectedTitle,
            Array.from(expectedTitle).slice(0, 30).join(""),
            Array.from(expectedTitle).slice(0, 20).join(""),
            Array.from(expectedTitle).slice(0, 16).join(""),
            Array.from(expectedTitle).slice(0, 12).join(""),
          ].filter((value) => value.length >= 8);
    const normalize = (value: string) =>
      value
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, "");
    const normalizedText = normalize(combinedText);
    const foundTitle = candidates.some(
      (value) =>
        combinedText.includes(value) ||
        normalizedText.includes(normalize(value)),
    );
    const ok =
      !snapshot.login &&
      !frameSnapshots.some((frame) => frame.login) &&
      foundTitle;
    await fs.writeFile(
      reportPath,
      JSON.stringify(
        {
          ok,
          platform,
          url: snapshot.url,
          pageTitle: snapshot.title,
          expectedTitle,
          foundTitle,
          login: snapshot.login,
          text: combinedText,
          screenshotPath,
          createdAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      "utf8",
    );
    app.exit(ok ? 0 : 2);
  } catch (error) {
    await fs
      .writeFile(
        reportPath,
        JSON.stringify(
          {
            ok: false,
            platform,
            error: error instanceof Error ? error.message : String(error),
            createdAt: new Date().toISOString(),
          },
          null,
          2,
        ),
        "utf8",
      )
      .catch(() => undefined);
    app.exit(1);
  } finally {
    if (inspectWindow && !inspectWindow.isDestroyed()) inspectWindow.destroy();
  }
  return true;
}
/**
 * 视图竞态回归自测：复现 2026-11-05"小红书登录页盖住发布记录页"。
 * 契约：
 * 1) show() 进行中用户切页（hide）→ 过期 show 不得把控件挂回主窗口；
 * 2) hide 之后的重新 show 必须正常挂载（账号页功能不受护栏影响）。
 */
// B站创作声明补选的独立验证：只打开投稿页，调用生产方法定位并点击
// "内容无需标注"，记录点击前后的 DOM，不上传、不发布任何内容。
async function runBilibiliDeclarationProbe() {
  if (process.env.MULTIPUBLISH_BILIBILI_DECLARATION_PROBE !== "1")
    return false;
  const reportPath =
    process.env.MULTIPUBLISH_BILIBILI_DECLARATION_PROBE_RESULT ||
    path.join(app.getPath("temp"), "multipublish-bilibili-declaration.json");
  let testWindow: BrowserWindow | undefined;
  try {
    const account = store.get().accounts.find((item) => item.platform === "bilibili");
    if (!account) throw new Error("找不到 B站账号");
    testWindow = new BrowserWindow({
      show: false,
      width: 1440,
      height: 900,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    const manager = new BrowserManager(testWindow, async () => undefined);
    await manager.show(account, "publish");
    const view = testWindow.contentView.children[0] as
      | WebContentsView
      | undefined;
    if (!view) throw new Error("投稿页视图未挂载");
    const wc = view.webContents;
    // 投稿页可能停在上传 landing（"本地浏览器存在1个未提交的视频"），
    // 此时表单未渲染、没有创作声明；点"继续编辑"恢复草稿进表单再探测。
    // SPA 渲染有延迟，每轮都重试点击并重新检查
    let ready = false;
    let resumed = false;
    for (let i = 0; i < 45; i++) {
      resumed =
        ((await wc
          .executeJavaScript(
            "(()=>{const all=root=>{const r=[];for(const e of root.querySelectorAll('*')){r.push(e);if(e.shadowRoot)r.push(...all(e.shadowRoot))}return r};const c=all(document).filter(e=>{const t=(e.textContent||'').trim();return t.includes('继续编辑')&&t.length<20&&e.children.length<4});c.sort((a,b)=>{const ar=a.getBoundingClientRect(),br=b.getBoundingClientRect();return ar.width*ar.height-br.width*br.height});if(!c[0])return false;(c[0].closest('button,[role=button]')||c[0]).click();return true})()",
          )
          .catch(() => false)) as boolean) || resumed;
      ready = (await wc
        .executeJavaScript("/创作声明/.test(document.body?.innerText||'')")
        .catch(() => false)) as boolean;
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    const before = (await wc
      .executeJavaScript("(document.body?.innerText||'').slice(-400)")
      .catch(() => "")) as string;
    const declarationDom = await wc
      .executeJavaScript(
        "(()=>{const all=root=>{const r=[];for(const e of root.querySelectorAll('*')){r.push(e);if(e.shadowRoot)r.push(...all(e.shadowRoot))}return r};const i=all(document).find(e=>e.tagName==='INPUT'&&/创作声明/.test(e.placeholder||''));if(!i)return{found:false,inputs:all(document).filter(e=>e.tagName==='INPUT').map(e=>({p:e.placeholder||'',v:e.value||''})).slice(0,30)};let p=i;for(let k=0;k<4&&p.parentElement;k++)p=p.parentElement;return{found:true,input:i.outerHTML.slice(0,800),area:p.outerHTML.slice(0,5000),text:(p.innerText||'').slice(0,800)}})()",
      )
      .catch((error) => String(error));
    const outcome = await manager.selectBilibiliDeclaration(wc);
    const report = {
      ok: ready && !!(outcome as { found?: boolean }).found,
      ready,
      resumed,
      outcome,
      url: wc.getURL(),
      bodyTail: before,
      declarationDom,
      createdAt: new Date().toISOString(),
    };
    await fs.writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");
    app.exit(report.ok ? 0 : 2);
  } catch (error) {
    await fs.writeFile(
      reportPath,
      JSON.stringify({ ok: false, error: String(error) }, null, 2),
      "utf8",
    );
    app.exit(2);
  }
  return true;
}
async function runViewRaceSelfTest() {
  if (!process.env.MULTIPUBLISH_VIEW_RACE_SELF_TEST) return false;
  const reportPath =
    process.env.MULTIPUBLISH_VIEW_RACE_SELF_TEST_RESULT ||
    path.join(app.getPath("temp"), "multipublish-view-race-self-test.json");
  let testWindow: BrowserWindow | undefined;
  let manager: BrowserManager | undefined;
  const report = (result: Record<string, unknown>) =>
    fs.writeFile(reportPath, JSON.stringify(result, null, 2), "utf8");
  try {
    const data = store.get();
    const platform = process.env.MULTIPUBLISH_VIEW_RACE_SELF_TEST_PLATFORM;
    const account = data.accounts.find((a) =>
      platform ? a.platform === platform : a.platform === "xiaohongshu",
    );
    if (!account) throw new Error("找不到自测平台账号");
    testWindow = new BrowserWindow({ show: false, width: 1280, height: 900 });
    manager = new BrowserManager(testWindow, async () => undefined);
    // 第一步：发起 show 但不等待（模拟小红书探针/任何 await 造成的窗口期）
    const firstShow = manager.show(account, "home");
    await new Promise((resolve) => setTimeout(resolve, 300));
    // 第二步：窗口期内用户切页 → hide
    await manager.hide();
    await firstShow.catch((error) => String(error));
    const childrenAfterHide = testWindow.contentView.children.length;
    // 第三步：hide 之后的重新 show（用户再点账号）必须正常挂载
    await manager.show(account, "home");
    const childrenAfterReshow = testWindow.contentView.children.length;
    const ok = childrenAfterHide === 0 && childrenAfterReshow === 1;
    await report({
      ok,
      platform: account.platform,
      childrenAfterHide,
      childrenAfterReshow,
      createdAt: new Date().toISOString(),
    });
    app.exit(ok ? 0 : 2);
  } catch (error) {
    await report({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      createdAt: new Date().toISOString(),
    }).catch(() => undefined);
    app.exit(1);
  } finally {
    if (testWindow && !testWindow.isDestroyed()) testWindow.destroy();
  }
  return true;
}
async function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: "#f4f7fb",
    title: "多平台发布助手",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(dir, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  attachWindowDiagnostics(win);
  if(!team){
    team=new TeamStatsManager(new TeamServiceClient(),()=>store.get().drafts,()=>{if(win&&!win.isDestroyed())win.webContents.send('team:changed')},undefined,()=>store.get().accounts);
    await team.load();
  }
  if(!inbox){
    inbox=new InboxManager(()=>store.get().accounts,()=>{if(win&&!win.isDestroyed())win.webContents.send('inbox:changed');inboxTray?.refresh()},()=>{if(win){if(win.isMinimized())win.restore();win.show();win.focus();win.webContents.send('inbox:show')}});
    await inbox.load();
  }
  browsers = new BrowserManager(win, async (id, update) => {
    let changed = false;
    await store.update((d) => {
      const account = d.accounts.find((x) => x.id === id);
      if (!account) return;
      changed = Object.entries(update).some(
        ([key, value]) => account[key as keyof typeof account] !== value,
      );
      if (changed) Object.assign(account, update);
    });
    if (changed) win?.webContents.send("data:changed");
  });
  if (process.env.ELECTRON_RENDERER_URL)
    await win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else await win.loadFile(path.join(dir, "../../dist/index.html"));
  if(!process.env.MULTIPUBLISH_LOCAL_SMOKE&&!process.env.MULTIPUBLISH_INBOX_QA){
    inboxTray=new InboxTray(win,inbox,()=>quittingAfterSessionFlush);
    inbox.start();
    team.start();
  }
  win.on("closed", () => {
    // Windows exits after its last window closes. Keep the browser manager alive
    // until before-quit so its persistent login partitions can finish flushing.
    if (process.platform === "darwin") {
      void browsers?.destroy();
      browsers = null;
    }
    win = null;
  });
}
function ipc() {
  const taskQueue = new PublishTaskQueue();
  registerUpdates(()=>win,()=>!taskQueue.busy&&!store.get().tasks.some(t=>['awaiting_review','review_ready'].includes(t.status)));
  const flowDispatcher = new PublishFlowDispatcher();
  /**
   * 执行单个发布任务：带 45 分钟硬超时。超时后强制中止自动化窗口并把
   * 任务标记为失败（可重试），避免任务永远停在"等待自动发布"
   * （2026-10-26 抖音任务卡死实证：CDP 调用在页面未就绪时永不返回）。
   */
  const runTask = (requestedTask: PublishTask, _draft: PublishDraft, resumeReview=false) => taskQueue.run(requestedTask.accountId, requestedTask.id, async () => {
    if(quittingAfterSessionFlush)return;
    const data = store.get();
    const task = data.tasks.find(x => x.id === requestedTask.id);
    if (!task || ['success','scheduled','schedule_unconfirmed','submission_unconfirmed'].includes(task.status)) return;
    const draft = data.drafts.find(x => x.id === task.draftId);
    const account = data.accounts.find(x => x.id === task.accountId);
    if (!account || !draft) return;
    if(['awaiting_review','review_ready'].includes(task.status)&&!resumeReview)return;
    let settled=false;
    let submitting=resumeReview || !!task.submitStartedAt;
    const uncertain=draft.publishAt?'schedule_unconfirmed':'submission_unconfirmed';
    const save = async (status: PublishTask['status'], message: string) => {
      await store.update((d) => {
        const current = d.tasks.find((x) => x.id === task.id);
        if (current)
          Object.assign(current, {
            ...(submitting && !current.submitStartedAt ? {submitStartedAt:new Date().toISOString()} : {}),
            status,
            message,
            updatedAt: new Date().toISOString(),
          });
      });
      win?.webContents.send("data:changed");
    };
    const progress = async (status: PublishTask['status'], message: string) => {
      if(settled && status==='publishing' && store.get().tasks.find(t=>t.id===task.id)?.status==='publishing' && browsers!.reviews.has(task.id))return;
      if(settled) throw Error('发布任务已结束');
      if(status==='publishing') submitting=true;
      await save(status,message);
    };
    if(!resumeReview&&draft.type==='video'&&draft.mediaPaths.length){
      try{
        const actual=await readVideoVersion(draft.mediaPaths[0]);
        if(!draft.videoVersion){
          if(actual.modifiedAt>Date.parse(draft.createdAt))throw Error('原视频文件在这条旧记录之后修改过，请返回发布表单选择当前版本');
          await store.update(d=>{const original=d.drafts.find(v=>v.id===draft.id);if(original)original.videoVersion=actual});
          draft.videoVersion=actual;
        }
        if(actual.sha256!==draft.videoVersion.sha256)throw Error('视频已被替换，请回到发布表单选择新版视频');
      }catch(error){await save('failed',String(error));return}
    }
    const successful = findSuccessfulPublication(data, task, draft);
    if (successful) {
      await progress(successful.status, '同一账号、同一视频文件已有成功或提交记录，已跳过重复提交；原记录：' + successful.id);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        resumeReview ? browsers!.reviews.resume(task.id) :
          draft.platformOptions?.[account.platform]?.advancedFeatures?.length
            ? browsers!.prepareReview(task.id,account,draft,progress)
            : browsers!.reviews.accountTask(account.id)
              ? Promise.reject(new Error('此账号还有高级编辑任务，请先完成或取消原任务'))
              : browsers!.autoPublish(account, draft, progress),
        new Promise<null>((resolve) =>
          timer = setTimeout(() => resolve(null), 45 * 60 * 1000),
        ),
      ]);
      settled=true;
      if (!result) {
        await save(submitting?uncertain:'failed', submitting?'提交后等待超时，请先在平台作品管理核对结果。':'提交前等待超时，可在发布记录重试。');
        await browsers!.abortPublish(account.id);
        return;
      }
      const ambiguous=submitting&&['manual_required','failed'].includes(result.status);
      const finalStatus=['success','scheduled','manual_required','failed','schedule_unconfirmed','submission_unconfirmed','awaiting_review','review_expired'].find(status=>status===result.status) as PublishTask['status']|undefined;
      if(!finalStatus)throw Error('发布流程返回未知状态');
      await save(ambiguous?uncertain:finalStatus, ambiguous?'本次已进入提交流程，平台结果待核对。'+result.message.replace(/未发布请点重新发布/g,'请先核对平台记录'):result.message);
    } catch (error) {
      settled=true;
      await save(submitting?uncertain:error instanceof Error&&error.message===REVIEW_SHUTDOWN_MESSAGE?'review_expired':'failed',
        '发布任务中断：'+(error instanceof Error?error.message:String(error))+(submitting?'。请先在平台作品管理核对结果。':''));
    } finally {
      if (timer) clearTimeout(timer);
    }
  });
  ipcMain.handle("data:get", () => store.get());
  const teamApi=(e:Electron.IpcMainInvokeEvent)=>{
    if(!team||!win||e.sender!==win.webContents||e.senderFrame!==e.sender.mainFrame)throw Error('统计功能仅在助手主窗口可用');
    return team;
  };
  ipcMain.handle('team:get',e=>teamApi(e).get());
  ipcMain.handle('team:production:save',(e,input:SaveProduction)=>teamApi(e).saveProduction(input));
  ipcMain.handle('team:production:assign',(e,post:PostIdentity,id:string)=>teamApi(e).assignProduction(post,id));
  ipcMain.handle('team:production:remove',(e,id:string)=>teamApi(e).removeProduction(id));
  ipcMain.handle('team:work:open',(e,post:PostIdentity)=>teamApi(e).openWork(post));
  ipcMain.handle('team:guide',(e,platform:string)=>{
    teamApi(e);
    if(platform==='kuaishou')return shell.openExternal('https://open.kuaishou.com/platformDocs/newGuide/login.html');
    if(platform==='douyin')return shell.openExternal('https://developer.open-douyin.com/docs/resource/zh-CN/mini-app/introduction/capabilities');
    throw Error('未找到对应的官方说明');
  });
  ipcMain.handle('team:configure',(e,address:string,key:string)=>teamApi(e).configure(address,key));
  ipcMain.handle('team:invite-action',(e,id:string,action:'qr'|'copy')=>teamApi(e).inviteAction(id,action));
  ipcMain.handle('team:public-viewer',(e,id:string,platform?:TeamViewerPlatform)=>teamApi(e).setViewer(id,platform));
  ipcMain.handle('team:viewer-profile',(e,id:string)=>teamApi(e).openViewerProfile(id));
  ipcMain.handle('team:add',(e,input:TeamConnect)=>teamApi(e).add(input));
  ipcMain.handle('team:authorize',(e,id:string)=>teamApi(e).authorize(id));
  ipcMain.handle('team:sync',(e,id:string)=>teamApi(e).sync(id));
  ipcMain.handle('team:rename',(e,id:string,name:string)=>teamApi(e).rename(id,name));
  ipcMain.handle('team:remove',(e,id:string)=>teamApi(e).remove(id));
  ipcMain.handle('team:folder',async e=>{
    const manager=teamApi(e);
    const choice=await dialog.showOpenDialog(win!,{title:'选择工作成片文件夹',properties:['openDirectory']});
    if(!choice.canceled&&choice.filePaths[0])await manager.setFolder(choice.filePaths[0]);
  });
  ipcMain.handle("app:version", () => app.getVersion());
  const inboxApi=()=>{if(!inbox)throw new Error('消息中心尚未就绪');return inbox};
  ipcMain.handle('inbox:get',()=>inboxApi().get());
  ipcMain.handle('inbox:sync',(_e,accountId?:string)=>inboxApi().sync(accountId));
  ipcMain.handle('inbox:settings',(_e,patch)=>inboxApi().settings(patch));
  ipcMain.handle('inbox:update',(_e,id:string,patch)=>inboxApi().updateEntry(id,patch));
  ipcMain.handle('inbox:read-all',()=>inboxApi().markAllRead());
  ipcMain.handle('inbox:open',(_e,id:string)=>inboxApi().open(id));
  ipcMain.handle('inbox:channel',(_e,id:string,kind:InboxKind)=>{if(!['comment','private'].includes(kind))throw new Error('消息类型无效');return inboxApi().openChannel(id,kind)});
  ipcMain.handle('inbox:reply',(_e,id:string,text:string)=>inboxApi().reply(id,text));
  ipcMain.handle("data:recovery", () => store.getRecovery());
  ipcMain.handle("browser:close", (_e, id: string) => browsers?.close(id));
  ipcMain.handle("account:add", (_e, input: AccountInput) =>
    store.update((d) => {
      d.accounts.push({
        id: randomUUID(),
        platform: input.platform,
        name:
          (
            {
              douyin: "抖音",
              kuaishou: "快手",
              xiaohongshu: "小红书",
              toutiao: "头条号",
              weixin: "视频号",
              bilibili: "哔哩哔哩",
              qqmedia: "企鹅号",
              baijiahao: "百家号",
            } as const
          )[input.platform] + "账号",
        loginStatus: "checking",
        createdAt: new Date().toISOString(),
      });
    }),
  );
  ipcMain.handle("account:remove", async (_e, id: string) => {
    await inbox?.removeAccount(id);
    await browsers?.remove(id);
    return store.update((d) => {
      d.accounts = d.accounts.filter((x) => x.id !== id);
      d.tasks = d.tasks.filter((x) => x.accountId !== id);
      for (const type of ["video", "image_text"] as const) {
        d.accountSelections[type] = (d.accountSelections[type] || []).filter(
          (accountId) => accountId !== id,
        );
      }
    });
  });
  ipcMain.handle(
    "browser:show",
    async (_e, id: string, target: "home" | "publish" = "home") => {
      const a = store.get().accounts.find((x) => x.id === id);
      if (!a) throw new Error("账号不存在");
      await browsers?.show(a, target);
    },
  );
  ipcMain.handle("browser:hide", () => browsers?.hide());
  ipcMain.handle("browser:bounds", (_e, b: BrowserBounds) =>
    browsers?.setBounds(b),
  );
  ipcMain.handle(
    "browser:navigate",
    (_e, a: "back" | "forward" | "reload" | "home", id: string) =>
      browsers?.navigate(
        a,
        store.get().accounts.find((x) => x.id === id),
      ),
  );
  ipcMain.handle("video:version",(_e,file:string)=>readVideoVersion(file));
  ipcMain.handle("video:cover", async (_e, videoPath: string) => {
    try {
      return { ok: true, ...(await extractVideoCover(videoPath)) };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
  ipcMain.handle(
    "file:pick",
    async (_e, kind: "video" | "images" | "cover") => {
      if (!win) return [];
      const r = await dialog.showOpenDialog(win, {
        properties:
          kind === "images" ? ["openFile", "multiSelections"] : ["openFile"],
        filters:
          kind === "video"
            ? [{ name: "视频", extensions: ["mp4", "mov", "mkv", "webm"] }]
            : [{ name: "图片", extensions: ["jpg", "jpeg", "png", "webp"] }],
      });
      return r.canceled ? [] : r.filePaths;
    },
  );
  const createPublish = async (draft: Omit<PublishDraft, "id" | "createdAt">) => {
      if(draft.type==='video'&&draft.mediaPaths.length){
        const version=await readVideoVersion(draft.mediaPaths[0]);
        if(draft.videoVersion&&draft.videoVersion.sha256!==version.sha256)throw Error('选中的视频已更新，请核对后重新提交');
        draft.videoVersion=version;
        const history=store.get();
        if(history.tasks.some(t=>draft.accountIds.includes(t.accountId)&&protectedStatuses.includes(t.status)&&history.drafts.some(old=>old.id===t.draftId&&legacyVideoChanged(old,draft)))){
          const choice=await dialog.showMessageBox({type:'question',buttons:['返回核对','确认是新版视频'],defaultId:0,cancelId:0,message:'此路径有旧版助手的提交记录，文件后来有过修改。请确认当前内容确实是要另发的新版本。'});
          if(choice.response!==1)throw Error('已取消提交');
        }
      }
      for(const id of draft.accountIds){
        const account=store.get().accounts.find(a=>a.id===id);
        if(!account)throw Error('账号不存在');
        const issues=publicationIssues(draft,account);
        if(issues.length)throw Error(issues.join('；'));
      }
      if(!draft.accountIds.length)throw Error('请选择账号');
      for(const file of [...draft.mediaPaths,...(draft.coverPath?[draft.coverPath]:[]),...Object.values(draft.platformOptions||{}).flatMap(o=>o?.coverPath?[o.coverPath]:[])]){
        if(!(await fs.stat(file).catch(()=>undefined))?.isFile())throw Error('文件不存在，请重新选择：'+file);
      }
      draft.platformOptions = parsePlatformOptions(draft.platformOptions);
      if(draft.type!=='video'&&Object.values(draft.platformOptions||{}).some(o=>o?.advancedFeatures?.length))throw Error('高级编辑当前仅用于视频');
      const selectedPlatforms = new Set(store.get().accounts.filter(a => draft.accountIds.includes(a.id)).map(a => a.platform));
      draft.publishAt = validatePublishAt(draft.publishAt, [...selectedPlatforms], draft.type);
      if (draft.platformOptions) draft.platformOptions = Object.fromEntries(Object.entries(draft.platformOptions).filter(([platform]) => selectedPlatforms.has(platform as PublishTask['platform'])));
      const hasBaijiahao = store.get().accounts.some(a => a.platform === 'baijiahao' && draft.accountIds.includes(a.id));
      if (hasBaijiahao) { validateBaijiahaoDraft(draftForPlatform(draft, 'baijiahao')); requireBaijiahaoDeclaration(draft); }
      if (draft.type === "video" && draft.mediaPaths[0] && !draft.coverPath) {
        try {
          draft.coverPath = (await extractVideoCover(draft.mediaPaths[0])).path;
        } catch {
          draft.coverPath = undefined;
        }
      }
      if (hasBaijiahao) {
        const baijiahaoCover = draftForPlatform(draft, 'baijiahao').coverPath;
        if (!baijiahaoCover) throw new Error('百家号需要封面，请先选择封面或重新提取首帧');
        draft.baijiahaoCoverPath = await prepareBaijiahaoCover(
          baijiahaoCover, path.join(app.getPath('userData'), 'covers'), getFfmpegBinary,
        );
      }
      const now = new Date().toISOString(),
        created = { ...draft, id: randomUUID(), createdAt: now };
      return store.update((d) => {
        d.drafts.unshift(created);
        for (const id of created.accountIds) {
          const a = d.accounts.find((x) => x.id === id);
          if (a)
            d.tasks.unshift({
              id: randomUUID(),
              draftId: created.id,
              accountId: id,
              platform: a.platform,
              title: draftForPlatform(created, a.platform).title,
              status: "pending",
              message: "等待自动发布",
              createdAt: now,
              updatedAt: now,
            });
        }
      });
    };
  ipcMain.handle('publish:create',(_e,draft)=>createPublish(draft));
  ipcMain.handle('publish:continue',async(_e,input:PublishInput)=>{
    if(!Array.isArray(input.accountIds)||!input.accountIds.length)throw Error('请选择账号');
    if(input.type==='video'&&input.mediaPaths.length){
      const actual=await readVideoVersion(input.mediaPaths[0]);
      if(input.videoVersion&&input.videoVersion.sha256!==actual.sha256)throw Error('视频文件已更新，请核对后重新提交');
      input.videoVersion=actual;
    }
    const outcomes=await flowDispatcher.dispatch(input.accountIds,id=>{
      const data=store.get(),account=data.accounts.find(a=>a.id===id);
      if(!account)throw Error('账号不存在');
      return accountPublishFlow(data,input,account);
    },async flow=>{
      const data=store.get(),account=data.accounts.find(a=>a.id===flow.accountId)!;
      if(flow.action==='resume'){
        const task=flow.task!;
        if(!browsers!.reviews.has(task.id)){
          await reviewStatus(task.id,'review_expired','编辑会话已结束，尚未提交。请重新上传并检查高级设置。');
          throw Error('编辑会话已结束，请重新准备');
        }
        await reviewStatus(task.id,'publishing','正在提交已确认的设置，请勿重复操作');
        void runTask(task,data.drafts.find(d=>d.id===task.draftId)!,true).catch(console.error);
        return;
      }
      const previous=flow.action==='reprepare'?data.drafts.find(d=>d.id===flow.task!.draftId):undefined;
      const source=previous?{...input,platformOptions:{...input.platformOptions,[account.platform]:{
        ...previous.platformOptions?.[account.platform],...input.platformOptions?.[account.platform],
        advancedFeatures:input.platformOptions?.[account.platform]?.advancedFeatures?.length?input.platformOptions[account.platform]!.advancedFeatures:previous.platformOptions?.[account.platform]?.advancedFeatures,
      }}}:input;
      const draft:PublishInput={...source,accountIds:[account.id],platformOptions:{[account.platform]:source.platformOptions?.[account.platform]||{}}};
      const created=await createPublish(draft),saved=created.drafts[0],task=created.tasks.find(t=>t.draftId===saved.id)!;
      void runTask(task,saved).catch(console.error);
    });
    return {data:store.get(),outcomes};
  });
  ipcMain.handle('review:prepare',async(_e,draft:Omit<PublishDraft,'id'|'createdAt'>)=>{
    if(draft.type!=='video'||draft.accountIds.length!==1)throw Error('高级编辑一次准备一个视频账号');
    const account=store.get().accounts.find(a=>a.id===draft.accountIds[0]);
    if(!account||!draft.platformOptions?.[account.platform]?.advancedFeatures?.length)throw Error('请选择高级编辑项目');
    if(browsers!.reviews.accountTask(account.id))throw Error('此账号已有编辑任务，请在账号下方继续编辑或先取消');
    const data=await createPublish(draft),saved=data.drafts[0],task=data.tasks.find(t=>t.draftId===saved.id)!;
    void runTask(task,saved).catch(error=>console.error('review-prepare',String(error)));
    return data;
  });
  const reviewTask=(id:string)=>{
    const data=store.get(),task=data.tasks.find(t=>t.id===id);
    if(!task||!['awaiting_review','review_ready'].includes(task.status))throw Error('任务不在高级编辑待确认状态');
    return task;
  };
  const reviewStatus=(id:string,status:PublishTask['status'],message:string)=>store.update(d=>{
    const task=d.tasks.find(t=>t.id===id);if(task)Object.assign(task,{status,message,updatedAt:new Date().toISOString()});
  }).then(data=>{win?.webContents.send('data:changed');return data});
  ipcMain.handle('review:open',async(_e,id:string)=>{
    reviewTask(id);await browsers!.reviews.show(id);
    return reviewStatus(id,'awaiting_review','正在编辑平台设置。保存封面、章节等编辑结果后，返回助手点击“确认设置”。');
  });
  ipcMain.handle('review:approve',async(_e,id:string)=>{
    reviewTask(id);
    try{await browsers!.reviews.approve(id)}catch(error){
      return reviewStatus(id,browsers!.reviews.has(id)?'awaiting_review':'review_expired','确认未通过：'+(error instanceof Error?error.message:String(error)));
    }
    return reviewStatus(id,'review_ready','高级编辑已确认，尚未提交。点击本账号“发布此平台”，或底部批量继续。');
  });
  ipcMain.handle('review:cancel',async(_e,id:string)=>{
    reviewTask(id);await browsers!.reviews.cancel(id);
    return reviewStatus(id,'failed','已取消高级编辑，未提交视频。可重新准备。');
  });
  ipcMain.handle('review:publish',async(_e,ids:string[])=>{
    if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string'))throw Error('请选择已确认的高级编辑任务');
    for(const id of [...new Set(ids)]){
      const task=store.get().tasks.find(t=>t.id===id);
      if(!task||task.status!=='review_ready')continue;
      if(!browsers!.reviews.has(id)){await reviewStatus(id,'review_expired','编辑会话已结束，尚未提交。请重新准备。');continue}
      await reviewStatus(id,'publishing','正在提交已确认的设置，请勿重复操作');
      void runTask(task,store.get().drafts.find(d=>d.id===task.draftId)!,true).catch(console.error);
    }
    return store.get();
  });
  ipcMain.handle("publish:auto", async (_e, draftId: string) => {
    const draft = store.get().drafts.find((x) => x.id === draftId);
    if (!draft) throw new Error("发布内容不存在");
    const tasks = store
      .get()
      .tasks.filter((x) => x.draftId === draftId && !['success','scheduled','schedule_unconfirmed','submission_unconfirmed'].includes(x.status));
    // 2026-11-07 更正：一度改为串行，结果 5 平台排队、半小时才轮到
    // 第 2 个（MNN 批次实证）。真正导致交互失效的是离屏不可见窗口，
    // 已在 autoPublish 改为屏幕内可见。并发度恢复为 3，可用环境变量调整。
    const requested = Number(
      process.env.MULTIPUBLISH_PUBLISH_CONCURRENCY || "3",
    );
    const concurrency = Math.max(
      1,
      Math.min(Number.isFinite(requested) ? requested : 1, tasks.length),
    );
    let cursor = 0;
    const worker = async () => {
      while (true) {
        const task = tasks[cursor++];
        if (!task) return;
        await runTask(task, draft);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    return store.get();
  });
  ipcMain.handle("task:retry", async (_e, id: string) => {
    const data = store.get(),
      task = data.tasks.find((x) => x.id === id),
      draft = data.drafts.find((x) => x.id === task?.draftId);
    if (!task || !draft) throw new Error("任务或发布内容不存在");
    await runTask(task, draft);
    return store.get();
  });
  ipcMain.handle("task:open", async (_e, id: string) => {
    const data = store.get(),
      task = data.tasks.find((x) => x.id === id),
      account = data.accounts.find((x) => x.id === task?.accountId);
    if (!task || !account) throw new Error("任务或账号不存在");
    if(['awaiting_review','review_ready'].includes(task.status))throw Error('请使用“打开高级编辑”，避免重新打开空白发布页');
    if(['success','scheduled','schedule_unconfirmed','submission_unconfirmed'].includes(task.status))throw new Error('该任务已提交或结果待核对，请从账号管理进入平台作品管理查看，勿重复发布');
    if (['pending','opening','uploading','publishing'].includes(task.status)) throw Error('该账号正在处理发布任务');
    await browsers?.show(account, "publish");
    return store.update((d) => {
      const t = d.tasks.find((x) => x.id === id);
      if (t && ['manual_required','review_expired','failed'].includes(t.status))
        Object.assign(t, {
          status: "manual_required",
          message: "官方发布页已打开，请检查并完成发布",
          updatedAt: new Date().toISOString(),
        });
    });
  });
  ipcMain.handle("task:complete", (_e, id: string) =>
    store.update((d) => {
      const t = d.tasks.find((x) => x.id === id);
      if (t && ['manual_required','schedule_unconfirmed','submission_unconfirmed'].includes(t.status))
        Object.assign(t, {
          status: t.status==='schedule_unconfirmed'?'scheduled':'success',
          message: "发布成功",
          updatedAt: new Date().toISOString(),
        });
    }),
  );
  ipcMain.handle("task:fail", (_e, id: string, reason: string) =>
    store.update((d) => {
      const t = d.tasks.find((x) => x.id === id);
      if (t && ['manual_required','schedule_unconfirmed','submission_unconfirmed'].includes(t.status))
        Object.assign(t, {
          submitStartedAt: undefined,
          status: "failed",
          message: reason || "发布失败，未填写原因",
          updatedAt: new Date().toISOString(),
        });
    }),
  );
}
const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) app.quit();
else
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
app.whenReady().then(async () => {
  if(process.platform==='win32')app.setAppUserModelId('com.multipublish.desktop');
  Menu.setApplicationMenu(null);
  if (process.env.MULTIPUBLISH_VIDEO_COVER_FIXTURE) {
    const { runVideoCoverFixture } = await import('./video-cover-fixture');
    await runVideoCoverFixture(process.env.MULTIPUBLISH_VIDEO_COVER_FIXTURE, process.env.MULTIPUBLISH_FIXTURE_COVER || '', process.env.MULTIPUBLISH_FIXTURE_LANDSCAPE || '');
    return;
  }
  if (process.env.MULTIPUBLISH_BAIJIAHAO_FIXTURE) {
    const { runBaijiahaoFixture } = await import('./baijiahao-fixture');
    await runBaijiahaoFixture(process.env.MULTIPUBLISH_BAIJIAHAO_FIXTURE, process.env.MULTIPUBLISH_FIXTURE_VIDEO || '', process.env.MULTIPUBLISH_FIXTURE_COVER || '');
    return;
  }
  if (await runCoverSelfTest()) return;
  const recovery = await store.load();
  if (store.get().tasks.some(t=>['pending','opening','uploading','publishing','awaiting_review','review_ready'].includes(t.status))) {
    await store.update(d=>{for(const task of d.tasks) recoverInterruptedTask(task,d.drafts.find(v=>v.id===task.draftId))});
  }
  if (recovery.warning) console.warn(recovery.warning);
  if(process.env.MULTIPUBLISH_BAIJIAHAO_PROBE){
    const {runBaijiahaoProbe}=await import('./baijiahao-probe');
    await runBaijiahaoProbe(store.get(),process.env.MULTIPUBLISH_BAIJIAHAO_PROBE);return;
  }
  if (process.env.MULTIPUBLISH_COVER_INSPECT) {
    const { inspectExistingCover } = await import('./cover-inspect');
    await inspectExistingCover(store.get());
    return;
  }
  if (await runPublishSelfTest()) return;
  if (await runMultiPublishSelfTest()) return;
  if (await runInspectSelfTest()) return;
  if (await runBilibiliDeclarationProbe()) return;
  if (await runViewRaceSelfTest()) return;
  ipc();
  await createWindow();
  if (process.env.MULTIPUBLISH_LOCAL_SMOKE && win) {
    const { localSmoke } = await import('./local-smoke');
    await localSmoke(win, process.env.MULTIPUBLISH_LOCAL_SMOKE, browsers || undefined);
    return;
  }
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("before-quit", (event) => {
  if (quittingAfterSessionFlush || (!browsers&&!inbox)) return;
  event.preventDefault();
  quittingAfterSessionFlush = true;
  inboxTray?.destroy();inboxTray=null;
  void Promise.allSettled([browsers?.destroy(),inbox?.destroy(),team?.stop()]).finally(() => {
    browsers = null;
    inbox = null;
    app.quit();
  });
});
ipcMain.handle(
  "account:selection",
  (_e, type: "video" | "image_text", accountIds: string[]) =>
    store.update((d) => {
      const valid = new Set(d.accounts.map((account) => account.id));
      d.accountSelections[type] = Array.from(
        new Set(accountIds.filter((id) => valid.has(id))),
      );
    }),
);

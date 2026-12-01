import assert from 'node:assert/strict';
import test from 'node:test';
import { baijiahaoLoginState, publishBaijiahao, validateBaijiahaoDraft } from './baijiahao.ts';
import type { BaijiahaoIO, BaijiahaoSnapshot } from './baijiahao.ts';
import type { PublishDraft } from '../shared/types';
import {baijiahaoDeclarations} from '../shared/baijiahao-declaration.ts';

test('missing declaration stops before upload, including old false-only drafts',async()=>{
  for(const platformOptions of [undefined,{baijiahao:{baijiahaoAiGenerated:false}}]){
    const h=harness();const r=await publishBaijiahao(h.io,{...draft,platformOptions});
    assert.equal(r.status,'manual_required');assert.match(r.message,/选择.*创作声明/);assert.deepEqual(h.files,[]);assert.deepEqual(h.clicks,[]);
  }
});
test('all six declarations are explicitly applied and verified before submission',async()=>{
  for(const option of baijiahaoDeclarations){const h=harness();
    assert.equal((await publishBaijiahao(h.io,{...draft,platformOptions:{baijiahao:{baijiahaoDeclaration:option.value,baijiahaoAiGenerated:false}}})).status,'success');
    assert.equal(h.state.declarationText,option.label);assert.equal(h.clicks.filter(x=>x==='publish').length,1);
  }
});
test('declaration click without persisted selection and late changes stop both publish modes',async()=>{
  for(const scheduled of [false,true]){
    const h=harness();let calls=0;const click=h.io.click;
    h.io.click=async(action,label)=>action==='statement'?true:click(action,label);
    h.io.schedule=async()=>{calls++;return {status:'scheduled',message:''}};
    assert.equal((await publishBaijiahao(h.io,{...draft,publishAt:scheduled?'2026-11-20T02:30:00.000Z':undefined})).status,'manual_required');
    assert.equal(calls,0);assert.ok(!h.clicks.includes('publish'));
  }
  const h=harness();h.io.beforeSubmit=async()=>{h.state.declarationText=''};
  assert.equal((await publishBaijiahao(h.io,draft)).status,'manual_required');assert.ok(!h.clicks.includes('publish'));
});

const draft: PublishDraft = { id: 'local-test', type: 'video', title: '这是一个百家号发布测试标题', description: '', topics: [], mediaPaths: ['video.mp4'], coverPath: 'cover.jpg', accountIds: [], createdAt: '', platformOptions:{baijiahao:{baijiahaoDeclaration:'none'}} };
function harness(options: { challenge?: boolean; noUpload?: boolean; noCover?: boolean; ambiguous?: boolean; clickThrows?: boolean; bannerless?: boolean; noPreviewCover?: boolean; disabledPublish?: boolean } = {}) {
  let time = 0;
  const clicks: string[] = [], files: string[] = [];
  const state: BaijiahaoSnapshot = { title: '', hasEditor: false, busy: false, percentages: [], failed: false, challenge: !!options.challenge, success: false, error: '', cover: false, videoReady: false, uploaded: false, aiDeclared: false, declarationText:'', publishEnabled: true, dialogOpen: false, url: 'https://baijiahao.baidu.com/builder/rc/edit?type=videoV2' };
  const io: BaijiahaoIO = {
    now: () => time, sleep: async ms => { time += ms; }, progress: async () => {},
    snapshot: async () => ({...state}),
    fill: async title => { state.title = title; return true; },
    applyCover:async()=>{files.push('cover');if(options.noCover)throw new Error('封面未确认');state.cover=true;},
    setFile: async kind => {
      files.push(kind);
      if (kind === 'video') {
        state.hasEditor = true; state.busy = !!options.noUpload; state.uploaded = !options.noUpload && !options.bannerless;
        if (options.bannerless) { state.videoReady = true; state.cover = !options.noPreviewCover; state.publishEnabled = !options.disabledPublish; }
      }
      if (kind === 'cover' && !options.noCover) state.cover = true;
    },
    click: async (action,label) => {
      clicks.push(action);
      if (action === 'cover' || action === 'declaration') state.dialogOpen = true;
      if (action === 'confirm') state.dialogOpen = false;
      if (action === 'ai') state.aiDeclared = true;
      if (action === 'statement') { state.declarationText=label||'';state.aiDeclared=label==='含AI生成内容'; }
      if (action === 'publish') {
        if (options.clickThrows) throw new Error('页面跳转导致连接中断');
        state.url = 'https://baijiahao.baidu.com/builder/rc/content';
        state.success = !options.ambiguous;
      }
      return true;
    },
  };
  return {io, clicks, files, state, elapsed: () => time};
}

test('native scheduling is routed separately and never clicks immediate publish',async()=>{
  const h=harness();let schedules=0;
  h.io.schedule=async()=>{schedules++;return {status:'scheduled',message:'native accepted'}};
  const r=await publishBaijiahao(h.io,{...draft,publishAt:'2026-11-20T02:30:00.000Z'});
  assert.equal(r.status,'scheduled');assert.equal(schedules,1);assert.equal(h.clicks.includes('publish'),false);
});
test('missing native scheduler and unwanted retained AI declaration both stop before publishing',async()=>{
  const a=harness();assert.equal((await publishBaijiahao(a.io,{...draft,publishAt:'2026-11-20T02:30:00.000Z'})).status,'manual_required');assert.equal(a.clicks.includes('publish'),false);
  const b=harness();b.state.aiDeclared=true;
  assert.equal((await publishBaijiahao(b.io,{...draft,platformOptions:{baijiahao:{baijiahaoAiGenerated:false}}})).status,'manual_required');assert.equal(b.clicks.includes('publish'),false);
});

test('requires a real Baijiahao workspace, not just a Baidu login or empty page', () => {
  assert.equal(baijiahaoLoginState('https://passport.baidu.com/', '内容管理', false).loggedIn, false);
  assert.equal(baijiahaoLoginState('https://baijiahao.baidu.com/builder/theme/bjh/login', '内容管理', false).loggedIn, false);
  assert.equal(baijiahaoLoginState('https://baijiahao.baidu.com/builder/rc/home', '', false).loggedIn, false);
  assert.equal(baijiahaoLoginState('https://baijiahao.baidu.com/builder/rc/home', '内容管理 发布视频', false).loggedIn, true);
  assert.equal(baijiahaoLoginState('https://baijiahao.baidu.com/builder/rc/home', '内容管理 百度安全验证', false).loggedIn, false);
});
test('title validation rejects instead of silently inventing or truncating text', () => {
  assert.throws(() => validateBaijiahaoDraft({...draft, title: '太短'}), /9～30/);
  assert.throws(() => validateBaijiahaoDraft({...draft, title: '字'.repeat(31)}), /9～30/);
  assert.throws(() => validateBaijiahaoDraft({...draft, type: 'image_text'}), /仅接入视频/);
  assert.equal(validateBaijiahaoDraft(draft), draft.title);
});
test('normal submission uses cover, submits once and does not assert AI authorship', async () => {
  const h = harness(); const result = await publishBaijiahao(h.io, draft);
  assert.equal(result.status, 'success'); assert.deepEqual(h.files, ['video', 'cover']);
  assert.equal(h.clicks.filter(x => x === 'publish').length, 1); assert.equal(h.clicks.includes('ai'), false);
});
test('AI declaration is applied only when explicitly selected', async () => {
  const h = harness(); assert.equal((await publishBaijiahao(h.io, {...draft, platformOptions:undefined, baijiahaoAiGenerated: true})).status, 'success');
  assert.equal(h.state.declarationText,'含AI生成内容');
});
test('login/security challenge stops before uploading', async () => {
  const h = harness({challenge: true}); assert.equal((await publishBaijiahao(h.io, draft)).status, 'manual_required'); assert.deepEqual(h.files, []);
});
test('upload timeout never falls through to publishing', async () => {
  const h = harness({noUpload: true}); assert.equal((await publishBaijiahao(h.io, draft)).status, 'manual_required'); assert.equal(h.clicks.includes('publish'), false);
});
test('missing confirmed cover never falls through to publishing', async () => {
  const h = harness({noCover: true}); assert.equal((await publishBaijiahao(h.io, draft)).status, 'manual_required'); assert.equal(h.clicks.includes('publish'), false);
});
test('redirect alone is not success and never triggers a second click', async () => {
  const h = harness({ambiguous: true}); assert.equal((await publishBaijiahao(h.io, draft)).status, 'manual_required'); assert.equal(h.clicks.filter(x => x === 'publish').length, 1);
});
test('connection error after clicking is an ambiguous result, not a retry signal', async () => {
  const h = harness({clickThrows: true}); const result = await publishBaijiahao(h.io, draft);
  assert.match(result.message, /提交结果待核对/); assert.equal(h.clicks.filter(x => x === 'publish').length, 1);
});

test('fast upload without a completion banner proceeds after stable editor evidence', async () => {
  const h = harness({bannerless: true});
  const result = await publishBaijiahao(h.io, draft);
  assert.equal(result.status, 'success');
  assert.deepEqual(h.files, ['video', 'cover']);
  assert.equal(h.clicks.filter(x => x === 'publish').length, 1);
  assert.ok(h.elapsed() >= 4500 && h.elapsed() < 30000);
});
test('playable local preview never overrides busy upload, missing cover or disabled publication', async () => {
  for (const options of [{noUpload: true}, {noPreviewCover: true}, {disabledPublish: true}]) {
    const h = harness({bannerless: true, ...options});
    assert.equal((await publishBaijiahao(h.io, draft)).status, 'manual_required');
    assert.deepEqual(h.files, ['video']);
    assert.equal(h.clicks.includes('publish'), false);
  }
});
test('bannerless readiness must be continuous and security errors still stop the flow', async () => {
  const h = harness({bannerless: true});
  const sleep = h.io.sleep;
  h.io.sleep = async ms => { await sleep(ms); h.state.dialogOpen = h.elapsed() % 4500 === 0; };
  assert.equal((await publishBaijiahao(h.io, draft)).status, 'manual_required');
  assert.equal(h.clicks.includes('publish'), false);
  const challenged = harness({bannerless: true});
  const fill = challenged.io.fill;
  challenged.io.fill = async (...args) => { await fill(...args); challenged.state.challenge = true; return true; };
  assert.equal((await publishBaijiahao(challenged.io, draft)).status, 'manual_required');
  assert.equal(challenged.clicks.includes('publish'), false);
});

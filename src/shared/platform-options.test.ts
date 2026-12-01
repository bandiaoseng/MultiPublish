import assert from 'node:assert/strict';
import test from 'node:test';
import { draftForPlatform, parsePlatformOptions } from './platform-options.ts';
import type { PublishDraft } from './types';
import {baijiahaoDeclarations,requireBaijiahaoDeclaration} from './baijiahao-declaration.ts';

test('all official Baijiahao declarations persist; legacy false never invents a declaration',()=>{
  for(const option of baijiahaoDeclarations){
    const platformOptions=parsePlatformOptions({baijiahao:{baijiahaoDeclaration:option.value,baijiahaoAiGenerated:false}});
    assert.equal(requireBaijiahaoDeclaration({platformOptions}).label,option.label);
  }
  assert.throws(()=>requireBaijiahaoDeclaration({platformOptions:{baijiahao:{baijiahaoAiGenerated:false}}}),/创作声明/);
  assert.equal(requireBaijiahaoDeclaration({baijiahaoAiGenerated:true}).value,'ai');
  assert.throws(()=>parsePlatformOptions({kuaishou:{baijiahaoDeclaration:'none'}}));
  assert.throws(()=>parsePlatformOptions({baijiahao:{baijiahaoDeclaration:'unknown'}}));
});
const draft: PublishDraft = {id:'draft',type:'video',title:'统一标题',description:'统一简介',topics:['统一话题'],mediaPaths:['video.mp4'],coverPath:'shared.jpg',accountIds:[],declareOriginal:true,createdAt:''};
test('platform content and declarations stay isolated while unmodified fields inherit shared values',()=>{
  const settings = parsePlatformOptions({weixin:{declareOriginal:true,title:'视频号标题'},xiaohongshu:{declareOriginal:false,description:'',topics:[],coverPath:'xhs.jpg'},baijiahao:{baijiahaoAiGenerated:true}});
  const value={...draft,platformOptions:settings};
  const xhs=draftForPlatform(value,'xiaohongshu');
  assert.equal(xhs.declareOriginal,false);assert.equal(xhs.description,'');assert.deepEqual(xhs.topics,[]);assert.equal(xhs.coverPath,'xhs.jpg');
  assert.equal(draftForPlatform(value,'weixin').title,'视频号标题');
  assert.equal(draftForPlatform(value,'weixin').declareOriginal,true);
  assert.equal(draftForPlatform(value,'douyin').coverPath,'shared.jpg');
  assert.equal(draftForPlatform(value,'douyin').baijiahaoAiGenerated,undefined);
  assert.equal(draftForPlatform(value,'baijiahao').baijiahaoAiGenerated,true);
  assert.equal(draft.title,'统一标题');
});
test('old drafts remain compatible and explicit false survives save/reload',()=>{
  assert.equal(draftForPlatform(draft,'weixin'),draft);
  const settings=parsePlatformOptions(JSON.parse(JSON.stringify({weixin:{declareOriginal:false},baijiahao:{baijiahaoAiGenerated:false}})));
  assert.equal(settings?.weixin?.declareOriginal,false);assert.equal(settings?.baijiahao?.baijiahaoAiGenerated,false);
});
test('invalid and unavailable options are rejected instead of silently pretending to apply',()=>{
  for(const value of [null,[],{unknown:{}},{weixin:{title:''}},{weixin:{topics:'tag'}},{weixin:{baijiahaoAiGenerated:true}},{douyin:{declareOriginal:true}},{kuaishou:{allowComments:false}}])assert.throws(()=>parsePlatformOptions(value));
  assert.deepEqual(parsePlatformOptions({xiaohongshu:{topics:['#种植','种植',' ' ]}}),{xiaohongshu:{topics:['种植']}});
});

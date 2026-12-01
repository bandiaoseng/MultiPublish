import assert from "node:assert/strict";
import test from "node:test";
import { backendTitleCandidates, publishUploadTimeout, publicationTitle } from "./publish-verification.ts";
import {kuaishouCoverRequestError,kuaishouSubmitFields} from './kuaishou-publication.ts';

test('Kuaishou verifies the actual caption, with title fallback only for blank description',()=>{
  const draft={title:'吡唑醚菌酯使用注意事项',description:'为啥同样是吡唑醚菌酯效果差这么多'};
  assert.equal(publicationTitle('kuaishou',draft),draft.description);
  assert.equal(publicationTitle('douyin',draft),draft.title);
  assert.equal(publicationTitle('kuaishou',{...draft,description:'  '}),draft.title);
  assert.deepEqual(backendTitleCandidates('kuaishou',draft.description),[draft.description]);
});
test('Kuaishou final request requires the exact uploaded custom-cover key and type',()=>{
  const good={caption:'目标说明',coverKey:'custom-proof',coverType:2};
  assert.equal(kuaishouCoverRequestError(JSON.stringify(good),'custom-proof'),'');
  assert.equal(kuaishouCoverRequestError(new URLSearchParams({...good,coverType:'2'}).toString(),'custom-proof'),'');
  for(const payload of [{...good,coverType:1},{...good,coverKey:'video-frame'},{caption:'custom-proof',coverType:2},{data:good},{}])assert.ok(kuaishouCoverRequestError(JSON.stringify(payload),'custom-proof'));
  assert.ok(kuaishouCoverRequestError(JSON.stringify(good),''));
  assert.equal(kuaishouSubmitFields(JSON.stringify(good))?.caption,'目标说明');
});

test("Bilibili and Weixin cannot verify another video with a shared title prefix", () => {
  const title = "今日开源热点趋势项目推荐：supabase｜围绕 Postgres 的开发平台";
  const other = "今日开源热点趋势项目推荐：colibri｜纯 C 磁盘流式运行超大模型";
  for (const platform of ["bilibili", "weixin"]) {
    const candidates = backendTitleCandidates(platform, title);
    assert.deepEqual(candidates, [title]);
    assert.equal(candidates.some((candidate) => other.includes(candidate)), false);
    assert.equal(candidates.some((candidate) => title.includes(candidate)), true);
  }
});

test("Weixin leaves time for processing after a three-minute upload", () => {
  assert.ok(publishUploadTimeout("weixin") > 180000 + 8000);
  assert.equal(publishUploadTimeout("bilibili"), 180000);
});

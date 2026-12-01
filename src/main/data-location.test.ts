import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {dataLocation} from './data-location.ts';

test('upgrading preserves both the generic and marked legacy data locations',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'multipublish-location-'));
  try{
    const roaming=path.join(root,'roaming'),app=path.join(root,'MultiPublish','app','MultiPublish.exe'),data=path.join(root,'MultiPublish','data');
    assert.equal(dataLocation(undefined,app,roaming),path.join(roaming,'MultiPublish'));
    fs.mkdirSync(data,{recursive:true});fs.writeFileSync(path.join(data,'multipublish-data.json'),'{}');
    fs.writeFileSync(path.join(data,'storage-paths.json'),JSON.stringify({userData:data}));
    assert.equal(dataLocation(undefined,app,roaming),data);
    assert.equal(dataLocation(roaming,app,roaming),roaming);
    assert.throws(()=>dataLocation('relative',app,roaming));
    fs.writeFileSync(path.join(data,'storage-paths.json'),'{}');
    assert.equal(dataLocation(undefined,app,roaming),path.join(roaming,'MultiPublish'));
  }finally{fs.rmSync(root,{recursive:true,force:true})}
});

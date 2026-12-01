import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const yaml=require('js-yaml');
const base=fileURLToPath(new URL('../',import.meta.url));
const pkg=JSON.parse(await fs.readFile(path.join(base,'package.json'),'utf8'));
const version=pkg.version;
if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('公开稳定版需要三段数字版本号');
const directory=path.resolve(process.argv[2]||path.join(base,'release'));
const filename='MultiPublish-Setup-'+version+'.exe',file=path.join(directory,filename);
const feed=path.join(directory,'latest.yml'),info=yaml.load(await fs.readFile(feed,'utf8'));
const notes=(await fs.readFile(path.join(base,'docs','releases',version+'.md'),'utf8')).trim();
if(!notes||info.version!==version||info.files?.length!==1)throw Error('版本、安装包或更新说明不匹配');
const hash=createHash('sha512'),audit=createHash('sha256');
for await(const chunk of createReadStream(file)){hash.update(chunk);audit.update(chunk)}
const entry=info.files[0],actual=hash.digest('base64');
if(entry.sha512!==actual||info.sha512!==actual||entry.size!==(await fs.stat(file)).size||path.basename(entry.url)!==filename)throw Error('安装包与构建清单不一致');
entry.url='https://github.com/bandiaoseng/MultiPublish/releases/download/v'+version+'/'+filename;
info.path=filename;info.releaseName='MultiPublish '+version;info.releaseNotes=notes;
await fs.writeFile(feed,yaml.dump(info,{lineWidth:-1}));
await fs.writeFile(path.join(directory,'SHA256SUMS.txt'),audit.digest('hex')+'  '+filename+'\n');
console.log('已验证安装包和更新清单 '+version);

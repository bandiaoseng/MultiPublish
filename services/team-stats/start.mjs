import {resolve,dirname,isAbsolute} from 'node:path';
import {mkdirSync} from 'node:fs';
import {openGrants} from './grants.mjs';
import {kuaishouProvider} from './kuaishou.mjs';
import {teamService} from './service.mjs';

function required(name) {
  if (!process.env[name]) throw Error('服务端缺少配置 '+name);
  return process.env[name];
}
const publicOrigin=required('TEAM_PUBLIC_ORIGIN'),adminKey=required('TEAM_ADMIN_KEY');
const appId=required('KUAISHOU_APP_ID'),appSecret=required('KUAISHOU_APP_SECRET');
const database=required('TEAM_GRANT_DB');
if (!isAbsolute(database)) throw Error('请指定授权数据库绝对路径');
process.umask(0o077);
mkdirSync(dirname(resolve(database)),{recursive:true,mode:0o700});
const grants=openGrants(database,Buffer.from(required('TEAM_VAULT_KEY'),'base64'));
const server=teamService({publicOrigin,adminKey,appId,provider:kuaishouProvider(appId,appSecret),grants});
server.requestTimeout=20000;
server.listen(Number(process.env.TEAM_PORT||8791),'127.0.0.1',()=>console.info('团队作品数据服务已在回环地址就绪'));
function stop(){server.close(()=>{grants.close();process.exit(0);});}
process.on('SIGTERM',stop);process.on('SIGINT',stop);

import {createCipheriv,createDecipheriv,randomBytes,createHmac,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

// Only approved grants live here. Response bodies, video lists and contact data are never persisted.
export function openGrants(file, key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw Error('服务端加密密钥必须为 32 字节');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS account(id TEXT PRIMARY KEY, subject TEXT UNIQUE, secret BLOB, note TEXT); CREATE TABLE IF NOT EXISTS instance(id TEXT PRIMARY KEY)');
  let instance = db.prepare('SELECT id FROM instance LIMIT 1').get()?.id;
  if (!instance) { instance=randomUUID(); db.prepare('INSERT INTO instance VALUES (?)').run(instance); }
  const row = id => db.prepare('SELECT * FROM account WHERE id=?').get(id);
  const hash = subject => createHmac('sha256',key).update(subject).digest('hex');
  function save(id, grant) {
    const fingerprint = hash(grant.subject);
    const owner = db.prepare('SELECT id FROM account WHERE subject=?').get(fingerprint);
    const current = row(id);
    if (!current) throw Error('统计连接已经移除');
    if ((owner && owner.id !== id) || (current.subject && fingerprint !== current.subject)) throw Error('该账号已绑定其他连接，或与原账号不一致');
    const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(id));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(grant),'utf8'),cipher.final()]);
    db.prepare('UPDATE account SET subject=?, secret=?, note=NULL WHERE id=?').run(fingerprint,Buffer.concat([iv,cipher.getAuthTag(),encrypted]),id);
  }
  return {
    instance, save,
    reserve:id=>db.prepare('INSERT OR IGNORE INTO account(id) VALUES (?)').run(id),
    status(id) {const r=row(id);return {active:!!r?.secret,note:r?.note||''};},
    read(id) {
      const r = row(id);
      if (!r?.secret) return;
      const b=Buffer.from(r.secret), d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
      d.setAAD(Buffer.from(id));d.setAuthTag(b.subarray(12,28));
      return JSON.parse(Buffer.concat([d.update(b.subarray(28)),d.final()]).toString('utf8'));
    },
    expire:(id,note)=>db.prepare('UPDATE account SET secret=NULL,note=? WHERE id=?').run(note,id),
    remove:id=>db.prepare('DELETE FROM account WHERE id=?').run(id),
    close:()=>db.close()
  };
}

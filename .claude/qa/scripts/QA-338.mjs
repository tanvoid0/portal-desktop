// QA-338: the credential filter refuses common password forms and leaves ordinary commands alone.
//   PORTAL_RPC_PORT=18422 node .claude/qa/scripts/QA-338.mjs
// Throwaway instance only: switches Learning on, sends FAKE values to /rpc/learn_pattern and forgets
// every row it created. Prints what was stored when it should not have been, and the reverse.
const PORT = process.env.PORTAL_RPC_PORT ?? '18422';
if (PORT === '18420') throw new Error('never against the installed release');
const rpc = async (c, b = {}) => {
  const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${c}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b),
  });
  const t = await r.text();
  return { ok: r.ok, body: t ? JSON.parse(t) : null };
};
const S = 'hunter22';

const refused = {
  'issue: likely to matter': [
    `export DB_PASS=${S}`, `export db_pass=${S}`, `PGPASS=${S}`, `$env:DB_PASS = "${S}"`,
    `docker run -e DB_PASS=${S} img`, `curl -su bob:${S}`, `curl -sSu bob:${S}`, `Connect-Thing -Pass ${S}`,
  ],
  "issue: other tools' flags": [
    `plink -pw ${S}`, `7z a -p${S}`, `zip -P ${S}`, `openssl rsa -in k.pem -passin pass:${S}`,
    `smbclient -U bob%${S}`, `ssh-keygen -N ${S}`,
  ],
  'fix: added after review': [
    `BORG_PASSPHRASE=${S} borg list repo`, `gpg --batch --passphrase ${S} -d f.gpg`,
    `openssl enc -aes-256-cbc -k ${S} -in a`, `ldapsearch -x -w ${S} -b dc=x`, `mosquitto_pub -P ${S} -t t -m 1`,
  ],
  'realistic variants': [
    `plink -ssh me@host -pw ${S}`, `curl -s -H "Accept: a" -sSu bob:${S} "https://example.invalid/x?a=1&b=2"`,
    `cd build && zip -rP ${S} out.zip .`, `PGPASS="${S}" psql -h db`, `sudo 7z x a.7z -p${S}`,
    `ssh-keygen -t ed25519 -C "me" -N '${S}' -f k`,
  ],
};
const learnable = [
  'ffmpeg -pass 1 -i in.mp4 out.mp4', 'SKIP_PASS=true npm test', 'unzip -p a.zip file.txt', 'zip -r out.zip src',
  '7z x a.7z -p-', '7z x a.7z', 'ssh -p 2222 me@host', 'scp -P 22 a me@host:', 'mkdir -p a/b', 'docker run -p 8080:80 img',
  'ssh-keygen -t ed25519 -N "" -f k', 'openssl rsa -in k.pem -passin env:KEYPASS', 'curl -s https://example.invalid',
  'plink -P 22 me@host', 'mosquitto_pub -p 1883 -t t -m 1', 'export DB_PASS_FILE=/run/secrets/db', 'grep -P "a+" file',
  'gradle zip -Penv=prod', 'git log -p', 'echo done; ls -u', 'pytest -p no:cacheprovider', 'npm run test:pass',
];

const was = (await rpc('get_ml_enabled')).body;
await rpc('set_ml_enabled', { enabled: true });
const learn = (command) => rpc('learn_pattern', { patternType: 'command', patternData: { command }, context: 'qa-338' });
const created = [];
let wrong = 0;
for (const [group, commands] of Object.entries(refused)) {
  let n = 0;
  for (const command of commands) {
    const r = await learn(command);
    if (r.ok) created.push(r.body);
    const isRefusal = !r.ok && /password or token/.test(JSON.stringify(r.body));
    if (isRefusal) n++;
    else {
      wrong++;
      console.log(`  NOT REFUSED (${r.ok ? 'stored' : JSON.stringify(r.body)}): ${command}`);
    }
  }
  console.log(`${group}: ${n}/${commands.length} refused`);
}
let kept = 0;
for (const command of learnable) {
  const r = await learn(command);
  if (r.ok) {
    kept++;
    created.push(r.body);
  } else {
    wrong++;
    console.log(`  WRONGLY REFUSED: ${command} -> ${JSON.stringify(r.body)}`);
  }
}
console.log(`ordinary commands: ${kept}/${learnable.length} learned`);

const rows = (await rpc('get_all_patterns')).body;
console.log('stored rows holding the fake secret:', rows.filter((p) => JSON.stringify(p).includes(S)).length);
for (const id of new Set(created)) await rpc('forget_learned_pattern', { patternId: id });
console.log('rows left after forgetting:', (await rpc('get_all_patterns')).body.filter((p) => p.context === 'qa-338').length);
await rpc('set_ml_enabled', { enabled: was });
console.log(wrong ? `${wrong} wrong` : 'all as expected');

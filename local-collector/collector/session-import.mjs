// Imports an explicitly authorised browser session using encrypted transport.
// Only the prepare command emits a public key. No plaintext session values are printed.
import { generateKeyPairSync, privateDecrypt, createDecipheriv } from 'node:crypto';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readConfig, configPath } from './config.mjs';

const [command, directory, envelope] = process.argv.slice(2);
if (command === 'prepare') {
  const dir = await mkdtemp(join(tmpdir(), 'selection-session-'));
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  await writeFile(join(dir, 'private.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  console.log(JSON.stringify({ directory: dir, publicKey: publicKey.export({ format: 'jwk' }) }));
} else if (command === 'apply') {
  if (!directory || !envelope || !resolve(directory).startsWith(resolve(tmpdir()) + '/selection-session-'))
    throw new Error('Invalid encrypted session import.');
  const input = JSON.parse(envelope);
  const privateKey = await readFile(join(directory, 'private.pem'));
  const key = privateDecrypt({ key: privateKey, oaepHash: 'sha256' }, Buffer.from(input.key, 'base64'));
  const packed = Buffer.from(input.data, 'base64'), iv = Buffer.from(input.iv, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(packed.subarray(-16));
  const data = JSON.parse(Buffer.concat([decipher.update(packed.subarray(0, -16)), decipher.final()]).toString('utf8'));
  if (data.origin !== 'https://compass.jinritemai.com' || typeof data.cookie !== 'string' ||
      typeof data.ua !== 'string' || !data.params) throw new Error('Invalid session origin or schema.');
  const config = await readConfig();
  const account = config.accounts.find(a => a.id === 'my-shop');
  if (!account) throw new Error('Configured account missing.');
  const missing = ['msToken', 'verifyFp', '_lid'].filter(key => !data.params[key]);
  if (missing.length) throw new Error('Observed browser request did not contain required session parameters.');
  Object.assign(account, { name: data.name || account.name, cookie: data.cookie, ua: data.ua,
    msToken: data.params.msToken, verifyFp: data.params.verifyFp, _lid: data.params._lid });
  await writeFile(configPath(), JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  await rm(directory, { recursive: true });
  console.log(JSON.stringify({ imported: true, accountId: account.id, cookieCount: data.cookie.split(';').length,
    origin: data.origin, valuesDisplayed: false }));
} else {
  console.log('Usage: node session-import.mjs prepare | apply <temporary-directory> <encrypted-envelope>');
}

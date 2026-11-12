'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createPrivateKey, createPublicKey, sign, createHash } = require('node:crypto');
const { verifyManifest } = require('../app/updater.cjs');
const publicKey = require('../app/update-key.cjs');

// Never copy this key into the package, download directory, source, or server.
const defaultKeyFile = path.join(os.homedir(), '.local/share/mojian-canvas-release/update-private.pem');
async function writeUpdateManifest({ installer, version, output, keyFile = defaultKeyFile }) {
  if (!/^\d+\.\d+\.\d+$/.test(version) || path.basename(installer) !== `MojianCanvasHelper-Setup-${version}.exe`) throw Error('invalid_release_identity');
  const key = createPrivateKey(await fs.readFile(keyFile));
  if (key.asymmetricKeyType !== 'ed25519' || createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString() !== publicKey) throw Error('release_key_mismatch');
  const bytes = await fs.readFile(installer);
  if (bytes.subarray(0, 2).toString() !== 'MZ' || bytes.length > 512 * 1024 * 1024) throw Error('invalid_installer');
  const manifest = { schemaVersion: 1, version, platform: 'win32-x64', url: `https://aivideo.qiongzt.com/clients/updates/${path.basename(installer)}`, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), publishedAt: new Date().toISOString() };
  const payload = Buffer.from(JSON.stringify(manifest));
  const packet = Buffer.from(JSON.stringify({ payload: payload.toString('base64'), signature: sign(null, payload, key).toString('base64') }) + '\n');
  verifyManifest(packet, publicKey);
  await fs.writeFile(output, packet);
  return { filename: path.basename(installer), bytes: manifest.bytes, sha256: manifest.sha256, manifest: path.basename(output), manifestSHA256: createHash('sha256').update(packet).digest('hex') };
}
module.exports = { writeUpdateManifest };

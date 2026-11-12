'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const LIMIT = 200 * 1024 * 1024;

async function downloadMedia(fetcher, url, protocol, signal) {
  let current = protocol.safeMediaUrl(url);
  if (!current) throw Error('media_origin_rejected');
  for (let count = 0; count < 5; count++) {
    const response = await fetcher(current, { redirect: 'manual', signal });
    if (response.status >= 300 && response.status < 400) {
      current = protocol.safeMediaUrl(new URL(response.headers.get('location') || '', current).href);
      if (!current) throw Error('media_origin_rejected');
      continue;
    }
    if (!response.ok || Number(response.headers.get('content-length') || 0) > LIMIT) throw Error('media_download_failed');
    const chunks = []; let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length; if (size > LIMIT) throw Error('media_too_large'); chunks.push(Buffer.from(chunk));
    }
    const bytes = Buffer.concat(chunks);
    return { bytes, ...protocol.validateMediaBytes(bytes) };
  }
  throw Error('media_redirect_limit');
}

async function saveMedia(file, bytes) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const hash = data => createHash('sha256').update(data).digest('hex');
  try {
    const previous = await fs.readFile(file);
    if (hash(previous) !== hash(bytes)) throw Error('media_content_conflict');
    return;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = file + '.' + randomUUID() + '.tmp';
  try { await fs.writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 }); await fs.rename(temporary, file); }
  finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
}
module.exports = { downloadMedia, saveMedia, LIMIT };

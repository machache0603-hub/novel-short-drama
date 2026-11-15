'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');

async function main() {
  const client = path.resolve(__dirname, '..');
  const packageInfo = JSON.parse(await fs.readFile(path.join(client, 'package.json'), 'utf8'));
  const workspace = path.resolve(client, '../..');
  const root = path.join(workspace, 'artifacts/clients');
  const qa = process.argv.includes('--qa');
  if (!/^\d+\.\d+\.\d+$/.test(packageInfo.version)) throw Error('invalid_package_version');
  // Keep older unpacked copies intact; a user may still be running one.
  const output = path.join(root, `mojian-canvas-helper-${packageInfo.version}${qa ? '-qa' : ''}-win-x64`);
  let electronDist;
  const index = process.argv.indexOf('--electron-dist');
  if (index >= 0) electronDist = path.resolve(process.argv[index + 1]);
  else electronDist = path.join(path.dirname(require.resolve('electron/package.json', { paths: [client] })), 'dist');
  await fs.access(path.join(electronDist, 'electron.exe'));
  const relative = path.relative(root, output);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw Error('invalid_package_destination');
  const quote = value => "'" + value.replace(/'/g, "''") + "'";
  const running = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$packageRoot = ${quote(output + path.sep)}; $found = Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($packageRoot, [System.StringComparison]::OrdinalIgnoreCase) }; if ($found) { exit 2 }`], { windowsHide: true, stdio: 'ignore' });
  if (running.status !== 0) throw Error('package_directory_in_use_or_unverifiable');
  await fs.mkdir(root, { recursive: true });
  await fs.rm(output, { recursive: true, force: true });
  await fs.cp(electronDist, output, { recursive: true });
  await fs.rename(path.join(output, 'electron.exe'), path.join(output, 'MojianCanvasHelper.exe'));
  const application = path.join(output, 'resources/app');
  await fs.mkdir(application, { recursive: true });
  for (const name of ['app', 'ui', 'package.json']) await fs.cp(path.join(client, name), path.join(application, name), { recursive: true });
  await fs.mkdir(path.join(application, 'shared'), { recursive: true });
  for (const name of ['upload-diagnostics.js', 'references.js', 'core.js', 'client.js', 'reference-transfer.js', 'progress.js', 'worker-runtime.js', 'scheduler.js']) await fs.copyFile(path.join(workspace, 'packages/canvas-protocol', name), path.join(application, 'shared', name));
  await fs.writeFile(path.join(output, '使用说明.txt'), '安装版：双击 Windows 安装包，按向导选择专用安装目录。便携版：解压全部文件后运行 MojianCanvasHelper.exe，不要单独移动 EXE。\r\nDB3：在网页画布「画布协议连接」获取连接信息并粘贴到软件。默认自动管理独立访客配置，每份两次提交后使用下一份配置，旧任务确认回传后才清理。配置数可在软件中设置为 1～16，默认 3。\r\nDB4：安装 Chrome 桥接 0.1.5 或更新版，先连接网站，再从本软件复制「本机连接信息」粘贴到扩展，连接本地引擎；保持软件运行。本机已安装的 Google Chrome 使用独立目录，不操作日常浏览器。\r\n各配置独立 Cookie 和固定指纹种子，服务端要求的登录、验证、权限和实际额度仍须满足。失败和未知提交同样计入两次，未知任务保留原会话，不重复生成。\r\n软件内提供「检查更新」「下载更新」「安装更新并重启」，不会自动下载或安装。安装前会暂停领取并核对全部原任务。\r\n首次从旧 ZIP 改用安装版时，先处理或结束原任务并退出旧程序。旧任务及「查看原有会话」保留；会话、配对与检查点保存在原本机用户数据目录，卸载默认保留。\r\n');
  if (qa) {
    process.env.QA_ONLY_APP_ID = 'com.mojian.canvas-helper.qa';
    process.env.QA_ONLY_EXECUTABLE_NAME = 'MojianCanvasHelper-QA';
    await fs.rename(path.join(output, 'MojianCanvasHelper.exe'), path.join(output, 'MojianCanvasHelper-QA.exe'));
  }
  const installerOutput = path.join(root, qa ? 'qa-installer' : 'updates');
  const { build, Platform, Arch } = require('electron-builder');
  const builderConfig = require('../electron-builder.cjs');
  await build({ projectDir: client, prepackaged: output, targets: Platform.WINDOWS.createTarget('nsis', Arch.x64), publish: 'never', config: { ...builderConfig, directories: { ...builderConfig.directories, output: installerOutput } } });
  if (qa) { console.log(JSON.stringify({ qa: true, version: packageInfo.version, unpacked: output, installerDirectory: installerOutput })); return; }
  const installer = await require('./update-release.cjs').writeUpdateManifest({ installer: path.join(installerOutput, `MojianCanvasHelper-Setup-${packageInfo.version}.exe`), version: packageInfo.version, output: path.join(installerOutput, 'latest.json') });
  const archive = path.join(root, 'mojian-canvas-helper-win-x64.zip');
  const script = `Compress-Archive -LiteralPath ${quote(output)} -DestinationPath ${quote(archive)} -Force`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) throw Error('archive_failed');
  const bytes = await fs.readFile(archive);
  const metadata = { version: packageInfo.version, runtime: await fs.readFile(path.join(electronDist, 'version'), 'utf8').catch(() => '44.11.1'), unpacked: path.basename(output), archive: path.basename(archive), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), installer };
  await fs.writeFile(path.join(root, 'mojian-canvas-helper-win-x64.json'), JSON.stringify(metadata, null, 2));
  console.log(JSON.stringify(metadata));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });

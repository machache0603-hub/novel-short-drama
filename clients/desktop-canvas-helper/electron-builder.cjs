'use strict';
const path = require('node:path');
const packageInfo = require('./package.json');
const qaAppId = process.env.QA_ONLY_APP_ID;
const qaExecutable = process.env.QA_ONLY_EXECUTABLE_NAME?.replace(/\.exe$/i, '');
const qa = qaAppId != null || qaExecutable != null;
if (qa && (qaAppId !== 'com.mojian.canvas-helper.qa' || qaExecutable !== 'MojianCanvasHelper-QA')) {
  throw Error('installer_qa_identity_invalid');
}

// The reviewed loose app is supplied with --prepackaged. This configuration
// only wraps those exact files in an assisted Windows installer.
module.exports = {
  appId: qa ? qaAppId : 'com.mojian.canvas-helper',
  productName: qa ? packageInfo.productName + ' QA' : packageInfo.productName,
  buildVersion: packageInfo.version,
  directories: { output: path.resolve(__dirname, qa ? '../../artifacts/clients/qa' : '../../artifacts/clients') },
  artifactName: qa ? 'MojianCanvasHelper-QA-Setup-${version}.exe' : 'MojianCanvasHelper-Setup-${version}.exe',
  npmRebuild: false,
  publish: null,
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    executableName: qa ? qaExecutable : 'MojianCanvasHelper',
    // No Windows signing certificate is configured. Keep the reviewed runtime
    // executable unchanged; updater authenticity uses its separate manifest.
    signAndEditExecutable: false,
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: qa ? '画布协议辅助程序 QA' : '画布协议辅助程序',
    deleteAppDataOnUninstall: false,
    runAfterFinish: !qa,
    installerLanguages: ['zh_CN', 'en_US'],
    include: path.join(__dirname, 'build/installer.nsh'),
  },
};

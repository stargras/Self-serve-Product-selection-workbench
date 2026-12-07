import { cp, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const mac = process.platform === 'darwin';
if (!mac && process.platform !== 'win32') throw Error('此安装包仅支持 Windows 和 macOS。');
const source = path.dirname(fileURLToPath(import.meta.url));
const root = process.env.COLLECTOR_INSTALL_ROOT || (mac ? path.join(homedir(), 'Library/Application Support/SelectionWorkbench')
  : path.join(process.env.LOCALAPPDATA, 'SelectionWorkbench'));
const versions = path.join(root, 'versions');
const binary = mac ? 'node' : 'node.exe';
const title = '选品工作台';

async function macShortcut(release) {
  const apps = process.env.COLLECTOR_SHORTCUT_DIR || path.join(homedir(), 'Applications');
  await mkdir(apps, { recursive: true });
  const app = path.join(apps, title + '.app');
  const plist = path.join(app, 'Contents/Info.plist');
  const id = 'com.selectionworkbench.collector';
  const old = await readFile(plist, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (old && !old.includes('<string>' + id + '</string>')) throw Error('应用程序目录已有同名应用，请先为其改名。');
  const bin = path.join(app, 'Contents/MacOS');
  await mkdir(bin, { recursive: true });
  await writeFile(plist, '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>' +
    '<key>CFBundleIdentifier</key><string>' + id + '</string><key>CFBundleExecutable</key><string>launch</string>' +
    '<key>CFBundlePackageType</key><string>APPL</string><key>CFBundleName</key><string>选品工作台</string></dict></plist>');
  const quoted = "'" + release.replaceAll("'", "'\\''") + "'";
  const script = '#!/bin/sh\ncd ' + quoted + ' || exit 1\nexec ./node ./desktop.mjs >> ../../startup.log 2>&1\n';
  const tmp = path.join(bin, '.launch-' + path.basename(release));
  await writeFile(tmp, script, { mode: 0o755 });
  await rename(tmp, path.join(bin, 'launch'));
  return app;
}

function windowsShortcut(release) {
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -TypeDefinition ([IO.File]::ReadAllText($env:SELECTION_SHORTCUT_SOURCE))",
    "$desktop = if ($env:COLLECTOR_SHORTCUT_DIR) { $env:COLLECTOR_SHORTCUT_DIR } else { [Environment]::GetFolderPath('DesktopDirectory') }",
    "$link = [IO.Path]::Combine($desktop, $env:SELECTION_SHORTCUT_NAME)",
    "[SelectionWorkbenchShortcut]::Create($link, $env:SELECTION_POWERSHELL, $env:SELECTION_RELEASE)",
  ].join('; ');
  const result = spawnSync(powershell, ['-STA', '-NoProfile', '-NonInteractive', '-Command', command], {
    env: {
      ...process.env, SELECTION_RELEASE: release, SELECTION_POWERSHELL: powershell,
      SELECTION_SHORTCUT_SOURCE: path.join(source, 'WindowsShortcut.cs'), SELECTION_SHORTCUT_NAME: title + '.lnk',
    },
    stdio: 'inherit', windowsHide: true,
  });
  if (result.error || result.status !== 0) throw Error('无法创建桌面快捷方式。请确认当前用户的桌面目录可写。');
  return '桌面上的选品工作台';
}

await mkdir(versions, { recursive: true, mode: 0o700 });
const release = await mkdtemp(path.join(versions, '1.1.1-'));
let linked = false;
try {
  await cp(path.join(source, 'payload'), release, { recursive: true });
  await copyFile(process.execPath, path.join(release, binary));
  const shortcut = mac ? await macShortcut(release) : windowsShortcut(release);
  linked = true;
  const run = spawnSync(path.join(release, binary), [path.join(release, 'desktop.mjs'), '--service-only'], { stdio: 'inherit', windowsHide: true });
  if (run.error || run.status !== 0) throw Error('已安装，服务尚未就绪。请根据上方提示处理后重新打开选品工作台。');
  console.log('安装完成。返回网页连接本机服务；下次可直接打开' + shortcut + '。');
} catch (error) {
  if (!linked) await rm(release, { recursive: true, force: true });
  console.error(error.message);
  process.exitCode = 1;
}

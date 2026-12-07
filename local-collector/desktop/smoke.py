"""Install the release ZIP in a disposable user directory and exercise the launcher."""
import json
import os
import platform
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen
import zipfile

mac = sys.platform == "darwin"
if not mac and sys.platform != "win32":
    raise SystemExit("Run this check on macOS or Windows.")
with tempfile.TemporaryDirectory() as temp:
    base = Path(temp)
    root = base / "用户 资料"
    shortcuts = base / "启动入口"
    shortcuts.mkdir()
    extracted = base / "解压 安装"
    with zipfile.ZipFile(sys.argv[1]) as archive:
        archive.extractall(extracted)
        for entry in archive.infolist():
            if mac and entry.external_attr >> 16 & 0o111:
                (extracted / entry.filename).chmod(0o755)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(os.environ, COLLECTOR_INSTALL_ROOT=str(root), COLLECTOR_SHORTCUT_DIR=str(shortcuts),
               COLLECTOR_DESKTOP_PORT=str(port), COLLECTOR_DESKTOP_NO_OPEN="1")
    install = ["/bin/bash", "Install-Mac.command"] if mac else ["cmd.exe", "/d", "/c", "Install-Windows.cmd"]
    pid_file = root / "service.pid"
    try:
        subprocess.run(install, cwd=extracted, env=env, check=True, timeout=45)
        with urlopen(f"http://127.0.0.1:{port}/api/status", timeout=4) as response:
            assert json.load(response)["service"] == "selection-compass-collector"
        pid = int(pid_file.read_text())
        shortcut = shortcuts / ("选品工作台.app" if mac else "选品工作台.lnk")
        assert shortcut.exists(), shortcut
        release, = (root / "versions").iterdir()
        runtime = release / ("node" if mac else "node.exe")
        subprocess.run([str(runtime), "-e", "require('./collector/node_modules/playwright-core').chromium.name()"],
                       cwd=release, env=env, check=True, timeout=10)
        if mac:
            subprocess.run([str(shortcut / "Contents/MacOS/launch")], env=env, check=True, timeout=12)
        else:
            subprocess.run(["powershell.exe", "-NoProfile", "-Command",
                "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:SMOKE_LINK);"
                "if(!(Test-Path $s.TargetPath) -or !(Test-Path $s.WorkingDirectory)){exit 2};"
                "$p=Start-Process $s.TargetPath -ArgumentList $s.Arguments -WorkingDirectory $s.WorkingDirectory -Wait -PassThru;exit $p.ExitCode"],
                env=dict(env, SMOKE_LINK=str(shortcut)), check=True, timeout=20)
        assert int(pid_file.read_text()) == pid
        print("PASS: install, bundled browser library, desktop launcher and reuse on", platform.platform())
    finally:
        if pid_file.exists():
            os.kill(int(pid_file.read_text()), signal.SIGTERM)
            for _ in range(30):
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                        time.sleep(0.1)
                except OSError:
                    break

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
    def stop_service():
        if not pid_file.exists():
            return
        pid = int(pid_file.read_text())
        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        for _ in range(100):
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                    time.sleep(0.1)
            except OSError:
                break
        pid_file.unlink(missing_ok=True)

    try:
        subprocess.run(install, cwd=extracted, env=env, check=True, timeout=45)
        with urlopen(f"http://127.0.0.1:{port}/api/status", timeout=4) as response:
            assert json.load(response)["service"] == "selection-compass-collector"
        shortcut = shortcuts / ("选品工作台.app" if mac else "选品工作台.lnk")
        assert shortcut.exists(), shortcut
        release, = (root / "versions").iterdir()
        runtime = release / ("node" if mac else "node.exe")
        subprocess.run([str(runtime), "-e", "require('./collector/node_modules/playwright-core').chromium.name()"],
                       cwd=release, env=env, check=True, timeout=10)
        def open_shortcut():
            if mac:
                subprocess.run([str(shortcut / "Contents/MacOS/launch")], env=env, check=True, timeout=15)
            else:
                command = (
                    "$ErrorActionPreference='Stop';"
                    "$p=Start-Process -FilePath $env:SMOKE_LINK -PassThru;"
                    "if ($p -and !$p.WaitForExit(15000)){exit 2};"
                    "if ($p){exit $p.ExitCode}"
                )
                subprocess.run(["powershell.exe", "-NoProfile", "-Command", command],
                               env=dict(env, SMOKE_LINK=str(shortcut)), check=True, timeout=20)

        stop_service()
        open_shortcut()
        for _ in range(100):
            try:
                with urlopen(f"http://127.0.0.1:{port}/api/status", timeout=1) as response:
                    if json.load(response)["service"] == "selection-compass-collector" and pid_file.exists():
                        break
            except OSError:
                pass
            time.sleep(0.1)
        else:
            raise AssertionError("The desktop shortcut did not start the local collector")
        restarted = int(pid_file.read_text())
        open_shortcut()
        assert int(pid_file.read_text()) == restarted
        print("PASS: install, browser library, cold launch and process reuse on", platform.platform())
    finally:
        stop_service()

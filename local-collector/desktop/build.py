"""Build offline Windows and macOS installers from pinned upstream distributions."""
import argparse
import base64
import hashlib
from pathlib import Path
import tarfile
import tempfile
from urllib.request import urlopen
import zipfile
from concurrent.futures import ThreadPoolExecutor

HERE = Path(__file__).resolve().parent
VERSION = "24.22.3"
NODE = {
    "macos": {"arm64": "ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd",
              "x64": "977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7"},
    "windows": {"arm64": "b3cc74a295b39d4f273271e96f58c06dd2b35757ca12abec64c7d0598b434f14",
                "x64": "e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f"},
}
PW_HASH = base64.b64decode("wPYSwEBJY9GHraISXqyqtx0na0LpO3XEX7jNDhntbex7tzUS7kLnZsOlFruFJB4Hi/rhDMjXGqHewDZ68nYZVw==").hex()
MODULES = ["server.mjs", "config.mjs", "protocol.mjs", "service-contract.mjs", "shop-browser.mjs", "shop-page.mjs"]


def obtain(cache, url, algorithm, digest):
    file = cache / url.rsplit("/", 1)[1]
    if not file.exists():
        with urlopen(url, timeout=120) as stream:
            body = stream.read()
        if hashlib.new(algorithm, body).hexdigest() != digest:
            raise ValueError("Invalid upstream checksum: " + file.name)
        with tempfile.NamedTemporaryFile(dir=cache, delete=False) as tmp:
            tmp.write(body)
        Path(tmp.name).replace(file)
    if hashlib.new(algorithm, file.read_bytes()).hexdigest() != digest:
        raise ValueError("Invalid cached checksum: " + file.name)
    return file


def write(z, name, data, mode=0o644):
    entry = zipfile.ZipInfo(name, (2026, 12, 7, 0, 0, 0))
    entry.create_system = 3
    entry.external_attr = (0o100000 | mode) << 16
    z.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=4)


def build(platform, output, cache, pw):
    mac = platform == "macos"
    dest = output / ("selection-collector-" + platform + ".zip")
    with zipfile.ZipFile(dest.with_suffix(".part"), "w") as z:
        installer = "Install-Mac.command" if mac else "Install-Windows.cmd"
        raw = (HERE / installer).read_text(encoding="utf-8")
        write(z, installer, raw if mac else raw.replace("\n", "\r\n"), 0o755)
        if not mac:
            write(z, "WindowsShortcut.cs", (HERE / "WindowsShortcut.cs").read_bytes())
        write(z, "install.mjs", (HERE / "install.mjs").read_bytes())
        write(z, "payload/desktop.mjs", (HERE / "desktop.mjs").read_bytes())
        write(z, "使用说明.txt", (HERE / "操作说明.txt").read_bytes())
        for name in MODULES:
            write(z, "payload/collector/" + name, (HERE.parent / "collector" / name).read_bytes())
        with tarfile.open(pw) as tar:
            for member in tar:
                if not member.isfile():
                    continue
                parts = member.name.split("/")
                if parts[0] != "package" or any(p in ("", ".", "..") for p in parts):
                    raise ValueError(member.name)
                write(z, "payload/collector/node_modules/playwright-core/" + "/".join(parts[1:]),
                      tar.extractfile(member).read(), member.mode & 0o755)
        for arch, digest in NODE[platform].items():
            base = f"node-v{VERSION}-{'darwin' if mac else 'win'}-{arch}"
            url = f"https://nodejs.org/dist/v{VERSION}/{base}" + (".tar.gz" if mac else ".zip")
            archive = obtain(cache, url, "sha256", digest)
            if mac:
                with tarfile.open(archive) as tar:
                    binary = tar.extractfile(base + "/bin/node").read()
                    license_text = tar.extractfile(base + "/LICENSE").read()
            else:
                with zipfile.ZipFile(archive) as src:
                    binary = src.read(base + "/node.exe")
                    license_text = src.read(base + "/LICENSE")
            write(z, f"runtime/{arch}/" + ("node" if mac else "node.exe"), binary, 0o755)
            if arch == "arm64":
                write(z, "payload/licenses/Node-LICENSE", license_text)
    dest.with_suffix(".part").replace(dest)
    print(dest, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--platform", choices=["macos", "windows", "both"], default="both")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    args.cache.mkdir(parents=True, exist_ok=True)
    pw = obtain(args.cache, "https://registry.npmjs.org/playwright-core/-/playwright-core-1.62.1.tgz", "sha512", PW_HASH)
    targets = list(NODE) if args.platform == "both" else [args.platform]
    with ThreadPoolExecutor(max_workers=len(targets)) as pool:
        list(pool.map(lambda p: build(p, args.output, args.cache, pw), targets))

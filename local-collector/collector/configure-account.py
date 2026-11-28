"""Configure this collector's account interactively; never display session values."""
import getpass
import json
import os
from pathlib import Path
import sys
import tempfile


def main():
    if not sys.stdin.isatty():
        raise ValueError("请在本机终端交互运行，不要把凭据写在命令参数中。")
    path = Path(os.environ.get("COLLECTOR_CONFIG", Path(__file__).parent / ".local/config.json"))
    config = json.loads(path.read_text())
    account = next((a for a in config["accounts"] if a["id"] == "my-shop"), None)
    if account is None:
        raise ValueError("未找到 my-shop 配置，未修改任何内容。")
    print("从已登录罗盘的同一条真实请求填写以下参数；输入不回显，留空保留已有值。")
    print("Cookie、User-Agent 在请求标头中；msToken、verifyFp、_lid 在请求网址参数中。")
    values = {}
    for key in ("cookie", "ua", "msToken", "verifyFp", "_lid"):
        value = getpass.getpass(f"{key}: ").strip() or account.get(key, "")
        if not value or "\n" in value or "\r" in value:
            raise ValueError(f"{key} 缺失或包含换行；未保存任何修改。")
        values[key] = value
    account.update(values)
    account["name"] = input("店铺名称（留空保留）: ").strip() or account["name"]
    fd, temporary = tempfile.mkstemp(prefix=".config-", dir=path.parent)
    try:
        with os.fdopen(fd, "w") as stream:
            json.dump(config, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    print("本机配置已保存。无需重启服务；返回工作台刷新连接后再验证实际取数权限。")


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        print("\n已取消，未保存修改。")
        sys.exit(1)
    except (ValueError, OSError) as error:
        print(f"配置未完成：{error}")
        sys.exit(1)

#!/bin/bash
set -eu
cd "$(dirname "$0")"
case "$(uname -m)" in
  arm64) arch=arm64 ;;
  x86_64) arch=x64 ;;
  *) echo "此安装包支持 Apple 芯片和 Intel Mac。"; exit 1 ;;
esac
echo '安装选品工作台：本机服务仅允许本工作台的正式版和开发预览申请配对。'
./runtime/"$arch"/node install.mjs || { read -r -p '安装未完成，请查看上方错误，回车退出。'; exit 1; }

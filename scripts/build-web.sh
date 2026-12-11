#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm --prefix ui run build
test -s ui/dist/client/index.html
rm -rf app/web
mkdir -p app/web
cp -R ui/dist/client/. app/web/

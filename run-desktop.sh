#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if [ ! -d "node_modules" ]; then
  echo "در حال نصب پیش‌نیازها..."
  npm install
fi

echo "در حال ساخت و اجرای نسخه دسکتاپ چهره‌نگار..."
npm run desktop

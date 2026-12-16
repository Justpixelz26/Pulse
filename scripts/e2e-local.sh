#!/usr/bin/env bash
# Build + start the web app against the local QA database and run Playwright.
set -euo pipefail
cd "$(dirname "$0")/../apps/web"
export DATABASE_URL=${DATABASE_URL:-postgres://pulse_test:pulse@localhost:5432/pulse_qa}
export ADMIN_PASSWORD_HASH=${ADMIN_PASSWORD_HASH:-'scrypt$96f3ba681b70ec2fdaafc9b9ff071959$d9003f6658a3a1fd72a0b2602e25c761d8a5d27ed1face7764900cd30097957c'}
export ADMIN_SESSION_SECRET=${ADMIN_SESSION_SECRET:-$(openssl rand -hex 32)}
pkill -f "next-server|next start" || true
npx next build > /tmp/build.log 2>&1 || { tail -30 /tmp/build.log; exit 1; }
(npx next start -p 3100 > /tmp/web.log 2>&1 &)
sleep 4
npx playwright test "$@"

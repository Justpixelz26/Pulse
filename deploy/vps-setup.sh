#!/usr/bin/env bash
# Pulse engine: one-shot install / update for an Ubuntu VPS, run as root.
# Expects /opt/pulse/.env to exist (secrets are never stored in this public repo).
# Safe to re-run: it updates the engine and keeps existing treasury keys.
set -euo pipefail

BASE="https://raw.githubusercontent.com/Justpixelz26/Pulse/${PULSE_REF:-main}/deploy/worker"
APP=/opt/pulse/app
KEYS=/opt/pulse/treasury
ENVF=/opt/pulse/.env
PM2_NAME=pulse-worker
NKEYS=5
# PULSE_NETWORK=mainnet runs a second, separate engine for mainnet: its own
# settings file, its own treasury wallets and its own pm2 process. Devnet keeps running.
if [ "${PULSE_NETWORK:-devnet}" = mainnet ]; then
  APP=/opt/pulse/app-mainnet
  KEYS=/opt/pulse/treasury-mainnet
  ENVF=/opt/pulse/.env.mainnet
  PM2_NAME=pulse-mainnet
  NKEYS=2
fi

say() { printf '\n\033[1;31m▶\033[0m %s\n' "$*"; }

[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }
if [ "$PM2_NAME" = pulse-mainnet ]; then
  # Mainnet spends real SOL; it only starts with the owner's explicit go-ahead in the command.
  [ "${PULSE_MAINNET_OK:-}" = yes-mainnet ] || { echo "Mainnet needs PULSE_MAINNET_OK=yes-mainnet in the command."; exit 1; }
  [ -f /opt/pulse/.env ] || { echo "Missing /opt/pulse/.env (the devnet settings)."; exit 1; }
  if [ ! -f "$ENVF" ]; then
    say "Creating mainnet settings from the devnet ones"
    DBURL=$(grep -E '^DATABASE_URL=' /opt/pulse/.env | cut -d= -f2-)
    RPCS=$(grep -E '^RPC_URLS=' /opt/pulse/.env | cut -d= -f2- | sed 's#devnet\.helius-rpc\.com#mainnet.helius-rpc.com#g; s#api\.devnet\.solana\.com#api.mainnet-beta.solana.com#g')
    case "$RPCS" in *devnet*|"") echo "Couldn't derive a mainnet RPC url from RPC_URLS."; exit 1;; esac
    umask 077
    cat > "$ENVF" <<ENV
DATABASE_URL=$DBURL
RPC_URLS=$RPCS
SOLANA_NETWORK=mainnet-beta
EXECUTION_MODE=LIVE
LIVE_TRADING_AUTHORIZED=yes-i-accept-the-risk
MAINNET_AUTHORIZED=yes-mainnet
TREASURY_KEYPAIR_DIR=$KEYS
WORKER_NAME=pulse-mainnet
HEALTH_PORT=8792
MIN_FEE_CLAIM_LAMPORTS=20000000
ENV
  fi
fi
[ -f "$ENVF" ] || { echo "Missing $ENVF. Paste the settings block first."; exit 1; }
chmod 600 "$ENVF"
# Pulse uses port 8791 for its local health check (8787 is often taken).
sed -i 's/^HEALTH_PORT=8787$/HEALTH_PORT=8791/' "$ENVF"
HEALTH_PORT=$(grep -E '^HEALTH_PORT=' "$ENVF" | cut -d= -f2)

say "Checking Node.js (needs 20.6 or newer)"
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>20||(a===20&&b>=6)?0:1)' && NEED_NODE=0
fi
if [ "$NEED_NODE" = 1 ]; then
  say "Installing Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

if ! command -v pm2 >/dev/null 2>&1; then
  say "Installing pm2"
  npm install -g pm2
fi

say "Downloading the Pulse engine"
mkdir -p "$APP/migrations"
for f in main.cjs treasury-generate.cjs migrations/0001_init.sql migrations/0002_launch.sql migrations/0003_inventory.sql migrations/0004_price_gap.sql migrations/0005_rebuy_gap_5pct.sql migrations/0006_lp_value.sql migrations/0007_no_wait.sql; do
  curl -fsSL "$BASE/$f" -o "$APP/$f.tmp" && mv "$APP/$f.tmp" "$APP/$f"
done

mkdir -p "$KEYS" && chmod 700 "$KEYS"
if ! ls "$KEYS"/*.json >/dev/null 2>&1; then
  say "Creating $NKEYS treasury wallets (keys stay in $KEYS, only public addresses go to the database)"
  ( cd "$APP" && TREASURY_KEYPAIR_DIR="$KEYS" node --env-file="$ENVF" --no-deprecation treasury-generate.cjs "$NKEYS" )
else
  say "Treasury wallets already exist: $(ls "$KEYS"/*.json | wc -l) found, keeping them"
fi

say "Starting the engine under pm2 as '$PM2_NAME'"
pm2 delete "$PM2_NAME" >/dev/null 2>&1 || true
pm2 start "$APP/main.cjs" --name "$PM2_NAME" --cwd "$APP" \
  --node-args="--env-file=$ENVF --no-deprecation" --kill-timeout 120000 --max-memory-restart 600M
pm2 save
pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true

say "Waiting for the first engine cycle"
for i in $(seq 1 24); do
  sleep 5
  H=$(curl -fsS http://127.0.0.1:${HEALTH_PORT:-8791}/health 2>/dev/null || true)
  case "$H" in *'"lastTickOk":"'*) break;; esac
  case "$H" in *'"mode":'*) ;; *) H="";; esac
done
echo "${H:-no health response yet}"
pm2 logs "$PM2_NAME" --lines 8 --nostream || true
sleep 20; tail -n 20 "/root/.pm2/logs/$PM2_NAME-out.log" 2>/dev/null | grep -q "fatal" && echo "ENGINE NOT RUNNING: send this output to Claude" || grep -q "\"worker starting\"" "/root/.pm2/logs/$PM2_NAME-out.log" 2>/dev/null && echo "ENGINE RUNNING" || echo "ENGINE NOT RUNNING: send this output to Claude"

say "Done. Back up $KEYS somewhere safe and offline: those files ARE the treasuries."

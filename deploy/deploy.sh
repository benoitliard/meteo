#!/usr/bin/env bash
# Envoie le code au serveur, puis l'installe ou le met à jour. Lancé par GitHub Actions
# après les tests, ou à la main avec les réglages dans deploy/server.env (non versionné) :
#   SERVER=root@adresse-ip  SSH_KEY=  APP_DOMAIN=  HUB_DOMAIN=  HUB_ID=  LATITUDE=  LONGITUDE=
#   REDIRECT_DOMAINS=  (facultatif : anciens noms du site, séparés par des espaces)
#   RIVERS_URL=  (facultatif : adresse du Worker Cloudflare des rivières)
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f deploy/server.env ]; then source deploy/server.env; fi
: "${SERVER:?}" "${SSH_KEY:?}" "${APP_DOMAIN:?}" "${HUB_DOMAIN:?}" "${HUB_ID:?}" "${LATITUDE:?}" "${LONGITUDE:?}"

SSH=(ssh -i "${SSH_KEY/#\~/$HOME}" -o IdentitiesOnly=yes -o BatchMode=yes)
"${SSH[@]}" "$SERVER" 'mkdir -p /opt/meteo'
rsync -rlptz --delete --exclude node_modules --exclude server.env -e "${SSH[*]}" \
  package.json package-lock.json src public deploy "$SERVER:/opt/meteo/"
"${SSH[@]}" "$SERVER" "$(printf 'APP_DOMAIN=%q HUB_DOMAIN=%q HUB_ID=%q LATITUDE=%q LONGITUDE=%q REDIRECT_DOMAINS=%q RIVERS_URL=%q bash /opt/meteo/deploy/setup.sh' \
  "$APP_DOMAIN" "$HUB_DOMAIN" "$HUB_ID" "$LATITUDE" "$LONGITUDE" "${REDIRECT_DOMAINS:-}" "${RIVERS_URL:-}")"

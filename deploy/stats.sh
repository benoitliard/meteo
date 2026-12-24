#!/usr/bin/env bash
# Prépare les statistiques de visites sur le serveur, les copie dans data/ et les ouvre. Lancé par « npm run stats ».
# SERVER et SSH_KEY viennent de deploy/server.env ; sans lui, SERVER vient des réglages du dépôt GitHub.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f deploy/server.env ]; then source deploy/server.env; fi
SERVER=${SERVER:-$(gh variable get SERVER)}
SSH_KEY=${SSH_KEY:-~/.ssh/do_meteo}

mkdir -p data
(umask 077; ssh -i "${SSH_KEY/#\~/$HOME}" -o IdentitiesOnly=yes -o BatchMode=yes "$SERVER" \
  'systemctl start meteo-stats && cat /var/lib/private/meteo-stats/report.html' > data/visites.html.tmp)
mv data/visites.html.tmp data/visites.html
echo 'Rapport : data/visites.html'
if command -v open >/dev/null; then open data/visites.html; fi

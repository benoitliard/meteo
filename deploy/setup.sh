#!/usr/bin/env bash
# Installe ou met à jour la station météo sur Ubuntu 24.04. Lancé sur le serveur par deploy.sh.
# Le code doit déjà être dans /opt/meteo. Le script peut être relancé sans danger.
set -euo pipefail

: "${APP_DOMAIN:?}" "${HUB_DOMAIN:?}" "${HUB_ID:?}" "${LATITUDE:?}" "${LONGITUDE:?}"
# Autres noms du site (séparés par des espaces), redirigés vers APP_DOMAIN.
REDIRECT_DOMAINS=${REDIRECT_DOMAINS:-}
RIVERS_URL=${RIVERS_URL:-}
export DEBIAN_FRONTEND=noninteractive

echo '== Paquets'
# Au premier démarrage, Ubuntu installe encore ses propres mises à jour.
if command -v cloud-init >/dev/null; then cloud-init status --wait >/dev/null || true; fi
echo 'DPkg::Lock::Timeout "300";' > /etc/apt/apt.conf.d/90meteo-lock
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg nginx libnginx-mod-stream certbot sqlite3 ufw goaccess >/dev/null
if ! node --version 2>/dev/null | grep -q '^v24\.'; then
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
  echo 'deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main' \
    > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs >/dev/null
fi

echo '== Mémoire d’échange (petit serveur)'
if [ ! -f /swapfile ]; then
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  swapon /swapfile
fi

echo '== Pare-feu'
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

echo '== Application'
id meteo >/dev/null 2>&1 || useradd --system --home-dir /var/lib/meteo --shell /usr/sbin/nologin meteo
install -d -o meteo -g meteo -m 700 /var/lib/meteo
install -d -o root -g meteo -m 750 /etc/meteo
(cd /opt/meteo && npm ci --omit=dev --no-audit --no-fund --silent)

cat > /etc/meteo/config <<EOF
NODE_ENV=production
TZ=America/Toronto
HUB_ID=$HUB_ID
LATITUDE=$LATITUDE
LONGITUDE=$LONGITUDE
FORWARD_ACURITE=1
RIVERS_URL=$RIVERS_URL
DB_PATH=/var/lib/meteo/meteo.db
APP_URL=https://$APP_DOMAIN
APP_HOST=127.0.0.1
APP_PORT=8080
INGEST_HOST=127.0.0.1
INGEST_PORT=8443
INGEST_TLS_CERT=/etc/meteo/hub-cert.pem
INGEST_TLS_KEY=/etc/meteo/hub-key.pem
EOF

echo '== Certificats'
install -d /var/www/certbot /etc/letsencrypt/renewal-hooks/deploy
cat > /etc/nginx/sites-available/meteo-http <<EOF
server {
  listen 80 default_server;
  listen [::]:80 default_server;
  location /.well-known/acme-challenge/ { root /var/www/certbot; }
  location / { return 301 https://$APP_DOMAIN\$request_uri; }
}
EOF
rm -f /etc/nginx/sites-enabled/default
ln -sf /etc/nginx/sites-available/meteo-http /etc/nginx/sites-enabled/meteo-http
nginx -t -q
systemctl enable nginx
systemctl restart nginx

# Copie le certificat du hub là où l'app peut le lire, à l'installation et à chaque renouvellement.
cat > /etc/letsencrypt/renewal-hooks/deploy/meteo <<EOF
#!/bin/sh
set -e
install -o root -g meteo -m 640 /etc/letsencrypt/live/$HUB_DOMAIN/fullchain.pem /etc/meteo/hub-cert.pem
install -o root -g meteo -m 640 /etc/letsencrypt/live/$HUB_DOMAIN/privkey.pem /etc/meteo/hub-key.pem
if systemctl is-active --quiet meteo; then systemctl restart meteo; fi
systemctl reload nginx
EOF
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/meteo
CERTBOT=(certbot certonly --webroot -w /var/www/certbot --non-interactive --agree-tos
  --register-unsafely-without-email --keep-until-expiring)
# Le renouvellement automatique peut tourner au même moment : Certbot refuse alors de démarrer.
# On réessaie pendant 2 minutes dans ce seul cas ; toute autre erreur arrête tout de suite.
certificate() {
  local output try
  for try in {1..25}; do
    if output=$("${CERTBOT[@]}" "$@" 2>&1); then printf '%s\n' "$output"; return 0; fi
    [[ $output == *'Another instance of Certbot is already running'* ]] || break
    if ((try == 1)); then echo 'Certbot est occupé : attente.'; fi
    if ((try < 25)); then sleep 5; fi
  done
  printf '%s\n' "$output" >&2
  return 1
}
certificate --cert-name "$APP_DOMAIN" -d "$APP_DOMAIN"
# Un ancien nom sans DNS valide ne doit pas empêcher la mise à jour : il est alors ignoré.
REDIRECTS=()
for domain in $REDIRECT_DOMAINS; do
  if certificate --cert-name "$domain" -d "$domain"; then REDIRECTS+=("$domain")
  else echo "Redirection ignorée, certificat impossible : $domain" >&2; fi
done
# RSA : le vieux TLS du hub pourrait refuser un certificat ECDSA.
certificate --cert-name "$HUB_DOMAIN" -d "$HUB_DOMAIN" --key-type rsa
/etc/letsencrypt/renewal-hooks/deploy/meteo

echo '== Service'
cat > /etc/systemd/system/meteo.service <<EOF
[Unit]
Description=Station météo
After=network-online.target
Wants=network-online.target

[Service]
User=meteo
WorkingDirectory=/opt/meteo
EnvironmentFile=/etc/meteo/config
ExecStart=/usr/bin/node src/server.js
Restart=always
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=/var/lib/meteo

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable meteo
systemctl restart meteo
rm -f /etc/meteo/env # ancien mot de passe, devenu inutile

echo '== Nginx'
# Le port 443 est partagé. Le nom de l'app mène à l'app. Tout le reste, y compris un hub
# qui n'annonce aucun nom, va directement à la réception, qui gère TLS 1.1 elle-même.
cat > /etc/nginx/modules-enabled/99-meteo-stream.conf <<EOF
stream {
  map \$ssl_preread_server_name \$meteo_backend {
    $APP_DOMAIN 127.0.0.1:8444;
$(for domain in "${REDIRECTS[@]}"; do echo "    $domain 127.0.0.1:8444;"; done)
    default     127.0.0.1:8445;
  }
  server {
    listen 443;
    listen [::]:443;
    ssl_preread on;
    proxy_protocol on; # transmet l'adresse du visiteur au journal de Nginx
    proxy_pass \$meteo_backend;
  }
  server { # retire l'en-tête PROXY, que la réception ne connaît pas
    listen 127.0.0.1:8445 proxy_protocol;
    proxy_pass 127.0.0.1:8443;
  }
}
EOF
cat > /etc/nginx/sites-available/meteo-app <<EOF
# Limite par adresse. Une première visite demande environ 80 fichiers d'un coup : la réserve de 300
# laisse passer plusieurs visiteurs derrière la même adresse. Au-delà, réponse 429.
limit_req_zone \$binary_remote_addr zone=visiteurs:10m rate=20r/s;
server {
  listen 127.0.0.1:8444 ssl http2 proxy_protocol;
  server_name $APP_DOMAIN;
  ssl_certificate /etc/letsencrypt/live/$APP_DOMAIN/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/$APP_DOMAIN/privkey.pem;
  ssl_protocols TLSv1.2 TLSv1.3;
  set_real_ip_from 127.0.0.1;
  real_ip_header proxy_protocol;
  add_header Strict-Transport-Security "max-age=31536000" always;
  gzip on;
  gzip_vary on;
  gzip_comp_level 6;
  gzip_min_length 1000;
  gzip_types text/css text/javascript text/plain application/json application/manifest+json application/xml image/svg+xml;
  limit_req zone=visiteurs burst=300 nodelay;
  limit_req_status 429;
  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host \$host;
  }
}
EOF
for domain in "${REDIRECTS[@]}"; do
  cat >> /etc/nginx/sites-available/meteo-app <<EOF
server {
  listen 127.0.0.1:8444 ssl http2 proxy_protocol;
  server_name $domain;
  ssl_certificate /etc/letsencrypt/live/$domain/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/$domain/privkey.pem;
  ssl_protocols TLSv1.2 TLSv1.3;
  return 301 https://$APP_DOMAIN\$request_uri;
}
EOF
done
ln -sf /etc/nginx/sites-available/meteo-app /etc/nginx/sites-enabled/meteo-app
nginx -t -q
systemctl restart nginx

echo '== Copie quotidienne de la base (7 jours)'
install -d -m 700 /var/backups/meteo
cat > /etc/cron.daily/meteo-backup <<'EOF'
#!/bin/sh
set -e
sqlite3 /var/lib/meteo/meteo.db ".timeout 10000" ".backup /var/backups/meteo/meteo-$(date +%u).db"
EOF
chmod 755 /etc/cron.daily/meteo-backup

echo '== Statistiques de visites'
# Compte temporaire sans privilège : il lit le journal de Nginx (groupe adm) et n'écrit que son rapport.
cat > /etc/systemd/system/meteo-stats.service <<'EOF'
[Unit]
Description=Statistiques de visites (GoAccess)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/opt/meteo/deploy/stats-report.sh
DynamicUser=yes
SupplementaryGroups=adm
StateDirectory=meteo-stats
StateDirectoryMode=0700
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
Nice=10
MemoryMax=300M
TimeoutStartSec=15min
EOF
cat > /etc/systemd/system/meteo-stats.timer <<'EOF'
[Unit]
Description=Statistiques de visites, chaque nuit

[Timer]
OnCalendar=*-*-* 01:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now meteo-stats.timer

for _ in $(seq 20); do
  if curl -fsS -o /dev/null http://127.0.0.1:8080/ 2>/dev/null; then
    echo "Prêt : https://$APP_DOMAIN"
    exit 0
  fi
  sleep 1
done
echo 'L’app ne répond pas. Voir : journalctl -u meteo -n 50' >&2
exit 1

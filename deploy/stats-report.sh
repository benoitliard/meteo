#!/usr/bin/env bash
# Statistiques de visites : GoAccess lit le journal de Nginx. Lancé sur le serveur par meteo-stats.service,
# chaque nuit et à la demande (stats.sh). Les jours complets sont ajoutés une seule fois à l'historique ;
# le jour en cours est lu de nouveau à chaque rapport.
set -euo pipefail
export LC_ALL=C.UTF-8 # les mois du journal sont en anglais
umask 077
LOGS=${LOGS:-/var/log/nginx}
cd "${STATE_DIRECTORY:?}"
rm -rf work && mkdir work

# Lieu des adresses : base gratuite DB-IP (CC BY 4.0), une par mois. Sans la nouvelle, l'ancienne sert.
geo=dbip-city-lite-$(date +%Y-%m).mmdb
if [ ! -f "$geo" ]; then
  if curl -fsS --max-time 300 "https://download.db-ip.com/free/$geo.gz" | gunzip > work/geo; then
    rm -f dbip-*.mmdb
    mv work/geo "$geo"
  else
    echo 'Base DB-IP du mois indisponible.' >&2
  fi
fi
geo=$(find . -maxdepth 1 -name 'dbip-*.mmdb' | head -1)

# Lignes d'un jour (AAAAMMJJ), seulement pour les adresses qui ont reçu des données de l'app : les robots s'arrêtent avant.
# L'app ouverte lit le serveur chaque minute : une seule de ces lectures est gardée par heure et par appareil.
visits() {
  awk -F'"' -v day="$1" '
    { split($1, head, " "); split($2, request, " "); split($3, answer, " ")
      if (substr(head[4], 2, 11) != day) next
      ip = head[1]; api = request[2] ~ /^\/api\//
      if (request[2] ~ /^\/api\/(weather|rivers|tides)/ && answer[1] == 200) used[ip] = 1
      if (api && seen[ip, $6, substr(head[4], 2, 14)]++) next
      line[++n] = $0; from[n] = ip }
    END { for (i = 1; i <= n; i++) if (from[i] in used) print line[i] }' work/log
}

report() { # report <base> <sortie> [options]
  local db=$1 out=$2; shift 2
  if [ -n "$(ls -A "$db")" ]; then set -- --restore "$@"; fi
  goaccess - --log-format='%h %^[%x] "%r" %s %b "%R" "%u"' \
    --datetime-format='%d/%b/%Y:%H:%M:%S %z' --tz=America/Toronto --db-path="$db" --keep-last=400 \
    --ignore-crawlers --anonymize-ip --no-global-config --no-progress \
    --html-report-title='Ma météo : visites (lieux : DB-IP.com)' ${geo:+--geoip-database="$geo"} -o "$out" "$@"
}

# Du plus ancien au plus récent.
find "$LOGS" -maxdepth 1 -name 'access.log*' | sort -rV | while read -r file; do zcat -f "$file"; done > work/log
mkdir -p db
last=$(cat db/last-day 2>/dev/null || echo 0)
today=$(date +%Y%m%d)
for day in $(awk '{ print substr($4, 2, 11) }' work/log | grep -E '^[0-9]{2}/[A-Z][a-z]{2}/[0-9]{4}$' | uniq | sort -u | while read -r d; do date -d "${d//\// }" +%Y%m%d; done | sort -n); do
  if [ "$day" -le "$last" ] || [ "$day" -ge "$today" ]; then continue; fi
  visits "$(date -d "$day" +%d/%b/%Y)" > work/day
  # L'historique change d'un seul coup, avec son dernier jour : un arrêt au milieu ne compte rien deux fois.
  rm -rf db.new && cp -a db db.new && rm -f db.new/last-day
  if [ -s work/day ]; then report db.new work/day.html --persist < work/day; fi
  echo "$day" > db.new/last-day
  rm -rf db.old && mv db db.old && mv db.new db && rm -rf db.old
done

rm -rf db.now && cp -a db db.now && rm -f db.now/last-day
visits "$(date +%d/%b/%Y)" > work/day
if [ -s work/day ] || [ -n "$(ls -A db.now)" ]; then
  report db.now work/report.html < work/day
  mv work/report.html report.html
fi
rm -rf work db.now

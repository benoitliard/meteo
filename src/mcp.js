// Serveur MCP public, en lecture seule : un assistant (Claude, etc.) y lit les mêmes données que l'app.
// Sans session ni compte. Chaque outil rend du JSON court, avec des heures du Québec et l'âge des mesures.
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { planDays } from '../public/amounts.js';
import { airState } from '../public/api.js';
import { HOME } from '../public/map.js';
import { cheapest, nearest, parseEnergy } from '../public/energy.js';
import { COLD, riseOf } from '../public/fallen.js';
import { bansAt } from '../public/fires.js';
import { STATIONS } from '../public/gaugelist.js';
import { ICE_LIFE, iceWords } from '../public/cover.js';
import { parseHills } from '../public/hills.js';
import { CENTRES, nordicNow } from '../public/nordic.js';
import { OLD_WATER, currentState } from '../public/current.js';
import { directionName } from '../public/format.js';
import { tideState } from '../public/tide.js';
import { iceView } from './ice.js';
import { riversView } from './rivers.js';
import { skyCondition } from './sky.js';
import { tidesView } from './tides.js';
import { mountainView, wharfAirView } from './townair.js';
import { waterView } from './water.js';

const BODY_LIMIT = 64_000; // octets : les demandes n'ont presque pas d'arguments
const SILENT = 30 * 60; // s : la station envoie une mesure toutes les 5 minutes
const NO_SNOW = 'le pluviomètre du centre ne mesure pas la neige : par temps froid, 0 mm ne veut pas dire que rien n’est tombé. Voir « tombe_autour » de l’outil historique';
const LATE_LEVEL = 3 * 3600; // s

const INSTRUCTIONS = `Météo, rivières, fleuve, routes, essence, bornes, ski, planètes et aurores de Baie-Saint-Paul (Charlevoix, Québec), lus sur meteobsp.org.
Les heures sont celles du Québec. « inconnu » veut dire que la source ne répond pas : ce n'est jamais une bonne nouvelle, ni « aucun ».
Dis l'âge d'une mesure quand elle est ancienne ou douteuse.
Ce n'est pas un service d'alerte : pour la sécurité, renvoie aux avis officiels de la Ville et d'Environnement Canada, et au 911 en cas d'urgence.
Les marées et le courant ne doivent pas servir à la navigation.`;

const SKY = {
  sunny: 'ensoleillé', partly: 'partiellement nuageux', cloudy: 'nuageux', rain: 'pluie', snow: 'neige', storm: 'orage',
  night: 'nuit', sunrise: 'lever du soleil', sunset: 'coucher du soleil',
};
const PLACES = { 'seminaire-lac-a-foin': 'Lac-à-Foin', 'lac-double': 'Lac Double', 'grands-jardins': 'Parc des Grands-Jardins' };
const KINDS = { rain: ['pluie', 'mm'], snow: ['neige', 'cm'] };

const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
/** Secondes -> « 2026-12-26 08:05 », heure du Québec */
const when = (t) => (Number.isFinite(t) ? local.format(t * 1000) : null);
const round = (v, decimals = 1) => (Number.isFinite(v) ? Math.round(v * 10 ** decimals) / 10 ** decimals : null);
const minutes = (from, now) => (Number.isFinite(from) ? Math.max(0, Math.round((now - from) / 60)) : null);
const unknown = (reason) => ({ etat: 'inconnu', raison: reason });

function townStation({ air, since, read }, now) {
  if (!air || read === null) return unknown('aucune mesure de la Ville');
  const state = airState({ since, read }, now);
  return {
    temperature_c: air.temp, ressenti_c: air.feels, min_du_jour_c: air.low, max_du_jour_c: air.high,
    vent_kmh: air.wind, vent_de: air.wind > 0 && air.from !== null ? directionName(air.from) : null, humidite_pct: air.humidity,
    lu_il_y_a_min: minutes(read, now),
    ...(state === 'frozen' ? { attention: `aucun changement depuis ${when(since)} : station peut-être arrêtée` } : {}),
    ...(state === 'late' ? { attention: 'ancienne lecture' } : {}),
  };
}

export function createMcp({ config, store, forecast = null, roads = null, models = null, air = null, alerts = null, curious = null, energy = null, ski = null, bans = null, provincial = null, fallen = null, log = console, clock = () => Math.floor(Date.now() / 1000) }) {
  function weather() {
    const now = clock();
    const station = store.current();
    const day = store.lastDay(now);
    const silent = station && now - station.lastSeen > SILENT;
    return {
      ...(config.demo ? { attention: 'données simulées' } : {}),
      station_du_centre: !station ? unknown('aucune mesure') : {
        mesure_a: when(station.lastSeen), il_y_a_min: minutes(station.lastSeen, now),
        ...(silent ? { attention: 'station muette : ces valeurs ne disent pas le temps actuel' } : {}),
        temperature_c: round(station.temp_c), ressenti_c: round(station.feels_c), humidite_pct: station.humidity, point_de_rosee_c: round(station.dewpoint_c),
        vent_kmh: round(station.wind_kmh, 0), rafales_kmh: round(station.gust_kmh, 0), vent_de: station.wind_kmh > 0 && station.wind_dir !== null ? directionName(station.wind_dir) : null,
        pression_hpa: round(station.pressure_hpa), indice_uv: station.uv, pluie_depuis_minuit_mm: round(station.rain_day_mm),
        ciel_deduit: silent ? null : SKY[skyCondition(store.recentSky(now), now, config.latitude, config.longitude)] ?? null,
      },
      dernieres_24_h: day && {
        min_c: round(day.tempMin), max_c: round(day.tempMax), rafale_max_kmh: round(day.gustMax, 0), pluie_mm: round(day.rainTotal), eclairs: day.strikeTotal,
        tendance_pression_3_h_hpa: round(day.pressureTrend),
        ...(day.tempMin !== null && day.tempMin <= COLD ? { attention: NO_SNOW } : {}),
      },
      quai: townStation(wharfAirView(store, now), now),
      montagne: Object.fromEntries(mountainView(store, now).stations.map((view) => [PLACES[view.id] ?? view.id, townStation(view, now)])),
      sources: 'Station météo locale ; stations météo de la Ville de Baie-Saint-Paul',
    };
  }

  function outlook() {
    const now = clock();
    const city = forecast?.city() ?? null;
    const hours = (air?.view()?.hours ?? []).filter(([t]) => t > now - 3600);
    const top = hours.slice(0, 12).reduce((best, hour) => (!best || hour[1] > best[1] ? hour : best), null);
    const risk = (v) => (v <= 3 ? 'faible' : v <= 6 ? 'modéré' : v <= 10 ? 'élevé' : 'très élevé');
    const plans = city && planDays(city, { ...forecast.amounts()?.days, ...models?.view() });
    const amount = ({ kind, value, high, model }) => {
      const [name, unit] = KINDS[kind];
      if (!Number.isFinite(value)) return `${name} : inconnu`;
      return high === undefined ? `${name} : ${round(value)} ${unit} (bulletin officiel)` : `${name} : ${round(value)} à ${round(high)} ${unit} (écart entre modèles${model ? ', non officiel' : ''})`;
    };
    return {
      previsions: !city ? unknown('bulletin d’Environnement Canada absent ou trop vieux') : {
        publie_a: when(city.issued),
        soleil: city.sun && { lever: when(city.sun.rise), coucher: when(city.sun.set) },
        jours: city.days.map(({ day, night }, i) => ({
          ...Object.fromEntries([['jour', day], ['nuit', night]].filter(([, part]) => part).map(([name, part]) => [name, { nom: part.name, temperature_c: part.temp, texte_officiel: part.text }])),
          probabilite_pct: plans[i].chance.value ?? null, quantites: plans[i].amounts.map(amount),
        })),
        heures: city.hours.slice(0, 24).map(({ t, temp, condition, chance }) => ({ a: when(t), temperature_c: temp, ciel: condition, probabilite_pct: chance })),
      },
      qualite_de_l_air: !top ? unknown('aucune estimation')
        : { cote_maintenant: hours[0][1], cote_max_12_h: top[1], risque_max: risk(top[1]), note: 'estimée par un modèle, non mesurée' },
      sources: 'Environnement et Changement climatique Canada ; quantités non officielles : Open-Meteo (CC-BY 4.0) ; air : Copernicus CAMS par Open-Meteo',
    };
  }

  function warnings() {
    const view = alerts?.view() ?? null;
    if (!view) return { avis: unknown('impossible de vérifier les avis en ce moment'), a_consulter: 'https://meteo.gc.ca' };
    return {
      verifie_a: when(view.at), nombre: view.alerts.length,
      avis: view.alerts.map(({ name, text, colorName, area, issued, expires }) => ({ nom: name, niveau: colorName || null, secteur: area ?? null, publie_a: when(issued), expire_a: when(expires), texte_officiel: text ?? null })),
      sources: 'Environnement et Changement climatique Canada',
    };
  }

  function rivers() {
    const now = clock();
    const { levels, stations } = riversView(store, now, true);
    return {
      derniere_lecture: when(levels.ok), ...(levels.failing ? { attention: 'la dernière lecture du site de la Ville a échoué' } : {}),
      stations: !stations.length ? unknown('aucune lecture du site de la Ville') : stations.map((s) => {
        const steps = s.thresholds.filter(({ alert }) => alert);
        const head = { nom: s.title, lieu: s.place || null };
        if (s.out) return { ...head, ...unknown('capteur hors service') };
        if (s.level === null || s.ts === null) return { ...head, ...unknown('aucun niveau publié') };
        const next = steps[s.tier];
        return {
          ...head, niveau_m: s.level, mesure_a: when(s.ts), il_y_a_min: minutes(s.ts, now),
          ...(s.doubtful ? { attention: 'mesure douteuse' } : now - s.ts > LATE_LEVEL ? { attention: 'ancienne mesure' } : {}),
          seuil_atteint: s.tier ? steps[s.tier - 1].label : 'aucun à cette mesure',
          prochain_seuil: next ? { nom: next.label, niveau_m: next.value, reste_m: round(next.value - s.level, 2) } : null,
          changement_m: s.before ? { ecart: round(s.level - s.before.level, 2), depuis: when(s.before.t) } : null,
          notes: s.notes,
        };
      }),
      ailleurs_dans_charlevoix: provincialRivers(now),
      sources: 'Ville de Baie-Saint-Paul ; Vigilance, Sécurité publique du Québec',
    };
  }

  function provincialRivers(now) {
    const view = provincial?.view();
    return !view ? unknown('aucune lecture des stations du Québec') : Object.entries(STATIONS).map(([id, { name, note }]) => {
      const one = view.stations.find((station) => station.id === id);
      const head = { nom: name, ...(note ? { note } : {}) };
      if (!one) return { ...head, ...unknown('aucune mesure publiée') };
      const late = now - one.ts > LATE_LEVEL;
      return {
        ...head, etat_officiel: late ? 'inconnu' : one.state ?? 'inconnu', debit_m3_s: one.flow, niveau_m: one.level, mesure_a: when(one.ts), il_y_a_min: minutes(one.ts, now),
        ...(late ? { attention: 'ancienne mesure' } : {}), changement_m: one.before && one.level !== null ? { ecart: round(one.level - one.before.level, 2), depuis: when(one.before.t) } : null,
      };
    });
  }

  function river() {
    const now = clock();
    const water = waterView(store, now);
    const flow = currentState(water.current.points, now);
    const { bulletin } = iceView(store, now);
    const measured = water.measured.point;
    return {
      marees: tidesView(store, now).stations.map((station) => {
        const { rising, height, measure } = tideState(station, now);
        return {
          lieu: station.name, hauteur_prevue_m: round(height, 2), sens: rising === null ? 'inconnu' : rising ? 'monte' : 'descend',
          prochaines: station.extremes.filter(({ t }) => t > now && t < now + 48 * 3600).map(({ t, v, high }) => ({ type: high ? 'pleine mer' : 'basse mer', a: when(t), hauteur_m: round(v, 2) })),
          mesure: measure && { hauteur_m: round(measure.v, 2), a: when(measure.t), ...(measure.old ? { attention: 'ancienne mesure' } : {}) },
        };
      }),
      courant_prevu: !flow ? unknown('aucune prévision') : {
        vitesse_noeuds: round(flow.speed * 3600 / 1852), sens: flow.still ? 'presque nul' : flow.ebb ? 'descendant, vers le golfe' : 'montant, vers Québec',
        prochain_changement: when(flow.slack),
      },
      eau_mesuree_a_saint_francois: !measured ? unknown('aucune mesure')
        : { temperature_c: round(measured[1]), a: when(measured[0]), ...(now - measured[0] > OLD_WATER ? { attention: 'ancienne mesure' } : {}) },
      glaces: !bulletin || now - bulletin.issued > ICE_LIFE ? unknown('aucun bulletin récent') : {
        resume: iceWords(bulletin).headline, details: iceWords(bulletin).details, couverture_pct: bulletin.cover, publie_a: when(bulletin.issued), secteur: `${bulletin.from} – ${bulletin.to}`,
        danger: 'Ne pas marcher sur les glaces du fleuve : la marée les déplace.',
      },
      vent_au_quai: townStation(wharfAirView(store, now), now),
      note: 'Hauteurs au-dessus du zéro des cartes. Ne pas utiliser pour la navigation.',
      sources: 'Service hydrographique du Canada ; Pêches et Océans Canada et OGSL ; Garde côtière canadienne ; Ville de Baie-Saint-Paul',
    };
  }

  function fuel() {
    const view = energy?.view();
    const { gas, sites } = view ? parseEnergy(JSON.stringify(view)) : { gas: null, sites: null };
    return {
      rayon_km: 30,
      essence: !gas ? unknown('les prix ne se chargent pas') : { prix_du: `${view.date} 07:00`, unite: 'cents le litre',
        moins_cheres: cheapest(gas, HOME, 30).slice(0, 10).map((one) => ({ banniere: one.brand || null, adresse: one.address, ordinaire: one.regular, super: one.premium, diesel: one.diesel, distance_km: round(one.away) })) },
      bornes: !sites ? unknown('les bornes ne se chargent pas') : nearest(sites, HOME, 30).slice(0, 10)
        .map((one) => ({ nom: one.name, adresse: one.address, rapides: one.fast, niveau_2: one.slow, puissance_max_kw: one.power, distance_km: round(one.away) })),
      note: 'Prix relevés une fois par jour, à 7 h : ils ont pu changer. Bornes du Circuit électrique seulement, sans dire si elles sont libres.',
      sources: 'Régie de l’énergie ; Circuit électrique (CC-BY 4.0), données simplifiées',
    };
  }

  function extras() {
    const { nights, needed, tonight, models: compared } = curious?.view() ?? {};
    const byModel = (rows) => Object.fromEntries(['GEM (Canada)', 'ECMWF (Europe)', 'GFS (États-Unis)', 'ICON (Allemagne)'].map((name, i) => [name, rows[i]]));
    return {
      ciel_cette_nuit: !tonight ? unknown('le ciel ne se calcule pas') : {
        du_coucher_au_lever_du_soleil: [when(tonight.from), when(tonight.to)], nuages: tonight.clouds?.map(({ t, v }) => ({ a: when(t), nuages_pct: v })) ?? unknown('la prévision des nuages ne se charge pas'),
        planetes_a_l_oeil_nu: tonight.seen.map(({ name, from, to, best, height, towards, ease }) => ({ nom: name, de: when(from), a: when(to), au_plus_haut: when(best), hauteur_degres: height, vers: directionName(towards), facilite: { hard: 'difficile', easy: 'facile', bright: 'très facile' }[ease] })),
        planetes_deja_passees: tonight.gone, planetes_cachees: tonight.hidden,
      },
      aurores: !nights ? unknown('la prévision des aurores ne se charge pas') : { kp_necessaire_ici: needed, nuits: nights.map(({ t, kp, chance, clouds }) => ({ vers: when(t), kp: round(kp), aurores: { none: 'peu probables', low: 'possibles, bas vers le nord', high: 'possibles, haut dans le ciel' }[chance], nuages_pct: clouds })) },
      modeles: !compared?.days.length ? unknown('la comparaison ne se charge pas') : { heures: compared.days.map(when), temperature_c: byModel(compared.models), pluie_et_neige_fondue_mm_en_24_h: byModel(compared.rains) },
      records_et_neige_au_sol: 'Affichés sur https://meteobsp.org, section « Pour les curieux » ; cet outil ne les lit pas.',
      sources: 'NOAA (indice Kp) ; Open-Meteo (CC-BY 4.0) ; planètes : Astronomy Engine',
    };
  }

  function hills() {
    const view = ski?.view();
    const { hour, weather, hills: list, nordic } = view ? parseHills(JSON.stringify(view)) : {};
    return {
      montagnes: !view ? unknown('la météo des montagnes ne se charge pas') : !list ? 'hors saison (de la mi-novembre à la fin d’avril)' : list.map((one) => ({
        nom: one.name, distance_km: round(one.away, 0), meteo: !weather ? unknown('la météo des montagnes ne se charge pas')
          : { prevu_a: when(hour), temperature_c: round(one.temp), vent_kmh: round(one.wind, 0), neige_a_venir_3_jours_cm: one.soon ?? unknown('prévision incomplète'), neige_a_venir_7_jours_cm: one.later ?? unknown('prévision incomplète'), ...(one.ground ? { neige_au_sol: { cm: one.ground.cm, mesuree_a_km: one.ground.km } } : {}) },
        pistes: one.runs ? { ouvertes: one.runs.open, total: one.runs.total, lu_a: when(one.runs.t), ...(one.runs.planned ? { prevision_pour_le: when(one.runs.planned).slice(0, 10), attention: 'pistes prévues ouvertes ce jour-là, pas l’état actuel' } : { neige_24_h_cm: one.runs.snow, couverture: one.runs.cover }) } : unknown('voir le site de la montagne'), site: one.url,
      })),
      ski_de_fond: view && !list ? 'hors saison (de la mi-novembre à la fin d’avril)' : CENTRES.map(({ name, away, url }) => {
        const one = nordicNow(nordic?.[name], clock());
        return { nom: name, distance_km: round(away, 0), conditions: !one ? unknown('rien de lisible ou de récent : voir le site du centre') : {
          pistes: one.runs ? { ouvertes: one.runs.open, total: one.runs.total, ...(one.runs.groomed === null ? {} : { damees: one.runs.groomed }) } : unknown('le centre ne donne pas de compte fiable'),
          ...(one.traced ? { dernier_tracage: when(one.traced).slice(0, 10) } : {}), ...(one.notes.length ? { messages_du_centre: one.notes } : {}), ...(one.doubt ? { attention: 'la page du centre se contredit' } : {}),
          ...(one.kind === 'planned' ? { prevision_pour_le: when(one.stated).slice(0, 10), attention: 'pistes prévues ouvertes ce jour-là, pas l’état actuel' } : one.kind === 'dated' ? { conditions_evaluees_a: when(one.stated) } : one.kind === 'edited' ? { page_modifiee_a: when(one.stated) } : { date: unknown('le centre ne date pas ce message') }), lu_a: when(one.read) }, site: url };
      }),
      note: 'Ski de fond : cite les messages du centre comme ses mots, avec leur date. Les conditions de la Sépaq sont sur https://www.sepaq.com/fr/conditions-neige.',
      sources: 'Environnement Canada, lu par meteosimple.org et Open-Meteo (CC-BY 4.0) ; sites des stations de ski et des centres de ski de fond',
    };
  }

  function fireBans() {
    const view = bans?.view();
    const here = view && bansAt(view.bans, HOME);
    return {
      a_baie_saint_paul: !view ? unknown('impossible de vérifier les interdictions en ce moment') : { verifie_a: when(view.at), feux_a_ciel_ouvert_interdits: here.includes('open'), acces_a_la_foret_interdit: here.includes('access') },
      note: 'Mesures provinciales seulement : la Ville peut avoir ses propres règles. Les foyers et la fumée sont sur la carte de https://meteobsp.org.', a_consulter: 'https://sopfeu.qc.ca',
      sources: 'Ministère de la Sécurité publique du Québec (CC-BY 4.0)',
    };
  }

  function roadState({ route }) {
    const view = roads?.view() ?? null;
    const layer = (name, show) => {
      const part = view?.[name];
      if (!part || part.at === null) return unknown('Québec 511 ne répond pas');
      return part.items.filter((item) => !route || item.route.replace(/^0+/, '') === route.replace(/^0+/, '')).map(show);
    };
    return {
      lu_a: when(view?.segments.at),
      etat: layer('segments', (s) => ({ route: s.route, de: s.from.fr, a: s.to.fr, chaussee: s.surface.fr, visibilite: s.sight.fr, lames_de_neige: s.drifts, depuis: when(s.since) })),
      avertissements: layer('events', (e) => ({ route: e.route, fermeture: e.closed, texte: e.text, depuis: when(e.since) })),
      travaux: layer('works', (w) => ({ route: w.route, texte: w.text.fr, du: when(w.from), au: when(w.to) })),
      sources: 'Québec 511, ministère des Transports et de la Mobilité durable (CC-BY 4.0)',
    };
  }

  /** Neige et eau mesurées par Environnement Canada autour : les mêmes chiffres que la page. */
  function around() {
    const view = fallen?.view();
    if (!view) return unknown('les mesures de neige ne se chargent pas');
    return {
      stations: view.stations.map(({ name, height, away, end, snow, water }) => ({
        nom: name, distance_km: round(away, 0), altitude_m: height, jusqu_a: when(end),
        neige_au_sol: snow ? { hausse_maximale_48_h_cm: round(riseOf(snow), 0), changement_24_h_cm: round(snow.values[0], 0), changement_48_h_cm: round(snow.values[1], 0), hauteur_presente_cm: round(snow.left, 0), plus_haut_en_48_h: snow.top && { cm: round(snow.top.v, 0), a: when(snow.top.t) } } : null,
        eau_tombee: water ? { sur_24_h_mm: round(water.values[0]), sur_48_h_mm: round(water.values[1]), surtout: { snow: 'neige', rain: 'pluie', mix: 'neige et pluie' }[water.mostly] ?? null } : null,
      })),
      note: 'Aucune de ces stations n’est à Baie-Saint-Paul : donne la distance et l’altitude. Pour la neige tombée, cite la hausse maximale : le changement est petit quand le vent emporte la neige. L’eau comprend la neige fondue. Mesures approximatives : le vent déplace la neige, et les appareils en captent moins.',
      sources: 'Environnement Canada, lu par meteosimple.org',
    };
  }

  function record({ heures }) {
    const { points, stats, step } = store.history(heures, clock());
    const rows = points.map((p) => [when(p.t), round(p.tempMin), round(p.tempMax), round(p.humidity, 0), round(p.wind, 0), round(p.gust, 0), round(p.pressure)]);
    return {
      periode_h: heures, pas_min: step / 60, pluie_totale_mm: round(stats.rainTotal ?? null), pluviometre: NO_SNOW, tombe_autour: around(),
      colonnes: ['heure', 'temp_min_c', 'temp_max_c', 'humidite_pct', 'vent_moyen_kmh', 'rafale_max_kmh', 'pression_hpa'], mesures: rows,
      sources: 'Station météo locale',
    };
  }

  const TOOLS = [
    ['meteo_actuelle', 'Météo en ce moment', 'Mesures en ce moment à Baie-Saint-Paul : température, vent, pluie et pression au centre, vent au quai, trois stations en montagne, et bilan des 24 dernières heures.', weather],
    ['previsions', 'Prévisions', 'Prévisions officielles pour Baie-Saint-Paul : 24 prochaines heures, 7 prochains jours, quantités de pluie et de neige, lever et coucher du soleil, qualité de l’air. Pour les avis de tempête, utilise avis_officiels.', outlook],
    ['avis_officiels', 'Avis officiels', 'Avis météo d’Environnement Canada en vigueur à Baie-Saint-Paul : tempête, verglas, vent, pluie, froid.', warnings],
    ['rivieres', 'Rivières', 'Niveau des rivières (Bras Nord-Ouest, des Mares, du Gouffre) et du fleuve au quai, seuils d’alerte de la Ville et tendance. Aussi la rivière du Gouffre à Saint-Urbain, en amont, et la rivière Malbaie à Clermont. Pour le risque d’inondation.', rivers],
    ['fleuve', 'Fleuve', 'Fleuve Saint-Laurent devant Baie-Saint-Paul : marées des 48 prochaines heures, courant, température de l’eau, glaces et vent au quai.', river],
    ['routes', 'Routes', 'État des routes de Charlevoix selon Québec 511 : chaussée, visibilité, fermetures, avertissements et travaux.', roadState,
      z.object({ route: z.string().regex(/^\d{1,3}$/).optional().describe('Numéro de la route, par exemple 138, 362 ou 381. Sans lui : toutes les routes.') })],
    ['essence', 'Essence et bornes', 'Prix de l’essence relevés à 7 h à moins de 30 km de Baie-Saint-Paul, du moins cher au plus cher, et bornes de recharge du Circuit électrique.', fuel],
    ['curiosites', 'Ciel, aurores et modèles', 'Ciel de cette nuit : nuages et planètes visibles à l’œil nu. Chances d’aurores boréales des trois prochaines nuits. Température et précipitations selon quatre modèles.', extras],
    ['ski', 'Ski', 'Montagnes de ski à moins de 120 km de Baie-Saint-Paul : température, vent, neige à venir et pistes ouvertes. Aussi les centres de ski de fond autour : pistes ouvertes, messages du centre et date de l’information.', hills],
    ['feux', 'Interdictions de feu', 'Interdictions provinciales liées aux feux de forêt à Baie-Saint-Paul : feux à ciel ouvert et accès à la forêt.', fireBans],
    ['historique', 'Relevé', 'Mesures passées de la station du centre : température, humidité, vent, pression et total de pluie. Aussi, « tombe_autour » : la neige au sol et l’eau vraiment tombées depuis 24 et 48 heures aux stations d’Environnement Canada proches. Pour savoir combien il est tombé.', record,
      z.object({ heures: z.union([24, 48, 168, 720].map((n) => z.literal(n))).default(24).describe('Période : 24 h, 48 h, 168 h (7 jours) ou 720 h (30 jours).') })],
  ];

  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'meteobsp', title: 'Météo Baie-Saint-Paul', version: '1.0.0', websiteUrl: 'https://meteobsp.org' }, { instructions: INSTRUCTIONS });
    for (const [name, title, description, read, inputSchema] of TOOLS) {
      server.registerTool(name, { title, description, inputSchema: inputSchema ?? z.object({}), annotations: { readOnlyHint: true, openWorldHint: false } }, async (args) => {
        try {
          return { content: [{ type: 'text', text: JSON.stringify(read(args)) }] };
        } catch (error) {
          log.error(`MCP (${name}) :`, error);
          return { isError: true, content: [{ type: 'text', text: 'Données indisponibles pour le moment.' }] };
        }
      });
    }
    return server;
  }, { responseMode: 'json', maxSubscriptions: 0, maxRequestBodySize: BODY_LIMIT, onerror: () => {} }); // rien ne change ici : aucun abonnement à garder ouvert

  /** Demande de Node -> demande web -> réponse de Node. */
  async function handle(req, res) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        res.writeHead(413, { 'content-type': 'application/json', connection: 'close' });
        return res.end('{"error":"Demande trop grosse."}');
      }
      chunks.push(chunk);
    }
    const headers = new Headers(Object.entries(req.headers).filter(([name]) => !name.startsWith(':')).map(([name, value]) => [name, String(value)]));
    const response = await handler.fetch(new Request('http://app/mcp', { method: req.method, headers, ...(size ? { body: Buffer.concat(chunks) } : {}) }));
    const body = Buffer.from(await response.arrayBuffer());
    res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'cache-control': 'no-store' });
    return res.end(body);
  }
  return { handle, close: () => handler.close() };
}

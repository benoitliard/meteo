// Tout le Saint-Laurent, dans l'onglet Saint-Laurent : avertissements et bulletins maritimes de chaque zone, d'amont en aval.
import { createView, paint, retryButton, waiting, warmer } from './block.js';
import { el } from './chart.js';
import { INLAND, MARINE_CHECK, RIVER, ZONES_URL, countWarnings, parseZones, verified, zonesOf } from './ec.js';
import { whenText } from './format.js';
import { lang, official, officialText, tr } from './lang.js';
import { createSource, get } from './source.js';

const $ = (id) => document.getElementById(id);
const source = createSource({ key: `ec-zones-v1-${lang}`, load: get(ZONES_URL, parseZones), every: 10 * 60 });

export const warm = warmer(source);
export const show = createView([source], () => {
  const now = Date.now() / 1000;
  const [river, inland] = [RIVER, INLAND].map((ids) => zonesOf(source.state.data ?? [], ids, now));
  // Sans vérification récente, l'app n'affirme ni un avertissement ni son absence.
  const known = verified(source.state, now, MARINE_CHECK);
  paint($('marine-warnings'), () => [el('div', { class: 'head' }, el('h2', {}, tr('Avertissements maritimes'))), ...warnings(known, now)]);
  paint($('zones'), () => [el('div', { class: 'head' }, el('h2', {}, tr('Météo maritime par zone'))), ...bulletins(river, inland, known, now)]);
});

const reading = () => !source.state.data && !source.state.failing;

function warnings(known, now) {
  const { data, at, failing, loading } = source.state;
  if (!known) {
    if (!failing && (loading || !data)) return [waiting(tr('Lecture du bulletin…'), 44)];
    return [el('div', { class: 'trouble' }, el('p', { class: 'when warn' }, tr('Impossible de vérifier les avertissements maritimes.')
      + (at === null ? '' : tr(' Dernière lecture {when}.', { when: whenText(at, now) }))), retryButton(source, 'zones'))];
  }
  const { list, silent } = countWarnings(data, RIVER);
  if (!list.length && !silent) return [el('p', { class: 'when' }, tr('Aucun avertissement maritime en vigueur, vérifié {when}', { when: whenText(at, now) }))];
  const count = (n) => el('span', { class: 'when' }, tr(n > 1 ? '{n} zones sur {all}' : '{n} zone sur {all}', { n, all: RIVER.length }));
  return [el('ul', { class: 'zones' }, ...list.map(([name, n]) => el('li', {}, el('strong', officialText, name), ' ', count(n))),
    ...(silent ? [el('li', {}, el('span', { class: 'when warn' }, tr('Avertissements inconnus')), ' ', count(silent))] : []))];
}

function bulletins(river, inland, known, now) {
  if (reading()) return [waiting(tr('Lecture du bulletin…'), 420)];
  const all = [...river, ...inland];
  const issued = Math.max(...all.map((zone) => zone.issued ?? 0));
  if (!(issued > 0)) return [el('p', { class: 'when' }, tr('Bulletin indisponible pour le moment.'))];
  const rows = (zones) => el('ul', { class: 'zones' }, ...zones.map((zone) => row(zone, known)));
  return [
    el('p', { class: 'when' }, `${tr('Bulletins officiels d’Environnement Canada, d’amont en aval, le plus récent émis {when}.', { when: whenText(issued, now) })} ${tr('Un nœud vaut 1,85 km/h.')} ${tr('Une zone absente n’a pas de bulletin récent.')}`),
    rows(river),
    ...(inland.length ? [el('h3', { class: 'apart' }, tr('Saguenay, lacs et Richelieu')), rows(inland)] : []),
  ];
}

function row({ id, zone, wind, weather, air, next, warnings: found }, known) {
  const more = [weather, air].filter(Boolean).map((text) => el('p', officialText, text));
  return el('li', {}, el('h3', officialText, zone),
    ...(!known || found === null ? [el('p', { class: 'when warn' }, tr('Avertissements inconnus'))] : found.map(({ name }) => el('p', { ...officialText, class: 'flag' }, name))),
    wind ? el('p', officialText, wind) : el('p', {}, tr('Le bulletin ne donne pas le vent.')),
    ...(more.length || next.length ? [el('details', { 'data-keep': id }, el('summary', {}, tr('Temps, température et jours suivants')), ...more,
      ...next.map(({ name, text }) => el('p', officialText, el('strong', {}, name), `${official === 'fr' ? '\u00a0' : ''}: ${text}`)))] : []));
}

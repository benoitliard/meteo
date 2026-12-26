// Couches « Essence » et « Bornes » de la carte : phrase, liste et fenêtre de ce qui est touché.
import { el } from './chart.js';
import { AROUND, cheapest, nearest, nearestFast, routeTo } from './energy.js';
import { number } from './format.js';
import { tr } from './lang.js';
import { HOME } from './map.js';
import { openSheet } from './roadpanel.js';

export const priceText = (v) => (v === null ? '–' : number(v, 1));
const cents = (v) => tr('{v} ¢', { v: number(v, 1) });
const brandOf = ({ brand }) => brand || tr('Station-service');

export const energySummary = {
  gas(list) {
    const best = cheapest(list, HOME)[0];
    return best ? tr('Le moins cher à moins de {km} km de Baie-Saint-Paul : {price}, {brand}, {address}.', { km: AROUND, price: cents(best.regular), brand: brandOf(best), address: best.address })
      : tr('Aucun prix à moins de {km} km de Baie-Saint-Paul.', { km: AROUND });
  },
  sites(list) {
    const plug = nearestFast(list, HOME);
    return plug ? tr('Borne rapide la plus proche : {name}, à {km} km.', { name: plug.name, km: Math.max(1, Math.round(plug.away)) }) : tr('Aucune borne rapide proche.');
  },
};

const ROWS = {
  gas: (one) => [one.at, brandOf(one), one.address, [[one.regular, 'Ordinaire'], [one.premium, 'Super'], [one.diesel, 'Diesel']].filter(([v]) => v !== null).map(([v, name]) => [tr(name), cents(v)])],
  sites: ({ at, name, address, fast, slow, power }) => [at, name, address, [
    ...(fast ? [[tr('Bornes rapides'), number(fast)]] : []), ...(slow ? [[tr('Bornes de niveau 2'), number(slow)]] : []), ...(power ? [[tr('Puissance maximale'), `${number(power)} kW`]] : [])]],
};
const row = ([at, name, address, facts]) => el('li', { class: 'spot' }, el('strong', {}, name), el('p', { class: 'when' }, address),
  el('ul', { class: 'facts' }, ...facts.map(([label, value]) => el('li', {}, el('span', {}, label), ' ', el('b', {}, value)))),
  el('a', { class: 'go', href: routeTo(at), target: '_blank', rel: 'noopener', 'aria-label': `${tr('Itinéraire')} – ${name}` }, tr('Itinéraire')));
/** Plusieurs repères peuvent être au même endroit. */
export function openEnergy(data, keys, label) {
  const rows = keys.flatMap((key) => { const [name, i] = key.split(' '); const one = data?.[name]?.[i]; return one ? [row(ROWS[name](one))] : []; });
  openSheet(label, rows);
}

/** En texte : pour un lecteur d'écran, un clavier, ou un appareil sans carte. */
export const energyList = (kind, list) => el('ul', { class: 'roads' }, ...(kind === 'gas' ? cheapest(list, HOME, 60).slice(0, 15) : nearest(list, HOME).slice(0, 15)).map((one) => row(ROWS[kind](one))));

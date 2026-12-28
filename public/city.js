// Prévisions d'Environnement Canada, partagées par les blocs qui en ont besoin.
import { CITY_URL, parseCity } from './ec.js';
import { lang } from './lang.js';
import { createSource, get } from './source.js';

export const city = createSource({ key: `ec-previsions-v7-${lang}`, load: get(CITY_URL, parseCity), every: 10 * 60, stamp: (data) => data.issued });

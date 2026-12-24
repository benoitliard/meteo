// Rivières simulées pour la démo : un état d'alerte différent par station, à partir de la page enregistrée.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseStations } from '../src/rivers.js';

export function seed(store, now) {
  const html = readFileSync(join(import.meta.dirname, '..', 'test', 'fixtures', 'stations.html'), 'utf8');
  const [center, placide, north, bridge, mares, river] = parseStations(html);
  const minutes = (n) => now - n * 60;
  const scenes = [
    { ...center, level: 6.6, ts: minutes(10) },                    // sous le seuil
    { ...placide, level: 2.45, ts: minutes(20) },                  // palier 1
    { ...north, level: 29.8, ts: minutes(5 * 60) },                // au-dessus, mais trop ancien : état inconnu
    { ...bridge, level: 5.62, ts: minutes(8) },                    // dernier palier
    { ...mares, level: 28.72, ts: minutes(12) },                   // redescend de 3 cm sous le palier 3
    { ...river, ts: minutes(5), thresholds: river.thresholds.filter((t) => !t.alert) }, // sans seuil officiel
  ];
  const past = { [placide.id]: 2.1, [bridge.id]: 4.7, [mares.id]: 28.8 };
  store.saveRivers(scenes.map((s) => ({ ...s, ts: s.ts - 3 * 3600, level: past[s.id] ?? s.level })));
  store.saveRivers(scenes);
  store.sourceResult('levels', now, null);
}

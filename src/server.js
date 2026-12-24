import { loadConfig } from './config.js';
import { openStore } from './db.js';
import { createAppServer } from './app.js';
import { createIngestServer } from './ingest.js';
import { createPush } from './push.js';
import { createRivers } from './rivers.js';
import { createTides } from './tides.js';

const config = loadConfig();
const store = openStore(config.dbPath);
const push = config.appUrl ? createPush(store, config.appUrl) : null;
const app = createAppServer(config, store, console, push);
const ingest = createIngestServer(config, store);
const tides = createTides(store);
const rivers = createRivers(store, { worker: config.riversUrl, onLevels: push?.check });

app.listen(config.appPort, config.appHost, () => console.log(`App       : http://${config.appHost}:${config.appPort}`));
ingest.listen(config.ingestPort, config.ingestHost, () => console.log(
  `Réception : ${config.tlsCert ? 'https' : 'http'}://${config.ingestHost}:${config.ingestPort}`
  + ` (retransmission à AcuRite : ${config.forward ? 'oui' : 'non'})`));
if (config.rivers) rivers.start();
if (config.tides) tides.start();

// Une source externe ne doit jamais arrêter la réception du hub.
process.on('unhandledRejection', (error) => console.error('Erreur non gérée :', error));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    rivers.stop();
    tides.stop();
    app.close();
    ingest.close();
    store.close();
    process.exit(0);
  });
}

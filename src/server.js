import { loadConfig } from './config.js';
import { openStore } from './db.js';
import { createAppServer } from './app.js';
import { createIngestServer } from './ingest.js';
import { createRivers } from './rivers.js';

const config = loadConfig();
const store = openStore(config.dbPath);
const app = createAppServer(config, store);
const ingest = createIngestServer(config, store);
const rivers = createRivers(store);

app.listen(config.appPort, config.appHost, () => console.log(`App       : http://${config.appHost}:${config.appPort}`));
ingest.listen(config.ingestPort, config.ingestHost, () => console.log(
  `Réception : ${config.tlsCert ? 'https' : 'http'}://${config.ingestHost}:${config.ingestPort}`
  + ` (retransmission à AcuRite : ${config.forward ? 'oui' : 'non'})`));
if (config.rivers) rivers.start();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    rivers.stop();
    app.close();
    ingest.close();
    store.close();
    process.exit(0);
  });
}

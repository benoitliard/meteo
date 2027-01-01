import { loadConfig } from './config.js';
import { openStore } from './db.js';
import { createAir } from './air.js';
import { createAlerts } from './alerts.js';
import { createAppServer } from './app.js';
import { createAurora } from './aurora.js';
import { createBans } from './bans.js';
import { createCurious } from './curious.js';
import { createCurrents } from './currents.js';
import { createEnergy } from './energy.js';
import { createFallen } from './fallen.js';
import { createForecast } from './forecast.js';
import { createFortnight } from './fortnight.js';
import { createIngestServer } from './ingest.js';
import { createIce } from './ice.js';
import { createMcp } from './mcp.js';
import { createModels } from './models.js';
import { createOutages } from './outages.js';
import { createProvincial } from './provincial.js';
import { createPush } from './push.js';
import { createQuakeFeed } from './quakes.js';
import { createRivers } from './rivers.js';
import { createRoads } from './roads.js';
import { createSki } from './ski.js';
import { createTides } from './tides.js';
import { createWater } from './water.js';
import { createTownAir } from './townair.js';

const config = loadConfig();
const store = openStore(config.dbPath);
const push = config.appUrl ? createPush(store, config.appUrl) : null;
const forecast = createForecast({ worker: config.riversUrl });
const currents = createCurrents();
const roads = createRoads();
const models = createModels();
const air = createAir();
const alerts = createAlerts({ worker: config.riversUrl });
const curious = createCurious();
const energy = createEnergy();
const bans = createBans();
const fallen = createFallen();
const fortnight = createFortnight();
const quakes = createQuakeFeed();
const ski = createSki({ fallen, worker: config.riversUrl });
const outages = createOutages();
const aurora = createAurora();
const provincial = createProvincial(store);
const mcp = createMcp({ config, store, forecast, roads, models, air, alerts, curious, energy, ski, bans, provincial, fallen });
const app = createAppServer(config, store, console, push, forecast, currents, roads, models, air, mcp, curious, energy, ski, bans, outages, aurora, provincial, fallen, fortnight, quakes);
const ingest = createIngestServer(config, store);
const tides = createTides(store);
const water = createWater(store);
const ice = createIce(store, { worker: config.riversUrl });
const townAir = createTownAir(store, { worker: config.riversUrl });
const rivers = createRivers(store, { worker: config.riversUrl, onLevels: push?.check });

app.listen(config.appPort, config.appHost, () => console.log(`App       : http://${config.appHost}:${config.appPort}`));
ingest.listen(config.ingestPort, config.ingestHost, () => console.log(
  `Réception : ${config.tlsCert ? 'https' : 'http'}://${config.ingestHost}:${config.ingestPort}`
  + ` (retransmission à AcuRite : ${config.forward ? 'oui' : 'non'})`));
if (config.rivers) { rivers.start(); townAir.start(); }
if (config.tides) { tides.start(); water.start(); ice.start(); currents.start(); roads.start(); }
forecast.start();
models.start();
curious.start();
energy.start();
ski.start();
bans.start();
fallen.start();
fortnight.start();
quakes.start();
outages.start();
aurora.start();
provincial.start();
air.start();
alerts.start();

// Une source externe ne doit jamais arrêter la réception du hub.
process.on('unhandledRejection', (error) => console.error('Erreur non gérée :', error));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    rivers.stop();
    townAir.stop();
    tides.stop();
    water.stop();
    ice.stop();
    currents.stop();
    roads.stop();
    forecast.stop();
    models.stop();
    curious.stop();
    energy.stop();
    ski.stop();
    bans.stop();
    fallen.stop();
    fortnight.stop();
    quakes.stop();
    outages.stop();
    aurora.stop();
    provincial.stop();
    air.stop();
    alerts.stop();
    mcp.close();
    app.close();
    ingest.close();
    store.close();
    process.exit(0);
  });
}

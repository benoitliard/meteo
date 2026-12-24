// Démo locale : remplit une BD séparée de 30 jours simulés, puis imite le hub toutes les 15 s.
process.env.DEMO = '1';
process.env.NODE_ENV = 'development';
process.env.FORWARD_ACURITE = '0';
process.env.DB_PATH = 'data/demo.db';
process.env.LATITUDE ||= '45.5'; // Montréal
process.env.LONGITUDE ||= '-73.6';

// ALERTE=1 : rivières simulées qui couvrent chaque état d'alerte, au lieu des vraies données de la Ville.
const alert = process.env.ALERTE === '1';
if (alert) process.env.RIVERS = '0';

const { loadConfig } = await import('../src/config.js');
const { appPort, ingestPort } = loadConfig();

// Vérifié avant d'effacer la BD : une autre démo est peut-être en train de l'utiliser.
const { createServer } = await import('node:net');
for (const port of [appPort, ingestPort]) {
  await new Promise((resolve) => {
    const probe = createServer().once('error', (error) => {
      console.error(error.code === 'EADDRINUSE'
        ? `Le port ${port} est déjà utilisé. La démo tourne peut-être déjà : http://localhost:${appPort}`
        : error.message);
      process.exit(1);
    });
    probe.listen(port, '127.0.0.1', () => probe.close(resolve));
  });
}

const { rmSync } = await import('node:fs');
for (const suffix of ['', '-wal', '-shm']) rmSync(process.env.DB_PATH + suffix, { force: true });

const { openStore } = await import('../src/db.js');
const { parseReading } = await import('../src/parse.js');
const { simulate } = await import('./simulator.js');

const now = Math.floor(Date.now() / 1000);
const store = openStore(process.env.DB_PATH);
const readings = [];
for (let ts = now - 30 * 86400; ts <= now; ts += 120) {
  readings.push(parseReading(simulate(ts), ts));
}
store.saveMany(readings.filter(Boolean));
if (alert) (await import('./rivers-demo.js')).seed(store, now);
store.close();
console.log(`${readings.length} lectures simulées.`);

await import('../src/server.js');
setInterval(() => {
  const query = simulate(Math.floor(Date.now() / 1000));
  fetch(`http://127.0.0.1:${ingestPort}/weatherstation/updateweatherstation?${query}`, { method: 'POST' })
    .catch((error) => console.error('Simulateur :', error.message));
}, 15000);

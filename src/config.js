export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const config = {
    production,
    demo: env.DEMO === '1',
    dbPath: env.DB_PATH || 'data/meteo.db',
    hubId: normalizeHubId(env.HUB_ID),
    // Jamais actif par défaut hors production : aucune donnée simulée ne part chez AcuRite.
    forward: env.FORWARD_ACURITE ? env.FORWARD_ACURITE === '1' : production,
    forwardUrl: env.FORWARD_URL || 'https://atlasapi.myacurite.com',
    rivers: env.RIVERS !== '0',
    tides: env.TIDES !== '0',
    // Adresse du Worker Cloudflare. Vide : l'app lit elle-même le site de la Ville.
    riversUrl: (env.RIVERS_URL || '').replace(/\/+$/, ''),
    // Adresse du site, exigée par les services d'envoi. Sans elle, pas de notifications.
    appUrl: env.APP_URL || (production ? '' : 'https://example.com'),
    latitude: coordinate(env.LATITUDE, 90),
    longitude: coordinate(env.LONGITUDE, 180),
    appHost: env.APP_HOST || '127.0.0.1',
    appPort: Number(env.APP_PORT || 8080),
    ingestHost: env.INGEST_HOST || '127.0.0.1',
    ingestPort: Number(env.INGEST_PORT || 8443),
    tlsCert: env.INGEST_TLS_CERT || '',
    tlsKey: env.INGEST_TLS_KEY || '',
  };
  if (production) {
    const missing = [
      ['HUB_ID', config.hubId],
      ['LATITUDE', config.latitude !== null],
      ['LONGITUDE', config.longitude !== null],
      ['TZ', env.TZ], // minuit local : cumul de pluie et réponse au hub
    ].filter(([, value]) => !value).map(([name]) => name);
    if (missing.length) throw new Error(`Variables manquantes en production : ${missing.join(', ')}`);
  }
  return config;
}

function coordinate(text, limit) {
  const value = Number(text);
  return text && Math.abs(value) <= limit ? value : null;
}

export function normalizeHubId(id) {
  return String(id || '').replace(/[^0-9a-z]/gi, '').toUpperCase();
}

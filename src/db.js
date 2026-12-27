import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { COLUMNS } from './parse.js';

const HOUR = 3600;
const FRESH = 30 * 60; // au-delà, une valeur n'est plus « actuelle »
const RANGES = { 24: 900, 48: 1800, 168: HOUR, 720: 6 * HOUR }; // heures -> pas des courbes (s)

/**
 * Convertit un cumul (pluie du jour, éclairs) en quantités par heure.
 * Une baisse n'est une remise à zéro que si la lecture suivante la confirme ; sinon c'est une valeur aberrante.
 */
export function hourlyIncrease(rows, from, resetsDaily) {
  const hours = new Map();
  let high = null;
  let previous = null;
  rows.forEach(({ ts, v }, i) => {
    let amount = 0;
    // Après une longue coupure qui franchit minuit, le cumul du jour repart de zéro même s'il a dépassé l'ancien.
    const newDay = resetsDaily && previous !== null && ts - previous > HOUR && localDay(ts) !== localDay(previous);
    if (high === null) high = v;
    else if (newDay || (v < high && rows[i + 1]?.v < high)) { amount = v; high = v; }
    else if (v > high) { amount = v - high; high = v; }
    previous = ts;
    if (ts > from) {
      const t = Math.floor(ts / HOUR) * HOUR;
      hours.set(t, (hours.get(t) || 0) + amount);
    }
  });
  return [...hours].map(([t, amount]) => ({ t, amount }));
}

const localDay = (ts) => new Date(ts * 1000).toDateString();

export function openStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS sensors (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      last_seen INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS readings (
      sensor TEXT NOT NULL,
      ts INTEGER NOT NULL,
      type TEXT NOT NULL,
      ${COLUMNS.map((c) => `${c} REAL`).join(',\n      ')},
      battery TEXT,
      rssi REAL,
      PRIMARY KEY (sensor, ts, type)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS river_levels (
      station TEXT NOT NULL,
      ts INTEGER NOT NULL,
      level REAL NOT NULL,
      PRIMARY KEY (station, ts)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS river_page (id INTEGER PRIMARY KEY CHECK (id = 1), stations TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS river_sources (source TEXT PRIMARY KEY, checked INTEGER NOT NULL, ok INTEGER, error TEXT);
    CREATE TABLE IF NOT EXISTS tides (source TEXT PRIMARY KEY, points TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS push_keys (id INTEGER PRIMARY KEY CHECK (id = 1), keys TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS push_subscribers (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, since INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS river_notified (
      station TEXT PRIMARY KEY, tier INTEGER NOT NULL, sent_tier INTEGER NOT NULL, sent_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS river_images (
      camera INTEGER PRIMARY KEY, -- une seule image par caméra : le disque est petit
      image BLOB NOT NULL,
      hash TEXT NOT NULL,
      since INTEGER NOT NULL,     -- première fois que cette image a été reçue
      renewed INTEGER NOT NULL    -- 1 si elle a remplacé une image différente
    );
  `);

  const columns = ['sensor', 'ts', 'type', ...COLUMNS, 'battery', 'rssi'];
  const insertReading = db.prepare(
    `INSERT OR IGNORE INTO readings (${columns}) VALUES (${columns.map((c) => `@${c}`)})`);
  const upsertSensor = db.prepare(`
    INSERT INTO sensors (id, type, last_seen) VALUES (@sensor, @type, @ts)
    ON CONFLICT (id) DO UPDATE SET type = excluded.type, last_seen = max(last_seen, excluded.last_seen)`);
  const save = db.transaction((reading) => {
    upsertSensor.run(reading);
    insertReading.run(reading);
  });
  const saveMany = db.transaction((readings) => readings.forEach((r) => save(r)));

  const allSensors = db.prepare('SELECT * FROM sensors ORDER BY id');
  const recent = db.prepare('SELECT * FROM readings WHERE sensor = ? AND ts >= ? ORDER BY ts DESC');

  /** La station principale est la 5-en-1 ou l'Atlas la plus récente, sinon un capteur extérieur. */
  function mainStation() {
    const rank = (s) => (/^(5n1|atlas)/i.test(s.type) ? 0 : /^proin/i.test(s.type) ? 2 : 1);
    return allSensors.all().sort((a, b) => rank(a) - rank(b) || b.last_seen - a.last_seen)[0];
  }

  /** Une 5-en-1 peut répartir ses mesures sur deux messages : on garde la dernière valeur de chaque champ. */
  function latest(sensor) {
    const rows = recent.all(sensor.id, sensor.last_seen - FRESH);
    const values = {};
    for (const column of [...COLUMNS, 'battery', 'rssi']) {
      values[column] = rows.find((row) => row[column] !== null)?.[column] ?? null;
    }
    return { id: sensor.id, type: sensor.type, lastSeen: sensor.last_seen, ...values };
  }

  function current() {
    const main = mainStation();
    return main ? latest(main) : null;
  }

  // better-sqlite3 lie les nombres JS en REAL : sans CAST, la division ne serait pas entière.
  const series = db.prepare(`
    SELECT ts / CAST(@step AS INTEGER) * CAST(@step AS INTEGER) AS t,
           avg(temp_c) AS temp, min(temp_c) AS tempMin, max(temp_c) AS tempMax, avg(humidity) AS humidity, avg(wind_kmh) AS wind,
           max(coalesce(gust_kmh, wind_kmh)) AS gust, avg(pressure_hpa) AS pressure
    FROM readings WHERE sensor = @sensor AND ts > @from AND ts <= @to GROUP BY t ORDER BY t`);
  const extremes = db.prepare(`
    SELECT min(temp_c) AS tempMin, max(temp_c) AS tempMax, max(coalesce(gust_kmh, wind_kmh)) AS gustMax
    FROM readings WHERE sensor = @sensor AND ts > @from AND ts <= @to`);
  const counter = (column) => db.prepare(`
    SELECT ts, ${column} AS v FROM readings
    WHERE sensor = @sensor AND ts > @from - 86400 AND ts <= @to AND ${column} IS NOT NULL ORDER BY ts`);
  const rainCounter = counter('rain_day_mm');
  const strikeCounter = counter('strikes');
  const rain = (query) => hourlyIncrease(rainCounter.all(query), query.from, true);
  const strikes = (query) => hourlyIncrease(strikeCounter.all(query), query.from, false);
  // null, et non 0, quand aucune mesure n'existe : une panne n'est pas du temps sec.
  const total = (rows) => (rows.length ? rows.reduce((sum, row) => sum + row.amount, 0) : null);
  const pressureAt = db.prepare(`
    SELECT avg(pressure_hpa) AS p FROM readings WHERE sensor = @sensor AND ts BETWEEN @a AND @b`);

  function history(hours, now = Math.floor(Date.now() / 1000)) {
    const step = RANGES[hours];
    if (!step) return null;
    const range = { from: now - hours * HOUR, to: now };
    const main = mainStation();
    if (!main) return { ...range, step, points: [], rain: [], stats: {} };
    const query = { sensor: main.id, ...range };
    const hourly = rain(query);
    return { ...range, step, points: series.all({ ...query, step }), rain: hourly, stats: { rainTotal: total(hourly) } };
  }

  /** Bilan des dernières 24 h, indépendant de la période des graphiques. */
  function lastDay(now = Math.floor(Date.now() / 1000)) {
    const main = mainStation();
    if (!main) return null;
    const query = { sensor: main.id, from: now - 24 * HOUR, to: now };
    const mean = (a, b) => pressureAt.get({ sensor: main.id, a, b }).p;
    const before = mean(now - 3 * HOUR - 900, now - 3 * HOUR + 900);
    const after = mean(now - 900, now);
    return {
      ...extremes.get(query),
      rainTotal: total(rain(query)),
      strikeTotal: total(strikes(query)),
      pressureTrend: before === null || after === null ? null : after - before,
    };
  }

  const means = db.prepare(`
    SELECT avg(lux) AS lux, avg(temp_c) AS temp FROM readings WHERE sensor = @sensor AND ts > @from AND ts <= @to`);

  /** Mesures récentes qui servent à déduire l'état du ciel. Tout est null si la station est muette. */
  function recentSky(now = Math.floor(Date.now() / 1000)) {
    const main = mainStation();
    if (!main) return { lux: null, temp: null, rain: null, strikes: null };
    const query = { sensor: main.id, from: now - FRESH, to: now };
    return {
      ...means.get({ ...query, from: now - 15 * 60 }), // moyenne : un petit nuage ne change pas l'icône
      rain: total(rain(query)),
      strikes: total(strikes(query)),
    };
  }

  const insertLevel = db.prepare('INSERT OR REPLACE INTO river_levels (station, ts, level) VALUES (?, ?, ?)');
  const savePage = db.prepare(`
    INSERT INTO river_page (id, stations) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET stations = excluded.stations`);
  const page = db.prepare('SELECT stations FROM river_page');
  const saveRivers = db.transaction((stations) => {
    savePage.run(JSON.stringify(stations));
    for (const { id, ts, level } of stations) if (ts !== null && level !== null) insertLevel.run(id, ts, level);
  });
  /** Niveaux d'autres sources, sans toucher à la page de la Ville. */
  const saveLevels = db.transaction((stations) => {
    for (const { id, ts, level } of stations) if (level !== null) insertLevel.run(id, ts, level);
  });
  function rivers() {
    const row = page.get();
    return row ? { stations: JSON.parse(row.stations) } : null;
  }
  const levels = db.prepare('SELECT ts AS t, level FROM river_levels WHERE station = ? AND ts > ? ORDER BY ts');
  const riverReadings = (station, from) => levels.all(station, from);

  // `ok` garde l'heure du dernier succès quand la source tombe en panne.
  const saveSource = db.prepare(`
    INSERT INTO river_sources (source, checked, ok, error) VALUES (@source, @checked, iif(@error IS NULL, @checked, NULL), @error)
    ON CONFLICT (source) DO UPDATE SET checked = excluded.checked, ok = coalesce(excluded.ok, ok), error = excluded.error`);
  const sourceResult = (source, checked, error) => saveSource.run({ source, checked, error });
  const readSource = db.prepare('SELECT ok, error IS NOT NULL AS failing FROM river_sources WHERE source = ?');
  function source(name) {
    const row = readSource.get(name);
    return { ok: row?.ok ?? null, failing: Boolean(row?.failing) };
  }

  const upsertImage = db.prepare(`
    INSERT INTO river_images (camera, image, hash, since, renewed) VALUES (?, ?, ?, ?, 0)
    ON CONFLICT (camera) DO UPDATE SET image = excluded.image, hash = excluded.hash, since = excluded.since, renewed = 1
    WHERE hash <> excluded.hash`);
  const saveImage = (camera, data, hash, ts) => upsertImage.run(camera, data, hash, ts);
  const readInfo = db.prepare('SELECT since, renewed FROM river_images WHERE camera = ?');
  function imageInfo(camera) {
    const row = readInfo.get(camera);
    return { since: row?.since ?? null, renewed: Boolean(row?.renewed) };
  }
  const readImage = db.prepare('SELECT image FROM river_images WHERE camera = ?').pluck();
  const image = (camera) => readImage.get(camera) ?? null;

  const writeTide = db.prepare('INSERT OR REPLACE INTO tides (source, points) VALUES (?, ?)');
  const readTide = db.prepare('SELECT points FROM tides WHERE source = ?').pluck();

  const readKeys = db.prepare('SELECT keys FROM push_keys').pluck();
  const insertKeys = db.prepare('INSERT OR IGNORE INTO push_keys (id, keys) VALUES (1, ?)');
  function pushKeys(create) {
    if (!readKeys.get()) insertKeys.run(JSON.stringify(create()));
    return JSON.parse(readKeys.get());
  }
  // Abonnés d'avant le choix de langue : français.
  if (!db.pragma('table_info(push_subscribers)').some(({ name }) => name === 'lang')) {
    db.exec("ALTER TABLE push_subscribers ADD COLUMN lang TEXT NOT NULL DEFAULT 'fr'");
  }
  const insertSubscriber = db.prepare(`
    INSERT INTO push_subscribers (endpoint, p256dh, auth, since, lang) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, lang = excluded.lang`);
  const addSubscriber = ({ endpoint, keys, lang = 'fr' }, ts) => insertSubscriber.run(endpoint, keys.p256dh, keys.auth, ts, lang);
  const findSubscriber = db.prepare('SELECT 1 FROM push_subscribers WHERE endpoint = ?').pluck();
  const deleteSubscriber = db.prepare('DELETE FROM push_subscribers WHERE endpoint = ?');
  const countSubscribers = db.prepare('SELECT count(*) FROM push_subscribers').pluck();
  const allSubscribers = db.prepare('SELECT endpoint, p256dh, auth, lang FROM push_subscribers');
  const readNotified = db.prepare('SELECT tier, sent_tier AS sentTier, sent_at AS sentAt FROM river_notified WHERE station = ?');
  const writeNotified = db.prepare('INSERT OR REPLACE INTO river_notified (station, tier, sent_tier, sent_at) VALUES (?, ?, ?, ?)');

  return {
    saveTide: (source, points) => writeTide.run(source, JSON.stringify(points)),
    tide: (source) => JSON.parse(readTide.get(source) ?? '[]'),
    pushKeys, addSubscriber,
    hasSubscriber: (endpoint) => findSubscriber.get(endpoint) === 1,
    removeSubscriber: (endpoint) => deleteSubscriber.run(endpoint),
    subscriberCount: () => countSubscribers.get(),
    subscribers: () => allSubscribers.all().map(({ endpoint, lang, ...keys }) => ({ endpoint, keys, lang })),
    notified: (station) => readNotified.get(station) ?? { tier: 0, sentTier: 0, sentAt: 0 },
    setNotified: (station, { tier, sentTier, sentAt }) => writeNotified.run(station, tier, sentTier, sentAt),
    save, saveMany, current, history, lastDay, recentSky,
    saveRivers, saveLevels, rivers, riverReadings, sourceResult, source, saveImage, imageInfo, image,
    close: () => db.close(),
  };
}

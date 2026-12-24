import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { COLUMNS } from './parse.js';

const HOUR = 3600;
const FRESH = 30 * 60; // au-delà, une valeur n'est plus « actuelle »
const RANGES = { 24: 900, 168: HOUR, 720: 6 * HOUR }; // heures -> pas des courbes (s)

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

  return {
    save, saveMany, current, history, lastDay, recentSky,
    close: () => db.close(),
  };
}

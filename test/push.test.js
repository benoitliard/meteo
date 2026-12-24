// Aucun envoi réel : le service de notifications est simulé.
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { generateRequestDetails } from 'web-push';
import { createAppServer } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openStore } from '../src/db.js';
import { createPush, validSubscription } from '../src/push.js';

const NOW = Math.floor(Date.parse('2026-12-24T12:40:00Z') / 1000);
const QUIET = { error() {} };
const SITE = 'https://example.com';
const servers = [];
after(() => servers.forEach((s) => { s.close(); s.closeAllConnections(); }));

function subscription(name, host = 'fcm.googleapis.com') {
  const ecdh = createECDH('prime256v1');
  return { endpoint: `https://${host}/send/${name}`, keys: { p256dh: ecdh.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') } };
}

function setup(retries = [1]) {
  const state = { now: NOW, status: () => 201 };
  const sent = [];
  const send = async (target, payload, options) => {
    // La vraie bibliothèque vérifie les clés et chiffre ; seul l'envoi est simulé.
    generateRequestDetails(target, payload, options);
    const name = target.endpoint.split('/').at(-1);
    const statusCode = state.status(name);
    if (statusCode !== 201) throw Object.assign(new Error('refus'), { statusCode });
    sent.push([name, JSON.parse(payload)]);
  };
  const store = openStore(':memory:');
  const push = createPush(store, SITE, { send, log: QUIET, retries, clock: () => state.now });
  return { state, sent, store, push };
}

const THRESHOLDS = [['veille active', 3.75], ['surveillance accrue', 4.5], ['mobilisation', 5]]
  .map(([name, value]) => ({ label: `Seuil de ${name}`, value, alert: true }));
const station = (fields) => ({ id: 'gouffre', river: 'Rivière du Gouffre', title: 'Rivière du Gouffre – Centre-ville', level: 4.6, ts: NOW - 300, tier: 2, thresholds: THRESHOLDS, ...fields });

test("n'accepte que les services d'envoi des navigateurs", () => {
  for (const host of ['fcm.googleapis.com', 'web.push.apple.com', 'updates.push.services.mozilla.com', 'wns2-by3p.notify.windows.com']) {
    assert.ok(validSubscription(subscription('a', host)), host);
  }
  for (const host of ['127.0.0.1', 'localhost', 'example.com', 'fcm.googleapis.com.example.com', 'evilpush.apple.com.example.com', 'fcm.googleapis.com:8443']) {
    assert.equal(validSubscription(subscription('a', host)), null, host);
  }
  const good = subscription('a');
  assert.equal(validSubscription({ ...good, endpoint: good.endpoint.replace('https', 'http') }), null);
  assert.equal(validSubscription({ ...good, keys: { ...good.keys, auth: 'abc' } }), null);
  assert.equal(validSubscription(null), null);
});

test('garde un abonnement seulement si le message de bienvenue passe', async () => {
  const { state, sent, store, push } = setup();
  assert.equal(await push.subscribe(subscription('ana')), 201);
  assert.equal(sent[0][1].title, 'Alertes activées');
  state.status = () => 410;
  assert.equal(await push.subscribe(subscription('faux')), 400);
  state.status = () => 500;
  assert.equal(await push.subscribe(subscription('panne')), 502);
  assert.equal(store.subscriberCount(), 1);

  state.status = () => 201;
  const codes = await Promise.all(Array.from({ length: 70 }, (_, i) => push.subscribe(subscription(`n${i}`))));
  assert.ok(codes.includes(503)); // trop d'abonnements dans la même minute
  assert.ok(store.subscriberCount() <= 61);
});

test('avertit à chaque palier supérieur, sans répéter', async () => {
  const { state, sent, push } = setup();
  await push.subscribe(subscription('ana'));
  sent.length = 0;
  const check = async (fields) => { sent.length = 0; await push.check([station({ ts: state.now - 300, ...fields })]); return sent.map(([, m]) => m.title); };

  assert.deepEqual(await check({ tier: 0, level: 3 }), []);
  assert.deepEqual(await check({ tier: 1, level: 3.8 }), ['Seuil de veille active atteint']);
  assert.deepEqual(await check({ tier: 1, level: 3.9 }), []);
  assert.deepEqual(await check({ tier: 3, level: 5.1 }), ['Seuil de mobilisation atteint']);
  assert.match(sent[0][1].body, /Rivière du Gouffre – Centre-ville : 5,10 m à .*Palier 3 sur 3/);
  assert.equal(sent[0][1].url, './#rivieres/gouffre');

  assert.deepEqual(await check({ tier: 0, level: 3 }), []);
  assert.deepEqual(await check({ tier: 1, level: 3.8 }), []); // remonte aussitôt : déjà signalé
  assert.deepEqual(await check({ tier: 0, level: 3 }), []);
  state.now += 7 * 3600;
  assert.deepEqual(await check({ tier: 1, level: 3.8 }), ['Seuil de veille active atteint']);
});

test("une mesure ancienne n'envoie rien", async () => {
  const { sent, push } = setup();
  await push.subscribe(subscription('ana'));
  sent.length = 0;
  await push.check([station({ ts: NOW - 4 * 3600 }), station({ id: 'b', level: null }), station({ id: 'c', thresholds: [], tier: 0 })]);
  assert.deepEqual(sent, []);
  await push.check([station()]);
  assert.equal(sent.length, 1);
});

test('oublie les abonnements disparus et réessaie après une panne', async () => {
  const { state, sent, store, push } = setup();
  for (const name of ['ana', 'partie', 'panne', 'refus']) await push.subscribe(subscription(name));
  sent.length = 0;
  let tries = 0;
  state.status = ((base) => (name) => (name === 'panne' ? (tries++ ? 201 : 503) : base[name] ?? 201))({ partie: 410, refus: 403 });
  await push.check([station()]);
  assert.deepEqual(sent.map(([name]) => name).sort(), ['ana', 'panne']);
  assert.deepEqual(store.subscribers().map((s) => s.endpoint.split('/').at(-1)).sort(), ['ana', 'panne', 'refus']);
});

test("un nouvel essai n'envoie pas une alerte dépassée", async () => {
  const { state, sent, push } = setup([30, 1]);
  await push.subscribe(subscription('ana'));
  sent.length = 0;
  state.status = () => 503;
  const first = push.check([station({ tier: 1, level: 3.8 })]);
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  state.status = () => 201;
  await push.check([station({ tier: 3, level: 5.1 })]);
  // Le minuteur du premier essai ne retient pas le processus : on l'attend ici.
  await Promise.all([first, new Promise((resolve) => { setTimeout(resolve, 60); })]);
  assert.deepEqual(sent.map(([, m]) => m.title), ['Seuil de mobilisation atteint']);
});

test('garde les mêmes clés après un redémarrage', () => {
  const store = openStore(':memory:');
  assert.equal(createPush(store, SITE).publicKey, createPush(store, SITE).publicKey);
});

test("abonne et désabonne par l'API, sans exposer la liste", async () => {
  const { store, push } = setup();
  const server = createAppServer(loadConfig({}), store, QUIET, push);
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/push`;
  const post = async (action, body, type = 'application/json') => (await fetch(`${base}/${action}`, {
    method: 'POST', headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body),
  })).status;

  assert.deepEqual(await (await fetch(`${base}/key`)).json(), { key: push.publicKey });
  const ana = subscription('ana');
  assert.equal(await post('subscribe', ana, 'text/plain'), 400);
  assert.equal(await post('subscribe', '{'), 400);
  assert.equal(await post('subscribe', 'x'.repeat(5000)), 400);
  assert.equal(await post('subscribe', subscription('a', 'example.com')), 400);
  assert.equal(await post('subscribe', ana), 201);
  assert.equal(await post('subscribe', ana), 200);
  assert.equal(store.subscriberCount(), 1);
  assert.equal((await fetch(`${base}/subscribe`)).status, 404);
  assert.equal(await post('unsubscribe', { endpoint: ana.endpoint }), 200);
  assert.equal(store.subscriberCount(), 0);
});

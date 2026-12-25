// Notifications Web Push : avertit les abonnés quand une rivière atteint un palier officiel.
// L'abonnement est public et anonyme : on garde seulement l'adresse technique donnée par le navigateur et la langue.
import { createHash } from 'node:crypto';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import { OLD_LEVEL, riverState, titleOf } from '../public/alert.js';
import { LANGS, translate } from '../public/lang.js';

// Seuls services d'envoi des navigateurs : le serveur n'écrit jamais à une autre adresse venant du client.
const SERVICES = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];
const LIMIT = 5000; // abonnés
const PER_MINUTE = 60; // nouveaux abonnements, tous visiteurs confondus
const PARALLEL = 20;
const QUIET = 6 * 3600; // s : un palier déjà signalé ne l'est pas de nouveau avant ce délai
const RETRIES = [5, 60, 300, 900, 1800, 3600].map((s) => s * 1000); // près de 2 h : une panne ne doit pas faire perdre l'alerte

export function validSubscription(value) {
  const { endpoint, keys } = value ?? {};
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || !URL.canParse(endpoint)) return null;
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.port || url.username || !SERVICES.some((host) => host.test(url.hostname))) return null;
  const key = (text, bytes) => typeof text === 'string' && /^[\w-]+=*$/.test(text) && text.length < 200
    && Buffer.from(text, 'base64url').length === bytes;
  if (!key(keys?.p256dh, 65) || !key(keys?.auth, 16)) return null;
  return { endpoint: url.href, keys: { p256dh: keys.p256dh, auth: keys.auth }, lang: LANGS.includes(value.lang) ? value.lang : 'fr' };
}

const LOCALES = { fr: ['fr-CA', { hourCycle: 'h23' }], en: ['en-CA', { hour12: true }], es: ['es', { hourCycle: 'h23' }], ar: ['ar-u-nu-latn', { hourCycle: 'h23' }] };

export function alertMessage(station, state, lang = 'fr') {
  const tr = (text, values) => translate(lang, text, values);
  const [locale, cycle] = LOCALES[lang];
  const time = new Intl.DateTimeFormat(locale, { timeZone: 'America/Toronto', hour: lang === 'fr' ? '2-digit' : 'numeric', minute: '2-digit', ...cycle }).format(station.ts * 1000);
  const level = `${station.level.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`;
  return {
    lang,
    title: tr('{label} atteint', { label: tr(state.threshold.label) }),
    body: tr('{station} : {level} à {time}.', { station: titleOf(station), level, time })
      + `${state.tiers > 1 ? tr(' Palier {n} sur {total}.', { n: state.tier, total: state.tiers }) : ''}${tr(' Suis les avis officiels de la Ville.')}`,
    url: `./#rivieres/${station.id}`,
    tag: station.id,
  };
}

const welcome = (lang) => ({
  lang,
  title: translate(lang, 'Alertes activées'),
  body: translate(lang, 'Tu recevras un message quand une rivière de Baie-Saint-Paul atteint un seuil de la Ville.'),
  url: './#rivieres',
  tag: 'bienvenue',
});

export function createPush(store, subject, { send = sendNotification, log = console, retries = RETRIES, clock: time = () => Math.floor(Date.now() / 1000) } = {}) {
  // Créées une seule fois et gardées en BD : les changer couperait tous les abonnements.
  const keys = store.pushKeys(() => generateVAPIDKeys());
  let recent = [];
  let pending = 0;
  const latest = new Map(); // station -> dernière alerte : un nouvel essai n'envoie jamais une alerte dépassée

  /** Rend 'sent', 'gone' (abonnement disparu), 'refused' ou 'failed' (panne passagère). */
  async function deliver(subscription, message, topic) {
    try {
      await send(subscription, JSON.stringify(message), {
        vapidDetails: { subject, ...keys }, TTL: OLD_LEVEL, urgency: 'high', timeout: 10_000, topic,
      });
      return 'sent';
    } catch (error) {
      const { statusCode } = error;
      if (statusCode === 404 || statusCode === 410) return 'gone';
      const refused = statusCode >= 400 && statusCode < 500 && statusCode !== 408 && statusCode !== 429;
      if (refused) log.error(`Notifications : refus ${statusCode} de ${new URL(subscription.endpoint).hostname}.`);
      return refused ? 'refused' : 'failed';
    }
  }

  /** Le message de bienvenue prouve que l'abonnement est réel avant qu'on le garde. */
  async function subscribe(value) {
    const subscription = validSubscription(value);
    if (!subscription) return 400;
    if (store.hasSubscriber(subscription.endpoint)) { store.addSubscriber(subscription, time()); return 200; }
    recent = recent.filter((t) => t > time() - 60);
    if (recent.length >= PER_MINUTE || store.subscriberCount() + pending >= LIMIT) return 503;
    recent.push(time());
    pending++;
    try {
      const result = await deliver(subscription, welcome(subscription.lang));
      if (result !== 'sent') return result === 'failed' ? 502 : 400;
      store.addSubscriber(subscription, time());
      return 201;
    } finally {
      pending--;
    }
  }

  /** `messages` : le même avis dans chaque langue. */
  async function broadcast(messages) {
    const { tag } = messages.fr;
    const topic = createHash('sha256').update(tag).digest('base64url').slice(0, 32);
    latest.set(tag, messages);
    let waiting = store.subscribers();
    for (let round = 0; ; round++) {
      const failed = [];
      const queue = waiting.values();
      await Promise.all(Array.from({ length: PARALLEL }, async () => {
        for (const subscription of queue) {
          const result = await deliver(subscription, messages[subscription.lang] ?? messages.fr, topic);
          if (result === 'failed') failed.push(subscription);
          // Un autre refus peut venir de nous : seul un abonnement déclaré disparu est effacé.
          if (result === 'gone') store.removeSubscriber(subscription.endpoint);
        }
      }));
      if (!failed.length) return;
      if (round >= retries.length) { log.error(`Notifications : ${failed.length} envois abandonnés.`); return; }
      waiting = failed;
      await new Promise((resolve) => { setTimeout(resolve, retries[round]).unref(); });
      if (latest.get(tag) !== messages) return;
    }
  }

  /** À appeler après chaque lecture réussie des niveaux. */
  async function check(stations) {
    const now = time();
    const messages = [];
    for (const station of stations) {
      const state = riverState(station, now);
      if (state.kind === 'unknown' || state.kind === 'out') continue; // une donnée ancienne ne déclenche et n'efface rien
      const tier = state.tier ?? 0;
      const last = store.notified(station.id);
      const rises = tier > last.tier && (tier > last.sentTier || now - last.sentAt > QUIET);
      // Noté avant l'envoi : un redémarrage ne répète pas l'alerte.
      store.setNotified(station.id, rises ? { tier, sentTier: tier, sentAt: now } : { ...last, tier });
      if (rises) messages.push(Object.fromEntries(LANGS.map((lang) => [lang, alertMessage(station, state, lang)])));
    }
    await Promise.all(messages.map(broadcast));
  }

  return { publicKey: keys.publicKey, subscribe, unsubscribe: (endpoint) => store.removeSubscriber(String(endpoint)), check };
}

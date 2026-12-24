// Abonnement aux notifications d'alerte, sur cet appareil seulement.
import { paint } from './block.js';
import { el } from './chart.js';
import { lang, tr } from './lang.js';
import { HttpError, createSource, get } from './source.js';

const SUPPORTED = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const IPHONE = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const post = async (action, body) => {
  const response = await fetch(`api/push/${action}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(response.status);
};

const loadKey = get('api/push/key', (text) => {
  const { key } = JSON.parse(text);
  if (typeof key !== 'string') throw new Error('réponse inattendue');
  return { key };
});
const within = (promise, ms) => Promise.race([promise, new Promise((_, reject) => { setTimeout(() => reject(new Error('délai dépassé')), ms); })]);

/**
 * Rend une fonction à appeler avec l'état de la surveillance :
 * true, false (niveaux illisibles, aucune alerte ne peut partir) ou null (serveur injoignable, on ne sait pas).
 */
export function createPushCard(box) {
  let kind = SUPPORTED ? null : IPHONE ? 'iphone' : 'none'; // null : pas encore connu
  let watch = null;
  let note = '';
  let subscription = null;

  // Une clé suffit pour la journée ; 404 : notifications désactivées sur ce serveur.
  const source = createSource({ every: 86400, load: async (signal) => {
    try { return await loadKey(signal); } catch (error) {
      if (error instanceof HttpError && error.status === 404) return { key: null };
      throw error;
    }
  } });

  const button = (label, run, quiet) => {
    const node = el('button', { type: 'button', 'data-keep': 'alertes', ...(quiet ? { class: 'quiet' } : {}) }, label);
    node.addEventListener('click', async () => { node.disabled = true; await run(); node.disabled = false; });
    return node;
  };
  const card = (title, text, ...actions) => [el('p', {}, el('strong', {}, title)), el('p', {}, text), ...actions];

  function content() {
    // Un abonné peut toujours se désabonner, même en panne.
    if (kind === 'on') {
      const stop = button(tr('Désactiver'), disable, true);
      if (note) return card(tr('Alertes activées sur cet appareil'), note, stop);
      if (watch === false) return card(tr('Surveillance interrompue'), tr('L’app ne peut pas lire les niveaux de la Ville. Aucune alerte ne peut partir pour le moment. Suis les avis officiels de la Ville.'), stop);
      if (watch === null) return card(tr('Alertes activées sur cet appareil'), tr('Impossible de vérifier la surveillance pour le moment.'), stop);
      return card(tr('Alertes activées sur cet appareil'), tr('Un message peut arriver en retard : inscris-toi aussi aux alertes officielles de la Ville.'), stop);
    }
    const key = source.state.data?.key;
    if (!key || kind === null || kind === 'none') return [];
    if (watch === false) return card(tr('Alertes suspendues'), tr('L’app ne peut pas lire les niveaux de la Ville. L’abonnement reviendra quand la lecture marchera.'));
    if (watch === null) return [];
    if (kind === 'iphone') return card(tr('Alertes sur ton iPhone'), tr('Touche Partager, puis « Sur l’écran d’accueil ». Ouvre ensuite l’app avec sa nouvelle icône pour activer les alertes.'));
    if (kind === 'blocked') return card(tr('Notifications bloquées'), tr('Autorise les notifications de ce site dans les réglages de ton appareil, puis rouvre l’app.'));
    return card(tr('Alertes sur cet appareil'), note || tr('Un message arrive quand une rivière atteint un seuil de la Ville, même si l’app est fermée. Sans nom ni courriel.'), button(tr('Activer les alertes'), () => enable(key)));
  }
  function render() {
    paint(box, content);
    box.hidden = !box.children.length;
  }
  const set = (value, text = '') => { kind = value; note = text; render(); };

  async function enable(key) {
    try {
      // Demandée dans le toucher même : Safari l'exige.
      const permission = await Notification.requestPermission();
      if (permission === 'denied') return set('blocked');
      if (permission !== 'granted') return set('off');
      const registration = await within(navigator.serviceWorker.ready, 10_000);
      const created = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      try {
        await post('subscribe', { ...created.toJSON(), lang });
      } catch (error) {
        await created.unsubscribe();
        throw error;
      }
      subscription = created;
      set('on');
    } catch {
      set('off', tr('L’activation n’a pas marché. Réessaie dans quelques minutes.'));
    }
  }

  async function disable() {
    try {
      // Même sans réseau, l'appareil cesse de recevoir ; le serveur l'oublie au prochain envoi.
      await subscription.unsubscribe();
      post('unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
      subscription = null;
      set('off');
    } catch {
      set('on', tr('La désactivation n’a pas marché. Réessaie, ou bloque les notifications dans les réglages de ton appareil.'));
    }
  }

  async function detect() {
    if (Notification.permission === 'denied') return set('blocked');
    const registration = await within(navigator.serviceWorker.ready, 10_000);
    subscription = await registration.pushManager.getSubscription();
    if (!subscription || Notification.permission !== 'granted') return set('off');
    set('on');
    // Répare un abonnement que le serveur aurait perdu, et lui donne la langue choisie.
    post('subscribe', { ...subscription.toJSON(), lang }).catch((error) => {
      if (error.message === '400') return subscription?.unsubscribe().then(() => set('off'));
    }).catch(() => {});
  }

  if (SUPPORTED) detect().catch(() => set('none')); // sans service worker, aucune notification possible
  source.subscribe(render);
  source.setActive(true);
  return (value) => { watch = value; render(); };
}

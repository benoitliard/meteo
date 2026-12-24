// Abonnement aux notifications d'alerte, sur cet appareil seulement.
import { el } from './chart.js';

const SUPPORTED = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const IPHONE = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let started = false;

const post = async (action, body) => {
  const response = await fetch(`api/push/${action}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(response.status);
};

export async function setupPush(box) {
  if (started) return;
  started = true;

  function show(title, text, action) {
    const nodes = [el('p', {}, el('strong', {}, title)), el('p', {}, text)];
    if (action) {
      const button = el('button', { type: 'button', ...(action.quiet ? { class: 'quiet' } : {}) }, action.label);
      button.addEventListener('click', async () => { button.disabled = true; await action.run(); });
      nodes.push(button);
    }
    box.replaceChildren(...nodes);
    box.hidden = false;
  }
  const off = (text = 'Un message arrive quand une rivière atteint un seuil de la Ville, même si l’app est fermée. Sans nom ni courriel.') => show(
    'Alertes sur cet appareil', text, { label: 'Activer les alertes', run: enable });
  const on = () => show('Alertes activées sur cet appareil',
    'Un message peut arriver en retard : inscris-toi aussi aux alertes officielles de la Ville.', { label: 'Désactiver', quiet: true, run: disable });
  const blocked = () => show('Notifications bloquées', 'Autorise les notifications de ce site dans les réglages de ton appareil, puis rouvre l’app.');

  let key;
  try {
    const response = await fetch('api/push/key');
    if (!response.ok) return; // notifications désactivées sur ce serveur
    ({ key } = await response.json());
  } catch {
    started = false; // hors connexion : nouvel essai à la prochaine ouverture de l'onglet
    return;
  }
  if (!SUPPORTED) {
    if (IPHONE) show('Alertes sur ton iPhone', 'Touche Partager, puis « Sur l’écran d’accueil ». Ouvre ensuite l’app avec sa nouvelle icône pour activer les alertes.');
    return;
  }

  async function enable() {
    try {
      // Demandée dans le toucher même : Safari l'exige.
      const permission = await Notification.requestPermission();
      if (permission === 'denied') return blocked();
      if (permission !== 'granted') return off();
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      try {
        await post('subscribe', subscription);
      } catch (error) {
        await subscription.unsubscribe();
        throw error;
      }
      on();
    } catch {
      off('L’activation n’a pas marché. Réessaie dans quelques minutes.');
    }
  }

  async function disable() {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    // Même sans réseau, l'appareil cesse de recevoir ; le serveur l'oublie au prochain envoi.
    if (subscription) await post('unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
    await subscription?.unsubscribe();
    off();
  }

  if (Notification.permission === 'denied') return blocked();
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription || Notification.permission !== 'granted') return off();
  on();
  // Répare un abonnement que le serveur aurait perdu.
  post('subscribe', subscription).catch((error) => { if (error.message === '400') subscription.unsubscribe().then(() => off()); });
}

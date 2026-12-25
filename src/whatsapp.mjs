import { createHmac } from 'node:crypto';
import { sameSecret } from './auth.mjs';
import { fail } from './scheduling.mjs';

export function whatsappConfig(env) {
  if (!env.MESSAGING_PROVIDER) return null;
  if (env.MESSAGING_PROVIDER !== 'whatsapp') throw new Error('MESSAGING_PROVIDER must be whatsapp.');
  const settings = {
    token: env.WHATSAPP_ACCESS_TOKEN,
    phoneId: env.WHATSAPP_PHONE_NUMBER_ID,
    appSecret: env.WHATSAPP_APP_SECRET,
    verifyToken: env.WHATSAPP_VERIFY_TOKEN,
    version: env.WHATSAPP_GRAPH_VERSION
  };
  if (!Object.values(settings).every(Boolean) || !/^\d+$/.test(settings.phoneId) || !/^v\d+\.\d+$/.test(settings.version)) {
    throw new Error('Configure WhatsApp access token, phone ID, app secret, verify token and Graph API version.');
  }
  return settings;
}

export function verifySubscription(config, params) {
  if (params.get('hub.mode') !== 'subscribe' || !sameSecret(params.get('hub.verify_token'), config.verifyToken)) {
    fail(403, 'La verificación no es válida.');
  }
  return params.get('hub.challenge') ?? '';
}

export function inboundMessages(config, raw, signature) {
  const expected = 'sha256=' + createHmac('sha256', config.appSecret).update(raw).digest('hex');
  if (!sameSecret(signature, expected)) fail(403, 'La firma del webhook no es válida.');
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); }
  catch { fail(400, 'El evento no es válido.'); }
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return [];
  return payload.entry.flatMap((entry) => Array.isArray(entry.changes) ? entry.changes : [])
    .filter((change) => change.field === 'messages' && change.value?.metadata?.phone_number_id === config.phoneId)
    .flatMap((change) => Array.isArray(change.value.messages) ? change.value.messages : [])
    .filter((message) => message.type === 'text' && /^\d{6,25}$/.test(message.from) &&
      typeof message.id === 'string' && message.id.length <= 250 && typeof message.text?.body === 'string')
    .map((message) => ({ sender: message.from, messageId: message.id, text: message.text.body }));
}

export async function sendWhatsApp(config, sender, text) {
  const message = [...text];
  for (let offset = 0; offset < message.length; offset += 3900) {
    let response;
    try {
      response = await fetch('https://graph.facebook.com/' + config.version + '/' + config.phoneId + '/messages', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + config.token, 'content-type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp', recipient_type: 'individual', to: sender, type: 'text',
          text: { body: message.slice(offset, offset + 3900).join('') }
        }),
        signal: AbortSignal.timeout(8000)
      });
    } catch {
      fail(502, 'WhatsApp no está disponible.');
    }
    if (!response.ok) fail(502, 'WhatsApp rechazó el envío.');
  }
}

import { endpointIdentity, consumeRateLimit, safeError } from '../lib/endpoint-security.js';
export const config = { runtime: 'nodejs', maxDuration: 20 };

const VOICES = {
  ur: { male: { locale: 'ur-PK', name: 'ur-PK-AsadNeural' }, female: { locale: 'ur-PK', name: 'ur-PK-UzmaNeural' } },
  en: { male: { locale: 'en-US', name: 'en-US-GuyNeural' }, female: { locale: 'en-US', name: 'en-US-JennyNeural' } },
  hi: { male: { locale: 'hi-IN', name: 'hi-IN-MadhurNeural' }, female: { locale: 'hi-IN', name: 'hi-IN-SwaraNeural' } },
  ar: { male: { locale: 'ar-SA', name: 'ar-SA-HamedNeural' }, female: { locale: 'ar-SA', name: 'ar-SA-ZariyahNeural' } },
  ja: { male: { locale: 'ja-JP', name: 'ja-JP-KeitaNeural' }, female: { locale: 'ja-JP', name: 'ja-JP-NanamiNeural' } }
};

function send(res, status, body, headers = {}) {
  res.statusCode = status;
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  if (body instanceof Uint8Array || Buffer.isBuffer(body)) {
    res.end(body);
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return send(res, 204, '');
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' });

  const key = process.env.AZURE_SPEECH_KEY;
  const region = String(process.env.AZURE_SPEECH_REGION || '').trim().toLowerCase();
  if (!key || !/^[a-z0-9-]{2,40}$/.test(region)) {
    return send(res, 503, { error: 'Azure Speech is not configured. Browser voice fallback is active.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  const language = String(body?.language || 'en').toLowerCase();
  const gender = body?.gender === 'female' ? 'female' : 'male';
  const voice = VOICES[language]?.[gender];

  if (!voice) return send(res, 400, { error: 'Unsupported language or voice.' });
  if (!text || text.length > 1800) return send(res, 400, { error: 'Text must contain between 1 and 1800 characters.' });

  try { const identity=await endpointIdentity(req, body?.guestId); await consumeRateLimit(req,identity,'tts',identity.kind==='user'?100:15); } catch(error) {const e=safeError(error); return send(res,e.status,{error:e.message});}

  const escapeXml = value => value.replace(/[<>&"']/g, ch => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;'
  }[ch]));

  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voice.locale}"><voice name="${voice.name}"><prosody rate="0%" pitch="0%">${escapeXml(text)}</prosody></voice></speak>`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
        'User-Agent': 'QuantumCoreAI'
      },
      body: ssml,
      signal: controller.signal
    });

    if (!response.ok) {
      console.error('Azure TTS error:', response.status);
      return send(res, response.status === 429 ? 429 : 502, { error: 'Azure Speech request failed.' });
    }

    const audio = Buffer.from(await response.arrayBuffer());
    if (!audio.length || audio.length>6*1024*1024) return send(res, 502, { error: 'Azure Speech returned empty audio.' });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', String(audio.length));
    res.setHeader('Cache-Control', 'no-store');
    res.end(audio);
  } catch (error) {
    console.error('Azure TTS request failed:', error?.name || 'Error');
    return send(res, 502, { error: 'Azure Speech is temporarily unavailable.' });
  } finally {
    clearTimeout(timer);
  }
}

import { endpointIdentity, consumeRateLimit, safeError } from '../lib/endpoint-security.js';
export const config = {
  runtime: 'nodejs',
  maxDuration: 60
};

const CF_MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
const MAX_PROMPT_LENGTH = 4000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

async function fetchWithTimeout(url, options = {}, timeoutMs = 52000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function getBase64Image(data) {
  return data?.result?.image || data?.image || (typeof data?.result === 'string' ? data.result : '');
}

function getImageMime(base64) {
  if (base64.startsWith('/9j/')) return 'image/jpeg';
  if (base64.startsWith('iVBOR')) return 'image/png';
  if (base64.startsWith('UklGR')) return 'image/webp';
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let identity;
  try { identity=await endpointIdentity(req,null,{guestAllowed:false}); }
  catch(error){const e=safeError(error);return res.status(e.status).json({error:e.message});}

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;

  if (!accountId || !apiToken) return res.status(503).json({ error: 'Image service is temporarily unavailable.' });

  let body;
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  } catch {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  const prompt = body?.prompt;
  if (typeof prompt !== 'string' || !prompt.trim()) {
    return res.status(400).json({ error: 'prompt is required' });
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return res.status(413).json({ error: 'Image prompt is too long. Keep it under 4,000 characters.' });
  }

  try { await consumeRateLimit(req,identity,'image',20); } catch(error){const e=safeError(error);return res.status(e.status).json({error:e.message});}

  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${CF_MODEL}`;

  try {
    console.log('[Image] Starting Cloudflare Workers AI request', {
      model: CF_MODEL,
      promptLength: prompt.trim().length
    });

    // FLUX.2 Klein 4B requires multipart form data, even for text-only generation.
    const form = new FormData();
    form.append('prompt', prompt.trim());
    form.append('width', '1024');
    form.append('height', '1024');

    const cfRes = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiToken}` },
      body: form
    });

    if (!cfRes.ok) {
      
      console.error('[Image] Cloudflare returned an error', {
        status: cfRes.status
      });

      let message = 'Cloudflare image generation failed. Please try again.';
      if (cfRes.status === 401 || cfRes.status === 403) {
        message = 'Image service is temporarily unavailable.';
      } else if (cfRes.status === 429) {
        message = 'Cloudflare image rate limit reached. Try again shortly.';
      } else if (cfRes.status === 404) {
        message = 'The configured Cloudflare image model is unavailable.';
      } else if (cfRes.status === 400) {
        message = 'Cloudflare rejected the image request parameters.';
      }
      return res.status(cfRes.status >= 400 && cfRes.status < 600 ? cfRes.status : 502)
        .json({ error: message });
    }

    const declaredLength = Number(cfRes.headers.get('content-length') || 0);
    if (declaredLength > MAX_IMAGE_BYTES) {
      return res.status(502).json({ error: 'Generated image exceeded the response size limit.' });
    }

    const contentType = (cfRes.headers.get('content-type') || '').toLowerCase();
    let base64Image = '';
    let mimeType = 'image/png';

    if (contentType.includes('application/json')) {
      const data = await cfRes.json();
      base64Image = getBase64Image(data);
      if (!base64Image && data?.success === false) {
        console.error('[Image] Cloudflare returned a JSON error payload');
        return res.status(502).json({ error: 'Cloudflare could not generate this image.' });
      }
      if (base64Image) { if (typeof base64Image !== 'string' || base64Image.length > Math.ceil(MAX_IMAGE_BYTES*4/3)+4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64Image)) return res.status(502).json({error:'Invalid image response.'}); mimeType = getImageMime(base64Image); if(!mimeType) return res.status(502).json({error:'Invalid image response.'}); }
    } else {
      const buffer = await cfRes.arrayBuffer();
      if (!buffer.byteLength || buffer.byteLength > MAX_IMAGE_BYTES) {
        return res.status(502).json({ error: 'Generated image was empty or exceeded the response size limit.' });
      }
      const bytes = new Uint8Array(buffer);
      base64Image = Buffer.from(bytes).toString('base64');
      mimeType=getImageMime(base64Image);
      if(!mimeType)return res.status(502).json({error:'Invalid image response.'});
    }

    if (!base64Image) {
      console.error('[Image] Cloudflare response did not contain an image', { contentType });
      return res.status(502).json({ error: 'Cloudflare returned no generated image. Please retry.' });
    }

    const imageUrl = `data:${mimeType};base64,${base64Image}`;
    console.log('[Image] Generation completed', {
      model: CF_MODEL,
      mimeType,
      imageBytesApprox: Math.floor(base64Image.length * 0.75)
    });

    return res.status(200).json({ imageUrl, model: CF_MODEL, mime: mimeType });
  } catch (err) {
    console.error('[Image] Cloudflare request failed', err?.name || 'Error');
    if (err?.name === 'AbortError') {
      return res.status(504).json({
        error: 'Cloudflare image generation timed out. Please retry once.'
      });
    }
    return res.status(502).json({ error: 'Image generation failed due to a temporary network error.' });
  }
}

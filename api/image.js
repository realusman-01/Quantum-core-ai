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
  return 'image/png';
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const bearer = (req.headers.authorization || '').match(/^Bearer\\s+(.+)$/i);
  if (!bearer) return res.status(401).json({ error: 'Sign in with Google to generate images.' });
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) {
    return res.status(503).json({ error: 'Authentication service is not configured.' });
  }
  try {
    const authRes = await fetchWithTimeout(`${process.env.SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: process.env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${bearer[1]}` }
    }, 8000);
    if (!authRes.ok) return res.status(401).json({ error: 'Your sign-in session expired. Please sign in again.' });
    const authUser = await authRes.json();
    if (!authUser?.id) return res.status(401).json({ error: 'Invalid sign-in session.' });
  } catch (error) {
    console.error('[Image Auth] Verification failed:', error?.message || error);
    return res.status(503).json({ error: 'Could not verify your sign-in session. Please retry.' });
  }

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;

  if (!accountId) return res.status(500).json({ error: 'CLOUDFLARE_ACCOUNT_ID not configured' });
  if (!apiToken) return res.status(500).json({ error: 'CLOUDFLARE_API_TOKEN not configured' });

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
      const details = (await cfRes.text()).slice(0, 700);
      console.error('[Image] Cloudflare returned an error', {
        status: cfRes.status,
        details
      });

      let message = 'Cloudflare image generation failed. Please try again.';
      if (cfRes.status === 401 || cfRes.status === 403) {
        message = 'Cloudflare rejected the API token. Check its Workers AI permissions.';
      } else if (cfRes.status === 429) {
        message = 'Cloudflare image rate limit reached. Try again shortly.';
      } else if (cfRes.status === 404) {
        message = 'The configured Cloudflare image model is unavailable.';
      } else if (cfRes.status === 400) {
        message = 'Cloudflare rejected the image request parameters.';
      }
      return res.status(cfRes.status >= 400 && cfRes.status < 600 ? cfRes.status : 502)
        .json({ error: message, details });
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
        const details = JSON.stringify(data.errors || data).slice(0, 700);
        console.error('[Image] Cloudflare returned a JSON error payload', details);
        return res.status(502).json({ error: 'Cloudflare could not generate this image.', details });
      }
      if (base64Image) mimeType = getImageMime(base64Image);
    } else {
      const buffer = await cfRes.arrayBuffer();
      if (!buffer.byteLength || buffer.byteLength > MAX_IMAGE_BYTES) {
        return res.status(502).json({ error: 'Generated image was empty or exceeded the response size limit.' });
      }
      const bytes = new Uint8Array(buffer);
      if (bytes[0] === 0xFF && bytes[1] === 0xD8) mimeType = 'image/jpeg';
      else if (bytes[0] === 0x52 && bytes[1] === 0x49) mimeType = 'image/webp';
      base64Image = Buffer.from(buffer).toString('base64');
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
    console.error('[Image] Cloudflare request failed', err?.name || 'Error', err?.message || 'Unknown failure');
    if (err?.name === 'AbortError') {
      return res.status(504).json({
        error: 'Cloudflare image generation timed out. Please retry once.'
      });
    }
    return res.status(502).json({ error: 'Image generation failed due to a temporary network error.' });
  }
}

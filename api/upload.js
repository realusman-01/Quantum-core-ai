import { handleUpload } from '@vercel/blob/client';

export const config = { runtime: 'nodejs' };

const MAX_PDF_BYTES = 10 * 1024 * 1024;
const PDF_PATH_PATTERN = /^quantum-pdfs\/[A-Za-z0-9._-]{1,180}\.pdf$/i;

export default {
  async fetch(request) {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  try {
    const origin = request.headers.get('origin');
    const host = request.headers.get('host');

    // Prevent unrelated websites from using this browser upload endpoint.
    if (origin && host && new URL(origin).host !== host) {
      return Response.json({ error: 'Upload origin is not allowed.' }, { status: 403 });
    }

    const body = await request.json();
    const response = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!PDF_PATH_PATTERN.test(pathname)) {
          throw new Error('Only PDF files in the Quantum Core upload folder are allowed.');
        }

        return {
          access: 'private',
          allowedContentTypes: ['application/pdf'],
          maximumSizeInBytes: MAX_PDF_BYTES,
          addRandomSuffix: true,
          tokenPayload: JSON.stringify({ purpose: 'quantum-core-pdf' })
        };
      }
    });

    return Response.json(response);
  } catch (error) {
    console.error('Private PDF upload token error:', error);
    return Response.json(
      { error: error?.message || 'Could not authorize PDF upload.' },
      { status: 400 }
    );
  }
  }
};

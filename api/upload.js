import { put } from '@vercel/blob';

export const config = { runtime: 'nodejs' };

// Vercel Functions have a 4.5 MB request-body limit.
const MAX_PDF_BYTES = 4 * 1024 * 1024;

export default {
  async fetch(request) {
    if (request.method !== 'POST') {
      return Response.json({ error: 'Method not allowed' }, { status: 405 });
    }

    try {
      const origin = request.headers.get('origin');
      const host = request.headers.get('host');

      if (origin && host && new URL(origin).host !== host) {
        return Response.json({ error: 'Upload origin is not allowed.' }, { status: 403 });
      }

      const form = await request.formData();
      const file = form.get('file');

      if (!file || typeof file.arrayBuffer !== 'function') {
        return Response.json({ error: 'PDF file is missing.' }, { status: 400 });
      }
      if (file.size <= 0 || file.size > MAX_PDF_BYTES) {
        return Response.json({ error: 'PDF size limit is 4 MB.' }, { status: 413 });
      }
      if (file.type !== 'application/pdf' && !file.name?.toLowerCase().endsWith('.pdf')) {
        return Response.json({ error: 'Only PDF files are allowed.' }, { status: 415 });
      }

      const safeName = String(file.name || 'document.pdf')
        .normalize('NFKD')
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(-150) || 'document.pdf';

      const blob = await put(
        'quantum-pdfs/' + Date.now() + '-' + safeName,
        file,
        {
          access: 'private',
          addRandomSuffix: true,
          contentType: 'application/pdf'
        }
      );

      return Response.json({ pathname: blob.pathname });
    } catch (error) {
      console.error('Private PDF upload failed:', error);
      return Response.json(
        { error: error?.message || 'Could not upload PDF securely.' },
        { status: 500 }
      );
    }
  }
};

import { put } from '@vercel/blob';
import { pdfUploadPath, PDF_RETENTION_DAYS } from '../lib/pdf-retention.js';
import { endpointIdentity, consumeRateLimit, safeError, signPdfReference } from '../lib/endpoint-security.js';

export const config = { runtime: 'nodejs' };
const MAX_PDF_BYTES=4*1024*1024;

export default {
  async fetch(request) {
    if(request.method!=='POST')return Response.json({error:'Method not allowed'},{status:405});
    try {
      const origin=request.headers.get('origin'),host=request.headers.get('host');
      if(origin&&host&&new URL(origin).host!==host)return Response.json({error:'Upload origin is not allowed.'},{status:403});
      const contentLength=Number(request.headers.get('content-length')||0);
      if(contentLength>MAX_PDF_BYTES+65536)return Response.json({error:'PDF size limit is 4 MB.'},{status:413});
      const form=await request.formData();
      const file=form.get('file');
      if(!file||typeof file.arrayBuffer!=='function')return Response.json({error:'PDF file is missing.'},{status:400});
      if(file.size<=0||file.size>MAX_PDF_BYTES)return Response.json({error:'PDF size limit is 4 MB.'},{status:413});
      const bytes=new Uint8Array(await file.arrayBuffer());
      if(file.type!=='application/pdf'&&!file.name?.toLowerCase().endsWith('.pdf')||
        bytes.length<8||new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')return Response.json({error:'Only valid PDF files are allowed.'},{status:415});
      const identity=await endpointIdentity(request,form.get('guestId'));
      await consumeRateLimit(request,identity,'upload',identity.kind==='user'?20:5);
      const safeName=(String(file.name||'document.pdf').normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g,'-').replace(/\.pdf$/i,'').replace(/^-+|-+$/g,'').slice(0,100)||'document')+'.pdf';
      const retained=process.env.VERCEL_ENV==='production';
      const blob=await put(pdfUploadPath(safeName,{production:retained}),bytes,{access:'private',addRandomSuffix:true,contentType:'application/pdf'});
      const reference=signPdfReference(blob.pathname,identity);
      return Response.json({pathname:blob.pathname,reference,...(retained?{retentionDays:PDF_RETENTION_DAYS}:{})},{headers:{'Cache-Control':'no-store'}});
    } catch(error) {
      const e=safeError(error);
      console.error('[PDF upload]',error?.name||'Error');
      return Response.json({error:e.message},{status:e.status});
    }
  }
};

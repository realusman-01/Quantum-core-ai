import {list,del} from '@vercel/blob';
import {createPdfCleanupHandler} from '../lib/pdf-retention.js';
export const config={runtime:'nodejs'};
export default {fetch:createPdfCleanupHandler({listBlobs:list,deleteBlobs:del})};

// Former development diagnostic retired: never invoke paid providers anonymously.
export const config = { runtime: 'nodejs' };
export default {
  async fetch() {
    return Response.json({error:'Not found.'},{status:404,headers:{'Cache-Control':'no-store'}});
  }
};

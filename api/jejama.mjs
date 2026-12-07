import {financePage} from '../vercel/finance.mjs';
import {notifyCaptain} from '../vercel/verification-email.mjs';
import {authorizeAdmin,adminLogin} from '../vercel/admin-auth.mjs';
import {siteContent} from '../vercel/site-content.mjs';
import {neon} from '@neondatabase/serverless';
import {get, put, del, list} from '@vercel/blob';
import {generateClientTokenFromReadWriteToken} from '@vercel/blob/client';
import {register, admin} from '../worker/index.mjs';

const types = ['image/jpeg', 'image/png', 'application/pdf'];
const limit = 5 * 1024 * 1024;
const privateOptions = {access: 'private'};
const pendingPath = (id,kind='proof') => 'pending/' + id + (kind==='proof'?'':'/'+kind);
const savedPath = key => 'proofs/' + key;
let schema;

function database() {
  const sql = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
  schema ??= Promise.all([sql.query(`CREATE TABLE IF NOT EXISTS team_registrations (
    id TEXT PRIMARY KEY, team TEXT NOT NULL, participants TEXT NOT NULL,
    proof_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'verified', 'rejected')),
    created_at TIMESTAMP NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
  )`), sql.query('CREATE TABLE IF NOT EXISTS site_content (id INTEGER PRIMARY KEY, content TEXT NOT NULL)'), sql.query(`CREATE TABLE IF NOT EXISTS finance_adjustments (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('income','expense')),
    description TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
    created_at TIMESTAMP NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
  )`)]).then(() => Promise.all([sql.query('ALTER TABLE team_registrations ADD COLUMN IF NOT EXISTS verification_email_id TEXT'),sql.query('ALTER TABLE team_registrations ADD COLUMN IF NOT EXISTS documents TEXT'),sql.query('ALTER TABLE team_registrations ADD COLUMN IF NOT EXISTS uploads_deleted BOOLEAN NOT NULL DEFAULT FALSE')])).catch(error => { schema = undefined; throw error; });
  return {
    prepare(query) {
      let index = 0;
      const statement = query.replace(/\?/g, () => '$' + ++index);
      return { bind(...args) {
        const run = async options => { await schema; return sql.query(statement, args, options); };
        return {
          first: async () => (await run())[0],
          all: async () => ({results: await run()}),
          run: async () => ({meta: {changes: (await run({fullResults: true})).rowCount}}),
        };
      }};
    },
  };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/proof-token' && request.method === 'POST') {
        if (request.headers.get('origin') !== url.origin) return new Response(null, {status: 403});
        const {submissionId, type, kind = 'proof'} = await request.json();
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(submissionId) || !types.includes(type)) return new Response(null, {status: 400});
        if (!['proof','identity','social'].includes(kind) || (kind!=='proof' && type!=='application/pdf')) return new Response(null,{status:400});
        const pathname = pendingPath(submissionId,kind);
        const token = await generateClientTokenFromReadWriteToken({
          pathname, allowedContentTypes: [type], maximumSizeInBytes: limit,
          validUntil: Date.now() + 120000, allowOverwrite: true, addRandomSuffix: false,
        });
        return Response.json({token, pathname}, {headers: {'Cache-Control': 'no-store'}});
      }

      if (url.pathname === '/admin/login' || url.pathname === '/admin/logout') return await adminLogin(request,url);
      if ((url.pathname === '/admin' || url.pathname.startsWith('/admin/')) && !authorizeAdmin(request)) {
        return new Response(null,{status:303,headers:{Location:'/admin/login','Cache-Control':'no-store'}});
      }
      const env = {
        get DB() { return database(); },
        authorizeAdmin,
        async cleanupVerifiedUploads(id) {
          const row = await database().prepare('SELECT proof_key, documents FROM team_registrations WHERE id = ? AND status = ? AND uploads_deleted = FALSE').bind(id,'verified').first();
          if (!row) return;
          const paths = new Set([savedPath(row.proof_key),...['proof','identity','social'].map(kind=>pendingPath(id,kind))]);
          for (const doc of JSON.parse(row.documents || '[]')) paths.add(savedPath(doc.key));
          for (const prefix of ['proofs/'+id+'/', 'pending/'+id]) {
            let cursor;
            do {
              const page = await list({prefix,cursor,limit:1000});
              for (const blob of page.blobs) paths.add(blob.url);
              cursor = page.hasMore ? page.cursor : undefined;
            } while (cursor);
          }
          await del([...paths]);
          await database().prepare('UPDATE team_registrations SET uploads_deleted = TRUE WHERE id = ? AND status = ?').bind(id,'verified').run();
        },
        async deletePendingProof(id) { await Promise.all(['proof','identity','social'].map(kind=>del(pendingPath(id,kind)))); },
        notifyCaptain(id, options) { return notifyCaptain(database(),id,options); },
        async saveSponsor(path, data, type) {
          await put(path, data, {...privateOptions, contentType:type});
        },
        async getSponsor(path) { return get(path, privateOptions); },
        async deleteSponsor(path) { await del(path); },
        async readProof(id,kind='proof') {
          const file = await get(pendingPath(id,kind), privateOptions);
          if (!file?.stream || file.blob.size > limit) return null;
          const bytes = await new Response(file.stream).arrayBuffer();
          return new File([bytes], 'proof', {type: file.blob.contentType});
        },
        BUCKET: {
          async put(key, bytes, {httpMetadata}) {
            await put(savedPath(key), bytes, {...privateOptions, contentType: httpMetadata.contentType, allowOverwrite: true});
          },
          async get(key) {
            const result = await get(savedPath(key), privateOptions);
            return result?.stream && {body: result.stream, httpMetadata: {contentType: result.blob.contentType}};
          },
          async delete(key) { await del(savedPath(key)); },
        },
      };
      if (url.pathname === '/admin' && request.method === 'GET') {
        const {results} = await database().prepare('SELECT id FROM team_registrations WHERE status = ? AND uploads_deleted = FALSE LIMIT 5').bind('verified').all();
        await Promise.allSettled(results.map(row=>env.cleanupVerifiedUploads(row.id)));
      }
      if (url.pathname === '/admin/finance') return await financePage(request,env,url);
      if (url.pathname === '/api/registrations' && request.method === 'POST') {
        return await register(request, env);
      }
      if (url.pathname === '/api/site-content' || url.pathname === '/admin/content' || url.pathname.startsWith('/api/sponsor-logo/')) return await siteContent(request, env, url);
      if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return await admin(request, env, url);
      return new Response('Not found', {status: 404});
    } catch (error) {
      console.error('Jejama request failed:', error.name);
      return Response.json({error: 'Layanan tidak tersedia. Silakan coba lagi.'}, {status: 503});
    }
  },
};


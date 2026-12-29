import { JobRequest } from '@snapaero/schema';
import { type Context, Hono } from 'hono';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import { createJob, deleteOldJobs, getJob, type JobMessage, runJob } from './jobs';

/** Must match max_retries in wrangler.jsonc. */
const MAX_RETRIES = 2;
const MAX_UPLOAD = 50 * 1024 * 1024;
const UPLOAD_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'model/gltf-binary']);
const UUID = '[0-9a-f-]{36}';

type App = { Bindings: Env };
const app = new Hono<App>();

app.use('/v1/*', (c, next) =>
  cors({ origin: c.env.ALLOWED_ORIGINS.split(','), allowMethods: ['GET', 'POST'] })(c, next),
);

async function limited(c: Context<App>): Promise<boolean> {
  const { success } = await c.env.WRITE_LIMIT.limit({ key: c.req.header('cf-connecting-ip') ?? 'local' });
  return !success;
}

app.post('/v1/assets', async (c) => {
  if (await limited(c)) return c.json({ error: 'Too many requests.' }, 429);
  const type = c.req.header('content-type') ?? '';
  const length = Number(c.req.header('content-length'));
  if (!UPLOAD_TYPES.has(type)) return c.json({ error: 'Unsupported file type.' }, 415);
  if (!c.req.raw.body || !(length > 0)) return c.json({ error: 'Content-Length is required.' }, 411);
  if (length > MAX_UPLOAD) return c.json({ error: 'The file is larger than 50 MB.' }, 413);
  const id = crypto.randomUUID();
  await c.env.ASSETS.put(id, c.req.raw.body, { httpMetadata: { contentType: type } });
  return c.json({ uri: `/v1/assets/${id}`, mimeType: type }, 201);
});

app.get(`/v1/assets/:id{${UUID}}`, async (c) => {
  const object = await c.env.ASSETS.get(c.req.param('id'));
  if (!object) return c.json({ error: 'Not found.' }, 404);
  return c.body(object.body, 200, {
    'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
    'content-length': String(object.size),
    etag: object.httpEtag,
    'cache-control': 'private, max-age=3600',
    'x-content-type-options': 'nosniff',
  });
});

app.post('/v1/jobs', async (c) => {
  if (await limited(c)) return c.json({ error: 'Too many requests.' }, 429);
  const parsed = JobRequest.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return c.json({ error: 'Invalid job.', issues }, 400);
  }
  return c.json(await createJob(c.env, parsed.data), 202);
});

app.get(`/v1/jobs/:id{${UUID}}`, async (c) => {
  const job = await getJob(c.env, c.req.param('id'));
  return job ? c.json(job) : c.json({ error: 'Not found.' }, 404);
});

app.get(`/v1/jobs/:id{${UUID}}/events`, async (c) => {
  const id = c.req.param('id');
  if (!(await getJob(c.env, id))) return c.json({ error: 'Not found.' }, 404);
  return streamSSE(c, async (stream) => {
    let last = '';
    // Browsers reconnect by themselves, so a stream may end before a slow job does.
    for (let i = 0; i < 120 && !stream.aborted; i++) {
      const job = await getJob(c.env, id);
      if (!job) return;
      if (job.status !== last) await stream.writeSSE({ event: 'job', data: JSON.stringify(job) });
      last = job.status;
      if (job.status === 'succeeded' || job.status === 'failed') return;
      await stream.sleep(1000);
    }
  });
});

app.notFound((c) => c.json({ error: 'Not found.' }, 404));
app.onError((error, c) => {
  console.error(JSON.stringify({ message: 'request failed', path: c.req.path, error: String(error) }));
  return c.json({ error: 'Something went wrong.' }, 500);
});

export default {
  fetch: app.fetch,
  async queue(batch, env) {
    for (const message of batch.messages) await runJob(env, message, MAX_RETRIES);
  },
  async scheduled(_event, env) {
    await deleteOldJobs(env);
  },
} satisfies ExportedHandler<Env, JobMessage>;

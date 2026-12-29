import type { Job, JobRequest } from '@snapaero/schema';

export type JobMessage = JobRequest & { id: string };

interface Row {
  id: string;
  type: JobRequest['type'];
  status: Job['status'];
  result_key: string | null;
  error: string | null;
}

export const SVOX = 'application/vnd.snapaero.svox';
const PROGRESS = { queued: 0, running: 0.5, succeeded: 1, failed: 1 } as const;
const DAY = 86_400_000;

export async function createJob(env: Env, request: JobRequest): Promise<Job> {
  const id = crypto.randomUUID();
  const now = Date.now();
  await env.DB.prepare("INSERT INTO jobs VALUES (?, ?, 'queued', NULL, NULL, ?, ?)")
    .bind(id, request.type, now, now)
    .run();
  await env.JOBS.send({ id, ...request } satisfies JobMessage);
  return { id, type: request.type, status: 'queued', progress: 0 };
}

export async function getJob(env: Env, id: string): Promise<Job | null> {
  const row = await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(id).first<Row>();
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    progress: PROGRESS[row.status],
    ...(row.result_key ? { result: { uri: `/v1/assets/${row.result_key}`, mimeType: SVOX } } : {}),
    ...(row.error ? { error: row.error } : {}),
  };
}

const update = (env: Env, id: string, status: Job['status'], key: string | null, error: string | null) =>
  env.DB.prepare('UPDATE jobs SET status = ?, result_key = ?, error = ?, updated_at = ? WHERE id = ?')
    .bind(status, key, error, Date.now(), id)
    .run();

/** Queue delivery is at least once. Repeating a job rewrites the same result, which is harmless. */
export async function runJob(env: Env, message: Message<JobMessage>, maxRetries: number): Promise<void> {
  const { id, type, input } = message.body;
  await update(env, id, 'running', null, null);
  try {
    const response = await fetch(new URL(`/${type}`, env.ML_URL), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.ML_TOKEN}` },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(120_000),
    });
    if (response.status === 422) {
      const { detail } = await response.json<{ detail: unknown }>();
      await update(env, id, 'failed', null, typeof detail === 'string' ? detail : 'invalid input');
      message.ack();
      return;
    }
    if (!response.ok) throw new Error(`ML service answered ${response.status}`);
    // R2 needs a known length, and results are small (tens of kB, a few MB at most).
    await env.ASSETS.put(id, await response.arrayBuffer(), { httpMetadata: { contentType: SVOX } });
    await update(env, id, 'succeeded', id, null);
    message.ack();
  } catch (error) {
    // The input stays out of the log because it can be someone's location.
    console.error(
      JSON.stringify({ message: 'job attempt failed', id, type, attempt: message.attempts, error: String(error) }),
    );
    if (message.attempts > maxRetries) {
      await update(env, id, 'failed', null, 'The service is unavailable. Try again later.');
      message.ack();
    } else {
      await update(env, id, 'queued', null, null);
      message.retry();
    }
  }
}

export async function deleteOldJobs(env: Env): Promise<void> {
  await env.DB.prepare('DELETE FROM jobs WHERE created_at < ?')
    .bind(Date.now() - DAY)
    .run();
}

import { applyD1Migrations, createExecutionContext, createMessageBatch, getQueueResult } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import type { Job } from '@snapaero/schema';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import worker from '../src';
import type { JobMessage } from '../src/jobs';

const api = (path: string, init?: RequestInit) => exports.default.fetch(new Request(`http://api${path}`, init));
const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const input = { lat: 25.034, lon: 121.5645, radius: 250, voxelSize: 4, windFromDeg: 270, trees: false };

beforeAll(async () => {
  const { TEST_MIGRATIONS } = env as unknown as { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
  await applyD1Migrations(env.DB, TEST_MIGRATIONS);
});
afterEach(() => vi.restoreAllMocks());

async function queued(): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO jobs VALUES (?, 'city-voxels', 'queued', NULL, NULL, ?, ?)")
    .bind(id, Date.now(), Date.now())
    .run();
  return id;
}

async function deliver(id: string, attempts = 1) {
  const batch = createMessageBatch<JobMessage>('snapaero-jobs', [
    { id: 'm', timestamp: new Date(), attempts, body: { id, type: 'city-voxels', input } },
  ]);
  const ctx = createExecutionContext();
  await worker.queue(batch, env);
  return getQueueResult(batch, ctx);
}

describe('jobs', () => {
  it('accepts a job, stores no position, and rejects bad input', async () => {
    vi.spyOn(env.JOBS, 'send').mockResolvedValue(undefined as never);
    const r = await api('/v1/jobs', json({ type: 'city-voxels', input: { lat: 25.034, lon: 121.5645 } }));
    expect(r.status).toBe(202);
    const job = await r.json<Job>();
    expect(job.status).toBe('queued');
    const row = await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(job.id).first();
    expect(JSON.stringify(row)).not.toMatch(/25\.034|121\.56/);

    for (const bad of [
      { type: 'city-voxels', input: { lat: 200, lon: 0 } },
      { type: 'image-to-3d', input: {} },
      null,
    ]) {
      expect((await api('/v1/jobs', json(bad))).status).toBe(400);
    }
  });

  it('runs a job and serves its result', async () => {
    const id = await queued();
    const call = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('svox-bytes'));
    const result = await deliver(id);
    expect(result.explicitAcks).toEqual(['m']);
    const [url, init] = call.mock.calls[0];
    expect(String(url)).toBe('http://localhost:8000/city-voxels');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-token');

    const job = await (await api(`/v1/jobs/${id}`)).json<Job>();
    expect(job).toMatchObject({ status: 'succeeded', progress: 1 });
    const file = await api(job.result?.uri ?? '');
    expect(file.headers.get('content-type')).toBe('application/vnd.snapaero.svox');
    expect(await file.text()).toBe('svox-bytes');

    const events = await (await api(`/v1/jobs/${id}/events`)).text();
    expect(events).toContain('"status":"succeeded"');
  });

  it('retries when the service is down, then fails with a clear message', async () => {
    const id = await queued();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 502 }));
    expect((await deliver(id, 1)).retryMessages).toHaveLength(1);
    expect(await (await api(`/v1/jobs/${id}`)).json()).toMatchObject({ status: 'queued' });
    expect((await deliver(id, 3)).explicitAcks).toEqual(['m']);
    expect(await (await api(`/v1/jobs/${id}`)).json()).toMatchObject({ status: 'failed' });
  });

  it('does not retry input the service refuses', async () => {
    const id = await queued();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ detail: 'block too large' }, { status: 422 }));
    expect((await deliver(id)).explicitAcks).toEqual(['m']);
    expect(await (await api(`/v1/jobs/${id}`)).json()).toMatchObject({ status: 'failed', error: 'block too large' });
  });

  it('answers 404 for unknown jobs', async () => {
    expect((await api(`/v1/jobs/${crypto.randomUUID()}`)).status).toBe(404);
    expect((await api(`/v1/jobs/${crypto.randomUUID()}/events`)).status).toBe(404);
  });
});

describe('assets', () => {
  it('stores and returns an upload, and refuses other types', async () => {
    const body = new Uint8Array([1, 2, 3]);
    const headers = { 'content-type': 'model/gltf-binary', 'content-length': '3' };
    const r = await api('/v1/assets', { method: 'POST', headers, body });
    expect(r.status).toBe(201);
    const { uri } = await r.json<{ uri: string }>();
    expect(new Uint8Array(await (await api(uri)).arrayBuffer())).toEqual(body);
    const html = await api('/v1/assets', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'text/html' },
      body,
    });
    expect(html.status).toBe(415);
  });
});

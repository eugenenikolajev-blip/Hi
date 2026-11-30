// Minimal file-based store for the PoC. The CRM will replace this with a real database.
import fs from 'node:fs/promises';
import path from 'node:path';

const DATA_DIR = path.resolve('data');
const CALLS_FILE = path.join(DATA_DIR, 'calls.json');
export const RECORDINGS_DIR = path.join(DATA_DIR, 'recordings');

async function ensure() {
  await fs.mkdir(RECORDINGS_DIR, { recursive: true });
}

export async function listCalls() {
  await ensure();
  try {
    return JSON.parse(await fs.readFile(CALLS_FILE, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

// Insert or merge a call record keyed by `id` (e.g. "twilio:CA..." or "apollo:6ae3...").
let writing = Promise.resolve();
export function upsertCall(id, patch) {
  writing = writing.then(async () => {
    const calls = await listCalls();
    const i = calls.findIndex((c) => c.id === id);
    const merged = { ...(i >= 0 ? calls[i] : { id, createdAt: new Date().toISOString() }), ...patch, updatedAt: new Date().toISOString() };
    if (i >= 0) calls[i] = merged; else calls.unshift(merged);
    await fs.writeFile(CALLS_FILE, JSON.stringify(calls, null, 2));
    return merged;
  });
  return writing;
}

export async function saveRecording(fileName, buffer) {
  await ensure();
  const p = path.join(RECORDINGS_DIR, fileName);
  await fs.writeFile(p, buffer);
  return p;
}

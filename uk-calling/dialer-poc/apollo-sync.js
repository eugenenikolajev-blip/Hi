// Pulls calls made in Apollo's dialer into our store: metadata + recording (WAV) + transcript.
//
// Apollo returns `recording_url` as a presigned S3 link valid ~6 hours; it is re-signed on every
// API request, so old calls can be fetched later too. We still keep our own copy of the audio.
// Run on a schedule (every 15–30 min) so new calls show up in the CRM quickly.
// Apollo's own transcription is not used (`transcribed: false` on our calls), we transcribe ourselves.
//
// Usage:  APOLLO_API_KEY=... DEEPGRAM_API_KEY=... node apollo-sync.js
import 'dotenv/config';
import { listCalls, upsertCall, saveRecording } from './lib/store.js';
import { transcribe } from './lib/transcribe.js';

const API = 'https://api.apollo.io/api/v1';
const key = process.env.APOLLO_API_KEY;
const sinceHours = Number(process.env.APOLLO_SYNC_SINCE_HOURS || 24);
if (!key) { console.error('APOLLO_API_KEY is not set'); process.exit(1); }

async function apollo(pathname, params) {
  const res = await fetch(`${API}${pathname}?${new URLSearchParams(params)}`, {
    headers: { 'x-api-key': key, 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
  });
  if (!res.ok) throw new Error(`Apollo ${pathname} ${res.status}: ${await res.text()}`);
  return res.json();
}

async function main() {
  const since = Date.now() - sinceHours * 3600 * 1000;
  const known = new Set((await listCalls()).filter((c) => c.transcriptStatus === 'done').map((c) => c.id));
  let page = 1, done = false, synced = 0;

  while (!done) {
    const data = await apollo('/phone_calls/search', { page, per_page: 50, sort_by_field: 'start_time', sort_ascending: false });
    const calls = data.phone_calls || [];
    if (!calls.length) break;

    for (const c of calls) {
      if (new Date(c.start_time).getTime() < since) { done = true; break; }
      const id = `apollo:${c.id}`;
      if (known.has(id)) continue;

      const contact = c.contact || {};
      await upsertCall(id, {
        source: 'apollo',
        apolloCallId: c.id,
        apolloContactId: c.contact_id || null,
        apolloAccountId: c.account_id || null,
        contactName: contact.name || null,
        company: contact.organization_name || c.account?.name || null,
        title: contact.title || null,
        to: c.to_number,
        from: c.from_number,
        toCountry: c.to_country,
        inbound: !!c.inbound,
        status: c.status,
        durationSec: c.duration || 0,
        startedAt: c.start_time,
        endedAt: c.end_time,
        apolloNote: c.note_text || '',
      });

      if (!c.recording_url || !c.duration) continue; // no answer / no recording
      try {
        const audioRes = await fetch(c.recording_url);
        if (!audioRes.ok) throw new Error(`recording download ${audioRes.status}`);
        const audio = Buffer.from(await audioRes.arrayBuffer());
        await saveRecording(`apollo-${c.id}.wav`, audio);
        await upsertCall(id, { recordingFile: `/recordings/apollo-${c.id}.wav`, transcriptStatus: 'pending' });

        // Which stereo channel is the rep vs. the prospect is not documented by Apollo:
        // check on the first recordings and swap the labels if needed.
        const lang = c.to_country === 'GB' ? 'en-GB' : 'en-US';
        const t = await transcribe(audio, { language: lang, channelLabels: ['Channel 1', 'Channel 2'] });
        await upsertCall(id, t ? { transcript: t.text, utterances: t.utterances, transcriptStatus: 'done' } : { transcriptStatus: 'no_provider' });
        synced++;
      } catch (err) {
        console.error(id, err.message);
        await upsertCall(id, { transcriptStatus: 'error', error: String(err.message) });
      }
    }
    page++;
    if (page > (data.pagination?.total_pages || 1)) break;
  }
  console.log(`Apollo sync: ${synced} recordings saved for the last ${sinceHours}h`);
}

main().catch((e) => { console.error(e); process.exit(1); });

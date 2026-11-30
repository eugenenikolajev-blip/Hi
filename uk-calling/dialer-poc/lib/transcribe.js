// Transcribes a dual-channel call recording with Deepgram.
// Channel 0 / channel 1 are the two sides of the call (Twilio "record-from-answer-dual"
// and Apollo recordings are both stereo), so we get speaker separation without diarization.
//
// Returns { text, utterances: [{ channel, start, end, transcript }] } or null when no key is set.

export async function transcribe(audioBuffer, { mimeType = 'audio/wav', language = 'en-GB', channelLabels = ['A', 'B'] } = {}) {
  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) return null;

  const params = new URLSearchParams({
    model: 'nova-3',
    language,
    multichannel: 'true',
    utterances: 'true',
    punctuate: 'true',
    smart_format: 'true',
  });
  const res = await fetch(`https://api.deepgram.com/v1/listen?${params}`, {
    method: 'POST',
    headers: { Authorization: `Token ${key}`, 'Content-Type': mimeType },
    body: audioBuffer,
  });
  if (!res.ok) throw new Error(`Deepgram ${res.status}: ${await res.text()}`);
  const json = await res.json();

  const utterances = (json.results?.utterances ?? [])
    .map((u) => ({ channel: u.channel, start: u.start, end: u.end, transcript: u.transcript }))
    .sort((a, b) => a.start - b.start);

  const text = utterances
    .map((u) => `[${fmt(u.start)}] ${channelLabels[u.channel] ?? `Ch${u.channel}`}: ${u.transcript}`)
    .join('\n');

  return { text, utterances };
}

function fmt(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

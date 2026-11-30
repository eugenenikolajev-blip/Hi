// UK buyer dialer PoC on Twilio Voice.
//
// Flow:
//   browser (Twilio Voice JS SDK, WebRTC) --GET /token--> this server issues an Access Token
//   browser device.connect({ To }) --> Twilio --POST /voice--> this server returns TwiML <Dial> to the UK number
//   the call is recorded dual-channel (operator | buyer) --POST /recording-status--> download + transcribe + store
//   the dashboard lists calls with recording + transcript via GET /api/calls
import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import twilio from 'twilio';
import { listCalls, upsertCall, saveRecording, RECORDINGS_DIR } from './lib/store.js';
import { transcribe } from './lib/transcribe.js';

const {
  TWILIO_ACCOUNT_SID,
  TWILIO_AUTH_TOKEN,
  TWILIO_API_KEY_SID,
  TWILIO_API_KEY_SECRET,
  TWILIO_TWIML_APP_SID,
  TWILIO_CALLER_ID,
  PUBLIC_BASE_URL,
  ALLOWED_PREFIXES = '+44',
  ANNOUNCE_RECORDING = 'true',
  DASHBOARD_PASSWORD,
  PORT = 3000,
} = process.env;

const allowedPrefixes = ALLOWED_PREFIXES.split(',').map((s) => s.trim()).filter(Boolean);
const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

// ---------- Dashboard auth (PoC: one shared password via HTTP Basic) ----------
function requireDashboardAuth(req, res, next) {
  if (!DASHBOARD_PASSWORD) return res.status(500).send('DASHBOARD_PASSWORD is not set');
  const [scheme, encoded] = (req.headers.authorization || '').split(' ');
  const pass = scheme === 'Basic' ? Buffer.from(encoded || '', 'base64').toString().split(':').slice(1).join(':') : '';
  if (pass === DASHBOARD_PASSWORD) return next();
  res.set('WWW-Authenticate', 'Basic realm="dialer"').status(401).send('Auth required');
}

// Twilio webhook signature check (rejects requests that did not come from Twilio).
function verifyTwilio(req, res, next) {
  // Validate against the public URL Twilio actually called (we sit behind a proxy/tunnel).
  return twilio.webhook(TWILIO_AUTH_TOKEN, { url: PUBLIC_BASE_URL + req.originalUrl })(req, res, next);
}

// ---------- Normalise a UK number to E.164 ----------
export function toE164UK(raw) {
  let n = String(raw || '').replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
  if (n.startsWith('00')) n = '+' + n.slice(2);
  if (n.startsWith('0')) n = '+44' + n.slice(1); // 07700 900123 -> +447700900123
  if (!n.startsWith('+')) n = '+' + n;
  return n;
}

// ---------- 1. Access Token for the browser ----------
app.get('/token', requireDashboardAuth, (req, res) => {
  const identity = String(req.query.operator || 'operator').replace(/[^\w.-]/g, '').slice(0, 60) || 'operator';
  const { AccessToken } = twilio.jwt;
  const token = new AccessToken(TWILIO_ACCOUNT_SID, TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET, { identity, ttl: 3600 });
  token.addGrant(new AccessToken.VoiceGrant({ outgoingApplicationSid: TWILIO_TWIML_APP_SID, incomingAllow: false }));
  res.json({ token: token.toJwt(), identity });
});

// ---------- 2. TwiML: connect the operator to the buyer ----------
app.post('/voice', verifyTwilio, async (req, res) => {
  const vr = new twilio.twiml.VoiceResponse();
  const to = toE164UK(req.body.To);
  const operator = String(req.body.From || '').replace(/^client:/, '');

  if (!/^\+\d{8,15}$/.test(to) || !allowedPrefixes.some((p) => to.startsWith(p))) {
    vr.say({ voice: 'Polly.Amy', language: 'en-GB' }, 'This number is not allowed from the dialer.');
    return res.type('text/xml').send(vr.toString());
  }

  await upsertCall(`twilio:${req.body.CallSid}`, {
    source: 'twilio',
    callSid: req.body.CallSid,
    operator,
    to,
    from: TWILIO_CALLER_ID,
    buyerName: req.body.buyerName || null, // optional custom params sent from the dashboard
    company: req.body.company || null,
    startedAt: new Date().toISOString(),
    status: 'dialing',
  });

  const dial = vr.dial({
    callerId: TWILIO_CALLER_ID,
    answerOnBridge: true, // operator hears real ringing / busy from the UK network
    timeout: 30,
    record: 'record-from-answer-dual', // channel 1 = operator, channel 2 = buyer
    recordingStatusCallback: `${PUBLIC_BASE_URL}/recording-status`,
    recordingStatusCallbackEvent: 'completed',
    action: `${PUBLIC_BASE_URL}/dial-complete`,
  });
  const numberAttrs = ANNOUNCE_RECORDING === 'true' ? { url: `${PUBLIC_BASE_URL}/announce` } : {};
  dial.number(numberAttrs, to);
  res.type('text/xml').send(vr.toString());
});

// Played to the buyer only, right after they answer (before the bridge).
app.post('/announce', verifyTwilio, (req, res) => {
  const vr = new twilio.twiml.VoiceResponse();
  vr.say({ voice: 'Polly.Amy', language: 'en-GB' }, 'This call may be recorded for quality and training purposes.');
  res.type('text/xml').send(vr.toString());
});

// Outcome of the <Dial>: completed / busy / no-answer / failed / canceled.
app.post('/dial-complete', verifyTwilio, async (req, res) => {
  await upsertCall(`twilio:${req.body.CallSid}`, {
    status: req.body.DialCallStatus,
    durationSec: Number(req.body.DialCallDuration || 0),
    endedAt: new Date().toISOString(),
  });
  res.type('text/xml').send(new twilio.twiml.VoiceResponse().toString());
});

// ---------- 3. Recording ready -> download, transcribe, store ----------
app.post('/recording-status', verifyTwilio, async (req, res) => {
  res.sendStatus(204); // answer Twilio fast, do the work after
  const { CallSid, RecordingSid, RecordingUrl, RecordingDuration, RecordingStatus } = req.body;
  if (RecordingStatus !== 'completed') return;
  const id = `twilio:${CallSid}`;
  try {
    const auth = 'Basic ' + Buffer.from(`${TWILIO_API_KEY_SID}:${TWILIO_API_KEY_SECRET}`).toString('base64');
    const audioRes = await fetch(`${RecordingUrl}.wav`, { headers: { Authorization: auth } });
    if (!audioRes.ok) throw new Error(`recording download ${audioRes.status}`);
    const audio = Buffer.from(await audioRes.arrayBuffer());
    await saveRecording(`${RecordingSid}.wav`, audio);
    await upsertCall(id, { recordingSid: RecordingSid, recordingFile: `/recordings/${RecordingSid}.wav`, recordingSec: Number(RecordingDuration || 0), transcriptStatus: 'pending' });

    const t = await transcribe(audio, { channelLabels: ['Operator', 'Buyer'] });
    await upsertCall(id, t ? { transcript: t.text, utterances: t.utterances, transcriptStatus: 'done' } : { transcriptStatus: 'no_provider' });
  } catch (err) {
    console.error('recording-status', CallSid, err);
    await upsertCall(id, { transcriptStatus: 'error', error: String(err.message || err) });
  }
});

// ---------- 4. Data for the dashboard ----------
app.get('/api/calls', requireDashboardAuth, async (req, res) => {
  res.json(await listCalls());
});

// Notes / disposition from the operator after the call.
app.post('/api/calls/:id/notes', requireDashboardAuth, async (req, res) => {
  const { notes, disposition } = req.body || {};
  res.json(await upsertCall(req.params.id, { notes: notes ?? null, disposition: disposition ?? null }));
});

// ---------- Static dashboard (registered last so webhooks above are not behind the password) ----------
app.use('/sdk', express.static(path.resolve('node_modules/@twilio/voice-sdk/dist')));
app.use('/recordings', requireDashboardAuth, express.static(RECORDINGS_DIR));
app.use('/', requireDashboardAuth, express.static(path.resolve('public')));

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('server.js')) {
  app.listen(PORT, () => console.log(`Dialer PoC on :${PORT}  (public: ${PUBLIC_BASE_URL})`));
}
export default app;

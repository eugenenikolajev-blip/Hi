// GET /rec?sid=RE…&sig=… : opens a call recording from the CRM.
// The link is signed (HMAC-SHA256 of the recording SID with API_KEY_SECRET), so only links issued by Claude work.
const crypto = require('crypto');
exports.handler = async function (context, event, callback) {
  const sid = String(event.sid || '');
  const sig = String(event.sig || '');
  const good = crypto.createHmac('sha256', String(context.API_KEY_SECRET || '')).update(sid).digest('hex');
  const res = new Twilio.Response();
  if (!/^RE[0-9a-f]{32}$/.test(sid) || sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) {
    res.setStatusCode(403); res.setBody('forbidden'); return callback(null, res);
  }
  const url = `https://api.twilio.com/2010-04-01/Accounts/${context.ACCOUNT_SID}/Recordings/${sid}.mp3`;
  const auth = 'Basic ' + Buffer.from(`${context.ACCOUNT_SID}:${context.AUTH_TOKEN}`).toString('base64');
  try {
    const r = await fetch(url, { headers: { Authorization: auth }, redirect: 'manual' });
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) {
      res.setStatusCode(302); res.appendHeader('Location', loc); return callback(null, res);
    }
    if (!r.ok) { res.setStatusCode(r.status); res.setBody('recording not available'); return callback(null, res); }
    const buf = Buffer.from(await r.arrayBuffer());
    res.appendHeader('Content-Type', 'audio/mpeg');
    res.setBody(buf);
    return callback(null, res);
  } catch (e) {
    res.setStatusCode(502); res.setBody('error'); return callback(null, res);
  }
};

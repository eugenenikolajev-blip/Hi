// POST /drop?passcode=…&callSid=CA… (operator's call SID from the browser)
// Manual voicemail drop: the buyer leg plays the recorded voicemail and hangs up.
exports.handler = async function (context, event, callback) {
  const res = new Twilio.Response();
  res.appendHeader('Content-Type', 'application/json');
  if (!context.DIALER_PASSCODE || String(event.passcode || '') !== String(context.DIALER_PASSCODE)) {
    res.setStatusCode(401); res.setBody({ error: 'wrong_passcode' }); return callback(null, res);
  }
  const parent = String(event.callSid || '');
  if (!/^CA[0-9a-f]{32}$/.test(parent)) { res.setStatusCode(400); res.setBody({ error: 'bad_call' }); return callback(null, res); }
  try {
    const client = context.getTwilioClient();
    const kids = await client.calls.list({ parentCallSid: parent, limit: 5 });
    const leg = kids.find((c) => c.status === 'in-progress') || kids[0];
    if (!leg) { res.setStatusCode(404); res.setBody({ error: 'no_buyer_leg' }); return callback(null, res); }
    const url = `https://${context.DOMAIN_NAME}/voicemail.mp3`;
    await client.calls(leg.sid).update({ twiml: `<Response><Play>${url}</Play><Hangup/></Response>` });
    res.setBody({ ok: true });
  } catch (e) {
    res.setStatusCode(500); res.setBody({ error: e.message });
  }
  return callback(null, res);
};

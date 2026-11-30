// Voice URL of the TwiML App. Twilio calls it when the dialer page connects.
// Dials the buyer from CALLER_ID, records both sides on separate channels
// (channel 1 = operator, channel 2 = buyer) and plays a recording notice to the buyer.
// Env: CALLER_ID_UK / CALLER_ID_US (E.164; CALLER_ID as fallback), ALLOWED_PREFIXES (e.g. "+44,+1"), ANNOUNCE_RECORDING ("true"/"false")
function toE164(raw) {
  let n = String(raw || '').replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
  if (n.startsWith('00')) n = '+' + n.slice(2);
  if (n.startsWith('0')) n = '+44' + n.slice(1); // UK national format
  if (!n.startsWith('+')) n = '+' + n;
  return n;
}

exports.handler = function (context, event, callback) {
  const vr = new Twilio.twiml.VoiceResponse();
  const to = toE164(event.To);
  const allowed = String(context.ALLOWED_PREFIXES || '+44').split(',').map((s) => s.trim()).filter(Boolean);

  if (!/^\+\d{8,15}$/.test(to) || !allowed.some((p) => to.startsWith(p))) {
    vr.say({ voice: 'Polly.Amy', language: 'en-GB' }, 'This number is not allowed from the dialer.');
    return callback(null, vr);
  }

  const callerId = to.startsWith('+44') ? (context.CALLER_ID_UK || context.CALLER_ID) : (context.CALLER_ID_US || context.CALLER_ID);
  const dial = vr.dial({
    callerId,
    answerOnBridge: true,
    timeout: 30,
    record: 'record-from-answer-dual',
  });
  // amd: "auto" = detect answering machine and drop the recorded voicemail automatically;
  // anything else = operator decides (manual "Оставить голосовое" button in the dialer).
  const attrs = {};
  if (String(event.amd || '') === 'auto') {
    attrs.machineDetection = 'DetectMessageEnd';
    attrs.amdStatusCallback = `https://${context.DOMAIN_NAME}/amd`;
    attrs.amdStatusCallbackMethod = 'POST';
  } else if (String(context.ANNOUNCE_RECORDING || 'true') === 'true') {
    attrs.url = '/announce';
  }
  dial.number(attrs, to);
  return callback(null, vr);
};

// amdStatusCallback of <Number machineDetection="DetectMessageEnd">.
// When the buyer's answering machine finishes its greeting, the buyer leg is redirected
// to play our recorded voicemail and hang up; the operator leg ends and the dialer moves on.
exports.handler = async function (context, event, callback) {
  const answeredBy = String(event.AnsweredBy || '');
  if (answeredBy.startsWith('machine_end')) {
    // Skip if the operator started pressing keys (phone menu): flag set by the dialer in Sync on the operator's call.
    try {
      const client = context.getTwilioClient();
      const leg = await client.calls(event.CallSid).fetch();
      if (leg.parentCallSid) {
        const item = await client.sync.v1.services('default').syncMaps('buyers_calls').syncMapItems(leg.parentCallSid).fetch();
        if (item && item.data && item.data.noamd) return callback(null, 'skipped: operator in phone menu');
      }
    } catch (e) { /* no flag: continue */ }
    const url = `https://${context.DOMAIN_NAME}/voicemail.mp3`;
    try {
      await context.getTwilioClient().calls(event.CallSid).update({
        twiml: `<Response><Pause length="1"/><Play>${url}</Play><Hangup/></Response>`,
      });
    } catch (e) {
      console.error('voicemail drop failed', event.CallSid, e.message);
    }
  }
  return callback(null, 'ok');
};

// amdStatusCallback of <Number machineDetection="DetectMessageEnd">.
// When the buyer's answering machine finishes its greeting, the buyer leg is redirected
// to play our recorded voicemail and hang up; the operator leg ends and the dialer moves on.
exports.handler = async function (context, event, callback) {
  const answeredBy = String(event.AnsweredBy || '');
  if (answeredBy.startsWith('machine_end')) {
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

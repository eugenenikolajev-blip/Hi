// Played to the buyer right after they answer, before the operator is connected.
exports.handler = function (context, event, callback) {
  const vr = new Twilio.twiml.VoiceResponse();
  const voice = String(event.To || '').startsWith('+1') ? { voice: 'Polly.Joanna', language: 'en-US' } : { voice: 'Polly.Amy', language: 'en-GB' };
  vr.say(voice, 'This call may be recorded for quality and training purposes.');
  return callback(null, vr);
};

// GET/POST /token?passcode=...&operator=...
// Issues a short-lived Twilio Voice Access Token to the dialer page.
// Env (Service → Environment Variables): DIALER_PASSCODE, API_KEY_SID, API_KEY_SECRET, TWIML_APP_SID
exports.handler = function (context, event, callback) {
  const res = new Twilio.Response();
  res.appendHeader('Content-Type', 'application/json');
  res.appendHeader('Cache-Control', 'no-store');

  if (!context.DIALER_PASSCODE || String(event.passcode || '') !== String(context.DIALER_PASSCODE)) {
    res.setStatusCode(401);
    res.setBody({ error: 'wrong_passcode' });
    return callback(null, res);
  }

  const identity = String(event.operator || 'operator').replace(/[^\w.-]/g, '').slice(0, 60) || 'operator';
  const AccessToken = Twilio.jwt.AccessToken;
  const token = new AccessToken(context.ACCOUNT_SID, context.API_KEY_SID, context.API_KEY_SECRET, { identity, ttl: 3600 });
  token.addGrant(new AccessToken.VoiceGrant({ outgoingApplicationSid: context.TWIML_APP_SID, incomingAllow: false }));
  res.setBody({ token: token.toJwt(), identity });
  return callback(null, res);
};

// GET /history?passcode=…&lead=… : recent dialer calls for one CRM lead from Twilio Sync,
// so the dialer shows calls that are not yet copied into the CRM.
exports.handler = async function (context, event, callback) {
  const res = new Twilio.Response();
  res.appendHeader('Content-Type', 'application/json');
  res.appendHeader('Cache-Control', 'no-store');
  if (!context.DIALER_PASSCODE || String(event.passcode || '') !== String(context.DIALER_PASSCODE)) {
    res.setStatusCode(401); res.setBody({ error: 'wrong_passcode' }); return callback(null, res);
  }
  const lead = String(event.lead || '');
  if (!lead) { res.setBody({ items: [] }); return callback(null, res); }
  try {
    const items = await context.getTwilioClient().sync.v1.services('default').syncMaps('buyers_calls').syncMapItems.list({ limit: 1000, order: 'desc' });
    const out = items.filter((x) => x.data && x.data.lead === lead).slice(0, 20).map((x) => ({
      sid: x.key, at: x.data.at || x.dateCreated, outcome: x.data.outcome || '', note: x.data.note || '', next: x.data.next || '',
      operator: x.data.operator || '', voicemail: x.data.voicemail || '',
    }));
    res.setBody({ items: out });
  } catch (e) {
    res.setStatusCode(500); res.setBody({ error: e.message });
  }
  return callback(null, res);
};

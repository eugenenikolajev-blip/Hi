// POST /log?passcode=… : the power dialer stores the operator's outcome for a call in Twilio Sync
// (map "buyers_calls", key = operator call SID). Claude later imports these into the CRM.
exports.handler = async function (context, event, callback) {
  const res = new Twilio.Response();
  res.appendHeader('Content-Type', 'application/json');
  if (!context.DIALER_PASSCODE || String(event.passcode || '') !== String(context.DIALER_PASSCODE)) {
    res.setStatusCode(401); res.setBody({ error: 'wrong_passcode' }); return callback(null, res);
  }
  const clip = (v, n) => String(v || '').slice(0, n);
  const key = clip(event.callSid, 40) || 'nocall_' + Date.now();
  const data = {
    lead: clip(event.lead, 80), col: clip(event.col, 40), to: clip(event.to, 20), name: clip(event.name, 120),
    company: clip(event.company, 160), country: clip(event.country, 8), product: clip(event.product, 30),
    outcome: clip(event.outcome, 30), note: clip(event.note, 2000), operator: clip(event.operator, 60),
    voicemail: clip(event.voicemail, 10), next: clip(event.next, 16), noamd: clip(event.noamd, 2), tz: clip(event.tz, 40), at: new Date().toISOString(),
  };
  const sync = context.getTwilioClient().sync.v1.services('default');
  try {
    try { await sync.syncMaps.create({ uniqueName: 'buyers_calls' }); } catch (e) { /* already exists */ }
    try { await sync.syncMaps('buyers_calls').syncMapItems.create({ key, data }); }
    catch (e) {
      const prev = await sync.syncMaps('buyers_calls').syncMapItems(key).fetch().then((x) => x.data || {}).catch(() => ({}));
      const merged = { ...prev };
      for (const [k, v] of Object.entries(data)) if (v) merged[k] = v;
      await sync.syncMaps('buyers_calls').syncMapItems(key).update({ data: merged });
    }
    res.setBody({ ok: true });
  } catch (e) {
    res.setStatusCode(500); res.setBody({ error: e.message });
  }
  return callback(null, res);
};

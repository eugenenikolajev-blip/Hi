#!/usr/bin/env python3
"""Collect dialer calls from Twilio and prepare CRM call documents.

Reads the Twilio key from --keydir (files sid, secret, ac) or env TWILIO_API_KEY_SID / TWILIO_API_KEY_SECRET /
TWILIO_ACCOUNT_SID. Reads the CRM's existing calls from --crm-calls (an ArtifactData out_dir of the "calls"
collection). Writes:
  <out>/new/<doc_id>.json      new call documents ("set")
  <out>/update/<doc_id>.json   {"version": N, "data": {...}} merges into calls the operator already saved by hand
  <out>/tasks/<doc_id>.json    new callback tasks ("set" into the "tasks" collection)
Nothing is printed that contains secrets.
"""
import argparse, base64, glob, hashlib, hmac, json, os, re, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

ap = argparse.ArgumentParser()
ap.add_argument('--since', required=True, help='ISO date/time, UTC')
ap.add_argument('--crm-calls', required=True)
ap.add_argument('--crm-tasks', default='', help='ArtifactData out_dir of the "tasks" collection')
ap.add_argument('--out', required=True)
ap.add_argument('--keydir')
ap.add_argument('--domain', default='buyers-dialer-9415.twil.io')
ap.add_argument('--leads', nargs='*', default=[], help='ArtifactData out_dirs of lead collections, for matching calls by phone')
a = ap.parse_args()

def key(name, env):
    if a.keydir and os.path.exists(os.path.join(a.keydir, name)):
        return open(os.path.join(a.keydir, name)).read().strip()
    return os.environ.get(env, '').strip()
SID, SECRET, AC = key('sid', 'TWILIO_API_KEY_SID'), key('secret', 'TWILIO_API_KEY_SECRET'), key('ac', 'TWILIO_ACCOUNT_SID')
if not (SID and SECRET and AC):
    raise SystemExit('Twilio key not found')
AUTH = 'Basic ' + base64.b64encode(f'{SID}:{SECRET}'.encode()).decode()

def get(url):
    return json.load(urllib.request.urlopen(urllib.request.Request(url, headers={'Authorization': AUTH}), timeout=60))
def pages(url, k):
    out = []
    while url:
        d = get(url); out += d.get(k, [])
        nxt = d.get('next_page_uri') or (d.get('meta') or {}).get('next_page_url')
        url = ('https://api.twilio.com' + nxt) if nxt and nxt.startswith('/') else nxt
    return out
def iso(rfc):
    return parsedate_to_datetime(rfc).astimezone(timezone.utc).isoformat().replace('+00:00', 'Z') if rfc else ''

B = f'https://api.twilio.com/2010-04-01/Accounts/{AC}'
parents = pages(f'{B}/Calls.json?' + urllib.parse.urlencode({'From': 'client:operator', 'StartTime>': a.since[:10], 'PageSize': 200}), 'calls')
sync = {}
for it in pages('https://sync.twilio.com/v1/Services/default/Maps/buyers_calls/Items?PageSize=100', 'items'):
    sync[it['key']] = it['data']

crm = {}
for f in glob.glob(os.path.join(a.crm_calls, '**', '*.json'), recursive=True):
    d = json.load(open(f)); crm[os.path.basename(f)[:-5]] = (d.get('data', d), d.get('version', 1))
done = {d.get('twilio_call_sid'): (i, d, v) for i, (d, v) in crm.items() if d.get('twilio_call_sid')}
manual = [(i, d, v) for i, (d, v) in crm.items() if d.get('source') == 'manual']

byphone = {}
pk = lambda p: re.sub(r'\D', '', p or '')[-10:]
for d0 in a.leads:
    for f in glob.glob(os.path.join(d0, '**', '*.json'), recursive=True):
        d = json.load(open(f)); d = d.get('data', d); col = os.path.basename(os.path.dirname(f))
        for ph in [d.get('phone')] + [x.get('number') for x in d.get('phones', []) if isinstance(x, dict)]:
            if ph and pk(ph) not in byphone:
                byphone[pk(ph)] = {'lead': os.path.basename(f)[:-5], 'col': col, 'name': (d.get('first_name', '') + ' ' + d.get('last_name', '')).strip(),
                                   'company': d.get('company', ''), 'country': d.get('country', ''), 'product': (d.get('products') or ['uniconf'])[0]}
for sub in ('new', 'update', 'tasks'):
    os.makedirs(os.path.join(a.out, sub), exist_ok=True)
for f in glob.glob(os.path.join(a.out, '*', '*.json')): os.remove(f)
stats = {'calls': 0, 'new': 0, 'merged': 0, 'skipped_in_progress': 0, 'waiting_for_outcome': 0, 'tasks': 0}
# Callback tasks set in the power dialer ("Перезвонить"), one document per call
have_tasks = {os.path.basename(f)[:-5] for f in glob.glob(os.path.join(a.crm_tasks, '**', '*.json'), recursive=True)} if a.crm_tasks else set()
for k, s0 in sync.items():
    if not s0.get('next') or not s0.get('lead'):
        continue
    tid = 'task_' + re.sub(r'[^A-Za-z0-9_-]', '', k) + '_' + hashlib.sha1(s0['next'].encode()).hexdigest()[:8]  # new doc when the date changes
    if tid in have_tasks:
        continue
    json.dump({'lead_id': s0['lead'], 'lead_col': s0.get('col', ''), 'lead_name': s0.get('name', ''), 'company': s0.get('company', ''),
               'due': s0['next'], 'tz': s0.get('tz', ''), 'note': s0.get('note', ''), 'outcome': s0.get('outcome', ''),
               'set_at': s0.get('at', ''), 'set_by': s0.get('operator', ''), 'source': 'dialer', 'call_sid': k},
              open(os.path.join(a.out, 'tasks', tid + '.json'), 'w'), ensure_ascii=False)
    stats['tasks'] += 1
for p in parents:
    if p['sid'] in done:
        # Operator corrected the outcome or note later in the dialer: update the CRM call
        i, d, v = done[p['sid']]; s1 = sync.get(p['sid'], {})
        data = {}
        if s1.get('outcome') and s1['outcome'] not in ('test',) and s1['outcome'] != d.get('outcome'): data['outcome'] = s1['outcome']
        if s1.get('note') and s1['note'] != d.get('notes'): data['notes'] = s1['note']
        if data:
            json.dump({'version': v, 'data': data}, open(os.path.join(a.out, 'update', i + '.json'), 'w'), ensure_ascii=False)
            stats['merged'] += 1
        continue
    if p.get('status') in ('queued', 'ringing', 'in-progress'):
        stats['skipped_in_progress'] += 1; continue
    s_raw = sync.get(p['sid'], {})
    if s_raw.get('mode') == 'power' and 'outcome' not in s_raw:
        ended = parsedate_to_datetime(p['end_time']) if p.get('end_time') else None
        if ended and datetime.now(timezone.utc) - ended < timedelta(minutes=15):
            stats['waiting_for_outcome'] += 1; continue  # operator has not pressed «Дальше» yet
    stats['calls'] += 1
    kids = get(f"{B}/Calls.json?ParentCallSid={p['sid']}&PageSize=5").get('calls', [])
    kid = kids[0] if kids else {}
    recs = get(f"{B}/Recordings.json?CallSid={p['sid']}&PageSize=5").get('recordings', [])
    s = dict(sync.get(p['sid'], {}))
    to = kid.get('to') or s.get('to') or ''
    if not s.get('lead') and pk(to) in byphone:
        s.update({k: v for k, v in byphone[pk(to)].items() if not s.get(k)})
    st, ab, dur = kid.get('status') or p.get('status'), kid.get('answered_by') or '', int(kid.get('duration') or 0)
    if s.get('outcome') and s['outcome'] != 'test': outcome = s['outcome']
    elif ab.startswith('machine') or s.get('voicemail'): outcome = 'voicemail'
    elif st in ('no-answer', 'busy', 'failed', 'canceled') or not kid: outcome = 'no_answer'
    else: outcome = 'talked' if dur >= 45 else 'no_answer'
    started = iso(kid.get('start_time')) or iso(p.get('date_created'))
    rec = {}
    if recs:
        r = recs[0]; sig = hmac.new(SECRET.encode(), r['sid'].encode(), hashlib.sha256).hexdigest()
        rec = {'recording_url': f"https://{a.domain}/rec?sid={r['sid']}&sig={sig}", 'has_recording': True, 'recording_sec': int(r.get('duration') or 0)}
    # Operator already saved this call by hand in the CRM (single call): attach the recording there instead.
    if s.get('mode') != 'power' and s.get('lead'):
        t = datetime.fromisoformat(started.replace('Z', '+00:00')) if started else None
        hit = None
        for i, d, v in manual:
            if d.get('lead_id') == s['lead'] and t and d.get('started_at'):
                dt = abs(datetime.fromisoformat(d['started_at'].replace('Z', '+00:00')) - t)
                if dt <= timedelta(minutes=20) and not d.get('twilio_call_sid'):
                    hit = (i, d, v); break
        if hit:
            i, d, v = hit
            data = {'twilio_call_sid': p['sid'], **rec}
            if not d.get('duration_sec'): data['duration_sec'] = dur
            json.dump({'version': v, 'data': data}, open(os.path.join(a.out, 'update', i + '.json'), 'w'), ensure_ascii=False)
            d['twilio_call_sid'] = p['sid']; stats['merged'] += 1
            continue
    doc = {'source': 'twilio', 'twilio_call_sid': p['sid'], 'started_at': started, 'duration_sec': dur, 'outcome': outcome,
           'phone': to, 'twilio_status': st or '', 'answered_by': ab, 'notes': s.get('note', ''),
           'operator': s.get('operator') if s.get('operator') not in (None, '', 'operator') else 'Звонилка',
           'voicemail_dropped': bool(s.get('voicemail')) or ab.startswith('machine_end'),
           'country': s.get('country') or ('UK' if to.startswith('+44') else 'US'),
           'lead_id': s.get('lead', ''), 'lead_col': s.get('col', ''), 'lead_name': s.get('name', ''), 'company': s.get('company', ''),
           'product': s.get('product') or 'uniconf', **rec}
    json.dump(doc, open(os.path.join(a.out, 'new', 'tw_' + p['sid'] + '.json'), 'w'), ensure_ascii=False)
    stats['new'] += 1
print(json.dumps(stats))

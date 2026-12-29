"""Builds packages/shared/src/playbook/data.json from "Across Assist RSA Playbook Bot.pdf".

    python3 -m pip install pymupdf
    python3 packages/shared/scripts/playbook-extract.py "Across Assist RSA Playbook Bot.pdf" packages/shared/src/playbook/data.json

The PDF is not committed; the JSON it produces is. Re-run after every playbook revision and check the
summary it prints (questions / answers / outcomes / safety rules / services) against the document.
"""
import pymupdf, re, json, sys

d = pymupdf.open(sys.argv[1])


def lines_of(pn):
    words = sorted(d[pn - 1].get_text('words'), key=lambda w: (round(w[1]), w[0]))
    lines = []
    for w in words:
        y = round(w[1])
        if lines and abs(lines[-1][0] - y) <= 2: lines[-1][1].append(w)
        else: lines.append([y, [w]])
    for _, ws in lines: ws.sort(key=lambda w: w[0])
    return lines


# ---------------------------------------------------------------- decision trees (pp. 66-180)
def parse_trees():
    HEAD = ['Q-ID', 'Question', 'Shown', 'Answer', 'IF', 'Diagnostic', 'THEN', 'Safety']
    COLS = ['qid', 'q', 'shown', 'aid', 'a', 'impl', 'next', 'saf']
    questions, sections = [], []
    cur_q = cur_a = None
    qid_buf = aid_buf = ''
    def add(obj, key, word): obj[key] = (obj.get(key, '') + ' ' + word).strip()
    for pn in range(66, 181):
        bounds = None
        for y, ws in lines_of(pn):
            texts = [w[4] for w in ws]
            if texts and texts[0] == 'Q-ID' and 'Question' in texts:
                xs = {}
                for w in ws:
                    if w[4] in HEAD and w[4] not in xs: xs[w[4]] = w[0]
                bounds = [xs[h] for h in HEAD]
                continue
            line = ' '.join(texts)
            if bounds is None:
                if re.match(r'^C\d\d ', line) or line.startswith('Universal'): sections.append((pn, line))
                continue
            if set(texts) <= {'ID', 'implication', 'flag', 'when', 'next', 'is', 'answer'}: continue
            if re.match(r'^\d+ / 249$', line): continue
            if ws[0][0] < bounds[0] - 2:
                if re.match(r'^C\d\d ', line) or line.startswith('Universal'): sections.append((pn, line)); bounds = None
                elif line.startswith('Notes:'): bounds = None; sections.append((pn, line))
                continue
            for w in ws:
                ci = max(i for i, b in enumerate(bounds) if w[0] >= b - 2)
                col, t = COLS[ci], w[4]
                if col == 'qid':
                    if qid_buf.endswith('-') and cur_q is not None and cur_q['id'] == qid_buf:
                        qid_buf += t; cur_q['id'] = qid_buf
                    else:
                        qid_buf = t
                        if cur_q is not None and qid_buf == cur_q['id']: continue
                        cur_q = {'id': qid_buf, 'text': '', 'shown': '', 'answers': [], 'section': next((x for _, x in reversed(sections) if not x.startswith('Notes:')), '')}
                        questions.append(cur_q); cur_a = None
                elif col in ('q', 'shown'):
                    add(cur_q, 'text' if col == 'q' else 'shown', t)
                elif col == 'aid':
                    if aid_buf.endswith('-') and cur_a is not None and cur_a['id'] == aid_buf:
                        aid_buf += t; cur_a['id'] = aid_buf
                    else:
                        aid_buf = t
                        cur_a = {'id': aid_buf, 'text': '', 'impl': '', 'next': '', 'saf': ''}
                        cur_q['answers'].append(cur_a)
                elif cur_a is not None:
                    add(cur_a, {'a': 'text', 'impl': 'impl', 'next': 'next', 'saf': 'saf'}[col], t)
    notes = {}
    for _, s in sections:
        if s.startswith('Notes:'):
            for part in s[6:].split('·'):
                m = re.match(r'\s*([A-Z]{2}-[\w-]+):\s*(.+)', part)
                if m: notes[fix_id(m.group(1))] = m.group(2).strip()
    for q in questions:
        q['id'] = fix_id(q['id'])
        for a in q['answers']:
            a['id'] = fix_id(a['id']); a['next'] = fix_id(a['next']); a['saf'] = fix_id(a['saf'])
        if q['id'] in notes: q['note'] = notes[q['id']]
    return questions, sections


def fix_id(v): return re.sub(r'(?<=[A-Z0-9])- (?=[A-Z0-9])', '-', v).strip()


# ---------------------------------------------------------------- reference tables
SECOND = {'customer', 'driving?', 'services', 'appropriate?', 'tow', 'expert', 'the', 'instructions', 'IDs', 'second', 'class', 'ed',
          'limitation', 'resolutio', 'mandato', 'n', 'n?', 'ry?', 'rule', 'service', 'is', 'pays', 'precautions', 'resolution'}


def parse_table(pages, header, cols, start_re, idcol=0):
    rows, cur, hy = [], None, -99
    for pn in pages:
        bounds = None
        for y, l in lines_of(pn):
            t = [w[4] for w in l]
            if t[0] == header[0] and all(h in t for h in header):
                xs = []
                for h in header:
                    xs.append(next(w[0] for w in l if w[4] == h and (not xs or w[0] > xs[-1] + 5)))
                bounds, hy = xs, y
                continue
            if bounds is None: continue
            if y - hy < 25 and all(not re.match(start_re, x) for x in t) and t[0] in SECOND: continue
            if re.match(r'^\d+ / 249$', ' '.join(t)): continue
            if l[0][0] < bounds[0] - 3: bounds = None; continue
            for w in l:
                ci = max(i for i, b in enumerate(bounds) if w[0] >= b - 3)
                tok = w[4]
                if ci == idcol and re.match(start_re, tok) and not (cur and cur[cols[idcol]].endswith('-')):
                    cur = {c: '' for c in cols}; rows.append(cur); cur[cols[idcol]] = tok; continue
                if cur is None: continue
                k = cols[ci]
                if ci == idcol and cur[k].endswith('-'): cur[k] += tok
                else: cur[k] = (cur[k] + ' ' + tok).strip()
    return rows


WRAPS = re.compile(r'\b(Contaminat|Regeneratio|Regenerativ|compressio|infrastructur|replacemen|Undercarria|Turbocharge|superviso|dies) (ed|n|e|t|ge|r|o|el)\b')


def clean(v):
    if isinstance(v, str):
        v = re.sub(r'(\w)- (\w)', r'\1-\2', v)
        v = WRAPS.sub(r'\1\2', v)
        return re.sub(r'\s+', ' ', v).strip()
    if isinstance(v, list): return [clean(x) for x in v]
    if isinstance(v, dict): return {k: clean(x) for k, x in v.items()}
    return v


questions, sections = parse_trees()
out = {
    'source': 'Across Assist RSA Playbook Bot.pdf',
    'questions': questions,
    'outcomes': parse_table(range(181, 194), ['Outcome', 'Diagnostic', 'Issue', 'Confidence', 'Primary', 'Alternative', 'Dispatch', 'Escalation', 'Notes'],
                            ['id', 'name', 'issues', 'confidence', 'primary', 'alt', 'dispatch', 'escalation', 'notes'], r'^O-'),
    'safety': parse_table(range(213, 217), ['Rule', 'Trigger', 'Immediate', 'Stop', 'Emergency', 'RSA', 'Specialised', 'Supervisor', 'Priority', 'Flow'],
                          ['id', 'trigger', 'say', 'stop', 'emergency', 'rsa', 'tow', 'supervisor', 'priority', 'flow'], r'^SAF-'),
    'services': parse_table(range(209, 213), ['Code', 'Service', 'What', 'On-site', 'Towing', 'Technician', 'Equipment', 'Limitations', 'Safety', 'Customer'],
                            ['id', 'name', 'what', 'onsite', 'towing', 'tech', 'equipment', 'limits', 'safety', 'pays'], r'^SRV-'),
    'complaints': parse_table(range(43, 49), ['ID', 'Complaint', 'English', 'Hinglish', 'Hindi'], ['id', 'name', 'en', 'hinglish', 'hi'], r'^C\d\d$'),
    'issues': parse_table(range(194, 210), ['Issue', 'Issue', 'Recommend', 'Why', 'Alternative', 'On-site', 'Towing', 'Technicia', 'Equipment', 'Second', 'Safety'],
                          ['id', 'name', 'service', 'why', 'alt', 'onsite', 'towmand', 'tech', 'equipment', 'second', 'saf'],
                          r'^(ELE|TYR|ENG|FUE|DRV|BRK|COL|KEY|ACC|EVS|HEV|MSC|CVM)-'),
}
out = clean(out)

# Self-check: every "next" must land on a question, an outcome or a safety rule.
qids = {q['id'] for q in out['questions']}
oids = {o['id'] for o in out['outcomes']}
sids = {s['id'] for s in out['safety']}
bad = []
for q in out['questions']:
    for a in q['answers']:
        n = a['next'].split(' ')[0]
        if not (n in qids or n in oids or n in sids): bad.append((q['id'], a['id'], a['next']))
if bad:
    print('Unresolved next steps:', bad); sys.exit(1)
json.dump(out, open(sys.argv[2], 'w'), ensure_ascii=False, separators=(',', ':'))
print(f"{len(out['questions'])} questions, {sum(len(q['answers']) for q in out['questions'])} answers, {len(out['outcomes'])} outcomes, "
      f"{len(out['safety'])} safety rules, {len(out['services'])} services, {len(out['complaints'])} complaints, {len(out['issues'])} issues")

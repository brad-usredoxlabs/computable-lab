#!/usr/bin/env python3
"""One read-only IMAP pass for a dedicated Gather folder. Run from a user timer."""
import base64
import hashlib
import imaplib
import json
import os
import re
import ssl
import sys
from email import policy
from email.parser import BytesParser
from pathlib import Path
from urllib.parse import quote, urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler

LIMIT = 32 * 1024 * 1024


class Refused(Exception):
    """Permanent rejection, safe to advance past this UID."""


def sender(message, config):
    # The receiving MTA must strip forged results for its own authentication service.
    fields = message.get_all('From', [])
    if len(fields) != 1 or fields[0].defects or len(fields[0].addresses) != 1:
        raise Refused('ambiguous author')
    address = fields[0].addresses[0].addr_spec.lower()
    if address not in config['senders'] and address.rsplit('@', 1)[-1] not in config.get('domains', []):
        raise Refused('unknown author')
    domain = re.escape(address.rsplit('@', 1)[1])
    results = []
    for header in message.get_all('Authentication-Results', []):
        parts = str(header).lower().split(';')
        if parts[0].strip() == config['authserv'].lower():
            results.append(parts[1:])
    if len(results) != 1:
        raise Refused('missing or ambiguous authentication')
    methods = [re.sub(r'\([^()]*\)', ' ', s).strip() for s in results[0]]
    def passed(method, field):
        return any(re.match(method + r'=pass\s', s) and
                   re.search(r'\s' + field + domain + r'(?:\s|$)', s)
                   for s in methods if not re.search(r'[()"\\]', s))
    if not (passed('dmarc', r'header\.from=') and
            (passed('dkim', r'header\.d=') or passed('dkim', r'header\.i=[^@\s]*@'))):
        raise Refused('sender authentication failed')
    return address


def attachments(raw, config):
    if len(raw) > LIMIT:
        raise Refused('oversized message')
    msg = BytesParser(policy=policy.default).parsebytes(raw)
    author = sender(msg, config)
    files = {}
    def visit(part, depth):
        if depth > 8:
            raise Refused('excessive MIME nesting')
        if part.get_content_maintype() == 'message':
            return
        if part.is_multipart():
            for child in part.iter_parts():
                visit(child, depth + 1)
            return
        name = part.get_filename()
        if not name or not re.fullmatch(r'[^/\\\x00-\x1f\x7f]{1,175}\.(pdf|txt|csv|tsv|fa|faa|fna|fasta)',name,re.I):
            return
        if 'extensions' in config and name.rsplit('.',1)[1].lower() not in config['extensions']:
            return
        data = part.get_payload(decode=True)
        if not data or part.defects:
            raise Refused('invalid attachment')
        if name.lower().endswith('.pdf'):
            if not data.startswith(b'%PDF-') or b'%%EOF' not in data[-2048:]:
                raise Refused('invalid PDF')
        elif b'\x00' in data:
            raise Refused('invalid text')
        files.setdefault(hashlib.sha256(data).hexdigest(), (name, data))
        if len(files) > 24:
            raise Refused('too many attachments')
    visit(msg, 0)
    if not files:
        raise Refused('no supported attachments')
    return author, files


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def connect(config):
    base = config['api'].rstrip('/')
    u = urlsplit(base)
    if (u.scheme != 'https' and not (u.scheme == 'http' and u.hostname in ('127.0.0.1', '::1', 'localhost'))) or u.username or u.password or u.query or u.fragment:
        raise ValueError('Use a trusted HTTPS or loopback CL API')
    opener = build_opener(ProxyHandler({}), NoRedirect())
    def request(path, body=None, headers=None):
        h = {'x-cl-session': config['session'], **(headers or {})}
        if isinstance(body, dict):
            h['Content-Type'] = 'application/json'
            body = json.dumps(body).encode()
        with opener.open(Request(base + path, body, h), timeout=90) as r:
            return json.load(r)
    if not config['session'] or request('/me').get('userId') != config['actor']:
        raise ValueError('CL identity mismatch')
    return request


def prepare(raw, config):
    author, files = attachments(raw, config)
    if 'routes' in config:
        route = config['routes'].get(author) or config['routes'].get('@'+author.rsplit('@',1)[1])
        if not route or not route.get('accepted'):
            raise Refused('custody not accepted')
        config = dict(config, actor=route['custodian'])
        project = route['project']
    else:
        project = config['senders'].get(author, config.get('project'))
    # Stable across re-delivery and a crash between registration and upload.
    identity = json.dumps([config['actor'], author, project, sorted(files)])
    batch = hashlib.sha256(identity.encode()).hexdigest()
    ordered = sorted(files)
    items = [dict(id=hashlib.sha256((batch + d).encode()).hexdigest(), kind='file',
                  value=files[d][0], acquisition='email') for d in ordered]
    manifest = dict(id=batch, purpose='Email attachments', items=items, reference=True)
    if project:
        manifest['project'] = project
    return manifest, [files[d][1] for d in ordered], author


def submit(raw, config, request):
    manifest, contents, _ = prepare(raw, config)
    batch, items = manifest['id'], manifest['items']
    prior = request('/gather?batch=' + batch)['batches']
    if prior:
        pending = {item['id']: item['name'] for item in prior[0]['items'] if item['state']=='pending'}
    else:
        request('/gather', manifest)
        pending = {i['id']:i['value'] for i in items}
    for item, data in zip(items, contents):
        if item['id'] in pending:
            request('/documents/uploads', data, {
                'Content-Type':'application/octet-stream', 'x-upload-id':item['id'],
                'x-file-name':quote(pending[item['id']], safe='')})
    return batch


def poll(mail, config, request, state):
    def ok(pair):
        status, data = pair
        if status != 'OK':
            raise RuntimeError('IMAP operation failed')
        return data
    ok(mail.select(config.get('folder','INBOX'), readonly=True))
    validity = int(mail.response('UIDVALIDITY')[1][0])
    scope = [config['host'],config['user'],config.get('folder','INBOX'),validity,config['actor']]
    old = json.loads(state.read_text()) if state.exists() else {}
    cursor = old['uid'] if old.get('scope') == scope else 0
    uids = ok(mail.uid('search',None,'UID',str(cursor+1)+':*'))[0].split()
    for uid in sorted(int(n) for n in uids if int(n)>cursor)[:30]:
        try:
            size = ok(mail.uid('fetch',str(uid),'(RFC822.SIZE)'))[0]
            if int(re.search(rb'RFC822.SIZE (\d+)',size)[1]) > LIMIT:
                raise Refused('oversized message')
            data = ok(mail.uid('fetch',str(uid),'(BODY.PEEK[])'))
            raw = next(row[1] for row in data if isinstance(row,tuple))
            print('Gather batch',submit(raw,config,request))
        except Refused as error:
            print('Skipped UID',uid,str(error))
        tmp = state.with_suffix('.tmp')
        tmp.write_text(json.dumps(dict(scope=scope,uid=uid)))
        tmp.replace(state)


def main():
    os.umask(0o077)
    if sys.argv[1:] == ['--parse']:
        # Local pipe only. No session or Google credentials enter this process.
        config = json.loads(sys.stdin.buffer.readline(65536))
        try:
            manifest, contents, author = prepare(sys.stdin.buffer.read(LIMIT+1), config)
            print(json.dumps(dict(author=author, manifest=manifest, contents=[base64.b64encode(data).decode('ascii') for data in contents])))
        except Refused as error:
            print(json.dumps(dict(skipped=str(error))))
        return
    config_file = Path.home()/'.config/pi-lab/gather-mail.json'
    if config_file.stat().st_mode & 0o077:
        raise PermissionError('Make configuration private')
    config = json.loads(config_file.read_text())
    if not config['authserv'] or not isinstance(config['senders'],dict) or not config['senders']:
        raise ValueError('Configure trusted senders and authentication service')
    state = Path.home()/'.local/state/pi-lab/gather-mail.json'
    state.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    request = connect(config)
    with imaplib.IMAP4_SSL(config['host'],ssl_context=ssl.create_default_context(),timeout=60) as mail:
        mail.login(config['user'],config['password'])
        poll(mail,config,request,state)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        sys.exit('Gather mail failed, check configuration and connectivity ('+type(error).__name__+')')

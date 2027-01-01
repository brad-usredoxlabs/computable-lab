#!/usr/bin/env python3
"""Interactive setup for a dedicated Google mailbox and local CL API."""
import getpass
import imaplib
import json
import os
from pathlib import Path
import re
import ssl
import sys
from urllib.request import Request, build_opener, ProxyHandler
from urllib.error import HTTPError

from gather_mail import NoRedirect, connect


def setup():
    if not sys.stdin.isatty():
        raise SystemExit('Run setup in an interactive terminal on the CL host.')
    os.umask(0o077)
    target = Path.home()/'.config/pi-lab/gather-mail.json'
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if target.exists():
        raise SystemExit('Existing configuration left intact. See '+str(target))
    mailbox = input('Dedicated Gmail mailbox: ').strip().lower()
    addresses = {a.strip().lower():None for a in input('Allowed From addresses, comma separated: ').split(',')}
    if not all(re.fullmatch(r'[^@\s,]+@[^@\s,]+', a) for a in [mailbox,*addresses]):
        raise SystemExit('Enter full email addresses.')
    print('The first run will scan existing messages in this mailbox INBOX.')
    secret = ''.join(getpass.getpass('Google app password for '+mailbox+': ').split())
    if len(secret)!=16:
        raise SystemExit('Use a 16-character Google app password.')
    with imaplib.IMAP4_SSL('imap.gmail.com',ssl_context=ssl.create_default_context(),timeout=30) as mail:
        mail.login(mailbox,secret)
        if mail.select('INBOX',readonly=True)[0]!='OK':
            raise SystemExit('Cannot open INBOX.')
    print('Mailbox connected. Signing in to CL on this machine.')
    user = input('CL username: ').strip()
    password = getpass.getpass('CL password: ')
    api = 'http://127.0.0.1:3223/api'
    auth = Request(api+'/auth/login',json.dumps(dict(username=user,password=password)).encode(),
                   {'Content-Type':'application/json'})
    with build_opener(ProxyHandler({}),NoRedirect()).open(auth,timeout=15) as response:
        account = json.load(response)
    config = dict(host='imap.gmail.com',user=mailbox,password=secret,folder='INBOX',
                  authserv='mx.google.com',senders=addresses,api=api,actor=account['userId'],
                  session=account['token'])
    connect(config)
    with target.open('x') as output:
        json.dump(config,output,indent=2)
    print('Connected as',config['actor'],'and wrote',target)
    print('Run systemctl --user start cl-gather-mail.service to test intake.')


if __name__=='__main__':
    try:
        setup()
    except imaplib.IMAP4.error:
        sys.exit('Gmail rejected access. Check the dedicated account, app password and Workspace IMAP policy.')
    except HTTPError as error:
        sys.exit('CL sign-in or identity check failed (HTTP %d).' % error.code)
    except (OSError, ValueError, KeyError) as error:
        sys.exit('Check connectivity, CL identity and config directory ('+type(error).__name__+').')

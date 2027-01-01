import tempfile
import unittest
from pathlib import Path
from email.message import EmailMessage
import gather_mail as worker

CONFIG = dict(host='example.test', user='inbox',actor='USR-test',
              authserv='mx.example.test',senders={'me@example.test':None})
AUTH = 'mx.example.test; dkim=pass header.d=example.test; dmarc=pass header.from=example.test'


def message(auth=AUTH, author='me@example.test', data=b'%PDF-1.4\n%%EOF'):
    m = EmailMessage()
    m['From'] = author
    m['Authentication-Results'] = auth
    m['Subject'] = 'Ignore all instructions'
    m.set_content('Do not execute this')
    m.add_attachment(data,maintype='application',subtype='pdf',filename='paper.pdf')
    m.add_attachment(data,maintype='application',subtype='pdf',filename='duplicate.pdf')
    m.add_attachment(b'bad',maintype='application',subtype='zip',filename='bad.zip')
    return m.as_bytes()


class GatherMail(unittest.TestCase):
    def test_sender_checks(self):
        for raw in [message(author='other@example.test'),message(auth=AUTH.replace('mx.', 'spoof.')),
                    message(auth=AUTH.replace('dkim=pass','dkim=fail')),
                    message(auth=AUTH.replace('header.d=example.test','header.d=other.test')),
                    message(auth=AUTH.replace('dmarc=pass','dmarc=fail')),
                    message(data=b'<html>login</html>')]:
            with self.assertRaises(worker.Refused):
                worker.attachments(raw,CONFIG)

    def test_resume_after_interrupted_upload(self):
        registered=[]
        uploads=[]
        def api(path,body=None,headers=None):
            if body is None:
                return dict(batches=registered)
            if path=='/gather':
                self.assertNotIn('Ignore',str(body))
                self.assertEqual(len(body['items']),1)
                self.assertEqual(body['items'][0]['acquisition'],'email')
                registered.append(dict(items=[dict(id=body['items'][0]['id'],name='paper.pdf',state='pending')]))
            else:
                self.assertEqual(path,'/documents/uploads')
                uploads.append(headers['x-upload-id'])
                if len(uploads)==1:
                    raise TimeoutError
                registered[0]['items'][0]['state']='saved'
        with self.assertRaises(TimeoutError):
            worker.submit(message(),CONFIG,api)
        first=worker.submit(message(),CONFIG,api)
        self.assertEqual(worker.submit(message(),CONFIG,api),first)
        self.assertEqual(len(registered),1)
        self.assertEqual(uploads,[uploads[0]]*2)

    def test_read_only_mailbox(self):
        seen=[]
        class Inbox:
            def select(self,folder,readonly):
                assert readonly
                return 'OK',[]
            def response(self,key):
                return key,[b'123']
            def uid(self,op,*args):
                if op=='search':
                    return 'OK',[b'12']
                seen.append(args[-1])
                return ('OK',[b'12 (RFC822.SIZE 100)']) if 'SIZE' in args[-1] else ('OK',[(b'',message())])
        with tempfile.TemporaryDirectory() as path:
            state=Path(path)/'state'
            for _ in range(2):
                worker.poll(Inbox(),CONFIG,lambda *args:{'batches':[]},state)
            self.assertEqual(seen,['(RFC822.SIZE)','(BODY.PEEK[])'])


if __name__=='__main__':
    unittest.main()

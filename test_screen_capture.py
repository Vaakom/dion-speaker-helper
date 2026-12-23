import base64, json, os, struct, tempfile, time, unittest, zlib
from pathlib import Path
from native_host import Journal
from lifecycle import active_lifecycle, lifecycle_path


def png(w=1):
    def chunk(name, data):
        return struct.pack('>I',len(data))+name+data+struct.pack('>I',zlib.crc32(name+data))
    return (b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,1,8,6,0,0,0))
            +chunk(b'IDAT',zlib.compress(bytes(5)))+chunk(b'IEND',b''))


class ScreenTest(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root=Path(tmp.name)
        self.session=root/'2026-12-22_11-31-18_Тест'
        self.session.mkdir()
        self.notes=root/'notes'
        self.notes.mkdir()
        self.config=dict(active=str(root/'active.json'),sessions=str(root),journals=str(root),notes=str(self.notes))
        self.start=dict(type='screen_start',client='client-12345',tab=1,meeting_id='a'*64,page_id='document-12345',lifecycle_version=1)
        active_lifecycle(root,self.start)
        self.life=lifecycle_path(root,self.start['client'],1)
        Path(self.config['active']).write_text(json.dumps(dict(session=str(self.session),pid=os.getpid())))
        (self.session/'status.json').write_text('{"state":"recording"}')
        binding=dict(self.start,bound_at=time.time())
        (self.session/'meta.json').write_text(json.dumps(dict(meeting_watch_binding=binding)))
        self.save=dict(type='screen_save',at=int(time.time()*1000),count=1)
    def begin(self, data=None):
        j=Journal(self.config)
        self.assertTrue(j.handle(self.start)['ok'])
        part=dict(type='screen_part',index=0,data=base64.b64encode(data or png()).decode())
        self.assertTrue(j.handle(part)['ok'])
        return j
    def test_duplicates(self):
        for i in range(2):
            j=self.begin()
            self.assertTrue(j.handle(self.save)['ok'])
            self.assertFalse(j.handle(self.save)['ok'])
        names=list(self.notes.iterdir())
        self.assertEqual(len(names),2)
        self.assertTrue(any(f.name.endswith('-2.png') for f in names))
        self.assertTrue(all(f.name.startswith(self.session.name+' — экран ') and f.read_bytes()==png() for f in names))
    def test_inactive_wrong_page_and_missing_config(self):
        for k,v in [('client','client-45678'),('tab',2),('page_id','document-99999'),('meeting_id','a'*63+'b')]:
            self.assertFalse(Journal(self.config).handle({**self.start,k:v})['ok'])
        self.assertFalse(Journal(dict(self.config,notes=None)).handle(self.start)['ok'])
        os.utime(self.life,(0,0))
        self.assertFalse(Journal(self.config).handle(self.start)['ok'])
        self.assertFalse(list(self.notes.iterdir()))
    def test_change_during_transfer(self):
        j=self.begin()
        active_lifecycle(self.config['journals'],dict(self.start,page_id='document-99999'))
        self.assertFalse(j.handle(self.save)['ok'])
        active_lifecycle(self.config['journals'],self.start)
        j=self.begin()
        (self.session/'stop.flag').touch()
        self.assertFalse(j.handle(self.save)['ok'])
        self.assertFalse(list(self.notes.iterdir()))
    def test_invalid_images_and_sequence(self):
        for data in [png(4097),png()[:-1],png()+b'junk',b'wrong']:
            self.assertFalse(self.begin(data).handle(self.save)['ok'])
        j=self.begin()
        self.assertFalse(j.handle(dict(type='screen_part',index=3,data='AAAA'))['ok'])
        self.assertFalse(j.handle(self.save)['ok'])
        self.assertTrue(j.handle(dict(type='version_probe'))['ok'])
        self.assertFalse(list(self.notes.iterdir()))

import json, tempfile, unittest
from pathlib import Path
from migrate_library import run, check

class Fake:
    def __init__(self):
        self.inventory=[dict(id=1,name='Minutes.pdf',mb='0',digest=None)]
        self.files=[]
        self.uploads=0
    def rpc(self,op,**p):
        if op=='list': return self.files
        if op=='inventory': return self.inventory
        self.files.append(dict(**p,pilot=False))
        if p['inventory_id']: self.inventory[0]['digest']=p['digest']
    def store(self,data,h):
        self.uploads+=1

class TestLibrary(unittest.TestCase):
    def test_resume(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/'export'
            directory=root/'Minutes'/'2026'
            directory.mkdir(parents=True)
            (directory/'Minutes.pdf').write_bytes(b'%PDF-1.4')
            (directory/'invalid.pdf').write_bytes(b'<html>login')
            (directory/'new.txt').write_bytes(b'notes')
            portal=Fake()
            report=Path(tmp)/'report'
            run(portal,root,False,2,report)
            self.assertEqual(portal.uploads,0)
            run(portal,root,True,2,report)
            self.assertEqual(portal.uploads,2)
            self.assertEqual(portal.files[0]['folder'],'Minutes/2026')
            run(portal,root,True,2,report)
            self.assertEqual(portal.uploads,2)
            end=json.loads(report.read_text().splitlines()[-1])
            self.assertEqual(end['totals'],{'already present':2,'failed':1})
            self.assertEqual(end['unmatched_inventory_ids'],[])
    def test_html(self):
        with self.assertRaises(ValueError):check('fake.docx',b'<html>Login')
if __name__=='__main__':unittest.main()

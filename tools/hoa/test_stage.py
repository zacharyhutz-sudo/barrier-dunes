import csv,sqlite3,tempfile,unittest,openpyxl
from pathlib import Path
from stage import stage

class TestStage(unittest.TestCase):
    def test_shared(self):
        with tempfile.TemporaryDirectory() as d:
            x,c,o=[Path(d)/v for v in ('example.xlsx','example.csv','check.db')]
            w=openpyxl.Workbook()
            w.active.append(['Unit','Name','Groups','Username/Phone','Offsite Address'])
            for u,n in [(None,'Manager'),('A','One'),(None,'Manager'),('B','Two')]:
                w.active.append([u,n,'Test','shared@example.test',None])
            w.save(x)
            with c.open('w',newline='') as f:
                writer=csv.writer(f)
                writer.writerow(['Unit','User Name','User Groups','','Email','Phones'])
                for u,n in [('B','Manager'),('A','Manager'),('A','One'),('B','Two'),('C','Unknown')]:
                    writer.writerow([u,n,'Test','','shared@example.test',''])
                writer.writerow(['Report run: example','','','Page 1 of 1','',''])
            data=stage(x,c,o)
            self.assertEqual(data['candidate_matches'],2)
            self.assertEqual(data['unclassified_report_lines'],1)
            self.assertEqual(data['emails_on_multiple_units'],1)
            db=sqlite3.connect(o)
            self.assertEqual(db.execute('select count(*) from review_contacts').fetchone()[0],3)
            self.assertEqual(db.execute('select count(*) from review_units').fetchone()[0],2)
            db.close()
            with self.assertRaises(FileExistsError):stage(x,c,o)

"""Offline staging only. Run with Python 3.10+ and openpyxl."""
import csv, sqlite3, sys, os, json, hashlib
from collections import Counter, defaultdict
from pathlib import Path
import openpyxl

def norm(x):
    return ' '.join((x or '').casefold().split())

def key(name, groups, email):
    return (norm(name),tuple(sorted(norm(g) for g in groups if norm(g))),norm(email))

def stage(directory,contacts,out):
    with open(directory,'rb') as f:
        book=openpyxl.load_workbook(f,read_only=True,data_only=True)
        rows=list(book.active.values)
        book.close()
    if list(rows[0])!=['Unit','Name','Groups','Username/Phone','Offsite Address']:
        raise ValueError('Review changed directory columns')
    with open(contacts,encoding='utf-8-sig',newline='') as f:
        report=list(csv.reader(f))
    start=report.index(['Unit','User Name','User Groups','','Email','Phones'])+1
    raw={i:list(r)+[None]*(5-len(r)) for i,r in enumerate(rows[1:],2)}
    units={r[0] for r in raw.values() if r[0]}
    groups=defaultdict(list)
    for i,(u,n,g,c,addr) in raw.items():
        email=next((l for l in (c or '').splitlines() if '@' in l),'')
        groups[key(n.splitlines()[0],g.splitlines(),email)].append(i)
    links=defaultdict(list)
    rejected=[]
    votes=Counter()
    owners=set()
    emails=defaultdict(set)
    for j,r in enumerate(report[start:],start+1):
        if len(r)==6 and r[0].startswith('Report run:') and r[3].startswith('Page ') and not any(r[k] for k in (1,2,4,5)): continue
        if len(r)!=6 or r[0] not in units:
            rejected.append(j)
            continue
        u,n,g,extra,e,p=r
        labels=[v.strip() for v in g.split(',')]
        links[key(n,labels,e)].append(j)
        if 'Voting Owner' in labels: votes[u]+=1
        if 'Owners' in labels: owners.add(u)
        if norm(e): emails[norm(e)].add(u)
    # Match a single row on both sides, or a unique explicitly coded pair.
    # Repeated contact details never justify copying a blank unit down.
    paired={}
    for k,ids in groups.items():
        candidates=links.get(k,[])
        if not k[0]: continue
        for i in ids:
            u=raw[i][0]
            valid=[j for j in candidates if not u or report[j-1][0]==u]
            if len(valid)!=1: continue
            j=valid[0]
            if sum(raw[t][0] in (None,'',report[j-1][0]) for t in ids)==1:
                paired[i]=j
    assert len(set(paired.values()))==len(paired)
    os.umask(0o077)
    with open(out,'xb'): pass
    db=sqlite3.connect(out)
    db.executescript("""
    CREATE TABLE source(kind TEXT PRIMARY KEY,sha256 TEXT NOT NULL);
    CREATE TABLE unit(code TEXT PRIMARY KEY,voting_labels INTEGER,owner_present INTEGER);
    CREATE TABLE directory(row_id INTEGER PRIMARY KEY,raw_json TEXT NOT NULL);
    CREATE TABLE contacts(row_id INTEGER PRIMARY KEY,unit_code TEXT REFERENCES unit,raw_json TEXT NOT NULL);
    CREATE TABLE candidate(directory_row INTEGER PRIMARY KEY REFERENCES directory,contact_row INTEGER UNIQUE REFERENCES contacts);
    CREATE VIEW review_units AS SELECT * FROM unit WHERE voting_labels<>1 OR owner_present=0;
    CREATE VIEW review_directory AS SELECT row_id FROM directory WHERE row_id NOT IN (SELECT directory_row FROM candidate);
    CREATE VIEW review_contacts AS SELECT row_id FROM contacts WHERE row_id NOT IN (SELECT contact_row FROM candidate);
    """)
    db.execute('pragma foreign_keys=on')
    with db:
        for kind,path in [('directory',directory),('contacts',contacts)]:
            db.execute('insert into source values(?,?)',(kind,hashlib.sha256(Path(path).read_bytes()).hexdigest()))
        db.executemany('insert into unit values(?,?,?)',[(u,votes[u],u in owners) for u in sorted(units)])
        db.executemany('insert into directory values(?,?)',[(i,json.dumps(r)) for i,r in raw.items()])
        db.executemany('insert into contacts values(?,?,?)',[(j,None if j in rejected or r[0] not in units else r[0],json.dumps(r)) for j,r in enumerate(report[start:],start+1) if j in rejected or r[0] in units])
        db.executemany('insert into candidate values(?,?)',paired.items())
    assert db.execute('pragma integrity_check').fetchone()==('ok',)
    assert not db.execute('pragma foreign_key_check').fetchall()
    db.close()
    return dict(directory_rows=len(raw),blank_unit=sum(not r[0] for r in raw.values()),unit_codes=len(units),
        contact_rows=sum(map(len,links.values())),unclassified_report_lines=len(rejected),units_with_owner=len(owners),
        voting_labels_per_unit=dict(Counter(votes[u] for u in units)),emails_on_multiple_units=sum(len(s)>1 for s in emails.values()),
        candidate_matches=len(paired),directory_review=len(raw)-len(paired),contact_review=sum(map(len,links.values()))-len(paired))
if __name__=='__main__':
    print(json.dumps(stage(*sys.argv[1:]),indent=2))

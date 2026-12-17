"""Stage three Condo Control reports offline. Use a protected directory outside Git."""
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sqlite3
import sys

def read(path, title, expected):
    raw = Path(path).read_bytes()
    try:
        text = raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        text = raw.decode('cp1252')
    rows = list(csv.reader(io.StringIO(text, newline='')))
    if rows[1][0] != title or any(rows[i][0] != s for i,s in enumerate(expected,2)):
        raise ValueError('Report type or filter differs from expected all-record export')
    if not rows[-1][0].startswith('Report run:'):
        raise ValueError('Incomplete report')
    return rows[:-1], hashlib.sha256(raw).hexdigest()

def archive(directory, requests, storage, exclusions, destination):
    os.umask(0o077)
    with sqlite3.connect(Path(directory).resolve().as_uri()+'?mode=ro',uri=True) as source:
        codes = {r[0] for r in source.execute('select code from unit')}
    history, h = read(requests,'Service Request Details',
        ['Assigned to: All','Open Date: All','Status: All','Request Type: All'])
    inventory, f = read(storage,'File Storage Usage Details',['Section: All','Date: All'])
    suppress, s = read(exclusions,'Unsubscribed Users',['Groups: All','Statuses: All'])
    starts = [i for i,row in enumerate(history) if row[0]=='Request #:']
    if not starts or suppress[5][2:5]!=['Email','Date Unsubscribed','Status']:
        raise ValueError('Review report headings')
    total = int(inventory[-1][2].split(':')[1].strip())
    output = Path(destination)
    output.touch(mode=0o600,exist_ok=False)
    db = sqlite3.connect(output)
    try:
        db.executescript("""
        create table provenance(report text primary key,sha256 text not null);
        create table service(source_id text primary key, unit_code text, status text not null, original_json text not null);
        create table inventory(record_no integer primary key,section text not null,original_json text not null);
        create table suppression(record_no integer primary key,email text,status text not null,original_json text not null);
        """)
        with db:
            db.executemany('insert into provenance values(?,?)',[('service',h),('inventory',f),('suppression',s)])
            for i,end in zip(starts,starts[1:]+[len(history)]):
                block = history[i:end]
                if block[1][5]!='Related Unit:' or block[2][0]!='Status:' or not re.fullmatch(r'\d+',block[0][1]):
                    raise ValueError('Unexpected service request layout')
                unit = block[1][8].strip()
                db.execute('insert into service values(?,?,?,?)',
                    (block[0][1],unit if unit in codes else None,block[2][1],json.dumps(block)))
            section = None
            for i,row in enumerate(inventory[5:-1],6):
                if row[6]:
                    db.execute('insert into inventory values(?,?,?)',(i,section,json.dumps(row)))
                elif row[0]:
                    section = row[0]
            if db.execute('select count(*) from inventory').fetchone()[0]!=total:
                raise ValueError('Inventory does not match reported total')
            for i,row in enumerate(suppress[6:],7):
                db.execute('insert into suppression values(?,?,?,?)',(i,row[2].strip().casefold(),row[4],json.dumps(row)))
        if db.execute('pragma integrity_check').fetchone()!=('ok',):
            raise ValueError('Archive integrity check failed')
        for query in ['select status,count(*) from service group by status',
                      'select count(*) from service where unit_code is null',
                      'select count(*) from inventory','select count(*) from suppression']:
            print(db.execute(query).fetchall())
    except Exception:
        db.close()
        output.unlink()
        raise
    finally:
        db.close()

if __name__=='__main__':
    archive(*sys.argv[1:])


"""Barrier Dunes • private, restartable Condo Control Library import."""
import argparse, csv, getpass, hashlib, json, os, re, time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit

BASE = 'https://cgdpzrkjtfquyxuuzapm.supabase.co'
MAX = 50 * 1024 * 1024
EXT = set('pdf doc docx xls xlsx ppt pptx jpg jpeg png heic rtf numbers mov mp4 txt csv webp'.split())

def retry(fn):
    for i in range(4):
        try:
            return fn()
        except HTTPError as e:
            if e.code not in (408,429,500,502,503,504) or i==3:
                raise
            time.sleep(min(60,int(e.headers.get('Retry-After','0') or 0)) if e.headers.get('Retry-After','').isdigit() else 2**i)
        except (URLError,TimeoutError,ConnectionError):
            if i==3:
                raise
            time.sleep(2**i)

class Portal:
    def __init__(self):
        self.headers={'apikey':os.environ.get('BD_PUBLIC_KEY') or getpass.getpass('Portal publishable key: ')}
        session=json.loads(self.request('/auth/v1/token?grant_type=password',
            dict(email=input('Portal email: ').strip(),password=getpass.getpass('Portal password: '))))
        self.headers['Authorization']='Bearer '+session['access_token']

    def request(self,path,obj=None):
        binary=isinstance(obj,bytes)
        body=obj if binary or obj is None else json.dumps(obj).encode()
        headers={**self.headers,'Content-Type':'application/octet-stream' if binary else 'application/json'}
        def send():
            with urlopen(Request(BASE+path,data=body,headers=headers),timeout=120) as res:
                return res.read(MAX+1)
        return retry(send)

    def rpc(self,op,**p):
        return json.loads(self.request('/rest/v1/rpc/bd_library',dict(op=op,p=p)))

    def store(self,data,digest):
        path='/storage/v1/object/bd-library/'+digest
        try:
            self.request(path,data)
        except HTTPError as e:
            if e.code not in (400,409):
                raise
        if hashlib.sha256(self.request(path)).hexdigest()!=digest:
            raise ValueError('verification failed')

def check(name,data):
    suffix=Path(name).suffix.lower()[1:]
    if suffix not in EXT or not 0<len(data)<=MAX:
        raise ValueError('unsupported type or size')
    if data[:1024].lstrip().lower().startswith((b'<html',b'<!doctype html',b'<script')):
        raise ValueError('HTML instead of document')
    magic={'pdf':b'%PDF','jpg':b'\xff\xd8','jpeg':b'\xff\xd8','png':b'\x89PNG',
           'xlsx':b'PK','docx':b'PK','pptx':b'PK'}
    if suffix in magic and not data.startswith(magic[suffix]):
        raise ValueError('format mismatch')
    return hashlib.sha256(data).hexdigest()

def match(index,name,data):
    candidates=index[name.casefold()]
    if len(candidates)!=1:
        return None
    item=candidates[0]
    size=float(item['mb'] or 0)
    if size and min(abs(len(data)/scale-size) for scale in (1000000,1048576))>.011:
        return None
    return item

def run(portal,root,apply,workers,report):
    inventory=portal.rpc('inventory')
    library=portal.rpc('list')
    index=defaultdict(list)
    for item in inventory:
        index[item['name'].casefold()].append(item)
    known={(x['folder'],x['filename'],x['digest']) for x in library}
    verified={x['digest'] for x in library if not x['pilot']}
    byhash={x['digest'] for x in library}
    paths=sorted(f for f in root.rglob('*') if f.is_file() and not f.is_symlink()
                 and root in f.resolve().parents and not any(x.startswith('.') for x in f.relative_to(root).parts))
    names=Counter(f.name.casefold() for f in paths)
    def process(path):
        relative=path.relative_to(root)
        folder=relative.parent.as_posix() if len(relative.parts)>1 else 'General'
        row=dict(path=str(relative),status='failed',detail='')
        try:
            if path.stat().st_size>MAX:
                raise ValueError('over 50 MB')
            data=path.read_bytes()
            h=check(path.name,data)
            row.update(sha256=h,bytes=len(data))
            hit=match(index,path.name,data) if names[path.name.casefold()]==1 else None
            if hit:
                row['inventory_id']=hit['id']
            if (folder,path.name,h) in known or (hit and hit['digest']==h):
                row['status']='already present'
            elif hit and hit['digest']:
                row['status']='review: changed content'
            elif not hit and h in byhash:
                row['status']='review: duplicate content'
            elif not apply:
                row['status']='would import' if hit else 'would stage for review'
            else:
                if h not in verified:
                    portal.store(data,h)
                portal.rpc('register',folder=folder,filename=path.name,bytes=len(data),digest=h,
                           inventory_id=hit['id'] if hit else None)
                row['status']='imported' if hit else 'staged for review'
        except Exception as e:
            row['detail']=str(e) if isinstance(e,ValueError) else type(e).__name__+' '+str(getattr(e,'code',''))
        return row
    totals=Counter()
    with report.open('w',encoding='utf8') as out, ThreadPoolExecutor(max_workers=workers) as pool:
        for row in pool.map(process,paths):
            totals[row['status']]+=1
            print(json.dumps(row),file=out,flush=True)
        pending=[r['id'] for r in portal.rpc('inventory') if not r['digest']]
        print(json.dumps(dict(totals=totals,unmatched_inventory_ids=pending)),file=out)
    print(dict(totals),'Inventory still unmatched:',len(pending))

def fetch(manifest,root):
    """Optional interactive download from a trusted export of direct file links."""
    from playwright.sync_api import sync_playwright
    with manifest.open(encoding='utf-8-sig') as f:
        rows=list(csv.DictReader(f))
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=False)
        context=browser.new_context(accept_downloads=True)
        page=context.new_page()
        page.goto('https://app.condocontrol.com/login')
        input('Sign in to Barrier Dunes in the opened browser. Press Enter when ready. ')
        for i,row in enumerate(rows):
            target=(root/row['path']).resolve()
            url=urlsplit(row['url'])
            if root not in target.parents or url.scheme!='https' or url.netloc!='app.condocontrol.com':
                raise ValueError('Unexpected path or link at row '+str(i+2))
            if target.exists():
                continue
            try:
                def get():
                    response=context.request.get(row['url'],timeout=90000)
                    try:
                        if not response.ok or 'text/html' in response.headers.get('content-type',''):
                            raise ValueError('Unavailable download')
                        return response.body()
                    finally:
                        response.dispose()
                data=retry(get)
                check(target.name,data)
                target.parent.mkdir(parents=True,exist_ok=True)
                tmp=target.with_name('.'+target.name+'.partial')
                with tmp.open('xb') as stream:
                    stream.write(data)
                tmp.replace(target)
            except Exception as e:
                print('Check download row',i+2,type(e).__name__)
            time.sleep(.5)
        browser.close()

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('folder',type=Path)
    ap.add_argument('--apply',action='store_true')
    ap.add_argument('--links',type=Path,help='Optional private CSV with path,url columns')
    ap.add_argument('--workers',type=int,choices=range(1,5),default=3)
    ap.add_argument('--report',type=Path,default=Path('library-report.jsonl'))
    args=ap.parse_args()
    os.umask(0o077)
    root=args.folder.resolve()
    if root in args.report.resolve().parents or (args.links and root in args.links.resolve().parents):
        ap.error('Keep reports and link manifests outside the import folder.')
    if args.links:
        root.mkdir(exist_ok=True,parents=True)
        fetch(args.links,root)
    if not root.is_dir():
        ap.error('Select the extracted File Library directory.')
    run(Portal(),root,args.apply,args.workers,args.report)

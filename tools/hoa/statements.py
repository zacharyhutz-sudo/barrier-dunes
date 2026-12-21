"""Create private review PDFs from YYYY-MM.pdf scans. Requires PyMuPDF and Tesseract."""
import argparse, hashlib, json, os, re, subprocess
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
import fitz

def read(image, mode='3'):
    return subprocess.run(['tesseract','stdin','stdout','--psm',mode], input=image.tobytes('png'),
        env={**os.environ,'OMP_THREAD_LIMIT':'1'}, capture_output=True,
        timeout=45, check=True).stdout.decode()

def sensitive(text):
    text = ' '.join(text.lower().split())
    return bool(re.search(r'\b(index|aging|reconciliation|routing|deposit detail|journal|prepaid dues|cash receipts|account number|disbursements|check register|unit number|delinquent|bank statement)\b|\d{8,}|@\w',text))

def candidate(text):
    text = ' '.join(text.lower().split())
    return bool(re.search(r'statements? of revenues? and expenses?',text[:240])
        and 'barrier dunes' in text[:200] and not sensitive(text))

def process(args):
    path, folder = args
    source = hashlib.sha256(path.read_bytes()).hexdigest()
    with fitz.open(path) as packet, fitz.open() as draft:
        pages, flagged = [], []
        for page in packet:
            if max(page.rect) > 1300:
                raise ValueError('Oversize page, review manually')
            top = page.rect
            top.y1 = top.height * .19
            crop = page.get_pixmap(dpi=180,clip=top,colorspace=fitz.csGRAY)
            header = read(crop,'6')
            if not candidate(header) and not candidate(read(crop)):
                continue
            image = page.get_pixmap(dpi=165,colorspace=fitz.csGRAY)
            if sensitive(read(image,'6')):
                flagged.append(page.number+1)
                continue
            # Rebuild from rendered pixels only. No source PDF objects or hidden layers.
            copy = draft.new_page(width=page.rect.width,height=page.rect.height)
            copy.insert_image(copy.rect,pixmap=image)
            pages.append(page.number+1)
        result = dict(period=path.stem, source=source, pages=pages, flagged=flagged, total=len(packet))
        if pages:
            data = draft.tobytes(garbage=4,deflate=True,no_new_id=True)
            name = path.stem+' Income and expenses.pdf'
            dest = folder/name
            if dest.exists() and dest.read_bytes()!=data:
                raise ValueError('Use a fresh private output directory')
            dest.write_bytes(data)
            result.update(filename=name,digest=hashlib.sha256(data).hexdigest())
        return result

if __name__=='__main__':
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('packets',type=Path)
    parser.add_argument('drafts',type=Path)
    args=parser.parse_args()
    args.drafts.mkdir(parents=True,exist_ok=True)
    paths=sorted(p for p in args.packets.glob('*.pdf') if re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])',p.stem))
    if not paths:
        parser.error('Expected monthly packets named YYYY-MM.pdf')
    with ProcessPoolExecutor(max_workers=5) as pool:
        for row in pool.map(process,[(p,args.drafts) for p in paths]):
            print(json.dumps(row),flush=True)

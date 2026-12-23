"""Offline review of Markdown or static HTML. No network calls or script execution."""
import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

SIGNAL = re.compile(r'必然|一定|立即|全部|所有场景|只要|因此|从而|提升|降低|翻倍|提速|加速|P(?:50|90|95|99)\b|\d+(?:\.\d+)?\s*(?:%|倍|ms\b|μs|×)', re.I)
FIELDS = ('id', 'quote', 'evidence', 'status', 'note')
STATES = {'supported', 'partial', 'unverified', 'contradicted'}


def clean(s):
    return ' '.join(s.split())


class Article(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = Counter()
        self.links, self.images, self.blocks = [], [], []
        self.skip = None
        self.kind, self.line, self.buf = 'text', 1, []

    def flush(self):
        value = clean(''.join(self.buf))
        if value:
            self.blocks.append((self.line, self.kind, value))
        self.kind, self.buf = 'text', []

    def handle_starttag(self, tag, attrs):
        a = {k: v or '' for k, v in attrs}
        if self.skip:
            return
        if tag in ('script', 'style', 'head', 'template', 'noscript'):
            self.skip = tag
            return
        if a.get('id'):
            self.ids[a['id']] += 1
        line = self.getpos()[0]
        if tag == 'a' and 'href' in a:
            self.links.append((line, a['href']))
        if tag == 'img':
            self.images.append((line, a.get('src', ''), a.get('alt')))
        if tag in ('p', 'li', 'aside', 'div', 'tr', 'figcaption', 'summary', 'section',
                   'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'nav', 'header', 'footer'):
            self.flush()
            self.kind = tag
        if tag in ('br', 'td', 'th'):
            self.buf.append(' ')
        if not self.buf:
            self.line = line

    def handle_endtag(self, tag):
        if self.skip:
            if self.skip == tag:
                self.skip = None
        elif tag == self.kind or tag in ('section', 'main', 'body', 'div'):
            self.flush()

    def handle_data(self, data):
        if not self.skip:
            if not self.buf:
                self.line = self.getpos()[0]
            self.buf.append(data)

    def markdown(self, lines):
        fence = ''
        for i, line in enumerate(lines, 1):
            code = re.match(r'^\s*(~{3,}|[\x60]{3,})', line)
            if fence:
                if code and code[1].startswith(fence):
                    fence = ''
                continue
            if code:
                fence = code[1]
                continue
            line = re.sub(r'\x60([^\x60]+)\x60', lambda m: m[1].replace('](', '] ('), line)
            title = re.match(r'^ {0,3}(#{1,6})\s+(.+)', line)
            if title:
                line = title[2]
            for m in re.finditer(r'(!?)\[([^\]]*)\]\((<[^>]+>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+"[^"]*")?\)', line):
                link = m[3].strip('<>')
                if m[1]:
                    self.images.append((i, link, m[2]))
                else:
                    self.links.append((i, link))
                line = line.replace(m[0], m[2])
            if clean(line):
                self.blocks.append((i, 'h'+str(len(title[1])) if title else 'text', clean(line)))


def check(path, ledger=None):
    raw = path.read_bytes()
    source = raw.decode('utf-8-sig')
    digest = hashlib.sha256(raw).hexdigest()
    article = Article()
    html = path.suffix.lower() in ('.html', '.htm')
    if html:
        article.feed(source)
        article.close()
        article.flush()
    elif path.suffix.lower() in ('.md', '.markdown'):
        article.markdown(source.splitlines())
    else:
        raise ValueError('Expected .md or static .html')
    errors, review, candidates = [], [], []
    body, headings, section = [], [], ''
    for line, kind, value in article.blocks:
        if re.fullmatch('h[1-6]', kind):
            headings.append({'line': line, 'level': kind, 'title': value})
            section = value
            if kind == 'h1':
                continue
        elif kind in ('nav', 'footer', 'pre', 'summary'):
            continue
        else:
            body.append(value)
        if SIGNAL.search(value):
            candidates.append({'line': line, 'section': section, 'text': value})
    if not body or (html and not any(k in ('p','li','tr','figcaption','aside','div') for _,k,_ in article.blocks) and '<script' in source.lower()):
        errors.append('No readable body. Export static article HTML or Markdown.')
    if not headings:
        review.append('No heading detected. Check document type or title.')
    for key, n in article.ids.items():
        if n > 1:
            errors.append(f'Duplicate HTML id: {key}')
    refs = set()
    for i, link in article.links:
        if not link.strip():
            errors.append(f'L{i} empty link')
        elif html and link.startswith('#') and len(link) > 1 and unquote(link[1:]) not in article.ids:
            errors.append(f'L{i} missing anchor {link}')
        elif link.startswith(('https://', 'http://')):
            refs.add(link)
        elif not link.startswith(('/', '#', '?')) and not urlsplit(link).scheme:
            if not (path.parent / unquote(urlsplit(link).path)).exists():
                errors.append(f'L{i} missing relative target {link}')
    for i, src, alt in article.images:
        if not src:
            errors.append(f'L{i} missing image src')
        elif not src.startswith(('/', '#')) and not urlsplit(src).scheme:
            if not (path.parent / unquote(urlsplit(src).path)).is_file():
                errors.append(f'L{i} missing relative image {src}')
        if not alt:
            review.append(f'L{i} check alt or confirm decoration')
    claims, seen = [], set()
    tracked = []
    if ledger is not None:
        data = json.loads(ledger.read_text(encoding='utf-8-sig'))
        if not isinstance(data, dict) or not isinstance(data.get('claims'), list) or not data['claims']:
            raise ValueError('Expected nonempty claims array')
        if data.get('sha256') != digest:
            errors.append('Draft changed. Recheck claim locations and evidence before updating sha256.')
        for row in data['claims']:
            if not isinstance(row, dict) or any(not isinstance(row.get(k), str) or not row[k].strip() for k in FIELDS):
                raise ValueError('Each row requires nonempty ' + ', '.join(FIELDS))
            key, quote, evidence, status, note = (row[k].strip() for k in FIELDS)
            if key in seen or status not in STATES:
                raise ValueError(f'{key}: duplicate id or invalid status')
            seen.add(key)
            loc = [i for i, _, t in article.blocks if clean(quote) in t]
            if len(loc) != 1:
                errors.append(f'{key}: quote matched {len(loc)} blocks, use a unique excerpt')
            elif status == 'supported':
                tracked.append(clean(quote))
            if evidence == '-' and status != 'unverified':
                errors.append(f'{key}: missing evidence')
            if status == 'contradicted':
                errors.append(f'{key}: contrary evidence recorded')
            elif status != 'supported':
                review.append(f'{key}: {status}')
            if evidence != '-' and evidence not in refs:
                review.append(f'{key}: source outside article links, check traceability')
            claims.append({'id': key, 'lines': loc, 'status': status})
    else:
        review.append('No claim ledger supplied. Evidence not checked.')
    for item in candidates:
        item['linked'] = any(q in item['text'] for q in tracked)
    pending = sum(not c['linked'] for c in candidates)
    if pending:
        review.append(f'{pending} signal blocks without a supported excerpt. Triage manually.')
    return dict(file=path.name, sha256=digest, headings=headings, body_blocks=len(body),
                images=len(article.images), references=sorted(refs), candidates=candidates,
                claims=claims, errors=errors, review=review,
                scope='Static scan only. Signals are prompts, not coverage. No factual or URL verification.')


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('article', type=Path)
    cli.add_argument('--ledger', type=Path)
    cli.add_argument('--strict', action='store_true', help='Return 1 also for unresolved review notes')
    args = cli.parse_args()
    try:
        report = check(args.article, args.ledger)
    except (ValueError, OSError) as exc:
        print(json.dumps({'input_error': str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return int(bool(report['errors'] or (args.strict and report['review'])))


if __name__ == '__main__':
    sys.exit(main())

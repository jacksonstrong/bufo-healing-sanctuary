"""Static form/schema/config checks; run from the repo root with Python 3."""
import re
from pathlib import Path
from html.parser import HTMLParser
root=Path(__file__).resolve().parent.parent
js=(root/'microdose-tracker.js').read_text()
sq=(root/'microdose-tracker-schema.sql').read_text()
html=(root/'guest-portal.html').read_text()
keys=re.findall(r"\['([a-z_]+)',(?:'[^']*'|\"[^\"]*\"),(?:'text'|'textarea'|'select'|'rating'|'number'|'date'|'time'),\{",js)
assert len(keys)==31,keys
assert len(set(keys))==len(keys)
for key in keys:
    assert re.search(r'^ '+key+r'\s+\w',sq,re.M),key
    for verb in ('insert','update'):
        permission=re.search(r'grant '+verb+r' \((.*?)\)\s+on public.microdose_entries',sq,re.S)
        assert key in re.findall(r'[a-z_]+',permission.group(1)),(verb,key)
class Audit(HTMLParser):
    def __init__(self): super().__init__(); self.ids=[]
    def handle_starttag(self,tag,attrs):
        vals=dict(attrs)
        if 'id' in vals: self.ids.append(vals['id'])
a=Audit(); a.feed(html)
assert len(a.ids)==len(set(a.ids)), 'Duplicate static IDs'
static_refs=set(re.findall(r"\$\('(microdose-[^']+)'\)",js)) - {'microdose-dose-fields'}
assert static_refs<=set(a.ids),static_refs-set(a.ids)
assert 'https://calendly.com/bufohealingsanctuary/integration-coaching-' in html
assert 'https://form.jotform.com/261506549804057' not in html
assert 'localStorage' not in js and 'sessionStorage' not in js
print('PASS: 31 journal fields align with database schema and field-level grants; static IDs and booking URL verified.')

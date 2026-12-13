import argparse,datetime as dt,json,os,re
from pathlib import Path
from index_format import decode
from catalog_format import catalog_decode,catalog_encode,device_model
from official import collect,extract,ALLOWED_4_MODELS
from release_archive import excluded_downloads
from update_official_history import OUTPUT as CHANGELOG,with_manifest_notes,validate
ROOT=Path(__file__).resolve().parents[1]
CATALOG=Path('data/catalog.json')
PC_LISTS={
 ('3','free'):'version_list.txt',('3','enterprise'):'version_enterprise_list.txt',
 ('4','free'):'version_4_list.txt',('4','enterprise'):'version_4_enterprise_list.txt',
}
def day():
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date().isoformat()
def notes_only(base):
    path=base/'data/release-notes-only.json'
    if not path.is_file():
        return []
    records=json.loads(path.read_bytes())['records']
    return [(r['list'],r['version']) for r in records]

def channel_of(name):
    """文件名里的通道段：beta/alpha 为测试版，正式版返回空串。"""
    m=re.search(r'_(beta|alpha)_',name,re.I)
    return m[1].lower() if m else ''
CHANNEL_RANK={'':0,'beta':1,'alpha':2}

def version_lines(archive,official,documented=()):
    names={e['filename'] for e in archive}|{name for name,_ in official}
    lists={Path(p):set() for p in PC_LISTS.values()}
    for name in names:
        v=re.search(r'_(\d+\.\d+\.\d+)_',name)
        b=re.search(r'_Buil(?:d)?(\d{12})\.',name,re.I)
        if not v or not b:continue
        version=v[1]
        model=device_model(name)
        path=Path('devices')/(model+'.txt') if model else Path(PC_LISTS[(version[0],'enterprise' if '_enterprise_' in name.lower() else 'free')])
        lists.setdefault(path,set()).add((tuple(map(int,version.split('.'))),b[1],channel_of(name)))
    for filename,build in documented:
        match=re.fullmatch(r'([34]\.\d+\.\d+)(?:_(beta|alpha))?_Build(\d{12})',build)
        if filename not in PC_LISTS.values() or not match:
            raise ValueError('Malformed release-note-only record')
        lists[Path(filename)].add((tuple(map(int,match[1].split('.'))),match[3],match[2] or ''))
    # 版本倒序 → Build 倒序 → 同一 Build 正式版优先（-rank 让 '' 排在 beta/alpha 前）
    return {p:''.join('.'.join(map(str,v))+('_'+c if c else '')+'_Build'+b+'\n'
                      for v,b,c in sorted(rows,key=lambda r:(r[0],r[1],-CHANNEL_RANK[r[2]]),reverse=True)).encode()
            for p,rows in lists.items()}

def write(path,data):
    if path.is_file() and path.read_bytes()==data:return
    path.parent.mkdir(parents=True,exist_ok=True)
    temp=path.with_suffix(path.suffix+'.tmp')
    temp.write_bytes(data)
    temp.replace(path)

def seed(base,legacy_dir):
    _,archive=decode((base/'history.txt').read_bytes())
    rows=extract((legacy_dir/'ikuai-device-3x.txt').read_text(encoding='utf-8-sig'),'3')
    for model in ('X86','X86ENT',*ALLOWED_4_MODELS):
        path=legacy_dir/('mirror-manifest-'+model+'.data' if model.startswith('X86') else f'device4-manifest-{model}.ini')
        if path.exists():
            rows.update(extract(path.read_text(encoding='utf-8-sig'),'4',model))
    excluded=excluded_downloads(base)
    archive=[e for e in archive if e['filename'].casefold() not in excluded]
    rows={row for row in rows if row[0].casefold() not in excluded}
    write(base/CATALOG,catalog_encode(day(),archive,rows))
    for p,content in version_lines(archive,rows,notes_only(base)).items():write(base/p,content)

def update(base,fetch=collect):
    old_date,archive,official=catalog_decode((base/CATALOG).read_bytes())
    known3={model for name,model in official if '_3.' in name and device_model(name)}
    known4={model for name,model in official if '_4.' in name and device_model(name)}
    rows,changes,failed,health=fetch(os.environ.get('IKUAI_INDEX_GATEWAY',''),known3,known4)
    if not rows:
        raise RuntimeError('All official queries failed; existing index preserved.')
    # Refuse to report success for a family that the catalog already tracks but
    # no source returned this run: that is how 4.x went silent for two weeks.
    for major in ('3','4'):
        tracked=any('_'+major+'.' in name for name,_ in official)
        if tracked and not health.get(major):
            raise RuntimeError(f'{major}.x sources all failed this run; failing the job instead of '
                               'committing nothing. Check IKUAI_INDEX_GATEWAY and devapi manifests.')
    excluded=excluded_downloads(base)
    union={row for row in official|rows if row[0].casefold() not in excluded}
    history=base/CHANGELOG
    text=with_manifest_notes(history.read_text(encoding='utf-8') if history.exists() else '',changes)
    if changes or history.exists():validate(text)
    print('New official files:',len(union)-len(official))
    print('Source health:',health,'failed:',failed)
    write(base/CATALOG,catalog_encode(day() if union!=official else old_date,archive,union))
    for p,content in version_lines(archive,union,notes_only(base)).items():write(base/p,content)
    if changes or history.exists():write(history,text.encode('utf-8'))

def check(base):
    _,archive,official=catalog_decode((base/CATALOG).read_bytes())
    names={e['filename'].casefold() for e in archive}|{name.casefold() for name,_ in official}
    if names & excluded_downloads(base):raise ValueError('Excluded files still appear in the download catalog')
    expected=version_lines(archive,official,notes_only(base))
    for p,data in expected.items():
        if (base/p).read_bytes()!=data:raise ValueError('Inconsistent list: '+str(p))
    print(f'{len(expected)} version files; {len(archive)} archive files; {len(official)} official files')
    if (base/CHANGELOG).is_file():
        print(f'{validate((base/CHANGELOG).read_text(encoding="utf-8"))} unique builds with release notes')

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--seed',type=Path)
    parser.add_argument('--check',action='store_true')
    opt=parser.parse_args()
    if opt.seed:seed(ROOT,opt.seed)
    elif not opt.check:update(ROOT)
    check(ROOT)

if __name__=='__main__': main()

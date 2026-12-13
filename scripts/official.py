import hashlib,hmac,json,re,secrets,time,urllib.error,urllib.parse,urllib.request
from concurrent.futures import ThreadPoolExecutor
from catalog_format import ALLOWED_4_MODELS, device_model, official_valid
LEGACY='https://download.ikuai8.com/submit3x/Version_all'
API='https://devapi.ikuai8.com/firmware/version-all'
OSS='cloud-dev-fireware.oss-cn-beijing.aliyuncs.com'
WEB='https://www.ikuai8.com/component/download'
# devapi 按 X-Version 的主版本号选择清单通道：3.x 头只回 3.x 清单，4.x 头才回 4.x 清单。
CHANNEL={'3':('3.7.26','300070026'),'4':('4.0.318','400000318')}
TRANSIENT=(urllib.error.URLError,TimeoutError,OSError)

class NoManifest(ValueError):
    """该机型没有对应通道的清单：接口 code!=0，属于预期情况，不必刷 warning。"""

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):
        raise ValueError('unexpected redirect')

def fetch(uri,headers=None):
    r=urllib.request.Request(uri,headers={'User-Agent':'iKuaiFirmwareIndex/2.2',**(headers or {})})
    with urllib.request.build_opener(NoRedirect()).open(r,timeout=12) as f:
        data=f.read(1024**2+1)
    if len(data)>1024**2: raise ValueError('manifest too large')
    return data

def sections(text):
    model=None
    fields={}
    for line in text.splitlines():
        line=line.strip()
        if m:=re.fullmatch(r'\[([^\]]+)\]',line):
            if model: yield model,fields
            model=m[1]
            fields={}
        elif model and '=' in line and not line.startswith(('#',';')):
            k,v=line.split('=',1); fields[k.strip()]=v.strip()
    if model: yield model,fields

def extract_manifest(text,major,only=None,*,include_device_sections=False):
    rows=set()
    notes={}
    for section,fields in sections(text):
        section_model=re.sub(r'_(BETA|ALPHA|PREVIEW|PRE)$','',section,flags=re.I)
        channel=section[len(section_model)+1:].upper()
        ver=fields.get('system_ver','')
        if not re.fullmatch(major+r'\.\d+\.\d+',ver): continue
        body=re.sub(r'\\+r\\+n|\\+n|\\+r','\n',fields.get('update_content','')).strip()
        for k in ('firmware','firmware_x64'):
            name=fields.get(k,'')
            device=device_model(name)
            model=device or section_model
            if device and fields.get('firmwarename',name.split('_sysupgrade_')[0])!=name.split('_sysupgrade_')[0]:
                continue
            if only and model!=only and not (include_device_sections and device): continue
            if ('_'+ver+'_') in name and name.lower().endswith('.bin') and official_valid(name,model):
                rows.add((name,model))
                if model=='X86':
                    rows.add((name[:-4]+'.iso',model))
                build=re.search(r'_Buil(?:d)?(\d{12})\.bin$',name,re.I)
                if build and body and body not in ('无','暂无','—','-'):
                    notes[model,ver,build[1],channel]=body
    return rows,notes

def extract(text,major,only=None):
    return extract_manifest(text,major,only)[0]

def devapi_text(model,gw,channel='4',fetcher=fetch):
    """channel 为 '3' 或 '4'：决定 X-Version 头，也就决定了官方回哪条通道的清单。"""
    if not re.fullmatch(r'[!-~]{10,128}',gw):
        raise ValueError('invalid or missing gateway')
    ver,num=CHANNEL[channel]
    n=''.join(str(b%10) for b in secrets.token_bytes(10))
    h={'X-Device-Platform':model,'X-Nonce':n,'X-Gw-Id':gw}
    msg='&'.join(f'{k}={h[k]}' for k in sorted(h))
    h.update({'X-Sign':hmac.new(gw[-10:].encode('ascii'),msg.encode('ascii'),hashlib.sha256).hexdigest(),
              'X-Version':ver,'X-Version-Num':num})
    result=json.loads(fetcher(API,h))
    if not isinstance(result,dict):
        raise ValueError('official query returned no manifest')
    if result.get('code')!=0 or not isinstance(result.get('data'),dict):
        raise NoManifest(str(result.get('message') or 'no manifest for this platform'))
    meta=result['data']
    link=urllib.parse.urlsplit(meta.get('fileUrl',''))
    if link.scheme!='https' or link.netloc.lower() not in (OSS,OSS+':443') or link.fragment:
        raise ValueError('unexpected manifest host')
    data=fetcher(meta['fileUrl'])
    if hashlib.md5(data).hexdigest()!=str(meta.get('md5','')).lower():
        raise ValueError('manifest digest mismatch')
    return data.decode('utf-8-sig')

def devapi(model,gw,channel='4',fetcher=fetch):
    """清单里 3.x 和 4.x 的段落可能同时存在，两个主版本都抽一遍。"""
    text=devapi_text(model,gw,channel,fetcher)
    rows=set()
    notes={}
    for major in ('3','4'):
        found,logs=extract_manifest(text,major,model,include_device_sections=True)
        rows.update(found)
        notes.update(logs)
    return rows,notes

def official4_text(model,gw,fetcher=fetch):
    return devapi_text(model,gw,'4',fetcher)

def official4(model,gw,fetcher=fetch,*,include_device_sections=False):
    return extract_manifest(official4_text(model,gw,fetcher),'4',model,
                            include_device_sections=include_device_sections)

def device_manifest(model,gw,fetcher=fetch):
    """机型清单：4.x 通道优先，该机型没有 4.x 清单时退回 3.x 通道。"""
    try:
        return devapi(model,gw,'4',fetcher)
    except urllib.error.HTTPError as exc:
        if exc.code not in (403,404,410): raise
        return devapi(model,gw,'3',fetcher)

def web_download(major,fetcher=fetch):
    """兜底：官网下载页里 patch.ikuai8.com 的 x86 直链（接口再坏也能拿到 3.x/4.x 稳定版）。"""
    html=fetcher(WEB).decode('utf-8','replace')
    rows=set()
    for name,ver in re.findall(
            r'https://patch\.ikuai8\.com/[^"\'\s<>]+?/(iKuai8_x(?:32|64)_([34]\.\d+\.\d+_Build\d{12})\.(?:bin|iso))',
            html):
        if ver.startswith(major+'.') and official_valid(name,'X86'):
            rows.add((name,'X86'))
    if not rows:
        raise ValueError('download page exposed no x86 '+major+'.x build')
    return rows

def collect(gw,known3=(),known4=(),web=web_download,attempts=3):
    done=set(); notes={}; failed=[]; skipped=0
    with ThreadPoolExecutor(max_workers=8) as pool:
        def get(jobs,*,allow_empty=False):
            """jobs: key -> 无参函数。偶发网络错误按 1s/2s 退避重试，确定性错误不重试。"""
            nonlocal skipped
            rows=set(); pending=dict(jobs)
            for attempt in range(attempts):
                if not pending: break
                futures={key:pool.submit(job) for key,job in pending.items()}
                retry={}
                for key,future in futures.items():
                    try:
                        found,logs=future.result()
                        if not found:
                            if allow_empty:continue
                            raise ValueError('no supported entries')
                        rows.update(found)
                        notes.update(logs)
                        print(key, 'official files:',len(found),'release notes:',len(logs))
                    except NoManifest:
                        skipped+=1
                    except urllib.error.HTTPError as exc:
                        # HTTPError 是 URLError 的子类，必须先判：4xx 是确定性的，重试没有意义。
                        if exc.code == 429 or exc.code >= 500:
                            if attempt+1<attempts:retry[key]=pending[key]
                            else:
                                failed.append(key)
                                print(f'::warning::Official manifest {key}: HTTP {exc.code} after {attempts} attempts; history was preserved.')
                        elif exc.code in (401,403,404,410):
                            skipped+=1
                        else:
                            failed.append(key)
                            print(f'::warning::Official manifest {key}: HTTP {exc.code}; history was preserved.')
                    except TRANSIENT as exc:
                        if attempt+1<attempts:retry[key]=pending[key]
                        else:
                            failed.append(key)
                            print(f'::warning::Official manifest {key}: {type(exc).__name__} after {attempts} attempts; history was preserved.')
                    except Exception as exc:
                        failed.append(key)
                        print(f'::warning::Official manifest {key}: {type(exc).__name__}; history was preserved.')
                pending=retry
                if pending:time.sleep(1.5*(attempt+1))
            return rows
        rows3=get({'3.x legacy':lambda:extract_manifest(fetch(LEGACY).decode('utf-8-sig'),'3')})
        rows4=get({f'{p}@4':lambda p=p:devapi(p,gw,'4') for p in ('X86','X86ENT')})
        # 3.x 通道仍要问：它是 3.x 免费版全量清单，也是 3.x 段落的权威来源。
        rows4.update(get({'X86@3':lambda:devapi('X86',gw,'3')}))
        done.update(rows3|rows4)
        advertised={model for name,model in rows4 if device_model(name)}
        devices3={model for name,model in rows3 if device_model(name)}
        # An existing 3.x device may later publish its first 4.x build only
        # through the dedicated model manifest, without appearing in x86 feeds.
        models=sorted(set(ALLOWED_4_MODELS)|set(known3)|set(known4)|advertised|devices3)
        done.update(get({p:lambda p=p:device_manifest(p,gw) for p in models},allow_empty=True))
    if skipped:print(f'{skipped} model(s) publish no manifest for the requested channel; skipped.')
    health={'3':any('_3.' in n for n,_ in done),'4':any('_4.' in n for n,_ in done)}
    if not health['4']:
        try:
            rows=web('4')
            done.update(rows)
            health['4']=True
            print(f'::warning::All 4.x manifests failed; download page fallback supplied {len(rows)} x86 files.')
        except Exception as exc:
            print(f'::warning::Download page fallback failed: {type(exc).__name__}.')
    return done,notes,failed,health

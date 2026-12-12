#!/usr/bin/env python3
"""爱快官方固件源健康检查 —— 判断自动更新到底断在哪一环。

用法: python3 tools/check_upstream.py [owner/repo]

关键结论（2026-12 实测）：
  devapi.ikuai8.com/firmware/version-all 用 X-Version 头的主版本号决定返回哪条通道。
  X-Version: 3.7.26  -> 只回 3.x 清单（x86 是 3.7.23-version_all.txt），4.x 段落已不存在
  X-Version: 4.0.318 -> 回 4.x 清单（x86 是 b0701269_x86.txt），含 4.0.318 / 4.0.319 beta
  老代码只会发 3.x 头，所以 4.x 一条都抓不到。
"""
import hashlib
import hmac
import json
import re
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

LEGACY = 'https://download.ikuai8.com/submit3x/Version_all'
API = 'https://devapi.ikuai8.com/firmware/version-all'
WEB = 'https://www.ikuai8.com/component/download'
UA = 'iKuaiFirmwareIndex/2.2'
CHANNEL = {'3': ('3.7.26', '300070026'), '4': ('4.0.318', '400000318')}


def get(url, headers=None, timeout=15):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Encoding': 'identity', **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read()


def api_manifest(platform, channel, gw='a' * 32):
    ver, num = CHANNEL[channel]
    nonce = ''.join(str(b % 10) for b in secrets.token_bytes(10))
    h = {'X-Device-Platform': platform, 'X-Nonce': nonce, 'X-Gw-Id': gw}
    msg = '&'.join(f'{k}={h[k]}' for k in sorted(h))
    h.update({'X-Sign': hmac.new(gw[-10:].encode(), msg.encode(), hashlib.sha256).hexdigest(),
              'X-Version': ver, 'X-Version-Num': num})
    try:
        status, body = get(API, h)
        meta = (json.loads(body).get('data') or {})
    except urllib.error.HTTPError as exc:
        return f'API HTTP {exc.code}'
    except Exception as exc:
        return f'API {type(exc).__name__}'
    link = meta.get('fileUrl', '')
    name = urllib.parse.urlsplit(link).path.rsplit('/', 1)[-1]
    try:
        _, data = get(link)
    except urllib.error.HTTPError as exc:
        return f'API 200 -> {name} -> HTTP {exc.code}'
    text = data.decode('utf-8', 'replace')
    found = sorted({f'{v}_Build{b}' for v, b in re.findall(r'(' + channel + r'\.\d+\.\d+(?:_(?:beta|alpha))?)_Build(\d{12})', text)},
                   key=lambda s: s[-12:], reverse=True)
    return f'API 200 -> {name} 200，{channel}.x 最新 {found[0] if found else "（无）"}'


def newest(text, major):
    found = sorted(set(re.findall(r'(' + major + r'\.\d+\.\d+_Build\d{12})', text)), reverse=True)
    return found[0] if found else '-'


def main():
    repo = sys.argv[1] if len(sys.argv) > 1 else 'zsz520/ikuai-firmware-index'
    print('== 1. 旧 3.x 全量清单 (download.ikuai8.com)')
    try:
        print('   OK, 最新 3.x:', newest(get(LEGACY)[1].decode('utf-8', 'replace'), '3'))
    except Exception as exc:
        print('   FAIL', type(exc).__name__, exc)

    print('== 2. devapi 接口，两个通道各问一次（这就是断点）')
    for platform in ('X86', 'X86ENT', 'Q3000', 'C50'):
        print(f'   {platform:6s} X-Version 3.x :', api_manifest(platform, '3'))
        print(f'   {platform:6s} X-Version 4.x :', api_manifest(platform, '4'))

    print('== 3. 官网下载页 (www.ikuai8.com/component/download)')
    try:
        html = get(WEB)[1].decode('utf-8', 'replace')
        print('   最新 3.x:', newest(html, '3'), ' 最新 4.x:', newest(html, '4'))
    except Exception as exc:
        print('   FAIL', type(exc).__name__, exc)

    print('== 4. 仓库数据')
    try:
        raw = json.loads(get(f'https://api.github.com/repos/{repo}/contents/data/catalog.json')[1])
        blob = json.loads(get(raw['download_url'])[1])
        print('   catalog.date =', blob['date'], ' official 条目', len(blob['official']))
        c = json.loads(get(f'https://api.github.com/repos/{repo}/commits?per_page=1')[1])[0]['commit']
        print('   最近提交:', c['author']['date'], '|', c['message'].splitlines()[0])
        print('   现在 UTC :', datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'))
    except Exception as exc:
        print('   FAIL', type(exc).__name__, exc)


if __name__ == '__main__':
    main()

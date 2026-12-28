const repo = 'https://github.com/zhuqq96789/ikuai-firmware-index';
const currentCatalog = 'https://raw.githubusercontent.com/zhuqq96789/ikuai-firmware-index/main/data/catalog.json';
const archiveIndex = 'https://raw.githubusercontent.com/zhuqq96789/ikuai-firmware-index/main/data/release-archive.json';
const officialPage = 'https://www.ikuai8.com/component/download';
const patch = 'https://patch.ikuai8.com/';
const projects = ['LucienShui/ikuai-firmware', 'LOVECHEN/ikuai-release', 'shiniuniu/ikuai-firmware-public',
  'iKuaiPatch/firmware_archive', 'bikefly/ikuaifw'];
const safePart = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/;
// 通道标记（beta/alpha）在 x86 名称里可能出现在 Enterprise_ 两侧，在机型名称里紧跟版本。
const pc = /^iKuai8_(x32|x64)_([34]\.\d+\.\d+)_((?:(?:beta|alpha)_)?(?:Enterprise_)?(?:(?:beta|alpha)_)?)Buil(?:d)?(\d{11,12})\.(bin|iso)$/i;
const device = /^(IK-[A-Za-z0-9-]+)_sysupgrade_([34]\.\d+\.\d+)(?:_(beta|alpha))?_Build(\d{12})\.bin$/i;
const editionNames = {free:'x86 免费版', enterprise:'x86 企业版', device:'官方设备'};
const channelNames = {stable:'正式版', beta:'Beta 公测', alpha:'Alpha 内测'};
const channelRank = {stable:0, beta:1, alpha:2};
const count = new Intl.NumberFormat('zh-CN');
const modelOrder = new Intl.Collator('zh-CN', {numeric:true});

function channelOf(text) {
  if (/alpha/i.test(text)) return 'alpha';
  if (/beta/i.test(text)) return 'beta';
  return 'stable';
}

function mirrorUrl(reference, name) {
  if (!Array.isArray(reference) || !Number.isInteger(reference[0]) || !projects[reference[0]] || reference[0] === 0) return null;
  const [project, target, override, hash] = reference;
  if (typeof target !== 'string') return null;
  const sha256 = typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash) ? hash : '';
  const path = override || name;
  if (typeof path !== 'string') return null;
  if (target.startsWith('git:')) {
    const revision = target.slice(4);
    if (project < 3 || !/^[a-f0-9]{40}$/.test(revision) || !path.split('/').every(p => safePart.test(p))) return null;
    return {url:'https://raw.githubusercontent.com/' + projects[project] + '/' + revision + '/' + path, project:projects[project], sha256};
  }
  if (!safePart.test(target) || !safePart.test(path)) return null;
  return {url:'https://github.com/' + projects[project] + '/releases/download/' + target + '/' + path, project:projects[project], sha256};
}

function identity(filename) {
  if (typeof filename !== 'string') return null;
  const p = pc.exec(filename);
  if (p) {
    const channel = channelOf(p[3]);
    return {filename, version:p[2], build:p[4], arch:p[1].toLowerCase(), format:p[5].toLowerCase(),
      edition:/enterprise_/i.test(p[3]) ? 'enterprise' : 'free', channel, beta:channel !== 'stable', model:''};
  }
  const d = device.exec(filename);
  if (d) {
    const channel = channelOf(d[3] || '');
    return {filename, version:d[2], build:d[4], folder:d[1], model:d[1].split('-').slice(2).join('-'),
      edition:'device', arch:'', format:'bin', channel, beta:channel !== 'stable'};
  }
  return null;
}

export function compareVersions(a,b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  return y[0]-x[0] || y[1]-x[1] || y[2]-x[2];
}

export function decodeCatalog(payload) {
  if (payload?.schema !== 2 || !Array.isArray(payload.archive) || !Array.isArray(payload.official)) throw new Error('目录格式不兼容');
  const collected = new Map();
  function add(name) {
    const row = identity(name);
    if (!row) return null;
    const key = name.toLowerCase();
    if (!collected.has(key)) collected.set(key,{...row, official:false, mirrors:new Map()});
    return collected.get(key);
  }
  for (const [name, refs] of payload.archive.concat(payload.archive_extra || [])) {
    const entry = add(name);
    if (!entry || !Array.isArray(refs)) continue;
    for (const ref of refs) {
      const result = mirrorUrl(ref, name);
      if (result && (!entry.mirrors.has(result.url) || result.sha256)) entry.mirrors.set(result.url, result);
    }
  }
  for (const [name, model] of payload.official) {
    const entry = add(name);
    if (entry && model === (entry.model || (entry.edition === 'enterprise' ? 'X86ENT' : 'X86'))) entry.official = true;
  }
  const entries = Array.from(collected.values(), e => ({...e, mirrors:Array.from(e.mirrors.values()).sort((a,b)=>Number(Boolean(b.sha256))-Number(Boolean(a.sha256)))}));
  if (!entries.length) throw new Error('目录为空');
  // 版本优先；同一版本内正式版排在 Beta/Alpha 之前，再按 Build 时间倒序。
  entries.sort((a,b) => compareVersions(a.version,b.version) || channelRank[a.channel]-channelRank[b.channel] ||
    b.build.localeCompare(a.build) || Number(b.official)-Number(a.official) ||
    modelOrder.compare(a.model,b.model) ||
    Number(b.arch === 'x64')-Number(a.arch === 'x64') || (a.format === b.format ? a.filename.localeCompare(b.filename) : a.format === 'bin' ? -1 : 1));
  return {entries, date:/^\d{4}-\d{2}-\d{2}$/.test(payload.date) ? payload.date : '—'};
}

export function applyReleaseArchive(entries, data) {
  if (data?.schema !== 1 || !data.archived || !Array.isArray(data.pending)) return;
  const pending = new Set(data.pending);
  const official = new Set(data.public || []);
  for (const entry of entries) {
    const row = data.archived[entry.filename];
    const tag = 'firmware-v' + entry.version[0] + '-' + (entry.model ? 'devices' : 'x86');
    if (Array.isArray(row) && row[0] === tag && /^[a-f0-9]{64}$/.test(row[1]) && row[2] > 1048576) {
      entry.release = repo + '/releases/download/' + tag + '/' + entry.filename;
    }
    entry.noPublicLink = pending.has(entry.filename);
    entry.publicLinkVerified = official.has(entry.filename);
  }
}

export function linksFor(e) {
  const stable = e.channel === 'stable';
  let url = '';
  // 官方直链只确认过正式版；beta/alpha 走 patch 域名会 404，必须由归档或官网承接。
  if (e.edition === 'free' && stable) url = patch + '3.x/' + (e.format === 'iso' ? 'iso/' : 'patch/') + e.filename;
  else if (e.edition === 'enterprise' && stable && e.version.startsWith('3.') && e.format === 'bin') url = patch + 'ent/' + e.filename;
  else if (e.edition === 'device' && stable && e.version.startsWith('3.')) url = patch + 'firmware/' + e.folder + '/' + e.filename;
  if (url && !e.noPublicLink && (!e.release || e.publicLinkVerified)) {
    return {url, copy:url, label:'下载固件', icon:'down', source:e.official || e.publicLinkVerified ? '爱快官方' : '爱快历史地址',
      mirror:e.release ? {url:e.release, label:'备用归档'} : e.mirrors[0]};
  }
  if (e.release) return {url:e.release, copy:e.release, label:'归档下载', icon:'down', source:'本项目 GitHub Releases 备份'};
  if (e.mirrors.length) return {url:e.mirrors[0].url, copy:e.mirrors[0].url, label:'镜像下载', icon:'down', source:'公开镜像 · ' + e.mirrors[0].project};
  return {url:officialPage, copy:e.filename, label:'前往爱快官网', icon:'arrow', gate:true,
    source: stable ? '该文件没有公开直链，请从爱快官网获取。' : '测试版只在官方升级通道分发，请到爱快官网或设备后台获取。'};
}

export function filterEntries(entries,state) {
  const tokens = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter(e => e.edition === state.edition && (!state.channel || e.channel === state.channel) &&
    (!state.major || e.version[0] === state.major) &&
    (!state.model || e.model === state.model) && (!state.arch || e.arch === state.arch) &&
    (!state.format || e.format === state.format) && (!state.version || e.version === state.version) &&
    tokens.every(q => (e.filename+' '+e.build+' '+e.model).toLowerCase().includes(q)));
}

function init() {
  const $ = id => document.getElementById(id);
  const controlIds = ['edition','model','major','arch','format','version','query'];
  const controls = Object.fromEntries(controlIds.map(id => [id,$(id)]));
  const channelGroup = $('channel');
  const themeButton = $('theme');
  const themes = ['auto','light','dark'];
  const themeIcons = {auto:'auto', light:'sun', dark:'moon'};
  let entries = [], selected = '', page = 1, local = false, loading = false;
  const pageSize = 12;
  const icon = (name) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    const use = document.createElementNS(svg.namespaceURI,'use');
    use.setAttribute('href','#icon-'+name);
    svg.setAttribute('aria-hidden','true');
    svg.append(use);
    return svg;
  };
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function applyTheme(name) {
    if (name === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', name);
    try { localStorage.setItem('ikuai-theme', name); } catch {}
    themeButton.replaceChildren(icon(themeIcons[name]));
    themeButton.title = '配色：' + (name === 'auto' ? '跟随系统' : name === 'light' ? '浅色' : '深色');
  }
  let theme = 'auto';
  try { theme = localStorage.getItem('ikuai-theme') || 'auto'; } catch {}
  applyTheme(themes.includes(theme) ? theme : 'auto');
  themeButton.addEventListener('click', () => {
    theme = themes[(themes.indexOf(theme) + 1) % themes.length];
    applyTheme(theme);
  });

  const channelValue = () => channelGroup.querySelector('input:checked')?.value || '';
  function setChannel(value) {
    const input = channelGroup.querySelector('input[value="'+value+'"]');
    if (input) input.checked = true;
  }
  const state = () => ({...Object.fromEntries(controlIds.map(id => [id,controls[id].value])), channel:channelValue()});

  function saveUrl() {
    const url = new URL(location.href);
    for (const id of controlIds) {
      const current = controls[id].value;
      if (current && !(id === 'edition' && current === 'free')) url.searchParams.set(id,current);
      else url.searchParams.delete(id);
    }
    const channel = channelValue();
    if (channel) url.searchParams.set('channel',channel);
    else url.searchParams.delete('channel');
    history.replaceState(null,'',url);
  }
  function optionList(node, first, values, wanted='') {
    node.replaceChildren(new Option(first,''));
    for (const value of values) node.add(new Option(value,value));
    node.value = values.includes(wanted) ? wanted : '';
  }
  function paintChannelCounts() {
    const edition = controls.edition.value;
    const base = entries.filter(e => e.edition === edition);
    const tally = {all:base.length, stable:0, beta:0, alpha:0};
    for (const e of base) tally[e.channel] = (tally[e.channel] || 0) + 1;
    for (const node of channelGroup.querySelectorAll('b[data-count]')) {
      const n = tally[node.dataset.count] || 0;
      node.textContent = n ? count.format(n) : '0';
      node.parentElement.parentElement.hidden = node.dataset.count !== 'all' && !n;
    }
    if (channelValue() && !tally[channelValue()]) setChannel('');
  }
  function syncControls(wantedVersion=controls.version.value) {
    const isDevice = controls.edition.value === 'device';
    controls.model.disabled = !isDevice;
    $('model-field').hidden = !isDevice;
    controls.arch.disabled = isDevice;
    $('arch-field').hidden = isDevice;
    if (isDevice) controls.arch.value = '';
    else controls.model.value = '';
    // Devices have no ISO packages; a selected ISO filter should not follow the user into this tab.
    controls.format.options[2].disabled = isDevice;
    if (isDevice && controls.format.value === 'iso') controls.format.value = '';
    paintChannelCounts();
    const choices = [...new Set(filterEntries(entries,{...state(),version:'',query:''}).map(e=>e.version))];
    optionList(controls.version,'全部版本',choices,wantedVersion);
  }

  async function copy(value, button) {
    const label = button.lastChild;
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(value);
      else {
        const field = el('textarea');
        field.value = value;
        field.style.position = 'fixed';
        field.style.opacity = '0';
        document.body.append(field);
        field.select();
        const ok = document.execCommand('copy');
        field.remove();
        if (!ok) throw new Error('clipboard');
      }
      label.textContent = '已复制';
    } catch {
      label.textContent = '无法复制';
    }
    setTimeout(() => { label.textContent = label.dataset.label; },1800);
  }

  function channelTag(channel) {
    return el('span','tag channel-'+channel, channel === 'alpha' ? 'Alpha 内测' : 'Beta 公测');
  }
  function buildLabel(build) {
    return 'Build' + build;
  }
  function buildDate(build) {
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(build);
    return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : '';
  }

  function showSelected(row) {
    const holder = $('selected');
    holder.replaceChildren();
    holder.hidden = !row;
    if (!row) return;
    const link = linksFor(row);
    const about = el('div');
    const heading = el('h3','');
    heading.append(el('span','',row.version+' · '+(row.model || editionNames[row.edition])));
    if (row.channel !== 'stable') heading.append(channelTag(row.channel));
    const when = buildDate(row.build);
    about.append(el('div','selected-kicker','已选固件'),heading,el('p','filename',row.filename),
      el('p','detail-note',buildLabel(row.build)+(when ? ' · '+when : '')+' · '+link.source));
    const buttons = el('div','actions');
    const download = el('a','button primary');
    download.href = link.url;
    download.target = '_blank';
    download.rel = 'noopener noreferrer';
    download.append(icon(link.icon),document.createTextNode(link.label));
    const copyLabel = el('span','',link.gate ? '复制文件名' : '复制链接');
    copyLabel.dataset.label = copyLabel.textContent;
    const clip = el('button','button secondary');
    clip.type = 'button';
    clip.append(icon('copy'),copyLabel);
    clip.addEventListener('click',()=>copy(link.copy,clip));
    buttons.append(download,clip);
    holder.append(about,buttons);
    if (link.mirror) {
      const extra = el('a','backup',(link.mirror.label || '备用镜像')+' ↗');
      extra.href = link.mirror.url;
      extra.target = '_blank';
      extra.rel = 'noopener noreferrer';
      holder.append(extra);
    }
  }

  function draw() {
    const filtered = filterEntries(entries,state());
    const pages = Math.max(1,Math.ceil(filtered.length/pageSize));
    page = Math.min(Math.max(1,page),pages);
    const start = (page-1)*pageSize;
    const visible = filtered.slice(start,start+pageSize);
    const choice = visible.find(e=>e.filename===selected) || visible[0];
    selected = choice?.filename || '';
    const head = $('summary');
    const channel = channelValue();
    head.textContent = '共 '+count.format(filtered.length)+' 个文件'+(channel ? ' · '+channelNames[channel] : '')+(local ? ' · 网页快照' : '');
    showSelected(choice);
    const holder = $('items');
    holder.replaceChildren();
    holder.setAttribute('aria-busy','false');
    $('pagination').hidden = pages <= 1;
    $('page-number').textContent = page+' / '+pages;
    $('prev').disabled = page <= 1;
    $('next').disabled = page >= pages;
    if (!visible.length) {
      const empty = el('div','empty');
      empty.append(el('strong','','没有匹配的固件'),el('span','','试试放宽版本通道或搜索关键词。'));
      const reset = el('button','button secondary','清空筛选');
      reset.type = 'button';
      reset.addEventListener('click',()=>$('reset').click());
      empty.append(reset);
      holder.append(empty);
      return;
    }
    function toggle(row) {
      selected=row.filename;
      showSelected(row);
      for (const btn of holder.querySelectorAll('button.row')) btn.setAttribute('aria-pressed',String(btn.dataset.file===selected));
    }
    for (const row of visible) {
      const button = el('button','row');
      button.type = 'button';
      button.dataset.file = row.filename;
      if (row.channel !== 'stable') button.dataset.channel = row.channel;
      button.title = row.filename;
      button.setAttribute('aria-pressed',String(row.filename===selected));
      button.addEventListener('click', () => toggle(row));
      const details = el('span');
      const title = el('span','row-title');
      title.append(el('span','',row.version),el('span','build',buildLabel(row.build)));
      if (row.channel !== 'stable') title.append(channelTag(row.channel));
      details.append(title,el('span','filename',row.filename));
      const tags = el('span','tags');
      tags.append(el('span','tag',row.format.toUpperCase()),el('span','tag',row.arch || row.model));
      button.append(details,tags);
      holder.append(button);
    }
  }

  function skeleton() {
    const holder = $('items');
    holder.replaceChildren();
    holder.setAttribute('aria-busy','true');
    for (let i = 0; i < 5; i++) {
      const row = el('div','skeleton');
      row.append(el('i'),el('i'));
      holder.append(row);
    }
  }

  function change(resetSelection=true) {
    if (!entries.length) return;
    syncControls();
    if (resetSelection) page=1;
    saveUrl();
    draw();
  }
  for (const key of controlIds) controls[key].addEventListener(key==='query' ? 'input' : 'change',()=>change());
  channelGroup.addEventListener('change',()=>change());
  $('prev').addEventListener('click',()=>{page--;draw();});
  $('next').addEventListener('click',()=>{page++;draw();});
  $('reset').addEventListener('click',()=>{
    for (const key of controlIds) controls[key].value = key==='edition' ? 'free' : '';
    setChannel('');
    change();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) {
      event.preventDefault();
      controls.query.focus();
    } else if (event.key === 'Escape' && document.activeElement === controls.query && controls.query.value) {
      controls.query.value = '';
      change();
    }
  });

  function paintLatest() {
    const holder = $('latest');
    holder.replaceChildren();
    for (const channel of ['stable','beta','alpha']) {
      const pool = entries.filter(e => e.channel === channel);
      if (!pool.length) continue;
      const top = pool[0];
      const button = el('button', channel);
      button.type = 'button';
      button.append(el('small','', channel === 'stable' ? '最新正式版' : channel === 'beta' ? '最新 Beta' : '最新 Alpha'),
        el('b','', top.version));
      button.title = '筛选 ' + channelNames[channel] + ' 的最新固件';
      button.addEventListener('click', () => {
        for (const key of controlIds) controls[key].value = key==='edition' ? 'free' : '';
        setChannel(channel);
        change();
        $('catalog').scrollIntoView({behavior:'smooth',block:'start'});
      });
      holder.append(button);
    }
    holder.hidden = !holder.childElementCount;
  }

  async function fetchData(url) {
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),8000);
    try {
      const response = await fetch(url,{cache:'no-store',signal:controller.signal});
      if (!response.ok) throw new Error('索引暂不可用');
      return await response.json();
    } finally {clearTimeout(timer);}
  }

  async function load() {
    if (loading) return;
    loading = true;
    $('summary').textContent = '正在读取索引…';
    skeleton();
    try {
      const releases = fetchData(archiveIndex).catch(() => fetchData('./data/release-archive.json')).catch(() => null);
      let data;
      try { data=decodeCatalog(await fetchData(currentCatalog));local=false; }
      catch { data=decodeCatalog(await fetchData('./data/catalog.json'));local=true; }
      entries=data.entries;
      const models=[...new Set(entries.map(e=>e.model).filter(Boolean))].sort(modelOrder.compare);
      optionList(controls.model,'全部型号',models);
      const q=new URLSearchParams(location.search);
      for (const key of controlIds) {
        const v=q.get(key);
        if (!v || key==='version') continue;
        if (key==='query' || [...controls[key].options].some(o=>o.value===v)) controls[key].value=v;
      }
      const channel=q.get('channel');
      if (channel && channelGroup.querySelector('input[value="'+channel+'"]')) setChannel(channel);
      $('total').textContent=count.format(entries.length);
      $('models').textContent=count.format(models.length);
      $('date').textContent=data.date;
      paintLatest();
      syncControls(q.get('version'));
      draw();
      const releaseData = await releases;
      if (releaseData) { applyReleaseArchive(entries, releaseData); draw(); }
    } catch {
      $('summary').textContent='索引暂不可用';
      $('items').setAttribute('aria-busy','false');
      const panel=el('div','empty');
      panel.append(el('strong','','暂时无法读取固件索引'),el('span','','可能是网络或 CDN 缓存问题。'));
      const retry=el('button','button secondary','重新加载');
      retry.type='button';
      retry.addEventListener('click',load);
      panel.append(retry);
      $('items').replaceChildren(panel);
    } finally { loading=false; }
  }
  load();
}

if (typeof document !== 'undefined') init();

// 黄色仓库 · hsck123.com · 小果模块
//
// 这个站和 hsck.cc → 111.xxxxhsck.cc 那套苹果 CMS 接口不是一回事：它是一套自己改的前端，
// 全部走 HTML，没有 api.php：
//   列表：/?type=<分类码>&p=<页码>         「最新更新」= /?p=<页码>（等于默认分类）
//   搜索：/?search2=<页面里带出来的 token>&search=<关键词>&p=<页码>
//   详情：/view/?id=<8~9 位字母数字>
//   播放：详情页里 <img id="video_img" alt="封面" src="…/index.m3u8"> —— src 就是正片，alt 是封面
//
// 域名策略（三层，找到能用的就记住，6 小时内不重复探测）：
//   1) 记住的域名 → hsck123.com / www.hsck123.com → 页面里出现过的镜像（详情页脚注会写 hsck3.cctv38.com 这种）
//   2) hsckN.cctv38.com 号段逐个试（实测 1~40 都在，换域名基本就是换号段）
//   3) hsck.cc / hsck.tv 短域名 301 的落脚点，当兜底线索
//
// 封面策略：
//   - 封面本身是域名（国产新片 / 國產舊篇走 aliyun.cctv05.com）→ 直接用
//   - 封面是裸 IP（欧美 / 日本 / 骑兵 / 动漫这几类挂在 23.225.11.173:8443）→ 详情页拿「播放地址同目录的
//     vod.jpg」，那个一定是 CDN 域名，验证 200 再用；2021 那批老片 CDN 上没有 vod.jpg，只能退回原图

var UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Mobile/15E148 Safari/604.1';

var CHANNEL = '黄色仓库';

/* 短域名：只会 301，用来当兜底线索，不能直接当接口用 */
var PUBLISHERS = [
  'https://hsck.cc/',
  'https://hsck.tv/'
];

/* 主站 + 常用镜像，按优先级 */
var KNOWN = [
  'hsck4.u0u0.cc',
  'hsck1.u0u0.cc',
  'hsck123.com',
  'www.hsck123.com',
  'hsck1.cctv38.com',
  'hsck2.cctv38.com',
  'hsck3.cctv38.com'
];

/* 镜像号段：hsckN.<base>，换域名基本就是换号段或者换 base
   u0u0.cc 这组现在只有 1~5，cctv38.com 那组铺到 40 */
var MIRROR_BASES = [
  { base: 'u0u0.cc', max: 8 },
  { base: 'cctv38.com', max: 40 }
];

var TOKEN_FALLBACK = 'ndafeoafa';   // 搜索 token 一般从页面里现取，取不到才用这个
var TTL_MS = 6 * 60 * 60 * 1000;    // 记住的域名多久复查一次
var PROBE_LIMIT = 26;               // 一次探测最多试几个域名
var CACHE_MAX = 120;                // 本地记住多少条（列表点过、详情开过的条目）

/* 封面 CDN：欧美 / 日本 / 骑兵 / 动漫这几类的封面挂在裸 IP 上，
   但同一批（同一个日期目录）的封面一定在同一个人 CDN 主机上，试中一个就能整页套用。
   2023 年以前的老片 CDN 上没有 vod.jpg，试也白试，直接跳过。 */
var CDN_POOL = ['t36.cdn2020.com', 't27.cdn2020.com', 't33.cdn2020.com', 't32.cdn2020.com'];
var CDN_PROBE_LIMIT = 4;

/* 分类：站点导航里的 10 个，外加「最新更新」（默认列表，和国产新片同源，但入口更好找） */
var CATEGORIES = [
  { id: 'new', name: '最新更新' },
  { id: 'ycgc', name: '国产新片' },
  { id: 'gcjp', name: '國產舊篇' },
  { id: 'wz', name: '无码中文字幕' },
  { id: 'yz', name: '有码中文字幕' },
  { id: 'rw', name: '日本无码' },
  { id: 'ry', name: '日本有码' },
  { id: 'qp', name: '骑兵破解' },
  { id: 'gc', name: '国产视频' },
  { id: 'om', name: '欧美高清' },
  { id: 'dm', name: '动漫剧情' }
];

/* ---------------- 本地状态 ---------------- */

function loadState() {
  var st = {};
  try {
    var raw = host.loadState('session');
    if (raw) {
      if (typeof raw === 'string') st = JSON.parse(raw) || {};
      else if (typeof raw === 'object') st = raw;
    }
  } catch (e) {
    st = {};
  }
  if (!st || typeof st !== 'object') st = {};

  var hints = [];
  if (st.hosts && st.hosts.length) {
    for (var i = 0; i < st.hosts.length; i++) {
      if (typeof st.hosts[i] === 'string' && st.hosts[i]) hints.push(st.hosts[i]);
    }
  }

  return {
    host: String(st.host || ''),
    at: Number(st.at || 0),
    token: String(st.token || ''),
    hosts: hints,
    cdn: st.cdn && typeof st.cdn === 'object' ? st.cdn : {},
    cdnHost: String(st.cdnHost || ''),
    items: st.items && typeof st.items === 'object' ? st.items : {}
  };
}

function saveState(st) {
  try {
    host.saveState('session', JSON.stringify({
      host: String(st.host || ''),
      at: Number(st.at || 0),
      token: String(st.token || ''),
      hosts: st.hosts || [],
      cdn: st.cdn || {},
      cdnHost: String(st.cdnHost || ''),
      items: st.items || {}
    }));
  } catch (e) {}
}

/* ---------------- 网络 ---------------- */

function headersFor(referer) {
  var h = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9'
  };
  if (referer) h['Referer'] = referer;
  return h;
}

/* 一次请求；不抛异常，状态码和正文都返回 */
function req(url, referer, timeoutMs) {
  var res = null;
  try {
    res = host.fetch({
      url: url,
      method: 'GET',
      headers: headersFor(referer),
      timeoutMs: timeoutMs || 15000,
      anyStatus: true,
      followRedirects: true,
      limit: 4 * 1024 * 1024
    });
  } catch (e) {
    return { status: 0, body: '', url: '', error: String(e && e.message || e) };
  }
  var finalUrl = '';
  if (res) {
    finalUrl = String(res.url || res.finalUrl || res.finalURL || res.effectiveUrl || res.effectiveURL || '');
  }
  return {
    status: Number((res && res.status) || 0),
    body: String((res && res.body) || ''),
    url: finalUrl
  };
}

function siteUrl(hostName, path) {
  return 'https://' + hostName + path;
}

/* 这个站前面套了一层代理，正常页面也可能回 418 / 403，只要正文是站里的页面就认 */
function okStatus(code) {
  return code >= 200 && code < 500;
}

/* 是不是这个站的页面（站里所有页面都有 vodlist / view 链接 / 播放器 img） */
function looksLikePage(body) {
  var s = String(body || '');
  if (!s) return false;
  return s.indexOf('stui-vodlist') >= 0 || s.indexOf('/view/?id=') >= 0 || s.indexOf('id="video_img"') >= 0;
}

/* ---------------- 域名自动追踪 ---------------- */

function hostFromUrl(u) {
  var m = /^https?:\/\/([^\/?#]+)/i.exec(String(u || '').trim());
  if (!m) return '';
  return m[1].toLowerCase().replace(/:\d+$/, '');
}

/* hsck3.cctv38.com → hsck4.cctv38.com */
function bumpMirror(hostName) {
  var m = /^hsck(\d+)\.([a-z0-9-]+\.(?:com|net|cc|tv))$/i.exec(String(hostName || ''));
  if (!m) return '';
  return 'hsck' + (parseInt(m[1], 10) + 1) + '.' + m[2].toLowerCase();
}

/* 页面里出现的镜像提示（详情页脚注常写「中国移动网络可以尝试 hsck3.cctv38.com」） */
function hostsIn(body) {
  var s = String(body || '');
  var out = [];
  var seen = {};
  var re = /hsck\d+\.[a-z0-9-]+\.(?:com|net|cc|tv)/gi;
  var m;
  while ((m = re.exec(s))) {
    var h = m[0].toLowerCase();
    if (!seen[h]) {
      seen[h] = 1;
      out.push(h);
    }
  }
  return out;
}

function tokenOf(body) {
  var s = String(body || '');
  var m = /var\s+nmefafej\s*=\s*"([^"]+)"/.exec(s);
  if (m && m[1]) return m[1];
  m = /search2=([A-Za-z0-9]{6,})/.exec(s);
  return m ? m[1] : '';
}

/* 抓到一页就把里面的域名 / 搜索 token 记下来 */
function learn(body, hostName) {
  var st = loadState();
  var changed = false;

  if (hostName && hostName !== st.host) {
    st.host = hostName;
    st.at = Date.now();
    changed = true;
  }

  var tk = tokenOf(body);
  if (tk && tk !== st.token) {
    st.token = tk;
    changed = true;
  }

  var hs = hostsIn(body);
  for (var i = 0; i < hs.length; i++) {
    if (hs[i] === hostName) continue;
    if (st.hosts.indexOf(hs[i]) < 0) {
      st.hosts.push(hs[i]);
      changed = true;
    }
  }
  if (st.hosts.length > 12) st.hosts = st.hosts.slice(-12);

  if (changed) saveState(st);
}

function rememberHost(hostName) {
  var st = loadState();
  if (hostName && (st.host !== hostName || !st.at)) {
    st.host = hostName;
    st.at = Date.now();
    saveState(st);
  }
}

/* 能打开首页列表就算这个域名活着 */
function probe(hostName) {
  if (!hostName) return false;
  var r = req(siteUrl(hostName, '/?p=1'), siteUrl(hostName, '/'), 8000);
  return okStatus(r.status) && looksLikePage(r.body);
}

/* 找当前能用的域名；找不到返回空串 */
function discover() {
  var st = loadState();
  var cands = [];
  var seen = {};
  var i, j;

  function push(h) {
    h = String(h || '').toLowerCase();
    if (!h || seen[h]) return;
    seen[h] = 1;
    cands.push(h);
  }

  push(st.host);
  push(bumpMirror(st.host));
  for (i = 0; i < KNOWN.length; i++) push(KNOWN[i]);
  for (i = 0; i < st.hosts.length; i++) push(st.hosts[i]);
  for (i = 0; i < MIRROR_BASES.length; i++) {
    for (j = 1; j <= MIRROR_BASES[i].max; j++) push('hsck' + j + '.' + MIRROR_BASES[i].base);
  }

  var tries = 0;
  for (i = 0; i < cands.length && tries < PROBE_LIMIT; i++) {
    tries++;
    if (probe(cands[i])) {
      rememberHost(cands[i]);
      return cands[i];
    }
  }

  /* 全都不通再看短域名 301 落到哪（落到另一套前端也没关系，试一下不亏） */
  for (i = 0; i < PUBLISHERS.length; i++) {
    var r = req(PUBLISHERS[i], PUBLISHERS[i], 8000);
    var h = hostFromUrl(r.url);
    if (h && !seen[h] && probe(h)) {
      rememberHost(h);
      return h;
    }
  }
  return '';
}

/* ---------------- 页面抓取（带域名兜底） ---------------- */

function fetchPage(path, referer, opt) {
  opt = opt || {};
  var st = loadState();
  var order = [];
  var seen = {};
  var i;

  function push(h) {
    h = String(h || '').toLowerCase();
    if (!h || seen[h]) return;
    seen[h] = 1;
    order.push(h);
  }

  push(st.host);
  push(bumpMirror(st.host));
  for (i = 0; i < KNOWN.length; i++) push(KNOWN[i]);
  for (i = 0; i < st.hosts.length; i++) push(st.hosts[i]);

  var lastErr = null;

  for (i = 0; i < order.length; i++) {
    var r = req(siteUrl(order[i], path), referer || siteUrl(order[i], '/'), opt.timeoutMs || 15000);

    /* 记住的那个域名明确说「没有这条」，就是条目本身没了，不用再翻别的域名 */
    if (r.status === 404 && opt.failFast404 && i === 0) {
      throw new Error('条目不存在或已下架');
    }
    if (okStatus(r.status) && looksLikePage(r.body)) {
      learn(r.body, order[i]);
      return r.body;
    }
    lastErr = new Error('页面打不开（' + (r.status || (r.error ? 'net' : '空响应')) + '）');
  }

  var fresh = discover();
  if (fresh && !seen[fresh]) {
    var r2 = req(siteUrl(fresh, path), referer || siteUrl(fresh, '/'), opt.timeoutMs || 15000);
    if (okStatus(r2.status) && looksLikePage(r2.body)) {
      learn(r2.body, fresh);
      return r2.body;
    }
    lastErr = new Error('页面打不开（' + (r2.status || 'net') + '）');
  }

  throw lastErr || new Error('站点暂时连不上，过一会儿再试');
}

/* ---------------- 工具 ---------------- */

function unesc(s) {
  var t = String(s == null ? '' : s)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, function (m, hex) {
      var code = parseInt(hex, 16);
      return code > 0 && code <= 65535 ? String.fromCharCode(code) : ' ';
    })
    .replace(/&#(\d+);/g, function (m, dec) {
      var code = Number(dec);
      return code > 0 && code <= 65535 ? String.fromCharCode(code) : ' ';
    });
  return t.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function attr(tag, name) {
  var s = String(tag || '');
  var re = new RegExp(name + '\\s*=\\s*"([^"]*)"', 'i');
  var m = re.exec(s);
  if (m) return m[1];
  re = new RegExp(name + "\\s*=\\s*'([^']*)'", 'i');
  m = re.exec(s);
  return m ? m[1] : '';
}

function fixUrl(u) {
  var s = String(u == null ? '' : u).trim();
  if (!s) return '';
  s = s.replace(/&amp;/g, '&').replace(/&quot;/g, '"');
  if (s.indexOf('//') === 0) s = 'https' + s;
  if (!/^https?:\/\//i.test(s)) return '';
  return s;
}

function isIpHost(u) {
  var h = hostFromUrl(u);
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(h);
}

/* 宿主给的 sourceId / dramaId 可能是纯 id，也可能是 custom:xxx:3frizqvn 这种串 */
function idOf(raw) {
  var s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  var m = /view\/\?id=([A-Za-z0-9]+)/i.exec(s);
  if (m) return m[1].toLowerCase();
  m = /([A-Za-z0-9]{5,24})\s*$/.exec(s);
  if (m && /[a-z]/i.test(m[1])) return m[1].toLowerCase();
  return '';
}

function pageUrlOf(id) {
  var st = loadState();
  var base = st.host ? 'https://' + st.host : 'https://hsck123.com';
  return base + '/view/?id=' + encodeURIComponent(id);
}

/* ---------------- 列表解析 ---------------- */

/* 列表卡片里的封面：详情页确认过的（CDN 域名）优先，其次才是卡片上的原图 */
function coverOf(pic, cached) {
  if (cached) return cached;
  return fixUrl(pic);
}

/* https://23.225.11.173:8443/video/m3u8/2026/11/07/xxx/vod.jpg → /video/m3u8/2026/11/07/ */
function coverPrefix(u) {
  var p = /^https?:\/\/[^\/]+(\/[^\s]*)$/i.exec(String(u || ''));
  if (!p) return '';
  var m = /^(\/video\/m3u8\/(\d{4})\/\d{2}\/\d{2}\/)/.exec(p[1]);
  return m ? m[0] : '';
}

function coverYear(pre) {
  var m = /\/(\d{4})\//.exec(String(pre || ''));
  return m ? Number(m[1]) : 0;
}

/* 这一批封面在哪台 CDN 主机上？试中一个就整批套用；老片已知没有，直接返回空不再试 */
function resolveCoverHost(sampleUrl, st) {
  var pre = coverPrefix(sampleUrl);
  if (!pre) return '';
  if (st.cdn && Object.prototype.hasOwnProperty.call(st.cdn, pre)) return st.cdn[pre];

  if (coverYear(pre) && coverYear(pre) < 2024) {
    st.cdn[pre] = '';
    saveState(st);
    return '';
  }

  var order = [];
  var seen = {};
  var i;
  function push(h) {
    h = String(h || '').toLowerCase();
    if (!h || seen[h]) return;
    seen[h] = 1;
    order.push(h);
  }

  push(st.cdnHost);
  for (i = 0; i < CDN_POOL.length; i++) push(CDN_POOL[i]);

  var path = /^https?:\/\/[^\/]+(\/[^\s]*)$/i.exec(String(sampleUrl || ''))[1];
  var found = '';
  for (i = 0; i < order.length && i < CDN_PROBE_LIMIT; i++) {
    var r = req('https://' + order[i] + path, '', 5000);
    if (r.status >= 200 && r.status < 300) {
      found = order[i];
      break;
    }
  }

  st.cdn[pre] = found;
  if (found) st.cdnHost = found;
  saveState(st);
  return found;
}

/* 把一页里裸 IP 的封面换成 CDN 域名（同一批一次探测，最多同时处理两批） */
function rewriteIpCovers(items) {
  var st = loadState();
  var prefixes = [];
  var i;

  for (i = 0; i < items.length; i++) {
    var c = items[i].cover;
    if (!c || !isIpHost(c)) continue;
    var pre = coverPrefix(c);
    if (!pre) continue;
    if (prefixes.indexOf(pre) < 0) prefixes.push(pre);
  }
  if (!prefixes.length) return items;

  var hosts = {};
  for (i = 0; i < prefixes.length && i < 2; i++) {
    var sample = '';
    for (var j = 0; j < items.length; j++) {
      var cc = items[j].cover;
      if (cc && isIpHost(cc) && coverPrefix(cc) === prefixes[i]) { sample = cc; break; }
    }
    if (sample) hosts[prefixes[i]] = resolveCoverHost(sample, st);
  }

  for (i = 0; i < items.length; i++) {
    var it = items[i];
    var cov = it.cover;
    if (!cov || !isIpHost(cov)) continue;
    var p = coverPrefix(cov);
    var h = hosts[p];
    if (!h) continue;
    var path = /^https?:\/\/[^\/]+(\/[^\s]*)$/i.exec(cov);
    if (!path) continue;
    it.cover = 'https://' + h + path[1];
    it.coverUrl = it.cover;
  }
  return items;
}

function parseList(body) {
  var s = String(body || '');
  var st = loadState();
  var cache = st.items || {};
  var out = [];
  var seen = {};
  var re = /<a\b[^>]*class="[^"]*stui-vodlist__thumb[^"]*"[^>]*>/gi;
  var m;

  while ((m = re.exec(s))) {
    var tag = m[0];
    var hm = /\/view\/\?id=([^"'&]+)/i.exec(attr(tag, 'href'));
    if (!hm) continue;
    var id = hm[1].toLowerCase();
    if (seen[id]) continue;
    seen[id] = 1;

    var title = unesc(attr(tag, 'title'));
    if (!title) continue;

    var pic = attr(tag, 'data-original') || attr(tag, 'data-src') || attr(tag, 'data-url');
    if (!pic) {
      var bm = /background-image\s*:\s*url\(\s*(?:&quot;|["'])?([^"'&)]+)/i.exec(attr(tag, 'style'));
      if (bm) pic = bm[1];
    }

    var cached = cache[id] && cache[id].cover ? String(cache[id].cover) : '';
    var cover = coverOf(pic, cached);

    out.push({
      id: host.dramaId(id),
      source: host.source,
      sourceId: id,
      title: title,
      name: title,
      cover: cover,
      coverUrl: cover,
      duration: '',
      remarks: '',
      channelName: CHANNEL,
      totalEpisode: 1,
      episodeCount: 1
    });
  }
  return rewriteIpCovers(out);
}

function hasMore(body, page, count) {
  var m = /totalPages\s*[:=]\s*(\d+)/.exec(String(body || ''));
  if (m) return page < Number(m[1]);
  return count >= 20;
}

/* 列表里见过的条目记下来，详情接口一时打不开时还能凑合打开 */
function cachePut(items, map) {
  try {
    if (!items || !items.length) return;
    var st = loadState();
    var cache = st.items || {};
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var old = cache[it.sourceId] || {};
      cache[it.sourceId] = {
        title: it.title,
        cover: it.cover || old.cover || '',
        media: old.media || '',
        date: old.date || ''
      };
    }
    var keys = [];
    for (var k in cache) if (Object.prototype.hasOwnProperty.call(cache, k)) keys.push(k);
    if (keys.length > CACHE_MAX) {
      for (var j = 0; j < keys.length - CACHE_MAX; j++) delete cache[keys[j]];
    }
    st.items = cache;
    saveState(st);
  } catch (e) {}
}

function cacheGet(id) {
  try {
    var st = loadState();
    return (st.items && st.items[String(id)]) || null;
  } catch (e) {
    return null;
  }
}

/* ---------------- 详情解析 ---------------- */

function detailTitle(body) {
  var m = /<title>([\s\S]*?)<\/title>/i.exec(String(body || ''));
  if (!m) return '';
  var t = unesc(m[1]);
  t = t.replace(/\s*[-–|]\s*黄色仓库[\s\S]*$/i, '');
  t = t.replace(/\s*[-–|]\s*hsck[^\s]*$/i, '');
  return t.trim();
}

function detailDate(body) {
  var m = /时间[：:]\s*([0-9]{4}-[0-9]{2}-[0-9]{2})/.exec(String(body || ''));
  if (m) return m[1];
  m = /([0-9]{2}-[0-9]{2})/.exec(String(body || ''));
  return m ? m[1] : '';
}

/* 封面：域名直接用；裸 IP 就换成「播放地址同目录的 vod.jpg」（CDN 域名），验一下 200 再用 */
function pickCover(alt, mediaUrl) {
  var a = fixUrl(alt);
  if (a && !isIpHost(a)) return a;

  var m = /^(https?:\/\/[^\/]+)(\/[\s\S]*\/)[^\/]*\.(?:m3u8|mp4)(?:\?[\s\S]*)?$/i.exec(String(mediaUrl || ''));
  if (m && !isIpHost(m[1])) {
    var cand = m[1] + m[2] + 'vod.jpg';
    var r = req(cand, '', 6000);
    if (r.status >= 200 && r.status < 300) {
      try {
        var st = loadState();
        var h = hostFromUrl(cand);
        if (h && st.cdnHost !== h) {
          st.cdnHost = h;
          var pre = coverPrefix(cand);
          if (pre) st.cdn[pre] = h;
          saveState(st);
        }
      } catch (e) {}
      return cand;
    }
  }
  return a;
}

function parseDetail(body, id) {
  var s = String(body || '');
  var title = detailTitle(s) || '黄色仓库视频';

  var tag = '';
  var tm = /<img\b[^>]*id="video_img"[^>]*>/i.exec(s);
  if (tm) tag = tm[0];

  var alt = tag ? attr(tag, 'alt') : '';
  var media = tag ? fixUrl(attr(tag, 'src')) : '';
  if (!media) {
    var mm = /(https?:\/\/[^"'<>\s]+?\.(?:m3u8|mp4))/i.exec(s);
    if (mm) media = fixUrl(mm[1]);
  }
  if (media && !/^(https?:\/\/)/i.test(media)) media = '';

  var cover = pickCover(alt, media);
  var date = detailDate(s);

  var intro = CHANNEL + ' · hsck123.com';
  if (date) intro += ' · 更新于 ' + date;

  return {
    title: title,
    cover: cover,
    media: media,
    date: date,
    intro: intro
  };
}

/* ---------------- 导出接口 ---------------- */

function categories() {
  return CATEGORIES;
}

function validCategory(id) {
  if (!id) return true;
  for (var i = 0; i < CATEGORIES.length; i++) {
    if (CATEGORIES[i].id === String(id)) return true;
  }
  return false;
}

function catalogPage(page, category) {
  var p = Math.max(1, Number(page) || 1);
  var cat = String(category == null ? '' : category).trim();
  if (!cat || cat === 'home' || cat === 'all' || cat === 'new') cat = 'new';

  var path = cat === 'new' ? ('/?p=' + p) : ('/?type=' + encodeURIComponent(cat) + '&p=' + p);
  var body = fetchPage(path);
  var items = parseList(body);

  /* 分类临时空的时候，第一页用默认列表兜一下，别给用户一个空白页 */
  if (!items.length && p === 1 && cat !== 'new') {
    body = fetchPage('/?p=1');
    items = parseList(body);
  }

  cachePut(items, body);
  return { items: items, hasMore: items.length > 0 && hasMore(body, p, items.length) };
}

function searchPath(token, kw, p) {
  return '/?search2=' + encodeURIComponent(token) + '&search=' + encodeURIComponent(kw) + '&p=' + p;
}

function search(page, query) {
  var p = Math.max(1, Number(page) || 1);
  var kw = String(query == null ? '' : query).replace(/[\/\\?#%&]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!kw) return { items: [], hasMore: false };

  var st = loadState();
  var token = st.token || TOKEN_FALLBACK;

  var body = fetchPage(searchPath(token, kw, p));
  var items = parseList(body);

  /* 搜索 token 会换：结果为空、且页面里的 token 已经不是刚才那个，就换新 token 再打一次 */
  if (!items.length) {
    var fresh = tokenOf(body);
    if (fresh && fresh !== token) {
      body = fetchPage(searchPath(fresh, kw, p));
      items = parseList(body);
    }
  }

  cachePut(items, body);
  return { items: items, hasMore: items.length > 0 && hasMore(body, p, items.length) };
}

function detail(sourceId) {
  var id = idOf(sourceId);
  if (!id) throw new Error('影片编号无效，返回列表重试');

  var body;
  try {
    body = fetchPage('/view/?id=' + encodeURIComponent(id), pageUrlOf(id), { failFast404: true });
  } catch (e) {
    var c = cacheGet(id);
    if (!c || !c.title) throw e;
    body = '';
  }

  var d = body ? parseDetail(body, id) : null;
  var cached = cacheGet(id) || null;

  if (!d) {
    d = {
      title: (cached && cached.title) || '黄色仓库视频',
      cover: (cached && cached.cover) || '',
      media: (cached && cached.media) || '',
      date: (cached && cached.date) || '',
      intro: CHANNEL + ' · hsck123.com'
    };
  }

  if (!d.media && cached && cached.media) d.media = cached.media;
  if (!d.cover && cached && cached.cover) d.cover = cached.cover;

  /* 详情确认过的封面 / 播放地址写回缓存，列表下次直接用 CDN 封面 */
  try {
    var st = loadState();
    var cache = st.items || {};
    cache[id] = { title: d.title, cover: d.cover || '', media: d.media || '', date: d.date || '' };
    st.items = cache;
    saveState(st);
  } catch (e) {}

  var play = d.media || '';
  var pageUrl = pageUrlOf(id);

  return {
    drama: {
      id: host.dramaId(id),
      source: host.source,
      sourceId: id,
      title: d.title,
      name: d.title,
      cover: d.cover,
      coverUrl: d.cover,
      intro: d.intro,
      desc: d.intro,
      remarks: d.date || '',
      channelName: CHANNEL,
      totalEpisode: 1,
      episodeCount: 1
    },
    chapters: [
      {
        id: host.chapterId(id, '1'),
        source: host.source,
        title: '正片',
        name: '正片',
        currentEpisode: 1,
        episode: 1,
        videoUrl: play || pageUrl,
        playUrl: play,
        referer: pageUrl,
        pageUrl: pageUrl
      }
    ]
  };
}

function sourceIdFromTask(task) {
  var id = '';
  var prefix = host.source + ':';
  if (task && task.dramaId && String(task.dramaId).indexOf(prefix) === 0) {
    id = String(task.dramaId).slice(prefix.length);
  }
  if (!id && task && task.sourceId) id = String(task.sourceId);
  if (!id && task && task.drama && task.drama.sourceId) id = String(task.drama.sourceId);
  if (!id && task && task.chapter) {
    var u = String(task.chapter.videoUrl || task.chapter.url || task.chapter.pageUrl || '');
    var m = /view\/\?id=([A-Za-z0-9]+)/i.exec(u);
    if (m) id = m[1];
  }
  if (!id && task && task.chapter && task.chapter.id) {
    var mc = /([A-Za-z0-9]{5,24})\s*$/.exec(String(task.chapter.id));
    if (mc) id = mc[1];
  }
  return idOf(id);
}

function resolveMedia(task) {
  var id = sourceIdFromTask(task);
  if (!id) throw new Error('播放信息无效，请返回详情页重试');

  var url = '';
  var referer = pageUrlOf(id);

  try {
    var body = fetchPage('/view/?id=' + encodeURIComponent(id), referer, { timeoutMs: 12000 });
    url = parseDetail(body, id).media;
  } catch (e) {
    url = '';
  }

  if (!url) {
    var c = cacheGet(id);
    if (c && c.media) url = c.media;
  }

  if (!url) {
    var back = String((task && task.chapter && (task.chapter.playUrl || task.chapter.videoUrl)) || '');
    if (/^https?:\/\//i.test(back) && /\.(m3u8|mp4)(\?|$)/i.test(back)) url = back;
  }

  if (!url) throw new Error('这个条目暂时没取到播放地址，过一会儿再点一次');

  return { url: url, referer: referer };
}

module.exports = {
  categories: categories,
  validCategory: validCategory,
  catalogPage: catalogPage,
  search: search,
  detail: detail,
  resolveMedia: resolveMedia
};

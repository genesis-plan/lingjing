// 灵境·课室 Service Worker —— 把网页变成可安装、可离线打开的 APP
// ⚠️ 纪律：
//   ① /api/ 一律**不缓存**（课堂会话、SSE 流、个人数据，缓存=串会话+存隐私）；
//   ② 只缓存同源静态资源，缓存优先 + 后台更新（stale-while-revalidate）；
//   ③ 换版本号即整批失效，不做增量补丁（旧壳留在手机上比不装更糟）。
const VERSION = 'lj-v1-20261019';
const SHELL = [
  '/',
  '/index.html',
  '/classroom.html',
  '/cards.html',
  '/privacy.html',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION)
      // 单个资源 404 不该让整次安装失败（addAll 是全有全无）
      .then((c) => Promise.allSettled(SHELL.map((u) => c.add(u))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;     // 第三方资源（模型端点等）不碰
  if (url.pathname.startsWith('/api/')) return;         // 会话与课堂数据：直连，绝不缓存
  if (req.headers.get('accept') === 'text/event-stream') return;

  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => hit || caches.match('/index.html'));
      return hit || net;                                // 有缓存先给，后台顺便更新
    }),
  );
});
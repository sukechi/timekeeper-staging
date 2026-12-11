// TimeKeeper Service Worker（試験版 / CDN同梱・完全オフライン対応）
// 方針（本番SWの恒常ルールを維持）:
// - キャッシュ削除は自アプリ接頭辞「tkstg-」の旧版だけに限定。他アプリのキャッシュには触れない。
// - fetch では全体検索（caches.match）を使わず、自キャッシュだけを見る。
// - HTML（ナビゲーション）はネットワーク優先、取れたら自キャッシュに保存。静的アセットはキャッシュ優先。
// - 核資産のプリキャッシュは all-or-nothing（1つでも取れなければ install を失敗させ、中途半端なキャッシュを作らない）。
// - OCR部品（Tesseract）は容量が大きいためベストエフォート（取れた分だけ入れる。初回利用時にもキャッシュされる）。
const CACHE_VERSION = "tkstg-bundle-v4";
const CACHE_PREFIX = "tkstg-";

// 核資産（同一オリジンの同梱ファイル）: 全件そろうことが install 成功の条件
const CORE_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png",
  "./vendor/tailwind.css",
  "./vendor/fonts.css",
  "./vendor/react.production.min.js",
  "./vendor/react-dom.production.min.js",
  "./vendor/Sortable.min.js",
  "./vendor/fonts/Rajdhani-400-latin.woff2",
  "./vendor/fonts/Rajdhani-400-latin-ext.woff2",
  "./vendor/fonts/Rajdhani-400-devanagari.woff2",
  "./vendor/fonts/Rajdhani-600-latin.woff2",
  "./vendor/fonts/Rajdhani-600-latin-ext.woff2",
  "./vendor/fonts/Rajdhani-600-devanagari.woff2",
  "./vendor/fonts/Rajdhani-700-latin.woff2",
  "./vendor/fonts/Rajdhani-700-latin-ext.woff2",
  "./vendor/fonts/Rajdhani-700-devanagari.woff2",
  "./vendor/fonts/ShareTechMono-400-latin.woff2",
];

// 周辺資産（OCR部品・同梱）: ベストエフォート。取れた分だけ入れる（失敗しても install は成功させる）
const OPTIONAL_URLS = [
  "./vendor/tesseract/tesseract.min.js",
  "./vendor/tesseract/worker.min.js",
  "./vendor/tesseract/tesseract-core-simd-lstm.wasm.js",
  "./vendor/tesseract/tesseract-core-simd-lstm.wasm",
  "./vendor/tesseract/tesseract-core-lstm.wasm.js",
  "./vendor/tesseract/tesseract-core-lstm.wasm",
  "./vendor/tesseract/lang-data/jpn.traineddata.gz",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // 核資産: ネットワークから取り直し（cache:"reload"）、全件成功が必須
    try {
      await Promise.all(CORE_URLS.map((url) => cache.add(new Request(url, { cache: "reload" }))));
      // 自己点検: 核資産が全部そろっているか確認する
      for (const url of CORE_URLS) {
        const hit = await cache.match(url, { ignoreSearch: true });
        if (!hit) throw new Error("precache incomplete: " + url);
      }
    } catch (e) {
      // 中途半端な新キャッシュを残さず、install を失敗させる（旧状態のまま動かす）
      await caches.delete(CACHE_VERSION);
      throw e;
    }
    // 周辺資産: 1件の失敗で全体を止めない
    await Promise.all(OPTIONAL_URLS.map(async (url) => {
      try { await cache.add(new Request(url, { cache: "reload" })); } catch (e) { /* 取れた分だけ */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // 自アプリ（接頭辞「tkstg-」）の旧版だけを削除する。他アプリのキャッシュには触れない。
    await Promise.all(
      keys
        .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_VERSION)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  // 画面遷移はネットワーク優先（更新を取り込みつつ、オフライン時は自キャッシュで開く）
  if (req.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      try {
        const fresh = await fetch(req);
        cache.put("./index.html", fresh.clone());
        return fresh;
      } catch (e) {
        const cached = await cache.match("./index.html", { ignoreSearch: true });
        if (cached) return cached;
        throw e;
      }
    })());
    return;
  }

  // それ以外の資産は自キャッシュ優先。なければ取得して自キャッシュに保存する
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    const fresh = await fetch(req);
    if (fresh && (fresh.status === 200 || fresh.type === "opaque")) {
      cache.put(req, fresh.clone());
    }
    return fresh;
  })());
});

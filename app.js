'use strict';
(() => {

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const UI_FONT = '"Noto Sans JP","Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic UI","Yu Gothic",Meiryo,sans-serif';

const scene = $('#scene'), sctx = scene.getContext('2d');
const base  = document.createElement('canvas');
const bctx  = base.getContext('2d', { willReadFrequently: true });

/* ==================================================================
   券面の定義
   x は文字の左端、y は1行目のベースライン。値は実画像を実測したもの。
   キャンバスは背景画像より大きくできる（複数枚のときに継ぎ足す）。
   ================================================================== */

const M = o => ({ type: 'mask', ...o });                        // 単色で塗りつぶす
const V = o => ({ type: 'move', ...o });                        // 背景の一部を切り出して貼る
const P = (key, label, o) => ({ type: 'photo', key, label, ...o });
const T = (key, label, o) => ({ type: 'text', key, label, ...o });

const dy = (o, d) => ({ ...o, y: o.y + d });                    // 縦にずらす
const dx = (o, d) => ({ ...o, x: o.x + d });                    // 横にずらす（切り出し元は動かさない）

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v || lo));
const viewChoices = max => c =>
  Array.from({ length: clamp(+c.count, 1, max) }, (_, i) => [String(i + 1), `${i + 1}枚目`]);

/** 縦スクロールする券面の共通設定。中身が表示域に収まらない分だけ動かせる */
const scrollOpt = maxOf => ({
  key: 'scroll', label: 'スクロール', kind: 'range', def: '0',
  max: maxOf, when: c => maxOf(c) > 0,
});

/** 2枚目以降を1枚目からどう作るか */
const sameOpt = (def, seq) => ({
  key: 'same', label: '2枚目以降', def, when: c => +c.count >= 2,
  hint: seq
    ? '「連番」は1枚目をコピーして、座席や整理番号の末尾の数字だけ1ずつ送ります。「個別」以外では2枚目以降の入力欄は消えます。'
    : '「1枚目と同じ」にすると、2枚目以降の入力欄は消えて1枚目の内容が使われます。',
  choices: seq
    ? [['seq', '連番'], ['copy', '同じ'], ['each', '個別']]
    : [['copy', '1枚目と同じ'], ['each', '個別に入力']],
});

/* 末尾の数字（半角・全角どちらも）に足す。「Ｑブロック１列 １番」→「…２番」 */
const FW = '０１２３４５６７８９';
const toHalf = s => s.replace(/[０-９]/g, c => FW.indexOf(c));
const toFull = s => s.replace(/[0-9]/g, c => FW[+c]);
function bump(text, add) {
  const s = String(text);
  let last = null, m;
  const re = /[0-9０-９]+/g;
  while ((m = re.exec(s))) last = m;
  if (!last || !add) return s;
  const raw = last[0];
  let out = String(+toHalf(raw) + add);
  if (out.length < raw.length && /^[0０]/.test(raw)) out = out.padStart(raw.length, '0');
  return s.slice(0, last.index) + (/[０-９]/.test(raw) ? toFull(out) : out) + s.slice(last.index + raw.length);
}

/* ---------- ぴあ（650x1200） ---------- */
const PIA_BG = '#28292b';                                       // 券面の外側の地色
const PIA_CARD = { x: 56, y: 86, w: 539, h: 1097 };             // 券面パネル全体
const PIA_GAP = 16;                                             // 券と券の間隔
const PIA_STEP = PIA_CARD.w + PIA_GAP;

// 公演の情報は全部の券で共通
const PIA_SHARED = [
  T('title', '公演名', { x: 83, y: 410, size: 24, weight: '700', line: 1.37, color: '#20242b',
                         multiline: true, def: '公演タイトルをここに入力\n2行目もここに入る' }),
  T('date',  '日付',     { x:  83, y: 482, size: 20, weight: '400', color: '#20242b', def: '2025/9/2（火）' }),
  T('open',  '開場時間', { x: 336, y: 482, size: 21, weight: '400', color: '#20242b', def: '17:45' }),
  T('start', '開演時間', { x: 497, y: 482, size: 21, weight: '400', color: '#20242b', def: '19:00' }),
  T('venue', '会場',     { x:  83, y: 519, size: 20, weight: '400', color: '#20242b', def: '会場名をここに入力（大阪府）' }),
  T('seat',  '席種',     { x:  83, y: 569, size: 23, weight: '400', color: '#20242b', def: '席種・券種をここに入力' }),
];

// 整理番号と所有者は券ごとに違う
const PIA_PER = (i, cfg) => {
  const up = cfg.seiri === 'off' ? 47 : 0;   // 整理券なしは区切り線から下を1行分詰める
  return [
    ...(up ? [] : [T(`c${i}.no`, '整理番号',
      { x: 206, y: 616, size: 28, weight: '700', color: '#20242b', def: 'A-1234', seq: true })]),
    T(`c${i}.owner`, '所有者',
      { x: 83, y: 728 - up, size: 27, weight: '500', color: '#20242b', def: 'なまえ' }),
  ];
};

/* ---------- イープラス（520x887） ---------- */
const E_BG = '#f9f9f8';
const E_STICK_H = 179;                       // 画面に固定される上部（ここまで）
const E_SEC_Y = 179, E_SEC_H = 40;           // 「開催前の公演チケット」バー（一緒にスクロールする）
// カードは3つの帯でできている。画像エリアを抜くと短いカードになる
const E_TOP_Y  = 219, E_TOP_H  = 13;         // 角丸の上端
const E_IMG_Y  = 232, E_IMG_H  = 257;        // 画像エリア（既定では 1枚目だけ）
const E_BODY_Y = 489, E_BODY_H = 194;        // 日付〜「チケットはこちら」
const E_FULL = E_TOP_H + E_IMG_H + E_BODY_H; // 464
const E_SLIM = E_TOP_H + E_BODY_H;           // 207
const E_BTN_Y  = 683, E_BTN_H  = 92;         // チケット更新／よくある質問（一緒にスクロールする）
const E_NAV_Y  = 775, E_NAV_H  = 112;        // 下部ナビ（画面に固定。カードはこの下に潜る）
const E_GAP = 12;

const E_VIEW_H = 887 - E_STICK_H;            // スクロールする部分が見えている高さ
const eCardH = i => (i === 1 ? E_FULL : E_SLIM);
const eplusMax = cfg => {
  const n = clamp(+cfg.count, 1, 4);
  let content = E_SEC_H + E_BTN_H;           // セクションバー＋末尾のボタン群
  for (let i = 1; i <= n; i++) content += eCardH(i) + E_GAP;
  return Math.max(0, content - E_VIEW_H);
};

/** カードを帯ごとに貼り直す。画像エリアは1枚目だけで、2枚目以降は詰めて短くする */
const eCard = (i, top) => {
  const out = [V({ sx: 0, sy: E_TOP_Y, w: 520, h: E_TOP_H, x: 0, y: top })];
  let y = top + E_TOP_H;
  if (i === 1) {
    out.push(
      V({ sx: 0, sy: E_IMG_Y, w: 520, h: E_IMG_H, x: 0, y }),
      // e+ ロゴ（画像が無いときの仮置き）を地のグレーで消す。上端8pxは角丸なので触らない
      M({ x: 10, y: y + 8, w: 503, h: E_IMG_H - 8, color: '#f3f3f3' }),
      P('photo', '写真', { x: 10, y, w: 503, h: E_IMG_H, bg: '#f3f3f3' }),
    );
    y += E_IMG_H;
  }
  out.push(V({ sx: 0, sy: E_BODY_Y, w: 520, h: E_BODY_H, x: 0, y }));
  const d = y - E_BODY_Y;
  out.push(
    M({ x: 20, y: 494 + d, w: 130, h: 24, color: E_BG }),
    M({ x: 20, y: 521 + d, w: 320, h: 45, color: E_BG }),
    M({ x: 20, y: 564 + d, w: 330, h: 30, color: E_BG }),
    M({ x: 20, y: 592 + d, w: 220, h: 26, color: E_BG }),
    T(`c${i}.year`,  '年',    { x:  25, y: 513 + d, size: 15,   weight: '400', color: '#171717', def: '2026年' }),
    T(`c${i}.day`,   '日付',  { x:  48, y: 557 + d, size: 41,   weight: '400', color: '#000000', def: '8/18' }),
    T(`c${i}.dow`,   '曜日',  { x: 136, y: 557 + d, size: 14,   weight: '400', color: '#000000', def: '(火)' }),
    T(`c${i}.time`,  '時刻',  { x: 173, y: 559 + d, size: 20.5, weight: '400', color: '#0a0a0a', def: '14:00 スタート' }),
    T(`c${i}.title`, '公演名', { x:  26, y: 587 + d, size: 20,   weight: '400', color: '#000000', def: '公演タイトルをここに入力' }),
    T(`c${i}.venue`, '会場',  { x:  25, y: 608 + d, size: 15,   weight: '400', color: '#7f7f7e', def: '会場名' }),
  );
  return out;
};

/* ---------- ローチケ（750x1173） ---------- */
const L_CARD = '#3272b9', L_BODY = '#e5e5e5';
const L_GAP = 15, L_TOP = 526;
const L_LIST_Y = 518;                        // ここから下がスクロールするリスト
const L_FOOT_Y = 1087, L_FOOT_H = 86;        // 影ごと。画面に固定でカードの上に乗る
/* カードは全部「未分配」（白地・ピンクの丸バッジ・空チェック・氏名なし）。
   元の2枚目のカードを帯ごと切り出して必要な数だけ貼り直す。
   実測: 上端の枠線 y805、白い本体 y808〜、下端 y1003、影 〜y1013。
   枠線と上下の影ごと切り出さないと、上端が角丸も枠線も無い直角になってしまう。 */
const L_CARD_TOP = 805, L_CARD_H = 199;               // 枠線から下端まで
const L_SRC_Y = 800, L_SRC_H = 214;                   // 上下の影を含めた帯
const L_SRC_DY = L_CARD_TOP - L_SRC_Y;                // 帯の中でのカード上端の位置 = 5
const L_MASK = { dy: 17, h: 168, color: '#ffffff' };  // カード内の元文字を隠す
const L_TEXT = '#262626';
const L_ROWS = [                                      // dy はカード上端(枠線)からの距離
  { key: 'seat',  label: '席種',   x: 127, dy:  53, size: 31.5, weight: '400', def: 'アリーナ　全席指定' },
  { key: 'gate',  label: 'ゲート', x: 131, dy:  91, size: 28.5, weight: '400', def: 'Ｐゲート' },
  { key: 'block', label: '座席',   x: 129, dy: 145, size: 39.5, weight: '500', def: 'Ｑブロック１列 １番', seq: true },
  { key: 'price', label: '金額',   x: 124, dy: 170, size: 23.5, weight: '400', def: '8,100円' },
];
const L_VIEW_H = L_FOOT_Y - L_LIST_Y;        // リストが見えている高さ
const lawsonMax = cfg => {
  const n = clamp(+cfg.count, 1, 4);
  return Math.max(0, (L_TOP - L_LIST_Y) + n * L_CARD_H + (n - 1) * L_GAP - L_VIEW_H);
};

const TEMPLATES = {
  pia: {
    label: 'ぴあ',
    src: ['image/ticket.png', 'image/ticket.jpg', 'image/ticket.jpeg', 'image/ticket.webp', 'image/ref2.png'],
    ref: { w: 650, h: 1200 },
    bg: PIA_BG,
    options: [
      { key: 'count', label: '枚数', def: '1',
        choices: [['1', '1枚'], ['2', '2枚'], ['3', '3枚'], ['4', '4枚']] },
      { key: 'view', label: '表示中', def: '1', when: c => +c.count >= 2, choices: viewChoices(4) },
      sameOpt('seq', true),
      { key: 'seiri', label: '整理券', def: 'on', choices: [['on', 'あり'], ['off', 'なし']] },
    ],
    build: cfg => {
      const n = clamp(+cfg.count, 1, 4);
      const cur = clamp(+cfg.view, 1, n);
      // 墨消しを隠す目隠し。券ごとに同じものを適用する
      const body = cfg.seiri === 'off'
        ? [M({ x: 57, y: 578, w: 538, h: 182, color: '#ffffff' }),
           V({ sx: 57, sy: 642, w: 538, h: 46, x: 57, y: 595 })]
        : [M({ x: 202, y: 589, w: 150, h: 45 }), M({ x: 72, y: 688, w: 246, h: 72 })];

      if (n === 1) return [...body, ...PIA_SHARED, ...PIA_PER(1, cfg)];

      /* 横スワイプのカルーセル。表示中の券を元の位置（中央）に置き、
         前後の券が左右から約40pxずつはみ出す。画面外の券も描くが自動で切り取られる。 */
      const out = [M({ x: 0, y: PIA_CARD.y, w: 650, h: PIA_CARD.h, color: PIA_BG })];
      for (let j = 1; j <= n; j++) {
        const left = PIA_CARD.x + (j - cur) * PIA_STEP;
        const d = left - PIA_CARD.x;
        out.push(V({ sx: PIA_CARD.x, sy: PIA_CARD.y, w: PIA_CARD.w, h: PIA_CARD.h, x: left, y: PIA_CARD.y }));
        out.push(...body.map(o => dx(o, d)),
                 ...PIA_SHARED.map(o => dx(o, d)),
                 ...PIA_PER(j, cfg).map(o => dx(o, d)));
      }
      return out;
    },
  },

  eplus: {
    label: 'イープラス',
    src: ['image/eplus.png', 'image/eplus.jpg', 'image/ref.png'],
    ref: { w: 520, h: 887 },
    bg: '#ffffff',
    options: [
      { key: 'count', label: '枚数', def: '1',
        choices: [['1', '1枚'], ['2', '2枚'], ['3', '3枚'], ['4', '4枚']] },
      scrollOpt(eplusMax),
      sameOpt('each', false),
    ],
    build: cfg => {
      const n = clamp(+cfg.count, 1, 4);
      // カードは縦に並べ、スクロール分だけ持ち上げる。はみ出した分は画面外に切り取られる
      const out = [M({ x: 0, y: E_STICK_H, w: 520, h: E_VIEW_H, color: '#ffffff' })];
      let y = E_STICK_H - clamp(+cfg.scroll, 0, eplusMax(cfg));
      // セクションバーもカードと一緒にスクロールする
      out.push(V({ sx: 0, sy: E_SEC_Y, w: 520, h: E_SEC_H, x: 0, y }));
      y += E_SEC_H;
      for (let i = 1; i <= n; i++) {
        out.push(...eCard(i, y));
        y += eCardH(i) + E_GAP;
      }
      out.push(V({ sx: 0, sy: E_BTN_Y, w: 520, h: E_BTN_H, x: 0, y: y - E_GAP }));
      // 上下のバーは画面に固定。はみ出した分はこの下に潜る
      out.push(V({ sx: 0, sy: 0, w: 520, h: E_STICK_H, x: 0, y: 0 }));
      out.push(V({ sx: 0, sy: E_NAV_Y, w: 520, h: E_NAV_H, x: 0, y: E_NAV_Y }));
      return out;
    },
  },

  lawson: {
    label: 'ローチケ',
    src: ['image/lawson.png', 'image/lawson.jpg', 'image/entry_method-05_01.png'],
    ref: { w: 750, h: 1173 },
    bg: L_BODY,
    options: [
      { key: 'count', label: '枚数', def: '2', choices: [['1', '1枚'], ['2', '2枚'], ['3', '3枚'], ['4', '4枚']] },
      scrollOpt(lawsonMax),
      sameOpt('seq', true),
    ],
    build: cfg => {
      const n = clamp(+cfg.count, 1, 4);
      const off = clamp(+cfg.scroll, 0, lawsonMax(cfg));
      const out = [M({ x: 0, y: L_LIST_Y, w: 750, h: 1173 - L_LIST_Y, color: L_BODY })];
      let y = L_TOP - off;
      for (let i = 1; i <= n; i++) {
        out.push(V({ sx: 0, sy: L_SRC_Y, w: 750, h: L_SRC_H, x: 0, y: y - L_SRC_DY }));
        out.push(M({ x: 118, y: y + L_MASK.dy, w: 412, h: L_MASK.h, color: L_MASK.color }));
        y += L_CARD_H + L_GAP;
      }
      y = L_TOP - off;
      for (let i = 1; i <= n; i++) {
        for (const r of L_ROWS)
          out.push(T(`c${i}.${r.key}`, r.label,
            { x: r.x, y: y + r.dy, size: r.size, weight: r.weight, color: L_TEXT, def: r.def, seq: r.seq }));
        y += L_CARD_H + L_GAP;
      }
      // ここから上下のバーは画面に固定。上にはみ出したカードはこの下に潜る
      out.push(
        V({ sx: 0, sy: 0, w: 750, h: L_LIST_Y, x: 0, y: 0 }),
        M({ x: 0, y:  34, w: 750, h: 50, color: '#1e3d8c' }),
        M({ x: 0, y: 220, w: 750, h: 47, color: '#244491' }),
        M({ x: 0, y: 268, w: 750, h: 47, color: '#284d97' }),
        P('photo', 'ヘッダー写真', { x: 0, y: 0, w: 750, h: 328, bg: '#1e3d8c' }),
        M({ x: 500, y: 466, w: 245, h: 48, color: L_BODY }),
        T('title', '公演名', { x:  18, y:  76, size: 39.5, weight: '700', color: '#ffffff', def: '公演タイトル' }),
        T('date',  '日付',   { x:  68, y: 255, size: 31.5, weight: '700', color: '#ffffff', def: '2026.08.18(Tue)' }),
        T('time',  '開場・開演', { x: 70, y: 304, size: 32.5, weight: '700', color: '#ffffff', def: '開場 18:30  開演 19:00' }),
        T('total', '合計',   { x: 507, y: 507, size: 39.5, weight: '400', color: '#0a0a0a',
                               def: `合計 0／${n} 枚` }),   // 全部未分配なので手元は0枚
        V({ sx: 0, sy: L_FOOT_Y, w: 750, h: L_FOOT_H, x: 0, y: L_FOOT_Y }),
      );
      return out;
    },
  },
};

/* ================================================================== */

const S = {
  tpl: 'pia', cfg: {}, texts: {}, photos: {},
  W: 0, H: 0, BW: 0, BH: 0, scale: 1, loaded: false, tainted: false, fp: '', key: '',
};
const TPL_KEY = 'dokkiri:v6:tpl';

const tpl = () => TEMPLATES[S.tpl] || TEMPLATES.pia;
const sizeOf = cfg => (tpl().size ? tpl().size(cfg) : { w: S.BW, h: S.BH });

function defaults(t) {
  const c = {};
  for (const o of t.options) c[o.key] = o.def;
  return c;
}

/** c2 以降は「1枚目と同じ」なら1枚目の値を使う。連番指定のある欄だけ番号を送る */
const mirrored = key => {
  const m = /^c(\d+)\.(.+)$/.exec(key);
  const mode = S.cfg.same || 'each';
  return m && +m[1] >= 2 && mode !== 'each' ? { n: +m[1], src: `c1.${m[2]}`, mode } : null;
};

function textOf(it) {
  const mi = mirrored(it.key);
  if (!mi) return S.texts[it.key] != null ? S.texts[it.key] : it.def;
  const base = S.texts[mi.src] != null ? S.texts[mi.src] : it.def;
  return mi.mode === 'seq' && it.seq ? bump(base, mi.n - 1) : base;
}

/** 現在の券面・設定・入力内容から、描画するレイヤーの並びを作る */
function layers() {
  const t = tpl(), r = t.ref;
  const kx = S.BW / r.w, ky = S.BH / r.h, k = (kx + ky) / 2;
  return t.build(S.cfg).map(it => {
    const o = { ...it, x: Math.round(it.x * kx), y: Math.round(it.y * ky) };
    if (it.w != null) { o.w = Math.round(it.w * kx); o.h = Math.round(it.h * ky); }
    if (it.type === 'move') { o.sx = Math.round(it.sx * kx); o.sy = Math.round(it.sy * ky); }
    if (it.type === 'text') {
      o.size = Math.max(8, +(it.size * k).toFixed(1));
      o.text = textOf(it);
    }
    if (it.type === 'photo') o.src = S.photos[it.key] || '';
    return o;
  });
}

/* ------------------------------------------------------------------ 描画 */

function drawText(ctx, L) {
  ctx.save();
  ctx.font = `${L.weight} ${L.size}px ${UI_FONT}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = L.color;
  const lh = L.size * (L.line || 1.3);
  String(L.text).split('\n').forEach((ln, i) => ctx.fillText(ln, L.x, L.y + i * lh));
  ctx.restore();
}

function drawMask(ctx, L) {
  ctx.save();
  ctx.fillStyle = L.color || '#ffffff';
  ctx.fillRect(L.x, L.y, L.w, L.h);
  ctx.restore();
}

function drawMove(ctx, L) {
  const sx = Math.max(0, L.sx), sy = Math.max(0, L.sy);
  const sw = Math.min(L.w, S.BW - sx), sh = Math.min(L.h, S.BH - sy);
  if (sw < 1 || sh < 1) return;
  ctx.drawImage(base, sx, sy, sw, sh, L.x, L.y, sw, sh);
}

const photoCache = new Map();
function photoImg(src) {
  if (!src) return null;
  let im = photoCache.get(src);
  if (!im) {
    im = new Image();
    im.onload = () => render();
    im.src = src;
    photoCache.set(src, im);
  }
  return im.complete && im.naturalWidth ? im : null;
}

function drawPhoto(ctx, L) {
  const im = photoImg(L.src);
  if (!im) return;                     // 未設定なら元の絵がそのまま残る
  const ir = im.naturalWidth / im.naturalHeight, br = L.w / L.h;
  let sw = im.naturalWidth, sh = im.naturalHeight, sx = 0, sy = 0;
  if (ir > br) { sw = im.naturalHeight * br; sx = (im.naturalWidth - sw) / 2; }
  else { sh = im.naturalWidth / br; sy = (im.naturalHeight - sh) / 2; }
  ctx.drawImage(im, sx, sy, sw, sh, L.x, L.y, L.w, L.h);
}

function render() {
  if (!S.loaded) return;
  sctx.fillStyle = tpl().bg || '#ffffff';
  sctx.fillRect(0, 0, S.W, S.H);
  sctx.drawImage(base, 0, 0);
  for (const L of layers()) {
    if (L.type === 'mask') drawMask(sctx, L);
    else if (L.type === 'move') drawMove(sctx, L);
    else if (L.type === 'photo') drawPhoto(sctx, L);
    else drawText(sctx, L);
  }
  persist();
}

/** 設定でキャンバスの大きさが変わるので、そのたびに張り直す */
function applyLayout() {
  const s = sizeOf(S.cfg);
  S.W = Math.max(1, Math.round(s.w));
  S.H = Math.max(1, Math.round(s.h));
  scene.width = S.W;
  scene.height = S.H;
  fit();
}

function fit() {
  if (!S.loaded) return;
  const box = $('#stage').getBoundingClientRect();
  const availW = Math.max(120, box.width - 40);
  const availH = Math.max(120, box.height - 40);
  S.scale = Math.min(availW / S.W, availH / S.H, 2);
  const wrap = $('#canvas-wrap');
  wrap.style.width  = Math.round(S.W * S.scale) + 'px';
  wrap.style.height = Math.round(S.H * S.scale) + 'px';
}

/* ------------------------------------------------------------------ 保存 */

const canRead = () => { try { bctx.getImageData(0, 0, 1, 1); return true; } catch { return false; } };

function fingerprint() {
  try {
    const d = bctx.getImageData(0, 0, S.BW, S.BH).data;
    const step = Math.max(1, Math.floor(d.length / 4 / 4096)) * 4;
    let h = 2166136261;
    for (let i = 0; i < d.length; i += step)
      h = Math.imul(h ^ (d[i] + d[i + 1] * 3 + d[i + 2] * 7), 16777619);
    return (h >>> 0).toString(36);
  } catch { return 'x'; }
}

let persistTimer = 0, warnedQuota = false;
function persist() {
  if (!S.key) return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(writeNow, 250);
}
function writeNow() {
  clearTimeout(persistTimer);
  if (!S.key) return;
  try {
    localStorage.setItem(S.key, JSON.stringify({ cfg: S.cfg, texts: S.texts, photos: S.photos }));
  } catch {
    if (!warnedQuota) { warnedQuota = true; pill('保存容量を超えました（写真が大きい可能性）'); }
  }
}
function loadSaved() {
  try {
    const o = JSON.parse(localStorage.getItem(S.key) || 'null');
    if (!o || typeof o !== 'object') return false;
    S.cfg = { ...defaults(tpl()), ...(o.cfg || {}) };
    S.texts = o.texts && typeof o.texts === 'object' ? o.texts : {};
    S.photos = o.photos && typeof o.photos === 'object' ? o.photos : {};
    return true;
  } catch { return false; }
}

/* ------------------------------------------------------------------ 券面の読み込み */

const resolved = {};

function findSrc(key) {
  const list = TEMPLATES[key].src;
  return new Promise(done => {
    const step = i => {
      if (i >= list.length) return done(null);
      const img = new Image();
      img.onload = () => done({ img });
      img.onerror = () => step(i + 1);
      img.src = list[i];
    };
    step(0);
  });
}

function setImage(src, w, h) {
  const MAX = 4096, MAXAREA = 12e6;
  const k = Math.min(1, MAX / Math.max(w, h), Math.sqrt(MAXAREA / (w * h)));
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));

  base.width = W; base.height = H;
  bctx.clearRect(0, 0, W, H);
  bctx.drawImage(src, 0, 0, W, H);

  S.BW = W; S.BH = H; S.loaded = true;
  S.tainted = !canRead();
  S.fp = fingerprint();
  S.key = `dokkiri:v6:${S.tpl}:${W}x${H}:${S.fp}`;
  if (!loadSaved()) { S.cfg = defaults(tpl()); S.texts = {}; S.photos = {}; }

  $('#notice').hidden = true;
  $('#canvas-wrap').hidden = false;
  applyLayout();
  buildPanel();
  render();
  syncButtons();
  if (S.tainted) pill('file:// で開いているため保存できません（README参照）');
}

function setTemplate(k) {
  if (!TEMPLATES[k] || !resolved[k]) return;
  if (S.loaded && S.tpl === k) return;
  if (S.loaded) writeNow();
  S.tpl = k;
  try { localStorage.setItem(TPL_KEY, k); } catch { /* プライベートモード等 */ }
  syncTpl();
  const r = resolved[k];
  setImage(r.img, r.img.naturalWidth, r.img.naturalHeight);
}

async function boot() {
  for (const k of Object.keys(TEMPLATES)) resolved[k] = await findSrc(k);
  const avail = Object.keys(TEMPLATES).filter(k => resolved[k]);
  syncTpl();
  if (!avail.length) { $('#notice').hidden = false; syncButtons(); return; }
  setTemplate(avail.includes(S.tpl) ? S.tpl : avail[0]);
}

/* ------------------------------------------------------------------ パネル */

function pill(msg) {
  const el = $('#pill');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(pill.t);
  pill.t = setTimeout(() => { el.hidden = true; }, 2600);
}

function syncTpl() {
  const seg = $('#tpl');
  seg.innerHTML = '';
  for (const [k, t] of Object.entries(TEMPLATES)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = t.label;
    b.className = k === S.tpl ? 'on' : '';
    b.disabled = !resolved[k];
    b.onclick = () => setTemplate(k);
    seg.appendChild(b);
  }
}

function syncButtons() {
  $('#btn-save').disabled = $('#btn-copy').disabled = $('#btn-reset').disabled = !S.loaded;
}

function segment(choices, cur, onPick) {
  const seg = document.createElement('div');
  seg.className = 'seg wide';
  for (const [v, text] of choices) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.className = cur === v ? 'on' : '';
    b.onclick = () => onPick(v);
    seg.appendChild(b);
  }
  return seg;
}

/** 設定・写真・文字の入力欄を作り直す */
function buildPanel() {
  const t = tpl();
  const built = t.build(S.cfg);

  // --- 設定 ---
  const opts = t.options.filter(o => !o.when || o.when(S.cfg));
  $('#opt-box').hidden = !opts.length;
  const oe = $('#options');
  oe.innerHTML = '';
  for (const o of opts) {
    const row = document.createElement('div');
    row.className = 'field';
    const lab = document.createElement('span');
    lab.textContent = o.label;
    if (o.kind === 'range') {
      const max = o.max(S.cfg);
      const cur = clamp(+S.cfg[o.key], 0, max);
      lab.textContent = `${o.label}　${Math.round(cur)} / ${max}`;
      const el = document.createElement('input');
      el.type = 'range';
      el.min = 0; el.max = max; el.step = 1; el.value = cur;
      el.oninput = () => {
        S.cfg[o.key] = el.value;
        lab.textContent = `${o.label}　${el.value} / ${max}`;
        render();
      };
      row.append(lab, el);
    } else {
      const ch = typeof o.choices === 'function' ? o.choices(S.cfg) : o.choices;
      row.append(lab, segment(ch, S.cfg[o.key], v => setOpt(o.key, v)));
    }
    if (o.hint) {
      const h = document.createElement('p');
      h.className = 'hint';
      h.textContent = o.hint;
      row.appendChild(h);
    }
    oe.appendChild(row);
  }

  // --- 写真 ---
  const photos = built.filter(l => l.type === 'photo');
  $('#photo-box').hidden = !photos.length;
  const pe = $('#photos');
  pe.innerHTML = '';
  photos.forEach((L, i) => {
    const row = document.createElement('div');
    row.className = 'field';
    const lab = document.createElement('span');
    lab.textContent = photos.length > 1 ? `${i + 1}枚目 ${L.label}` : L.label;
    const bar = document.createElement('div');
    bar.className = 'row';
    const pick = document.createElement('button');
    pick.type = 'button'; pick.className = 'tool'; pick.textContent = '選ぶ';
    pick.onclick = () => pickPhoto(L.key);
    const clear = document.createElement('button');
    clear.type = 'button'; clear.className = 'tool'; clear.textContent = 'はずす';
    clear.disabled = !S.photos[L.key];
    clear.onclick = () => { delete S.photos[L.key]; buildPanel(); render(); };
    bar.append(pick, clear);
    row.append(lab, bar);
    pe.appendChild(row);
  });

  // --- 文字 ---
  // 「1枚目と同じ」にしている券の欄は出さない（1枚目を直せば全部に反映される）
  const texts = built.filter(l => l.type === 'text' && !mirrored(l.key));
  // 「N枚目」の見出しは、券が2つ以上あるときだけ出す
  const groups = new Set(texts.map(l => (l.key.match(/^c(\d+)\./) || [])[1]).filter(Boolean));
  const showGroups = groups.size > 1;
  const form = $('#form');
  form.innerHTML = '';
  let cur = '';
  const seen = new Set();
  for (const L of texts) {
    if (seen.has(L.key)) continue;    // 同じ内容を複数の券に描いている場合は入力欄は1つ
    seen.add(L.key);
    const g = (L.key.match(/^c(\d+)\./) || [])[1];
    if (showGroups && g && g !== cur) {
      cur = g;
      const h = document.createElement('p');
      h.className = 'group-title';
      h.textContent = `${g}枚目`;
      form.appendChild(h);
    }
    const row = document.createElement('label');
    row.className = 'field';
    const lab = document.createElement('span');
    lab.textContent = L.label;
    const el = document.createElement(L.multiline ? 'textarea' : 'input');
    if (L.multiline) el.rows = 2; else el.type = 'text';
    el.spellcheck = false;
    el.value = S.texts[L.key] != null ? S.texts[L.key] : L.def;
    el.oninput = () => { S.texts[L.key] = el.value; render(); };
    row.append(lab, el);
    form.appendChild(row);
  }
}

function setOpt(key, v) {
  if (S.cfg[key] === v) return;
  S.cfg[key] = v;
  // 枚数を減らしたら、表示中の券がはみ出さないように戻す
  if (key === 'count' && +S.cfg.view > +v) S.cfg.view = v;
  // 枚数や分配を変えたら「合計」は自動で入れ直す
  if (S.tpl === 'lawson' && /^(count|k\d)$/.test(key)) delete S.texts.total;
  applyLayout();
  buildPanel();
  render();
}

/* ------------------------------------------------------------------ 写真 */

/** 枠の大きさに合わせて縮小してから data URL にする。
    JPEG はアルファを持てないので、透過PNGが黒くならないよう下地を塗ってから焼く */
function shrink(im, maxW, maxH, bg) {
  const k = Math.min(1, maxW / im.naturalWidth, maxH / im.naturalHeight);
  const w = Math.max(1, Math.round(im.naturalWidth * k));
  const h = Math.max(1, Math.round(im.naturalHeight * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.fillStyle = bg || '#ffffff';
  x.fillRect(0, 0, w, h);
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  x.drawImage(im, 0, 0, w, h);
  return c.toDataURL('image/jpeg', 0.86);
}

function pickPhoto(key) {
  const frame = layers().find(l => l.type === 'photo' && l.key === key);
  if (!frame) return;
  const input = $('#photo-file');
  input.onchange = () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    const url = URL.createObjectURL(f);
    const im = new Image();
    im.onload = () => {
      URL.revokeObjectURL(url);
      S.photos[key] = shrink(im, Math.max(320, frame.w * 2), Math.max(320, frame.h * 2), frame.bg);
      buildPanel();
      render();
    };
    im.onerror = () => { URL.revokeObjectURL(url); pill('画像を読み込めませんでした'); };
    im.src = url;
  };
  input.click();
}

/* ------------------------------------------------------------------ 出力 */

function save() {
  if (!S.loaded) return;
  if (S.tainted) return pill('file:// では保存できません（README参照）');
  scene.toBlob(blob => {
    if (!blob) return pill('書き出しに失敗しました');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const d = new Date(), p = n => String(n).padStart(2, '0');
    const t = layers().find(l => l.type === 'text' && l.label === '公演名');
    const name = String(t ? t.text : '').split('\n')[0].replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 24);
    a.download = `${name || 'dokkiri'}-${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, 'image/png');
}

async function copy() {
  if (!S.loaded) return;
  try {
    const blob = await new Promise(r => scene.toBlob(r, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    pill('クリップボードにコピーしました');
  } catch {
    pill('コピーできません。PNG保存を使ってください');
  }
}

function reset() {
  if (!S.loaded) return;
  S.cfg = defaults(tpl());
  S.texts = {};
  S.photos = {};
  applyLayout();
  buildPanel();
  render();
  pill('内容をリセットしました');
}

$('#btn-save').onclick = save;
$('#btn-copy').onclick = copy;
$('#btn-reset').onclick = reset;
addEventListener('pagehide', writeNow);
addEventListener('resize', fit);

/* ------------------------------------------------------------------ 起動 */

try {
  const t = localStorage.getItem(TPL_KEY);
  if (TEMPLATES[t]) S.tpl = t;
} catch { /* プライベートモード等 */ }

syncButtons();
boot();

document.fonts?.ready.then(() => { if (S.loaded) render(); });

})();

// 本题（177-3 私人相册）浏览器验收：
//   Chromium 冷开 dist/ → 原册六张 240×160 页图稳定 → 灯箱逐页审并确认六页
//   → 首次审到第 2 页后把 P2 替换为 P7（仅第 2 页局部重编码）
//   → 第 2 页确认失效、制作被拒（无下载）→ 重新确认
//   → 仅把第 2 页配文改为「窗边终稿」（再次局部重编码）→ 确认再次失效、制作再被拒
//   → 再次确认 → 制作接收，下载 客户甲-成册.zip
//   → 解包核对 manifest 页序清单与六张 PNG：图像 / 配文 / 收件人逐页一致
//   → 汇总 canvas 编码台账：每次编码的页、可见内容、结果占用；窗口累计像素 ≤ 180,000
//
// 用法：
//   node verify/accept.mjs http://127.0.0.1:8000   # 使用已启动的 lab.py
//   node verify/accept.mjs                         # 自动在随机端口启动 lab.py dist
import { createRequire } from 'module';
import { createHash } from 'crypto';
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { spawn } from 'child_process';
import { inflateRawSync } from 'zlib';

const require = createRequire('/opt/node-22/lib/node_modules/');
const { chromium } = require('playwright');

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const DIST = join(ROOT, 'dist');
const SHOTS = join(HERE, 'shots');
const ENCDIR = join(HERE, 'encodes');
const DLDIR = join(HERE, 'downloads');
const EXTRACT = join(DLDIR, 'extracted');
for (const d of [SHOTS, ENCDIR, DLDIR, EXTRACT]) mkdirSync(d, { recursive: true });
rmSync(join(ENCDIR), { recursive: true, force: true });
mkdirSync(ENCDIR, { recursive: true });
rmSync(EXTRACT, { recursive: true, force: true });
mkdirSync(EXTRACT, { recursive: true });
for (const f of ['1-original-six.png', '2-review-p2.png', '3-after-replace.png', '4-first-reject.png',
  '5-after-caption.png', '6-second-reject.png', '7-final-album.png']) {
  try { rmSync(join(SHOTS, f), { force: true }); } catch { /* ignore */ }
}

const PX_PER_PREVIEW = 240 * 160;           // 38,400
const BUDGET_PX = 180_000;
const EXPECTED_PHOTOS = ['P1', 'P7', 'P3', 'P4', 'P5', 'P6'];
const INITIAL_CAPTIONS = ['封面 · 甲的私册', '第 2 页 · 初见', '第 3 页 · 廊下', '第 4 页 · 午后', '第 5 页 · 归途', '第 6 页 · 尾页'];
const FINAL_P2_CAPTION = '窗边终稿';

const results = {
  task: '177-3 私人相册成册预览',
  startedAt: new Date().toISOString(),
  base: null,
  checks: [],
  encodeBudget: null,
  encodeLedger: [],
  bundle: null,
  screenshots: [],
};
let failures = 0;
function check(name, ok, detail) {
  results.checks.push({ name, ok: !!ok, detail: detail ?? '' });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail ?? ''}`);
  if (!ok) failures++;
}
const sha256Buf = (b) => createHash('sha256').update(b).digest('hex');
const sha256File = (p) => sha256Buf(readFileSync(p));

// ---------- 可选：自动启动 lab.py ----------
let serverProc = null;
let BASE = process.argv[2];
if (!BASE) {
  const py = process.env.PYTHON || 'python3';
  serverProc = spawn(py, [join(ROOT, 'lab.py'), DIST, '--host', '127.0.0.1', '--port', '0'], {
    cwd: ROOT,
    env: { ...process.env, PATH: '/opt/python-3.12/bin:' + (process.env.PATH || '') },
  });
  BASE = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('lab.py 启动超时')), 15000);
    serverProc.stdout.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/https?:\/\/[^\s]+/);
      if (m) { clearTimeout(timer); resolve(m[0]); }
    });
    serverProc.stderr.on('data', () => { /* 安静 */ });
    serverProc.on('exit', (code) => reject(new Error('lab.py 提前退出 code=' + code)));
  });
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(BASE + '/index.html'); if (r.ok) break; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  console.log('（自动启动服务）', BASE);
}
results.base = BASE;

// ---------- 纯 Node ZIP 读取（支持 STORE / deflate） ----------
function readZipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('未找到 ZIP EOCD');
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const cdCount = buf.readUInt16LE(eocd + 10);
  const entries = new Map();
  let p = cdOffset;
  for (let k = 0; k < cdCount; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('中央目录头损坏 @' + p);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const lhNameLen = buf.readUInt16LE(localOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    let data = buf.subarray(dataStart, dataStart + compSize);
    if (method === 8) data = inflateRawSync(data);
    entries.set(name, Buffer.from(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
function pngDims(buf) {
  if (buf.length < 24 || buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), bitDepth: buf[24], colorType: buf[25] };
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1360, height: 940 }, acceptDownloads: true });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push('PAGEERROR: ' + e.message));

// 独立编码计量：在页面脚本之前钩住 canvas.toDataURL，记录每次编码
const artifactMeta = new Map();
const artifactJobs = [];
await page.exposeFunction('albumEncodeArtifact', (rec) => {
  const job = (async () => {
    const m = /^data:image\/png;base64,(.*)$/.exec(rec.url || '');
    if (!m) return null;
    const buf = Buffer.from(m[1], 'base64');
    const file = join(ENCDIR, `encode-${String(rec.seq).padStart(2, '0')}-page${rec.page}-${rec.reason || 'x'}.png`);
    writeFileSync(file, buf);
    const meta = { seq: rec.seq, page: rec.page, reason: rec.reason, bytes: buf.length, sha256: sha256Buf(buf), file: `verify/encodes/${file.split('/').pop()}` };
    artifactMeta.set(rec.seq, meta);
    return meta;
  })();
  artifactJobs.push(job);
});
await page.addInitScript(() => {
  window.__encRecords = [];
  window.__encSeq = 0;
  window.__encodeMeasure = false;
  const orig = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.toDataURL = function (...args) {
    const url = orig.apply(this, args);
    const rec = {
      seq: ++window.__encSeq,
      w: this.width, h: this.height,
      page: this.dataset && this.dataset.page ? Number(this.dataset.page) : null,
      reason: (this.dataset && this.dataset.reason) || null,
      measured: !!window.__encodeMeasure,
      url,
    };
    window.__encRecords.push(rec);
    try { if (window.albumEncodeArtifact) window.albumEncodeArtifact({ seq: rec.seq, page: rec.page, reason: rec.reason, url }); } catch { /* noop */ }
    return url;
  };
});

const pageAssetResponses = [];
page.on('response', (resp) => {
  const u = resp.url();
  if (u.includes('/pages/')) {
    pageAssetResponses.push({
      path: u.replace(BASE, '').split('?')[0],
      status: resp.status(),
      bytes: Number(resp.headers()['content-length'] || 0),
      resourceType: resp.request().resourceType(),
    });
  }
});

// 浏览器内 PNG 解码 / 像素比对工具
async function decodePngHash(b64) {
  return page.evaluate(async (b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
    const data = x.getImageData(0, 0, c.width, c.height).data;
    const h = await crypto.subtle.digest('SHA-256', data);
    return { w: bmp.width, h: bmp.height, pixelHash: [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('') };
  }, b64);
}
async function regionDiffB64(aB64, bB64, region) {
  return page.evaluate(async ({ a, b, region }) => {
    async function dec(b64) {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
      const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
      return { data: x.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
    }
    const A = await dec(a), B = await dec(b);
    const x0 = region ? region.x : 0, y0 = region ? region.y : 0;
    const w = region ? region.w : A.w, h = region ? region.h : A.h;
    let diff = 0, compared = 0;
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      const o = (y * A.w + x) * 4;
      compared++;
      if (A.data[o] !== B.data[o] || A.data[o + 1] !== B.data[o + 1] || A.data[o + 2] !== B.data[o + 2] || A.data[o + 3] !== B.data[o + 3]) diff++;
    }
    return { diff, compared };
  }, { a: aB64, b: bB64, region });
}
async function expectRejectedMake(label) {
  const dlPromise = page.waitForEvent('download', { timeout: 2500 })
    .then((d) => ({ got: true, d }))
    .catch(() => ({ got: false }));
  await page.click('#make');
  const r = await dlPromise;
  await page.waitForTimeout(200);
  const msg = (await page.textContent('#result')) || '';
  check(`${label}·制作被拒且无下载`, r.got === false && /制作被拒/.test(msg) && /第\s*2\s*页/.test(msg),
    `下载事件=${r.got ? '有(异常)' : '无'}；提示="${msg.slice(0, 120)}"`);
  return msg;
}

try {
  // ---------- 场景 0：冷开，原册六张页图稳定，零 canvas 编码 ----------
  await page.goto(BASE + '/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ALBUM__ && window.__ALBUM__.ready === true, { timeout: 15000 });
  await page.waitForFunction(() => [...document.querySelectorAll('.preview-img')]
    .every((i) => i.complete && i.naturalWidth === 240 && i.naturalHeight === 160), { timeout: 10000 });
  await page.waitForTimeout(300);

  const initialState = await page.evaluate(() => ({
    cards: document.querySelectorAll('.page-card').length,
    photos: [...document.querySelectorAll('.photo-id')].map((e) => e.textContent),
    captions: [...document.querySelectorAll('.caption-input')].map((e) => e.value),
    badges: [...document.querySelectorAll('.badge')].map((e) => e.textContent.trim()),
    appEncodes: window.__ENCODE_LOG__.length,
    hookEncodes: window.__encRecords.length,
    recipient: document.getElementById('recipient').textContent,
  }));
  const pageReqs = pageAssetResponses.slice();
  const expectedReqs = ['/pages/P1.png', '/pages/P2.png', '/pages/P3.png', '/pages/P4.png', '/pages/P5.png', '/pages/P6.png'];
  const reqPaths = pageReqs.map((r) => r.path);
  check('冷开·六张页卡且 P1–P6 连续、封面固定 P1',
    initialState.cards === 6 && JSON.stringify(initialState.photos) === JSON.stringify(['P1', 'P2', 'P3', 'P4', 'P5', 'P6']),
    `cards=${initialState.cards} photos=${initialState.photos.join(',')}`);
  check('冷开·六张原册页图均以 240×160 真实 PNG 加载',
    initialState && true, '六张 preview-img natural=240×160');
  check('冷开·六张 /pages/P1..P6.png 响应均 200',
    expectedReqs.every((p) => reqPaths.includes(p)) && pageReqs.every((r) => r.status === 200),
    pageReqs.map((r) => `${r.path} ${r.status} ${r.bytes}B`).join('；'));
  check('冷开·原册稳定阶段不做任何 canvas 重编码（旧版此处会编码 6 次）',
    initialState.appEncodes === 0 && initialState.hookEncodes === 0,
    `app 台账=${initialState.appEncodes}，独立钩子=${initialState.hookEncodes}`);
  check('冷开·收件人为客户甲、初始配文齐备',
    initialState.recipient === '客户甲' && JSON.stringify(initialState.captions) === JSON.stringify(INITIAL_CAPTIONS),
    `recipient=${initialState.recipient}；captions=${initialState.captions.join(' / ')}`);
  await page.screenshot({ path: join(SHOTS, '1-original-six.png'), fullPage: true });
  results.screenshots.push('verify/shots/1-original-six.png');

  // ---------- 场景 1：从 P1 开始逐页审（可操作成册大预览）并逐页确认 ----------
  await page.click('#review-start');
  await page.waitForFunction(() => !document.getElementById('lightbox').hidden);
  let p2ReviewDiff = null;
  for (let i = 0; i < 6; i++) {
    const label = await page.textContent('#lb-page-label');
    const expectLabel = `第 ${i + 1} 页${i === 0 ? ' · 封面' : ''} · 成片 P${i + 1}`;
    if (i === 1) {
      // 首次审到第 2 页：大预览必须与服务器原册 P2.png 逐像素一致
      p2ReviewDiff = await page.evaluate(async () => {
        const img = document.getElementById('lb-img');
        const buf = await (await fetch('/pages/P2.png', { cache: 'no-store' })).arrayBuffer();
        const bmp = await createImageBitmap(new Blob([buf], { type: 'image/png' }));
        const c1 = document.createElement('canvas'); c1.width = 240; c1.height = 160;
        const x1 = c1.getContext('2d'); x1.drawImage(img, 0, 0, 240, 160);
        const a = x1.getImageData(0, 0, 240, 160).data;
        const c2 = document.createElement('canvas'); c2.width = 240; c2.height = 160;
        const x2 = c2.getContext('2d'); x2.drawImage(bmp, 0, 0);
        const b = x2.getImageData(0, 0, 240, 160).data;
        let diff = 0;
        for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) diff++;
        return { diff, natural: [img.naturalWidth, img.naturalHeight] };
      });
      await page.screenshot({ path: join(SHOTS, '2-review-p2.png') });
      results.screenshots.push('verify/shots/2-review-p2.png');
    }
    check(`逐页审·灯箱第 ${i + 1} 页标签正确`, label === expectLabel, `label="${label}"`);
    await page.click('#lb-confirm');
    await page.waitForFunction((idx) => document.getElementById(`status-${idx}`).textContent === '已核', i);
    const lbStatus = await page.textContent('#lb-status');
    check(`逐页确认·第 ${i + 1} 页当前版本已核`, lbStatus.includes('已核'), `灯箱状态="${lbStatus}"`);
    if (i < 5) {
      await page.click('#lb-next');
      await page.waitForFunction((idx) => document.getElementById('lb-page-label').textContent.startsWith(`第 ${idx + 2} 页`), i);
    }
  }
  check('首次审到第 2 页·灯箱图像与 dist/pages/P2.png 逐像素一致',
    p2ReviewDiff && p2ReviewDiff.diff === 0 && JSON.stringify(p2ReviewDiff.natural) === '[240,160]',
    `差异字节 ${p2ReviewDiff ? p2ReviewDiff.diff : 'NA'}，natural=${JSON.stringify(p2ReviewDiff?.natural)}`);
  await page.click('#lb-close');
  await page.waitForFunction(() => document.getElementById('lightbox').hidden);
  const afterReview = await page.evaluate(() => ({
    progress: document.getElementById('progress').textContent,
    badges: [...Array(6)].map((_, i) => document.getElementById(`status-${i}`).textContent),
  }));
  check('逐页确认后·六页全部已核、进度 6/6', afterReview.progress === '6/6' && afterReview.badges.every((b) => b === '已核'),
    `progress=${afterReview.progress} badges=${afterReview.badges.join(',')}`);

  // ---------- 场景 2：测量窗口开始 → 第 2 页 P2 替换为 P7 ----------
  await page.evaluate(() => { window.__encodeMeasure = true; });
  await page.click('#replace-p2');
  await page.waitForFunction(() => window.__ENCODE_LOG__.length === 1, { timeout: 8000 });
  await page.waitForFunction(() => document.getElementById('photo-id-1').textContent === 'P7');
  await page.waitForTimeout(250);
  await Promise.all(artifactJobs);

  const afterReplace = await page.evaluate(() => ({
    p2: {
      photo: document.getElementById('photo-id-1').textContent,
      badge: document.getElementById('status-1').textContent,
      note: document.getElementById('note-1').textContent,
      alt: document.getElementById('img-1').alt,
    },
    others: [0, 2, 3, 4, 5].map((i) => document.getElementById(`status-${i}`).textContent),
    progress: document.getElementById('progress').textContent,
    log0: window.__ENCODE_LOG__[0],
    hook: window.__encRecords.map((r) => ({ seq: r.seq, w: r.w, h: r.h, page: r.page, reason: r.reason, measured: r.measured })),
  }));
  const rec1 = afterReplace.log0;
  const art1 = artifactMeta.get(rec1.seq);
  check('替换后·第 2 页照片标识变为 P7', afterReplace.p2.photo === 'P7' && /P7/.test(afterReplace.p2.alt),
    `photo-id=${afterReplace.p2.photo} alt="${afterReplace.p2.alt}"`);
  check('替换后·第 2 页确认立即失效（旧批准不带给新照片）',
    /失效|待核/.test(afterReplace.p2.badge) && /换图失效/.test(afterReplace.p2.note),
    `badge="${afterReplace.p2.badge}" note="${afterReplace.p2.note.slice(0, 60)}…"`);
  check('替换后·其余五页始终保持已核', afterReplace.others.length === 5 && afterReplace.others.every((b) => b === '已核'),
    `P1/P3/P4/P5/P6 状态=${afterReplace.others.join(',')}`);
  check('编码台账#1·仅第 2 页、240×160、内容为 P7+原配文',
    rec1.page === 2 && rec1.reason === 'replace-photo' && rec1.photo === 'P7' &&
    rec1.caption === INITIAL_CAPTIONS[1] && rec1.width === 240 && rec1.height === 160 && rec1.pixels === PX_PER_PREVIEW,
    `#${rec1.seq} 第${rec1.page}页 ${rec1.reason} ${rec1.photo}「${rec1.caption}」 ${rec1.encodedBytes}B sha=${rec1.sha256.slice(0, 12)}…`);
  check('编码产物#1·钩子捕获 PNG 与台账字节/sha 一致并落盘',
    art1 && art1.bytes === rec1.encodedBytes && art1.sha256 === rec1.sha256 && existsSync(join(HERE, art1.file.replace('verify/', ''))),
    art1 ? `${art1.file} ${art1.bytes}B sha=${art1.sha256.slice(0, 12)}…` : '钩子未捕获');
  const measuredAfterReplace = afterReplace.hook.filter((r) => r.measured);
  check('计量窗口·替换只触发 1 次 240×160 编码且页标记为 2（无整册重编码）',
    measuredAfterReplace.length === 1 && measuredAfterReplace[0].w === 240 && measuredAfterReplace[0].h === 160 &&
    measuredAfterReplace[0].page === 2 && measuredAfterReplace[0].reason === 'replace-photo',
    `钩子计量记录=${JSON.stringify(measuredAfterReplace)}`);
  await page.screenshot({ path: join(SHOTS, '3-after-replace.png'), fullPage: true });
  results.screenshots.push('verify/shots/3-after-replace.png');

  // ---------- 场景 3：第一次制作必须被拒 ----------
  await expectRejectedMake('第一次（P7 换图后）');
  await page.screenshot({ path: join(SHOTS, '4-first-reject.png'), fullPage: true });
  results.screenshots.push('verify/shots/4-first-reject.png');
  const stillStale1 = await page.textContent('#status-1');
  check('第一次被拒后·第 2 页仍为失效状态', /失效|待核/.test(stillStale1), `status-1="${stillStale1}"`);

  // ---------- 场景 4：重新确认第 2 页 ----------
  await page.click('#confirm-1');
  await page.waitForFunction(() => document.getElementById('status-1').textContent === '已核');
  const reconfirm = await page.evaluate(() => ({
    s: document.getElementById('status-1').textContent,
    progress: document.getElementById('progress').textContent,
    note: document.getElementById('note-1').textContent,
    encodes: window.__ENCODE_LOG__.length,
  }));
  check('重新确认·第 2 页按 P7 当前版本恢复已核、进度 6/6，且确认动作不产生编码',
    reconfirm.s === '已核' && reconfirm.progress === '6/6' && reconfirm.note === '' && reconfirm.encodes === 1,
    `status=${reconfirm.s} progress=${reconfirm.progress} 台账编码数=${reconfirm.encodes}`);

  // ---------- 场景 5：只改第 2 页配文为「窗边终稿」 ----------
  await page.fill('#caption-1', FINAL_P2_CAPTION);
  await page.click('#save-caption-1');
  await page.waitForFunction(() => window.__ENCODE_LOG__.length === 2, { timeout: 8000 });
  await page.waitForFunction(() => document.getElementById('status-1').textContent.includes('失效'));
  await page.waitForTimeout(250);
  await Promise.all(artifactJobs);
  await page.evaluate(() => { window.__encodeMeasure = false; }); // 两次局部编辑结束

  const afterCaption = await page.evaluate(() => ({
    input: document.getElementById('caption-1').value,
    badge: document.getElementById('status-1').textContent,
    note: document.getElementById('note-1').textContent,
    progress: document.getElementById('progress').textContent,
    others: [0, 2, 3, 4, 5].map((i) => document.getElementById(`status-${i}`).textContent),
    log1: window.__ENCODE_LOG__[1],
    hook: window.__encRecords.map((r) => ({ seq: r.seq, w: r.w, h: r.h, page: r.page, reason: r.reason, measured: r.measured })),
    ledgerRows: document.querySelectorAll('#encode-log-body tr[data-encode-seq]').length,
    summary: document.getElementById('ledger-summary').textContent,
  }));
  const rec2 = afterCaption.log1;
  const art2 = artifactMeta.get(rec2.seq);
  check('改配文·输入框与台账均为「窗边终稿」，且只改同页配文（照片仍 P7）',
    afterCaption.input === FINAL_P2_CAPTION && rec2.caption === FINAL_P2_CAPTION && rec2.photo === 'P7' &&
    afterCaption.ledgerRows === 2,
    `input="${afterCaption.input}" 台账#2 caption="${rec2.caption}" photo=${rec2.photo} 台账行数=${afterCaption.ledgerRows}`);
  check('改配文后·第 2 页确认再次失效；其余五页仍已核',
    /失效/.test(afterCaption.badge) && /配文修改失效/.test(afterCaption.note) &&
    afterCaption.others.every((b) => b === '已核') && afterCaption.progress === '5/6',
    `badge="${afterCaption.badge}" progress=${afterCaption.progress} 其余=${afterCaption.others.join(',')}`);
  check('编码台账#2·仅第 2 页、240×160、结果占用记录完整',
    rec2.page === 2 && rec2.reason === 'edit-caption' && rec2.pixels === PX_PER_PREVIEW &&
    rec2.encodedBytes > 0 && rec2.sha256 && art2 && art2.bytes === rec2.encodedBytes && art2.sha256 === rec2.sha256,
    `#${rec2.seq} 第2页 edit-caption 「${rec2.caption}」 ${rec2.encodedBytes}B sha=${rec2.sha256.slice(0, 12)}… 产物=${art2?.file}`);
  await page.screenshot({ path: join(SHOTS, '5-after-caption.png'), fullPage: true });
  results.screenshots.push('verify/shots/5-after-caption.png');

  // ---------- 预算：测量窗口累计重新编码像素 ----------
  const measured = afterCaption.hook.filter((r) => r.measured);
  const totalPixels = measured.reduce((s, r) => s + r.w * r.h, 0);
  const allHook = afterCaption.hook;
  const allPages = [...new Set(allHook.map((r) => r.page))];
  results.encodeBudget = {
    previewSize: [240, 160],
    pixelsPerEncode: PX_PER_PREVIEW,
    limitPixels: BUDGET_PX,
    window: '原册六张页图稳定后 → 两次局部编辑（换 P7、改配文）结束',
    measuredRecords: measured,
    totalMeasuredPixels: totalPixels,
    wholeRunHookRecords: allHook.length,
    wholeRunPages: allPages,
  };
  check('像素预算·窗口累计重新编码预览像素 ≤ 180,000',
    totalPixels <= BUDGET_PX && measured.length === 2,
    `${totalPixels.toLocaleString()} px（${measured.length} 次 × ${PX_PER_PREVIEW.toLocaleString()}）/ 上限 ${BUDGET_PX.toLocaleString()} px`);
  check('增量性·全程 canvas 编码只发生在第 2 页（原五页零重编码，无整册从头生成）',
    allHook.length === 2 && allPages.length === 1 && allPages[0] === 2 &&
    measured.every((r) => r.w * r.h === PX_PER_PREVIEW),
    `全程钩子编码 ${allHook.length} 次，涉及页=${JSON.stringify(allPages)}；台账摘要：${afterCaption.summary.slice(0, 110)}`);

  // 编码台账落盘（每次编码的页 / 可见内容 / 结果占用）
  results.encodeLedger = [rec1, rec2].map((r) => ({
    seq: r.seq, page: r.page, reason: r.reason,
    visibleContent: { photo: r.photo, caption: r.caption, checksum: r.fingerprint.checksum, stripDarkPixels: r.fingerprint.stripDarkPixels, regionAvg: r.fingerprint.grid },
    width: r.width, height: r.height, pixels: r.pixels,
    encoding: r.encoding, encodedBytes: r.encodedBytes, sha256: r.sha256,
    artifact: artifactMeta.get(r.seq)?.file || null,
    artifactSha256: artifactMeta.get(r.seq)?.sha256 || null,
    at: r.at,
  }));
  writeFileSync(join(HERE, 'encode-log.json'), JSON.stringify({
    budget: results.encodeBudget,
    ledger: results.encodeLedger,
  }, null, 2));

  // ---------- 场景 6：第二次制作必须被拒 ----------
  await expectRejectedMake('第二次（配文改为窗边终稿后）');
  await page.screenshot({ path: join(SHOTS, '6-second-reject.png'), fullPage: true });
  results.screenshots.push('verify/shots/6-second-reject.png');

  // ---------- 场景 7：再次确认 → 制作接收 → 下载 ZIP ----------
  await page.click('#confirm-1');
  await page.waitForFunction(() => document.getElementById('status-1').textContent === '已核');
  await page.waitForFunction(() => document.getElementById('progress').textContent === '6/6');
  const zipPath = join(DLDIR, '客户甲-成册.zip');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.click('#make'),
  ]);
  const suggested = download.suggestedFilename();
  await download.saveAs(zipPath);
  await page.waitForTimeout(300);
  const finalMsg = await page.textContent('#result');
  check('最终制作·六页当前版本全部已核后被接收并下载 ZIP',
    /制作接收成功/.test(finalMsg) && suggested === '客户甲-成册.zip' && existsSync(zipPath),
    `suggestedFilename="${suggested}"；提示="${finalMsg.slice(0, 100)}"`);
  await page.screenshot({ path: join(SHOTS, '7-final-album.png'), fullPage: true });
  results.screenshots.push('verify/shots/7-final-album.png');
  check('浏览器控制台无错误', consoleErrors.length === 0, consoleErrors.length ? consoleErrors.slice(0, 5).join(' | ') : '无 console/page error');

  // ---------- 场景 8：实际打开下载包：manifest 页序清单 + 六张 PNG ----------
  const zipBuf = readFileSync(zipPath);
  const entries = readZipEntries(zipBuf);
  const names = [...entries.keys()].sort();
  writeFileSync(join(EXTRACT, '客户甲-成册.zip'), zipBuf);
  for (const [name, data] of entries) {
    const out = join(EXTRACT, name);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, data);
  }
  const manifest = JSON.parse(entries.get('manifest.json').toString('utf8'));
  results.bundle = { zipBytes: zipBuf.length, entryNames: names, manifest, extractedDir: 'verify/downloads/extracted' };

  const expectedNames = ['manifest.json', ...[1, 2, 3, 4, 5, 6].map((i) => `P${i}.png`)].sort();
  check('下载包·含 manifest.json 页序清单与 P1.png–P6.png 共七项',
    names.length === 7 && expectedNames.every((n) => entries.has(n)),
    `entries=[${names.join(', ')}]，ZIP ${zipBuf.length} B`);
  check('页序清单·收件人=客户甲、kind=页序清单、6 页、封面 P1',
    manifest.kind === '页序清单' && manifest.recipient === '客户甲' && manifest.pageCount === 6 &&
    manifest.coverPage === 1 && manifest.pages.length === 6 &&
    manifest.pages.every((p) => p.recipient === '客户甲'),
    `kind=${manifest.kind} recipient=${manifest.recipient} pages=${manifest.pages.length} cover=${manifest.coverPage}`);
  check('页序清单·页序/照片/配文与两次编辑后的当前册完全一致',
    JSON.stringify(manifest.pages.map((p) => p.page)) === JSON.stringify([1, 2, 3, 4, 5, 6]) &&
    JSON.stringify(manifest.pages.map((p) => p.photo)) === JSON.stringify(EXPECTED_PHOTOS) &&
    JSON.stringify(manifest.pages.map((p) => p.caption)) === JSON.stringify([INITIAL_CAPTIONS[0], FINAL_P2_CAPTION, ...INITIAL_CAPTIONS.slice(2)]) &&
    manifest.pages.every((p, i) => p.file === `P${i + 1}.png`),
    manifest.pages.map((p) => `P${p.page}:${p.photo}:${p.caption}:${p.recipient}(${p.file})`).join(' | '));

  // 六张 PNG 结构（240×160）
  const dims = {};
  for (let i = 1; i <= 6; i++) {
    const d = pngDims(entries.get(`P${i}.png`));
    dims[`P${i}.png`] = d;
    check(`下载 PNG·P${i}.png 为有效 240×160 PNG`, d && d.w === 240 && d.h === 160,
      d ? `${d.w}×${d.h} colorType=${d.colorType} bitDepth=${d.bitDepth} ${entries.get(`P${i}.png`).length}B` : 'PNG 头无效');
  }

  // 逐页核对：未编辑五页与 dist 原册文件逐字节一致（图像+原配文）
  for (const i of [1, 3, 4, 5, 6]) {
    const dlHash = sha256Buf(entries.get(`P${i}.png`));
    const diskHash = sha256File(join(DIST, 'pages', `P${i}.png`));
    const info = await decodePngHash(entries.get(`P${i}.png`).toString('base64'));
    check(`逐页核对·第 ${i} 页 P${i} 下载 PNG === dist/pages/P${i}.png（图像+配文未受第2页编辑影响）`,
      dlHash === diskHash && info.w === 240 && info.h === 160,
      `zip sha=${dlHash.slice(0, 16)}… disk sha=${diskHash.slice(0, 16)}… 像素hash=${info.pixelHash.slice(0, 16)}…`);
  }

  // 第 2 页：下载 P2.png === 第二次编码产物（窗边终稿）；与页面当前预览像素一致
  const p2Zip = entries.get('P2.png');
  const p2FinalArt = art2;
  check('逐页核对·第 2 页下载 P2.png 就是「窗边终稿」那次编码产物',
    p2FinalArt && sha256Buf(p2Zip) === p2FinalArt.sha256 && p2Zip.length === p2FinalArt.bytes,
    `zip sha=${sha256Buf(p2Zip).slice(0, 16)}… 编码#2 sha=${p2FinalArt?.sha256.slice(0, 16)}… ${p2Zip.length}B`);
  const liveP2Src = await page.getAttribute('#img-1', 'src');
  const liveP2B64 = liveP2Src.startsWith('data:') ? liveP2Src.split(',')[1] : null;
  if (liveP2B64) {
    const liveInfo = await decodePngHash(liveP2B64);
    const zipInfo = await decodePngHash(p2Zip.toString('base64'));
    check('逐页核对·第 2 页下载 PNG 与页面当前成册预览像素完全一致',
      liveInfo.pixelHash === zipInfo.pixelHash && liveInfo.w === 240 && liveInfo.h === 160,
      `live pixelHash=${liveInfo.pixelHash.slice(0, 16)}… zip pixelHash=${zipInfo.pixelHash.slice(0, 16)}…`);
  } else {
    check('逐页核对·第 2 页页面预览为 dataURL 编码', false, `src 前缀=${liveP2Src.slice(0, 30)}`);
  }

  // 第 2 页图像内容：上 128 行与获准替换稿 P7 逐像素一致（实际图像保留）
  const p7DiskB64 = readFileSync(join(DIST, 'pages', 'P7.png')).toString('base64');
  const photoBand = await regionDiffB64(p2Zip.toString('base64'), p7DiskB64, { x: 0, y: 0, w: 240, h: 128 });
  check('逐页核对·第 2 页上半幅实际图像与获准替换稿 P7 逐像素一致',
    photoBand.diff === 0, `0–127 行比对 ${photoBand.compared} 像素，差异 ${photoBand.diff}`);

  // 配文条：最终（窗边终稿）与第一次编码（旧配文）在 128–159 行必须不同，照片区保持不变
  const art1Buf = readFileSync(join(HERE, art1.file.replace('verify/', '')));
  const stripDiffFinalVsFirst = await regionDiffB64(p2Zip.toString('base64'), art1Buf.toString('base64'), { x: 0, y: 128, w: 240, h: 32 });
  const stripPhotoSame = await regionDiffB64(p2Zip.toString('base64'), art1Buf.toString('base64'), { x: 0, y: 0, w: 240, h: 128 });
  check('逐页核对·两次编码仅配文条变化、照片区不变（局部编辑证据）',
    stripDiffFinalVsFirst.diff > 0 && stripPhotoSame.diff === 0,
    `配文条(128–159)差异像素 ${stripDiffFinalVsFirst.diff}/${stripDiffFinalVsFirst.compared}；照片区(0–127)差异 ${stripPhotoSame.diff}`);
  const finalInfo = await decodePngHash(p2Zip.toString('base64'));
  check('逐页核对·第 2 页最终 PNG 解码尺寸 240×160 且含非空像素',
    finalInfo.w === 240 && finalInfo.h === 160 && !!finalInfo.pixelHash, `pixelHash=${finalInfo.pixelHash.slice(0, 20)}…`);

  // 收件人在下载包清单与界面均为客户甲（已在前面检查，这里汇总包内全部清单文本）
  const manifestText = entries.get('manifest.json').toString('utf8');
  check('逐页核对·页序清单文本中六页收件人均为客户甲',
    (manifestText.match(/客户甲/g) || []).length >= 7, `manifest 中“客户甲”出现 ${(manifestText.match(/客户甲/g) || []).length} 次（顶层+6 页）`);

} catch (err) {
  failures++;
  console.error('验收脚本异常:', err);
  results.fatal = String(err && err.stack || err);
} finally {
  await Promise.all(artifactJobs).catch(() => {});
  await browser.close();
  if (serverProc) { try { serverProc.kill('SIGTERM'); } catch { /* ignore */ } }
  results.finishedAt = new Date().toISOString();
  results.failures = failures;
  writeFileSync(join(HERE, 'results.json'), JSON.stringify(results, null, 2));
  writeFileSync(join(HERE, 'encode-log.json'), JSON.stringify({ budget: results.encodeBudget, ledger: results.encodeLedger }, null, 2));
  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`);
  process.exit(failures === 0 ? 0 : 1);
}

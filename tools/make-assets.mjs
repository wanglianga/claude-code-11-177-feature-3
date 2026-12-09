// 生成原册六张页图 P1..P6 与获准替换稿 P7 的真实 PNG（均为 240×160）。
// 用法：node tools/make-assets.mjs
// 说明：素材为合成图片；绘制逻辑与 dist/app.js 的预览合成使用同一套配色/字体约定。
import { createRequire } from 'module';
import { writeFileSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const require = createRequire('/opt/node-22/lib/node_modules/');
const { chromium } = require('playwright');

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'dist', 'pages');
mkdirSync(OUT, { recursive: true });

// 每页：编号、主色、初始配文（P1 为封面）
const PAGES = [
  { id: 'P1', color: '#ac5833', caption: '封面 · 甲的私册', motif: 'cover' },
  { id: 'P2', color: '#458189', caption: '第 2 页 · 初见', motif: 'sea' },
  { id: 'P3', color: '#6a70ac', caption: '第 3 页 · 廊下', motif: 'arcade' },
  { id: 'P4', color: '#b59a39', caption: '第 4 页 · 午后', motif: 'field' },
  { id: 'P5', color: '#927ba0', caption: '第 5 页 · 归途', motif: 'dusk' },
  { id: 'P6', color: '#4c8660', caption: '第 6 页 · 尾页', motif: 'garden' },
  { id: 'P7', color: '#d38148', caption: '替换稿 · 获准 P7', motif: 'window' },
];

// 该函数在 Chromium 页面内执行，返回每张图的 dataURL
const DRAW = (pages) => {
  const W = 240, H = 160, STRIP = 32;
  const FONT = '16px "WenQuanYi Zen Hei","Noto Sans CJK SC",system-ui,sans-serif';
  function drawMotif(ctx, motif, base) {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, W, H);
    if (motif === 'cover') {
      ctx.fillStyle = '#f2d8a7'; ctx.beginPath(); ctx.arc(172, 52, 30, 0, 7); ctx.fill();
      ctx.fillStyle = '#7a3b22';
      ctx.beginPath(); ctx.moveTo(0, 128); ctx.lineTo(64, 66); ctx.lineTo(128, 128); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#5e2d1a';
      ctx.beginPath(); ctx.moveTo(70, 128); ctx.lineTo(150, 74); ctx.lineTo(240, 128); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 3; ctx.strokeRect(6, 6, 228, 116);
    } else if (motif === 'sea') {
      ctx.fillStyle = '#7fb3b8';
      for (let y = 70; y < 128; y += 14) { ctx.fillRect(0, y, 240, 5); }
      ctx.fillStyle = '#f4f7fa';
      ctx.beginPath(); ctx.moveTo(96, 60); ctx.lineTo(96, 104); ctx.lineTo(138, 104); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#23424a'; ctx.fillRect(88, 104, 62, 8);
      ctx.fillStyle = '#f6e7c1'; ctx.beginPath(); ctx.arc(46, 40, 16, 0, 7); ctx.fill();
    } else if (motif === 'arcade') {
      ctx.fillStyle = '#4a5088';
      for (const x of [18, 96, 174]) {
        ctx.beginPath(); ctx.moveTo(x, 128); ctx.lineTo(x, 58); ctx.arc(x + 24, 58, 24, Math.PI, 0); ctx.lineTo(x + 48, 128); ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = '#e8d9a0';
      for (const x of [42, 120, 198]) { ctx.beginPath(); ctx.arc(x, 78, 7, 0, 7); ctx.fill(); }
      ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(0, 0, 240, 20);
    } else if (motif === 'field') {
      ctx.fillStyle = '#fff3d0'; ctx.beginPath(); ctx.arc(190, 38, 20, 0, 7); ctx.fill();
      ctx.strokeStyle = '#8a7420'; ctx.lineWidth = 3;
      for (let y = 84; y < 128; y += 10) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(240, y - 6); ctx.stroke(); }
      ctx.fillStyle = '#4c8660'; ctx.beginPath(); ctx.arc(52, 86, 26, 0, 7); ctx.fill();
      ctx.fillStyle = '#3a6b49'; ctx.fillRect(48, 86, 8, 42);
    } else if (motif === 'dusk') {
      ctx.fillStyle = '#f0eaf6'; ctx.beginPath(); ctx.arc(186, 40, 18, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff';
      for (const [x, y] of [[24, 26], [60, 44], [110, 24], [150, 60], [214, 70]]) { ctx.fillRect(x, y, 3, 3); }
      ctx.fillStyle = '#6b5a78';
      ctx.beginPath(); ctx.moveTo(0, 128); ctx.lineTo(96, 78); ctx.lineTo(150, 128); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#574866';
      ctx.beginPath(); ctx.moveTo(70, 128); ctx.lineTo(170, 92); ctx.lineTo(240, 128); ctx.closePath(); ctx.fill();
    } else if (motif === 'garden') {
      ctx.fillStyle = '#3a6b49';
      for (const [x, y, r] of [[36, 96, 26], [92, 88, 30], [150, 96, 26], [206, 90, 28]]) {
        ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
      }
      const flowers = ['#e88aa8', '#f2d8a7', '#ffffff', '#e88aa8', '#f2d8a7'];
      [[30, 84], [88, 74], [148, 84], [204, 76], [120, 104]].forEach(([x, y], i) => {
        ctx.fillStyle = flowers[i]; ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill();
        ctx.fillStyle = '#f6c453'; ctx.beginPath(); ctx.arc(x, y, 2.4, 0, 7); ctx.fill();
      });
    } else if (motif === 'window') {
      // 窗边替换稿：暖色墙面 + 窗框 + 天光 + 窗台植物
      ctx.fillStyle = '#f0d9b5'; ctx.fillRect(0, 0, W, H);
      const sky = ctx.createLinearGradient(0, 16, 0, 122);
      sky.addColorStop(0, '#bfe3f2'); sky.addColorStop(1, '#eaf7ff');
      ctx.fillStyle = sky; ctx.fillRect(48, 18, 144, 104);
      ctx.fillStyle = '#fff3d0'; ctx.beginPath(); ctx.arc(150, 44, 14, 0, 7); ctx.fill();
      ctx.strokeStyle = '#7a4a2b'; ctx.lineWidth = 8; ctx.strokeRect(48, 18, 144, 104);
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(120, 18); ctx.lineTo(120, 122); ctx.moveTo(48, 70); ctx.lineTo(192, 70); ctx.stroke();
      ctx.fillStyle = '#7a4a2b'; ctx.fillRect(40, 122, 160, 8);           // 窗台
      ctx.fillStyle = '#4c8660'; ctx.beginPath(); ctx.arc(70, 112, 12, 0, 7); ctx.fill(); // 植物
      ctx.fillStyle = '#b5533c'; ctx.fillRect(62, 112, 16, 12);
      ctx.fillStyle = 'rgba(255,244,214,.5)';
      ctx.beginPath(); ctx.moveTo(120, 20); ctx.lineTo(200, 20); ctx.lineTo(150, 126); ctx.lineTo(120, 126); ctx.closePath(); ctx.fill();
    }
  }
  return pages.map((p) => {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    drawMotif(ctx, p.motif, p.color);
    // 配文条（每页保留配文；运行时局部编辑会重绘该条）
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, H - STRIP, W, STRIP);
    ctx.fillStyle = '#111827'; ctx.font = FONT; ctx.textBaseline = 'middle';
    let fs = 16;
    while (ctx.measureText(p.caption).width > W - 16 && fs > 10) {
      fs -= 1; ctx.font = `${fs}px "WenQuanYi Zen Hei","Noto Sans CJK SC",system-ui,sans-serif`;
    }
    ctx.fillText(p.caption, 8, H - STRIP / 2 + 1);
    return { id: p.id, dataUrl: canvas.toDataURL('image/png') };
  });
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
const drawn = await page.evaluate(DRAW, PAGES);
await browser.close();

for (const item of drawn) {
  const b64 = item.dataUrl.split(',')[1];
  const file = join(OUT, `${item.id}.png`);
  const size = Buffer.byteLength(b64, 'base64');
  writeFileSync(file, Buffer.from(b64, 'base64'));
  console.log(`${item.id}.png  ${size} B`);
}
console.log('assets written to', OUT);

// Render the GitHub social preview (1280x640) to docs/social-preview.png.
// Dev utility — standalone, no preview server needed: `node tools/social-preview.mjs`.
// Upload manually: repo Settings -> General -> Social preview.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const CHROME = 'C:\\Users\\alex\\.cache\\puppeteer\\chrome\\win64-158.0.8127.91\\chrome-win64\\chrome.exe';
const OUT = new URL('../docs/social-preview.png', import.meta.url).pathname.replace(/^\//, '');

const HTML = `<!doctype html>
<html><head><meta charset="utf-8">
<style>
  :root { --bg:#0d1117; --panel:#161b22; --ink:#e6edf3; --muted:#8b949e; --accent:#4f8dff; --sel:#ffc400; }
  * { margin:0; padding:0; box-sizing:border-box; }
  html,body { width:1280px; height:640px; overflow:hidden; }
  body {
    background:
      radial-gradient(1200px 600px at 85% 20%, rgba(79,141,255,0.10), transparent 60%),
      var(--bg);
    color:var(--ink);
    font-family:"Segoe UI",Helvetica,Arial,sans-serif;
    display:flex; align-items:center;
    position:relative;
  }
  /* subtle blueprint grid */
  .grid { position:absolute; inset:0;
    background-image:linear-gradient(rgba(139,148,158,0.06) 1px,transparent 1px),
                     linear-gradient(90deg,rgba(139,148,158,0.06) 1px,transparent 1px);
    background-size:40px 40px; }
  .content { position:relative; padding:0 88px; width:100%; display:flex; align-items:center; justify-content:space-between; }
  .left { max-width:680px; }
  .kicker { display:inline-flex; align-items:center; gap:10px; font-size:15px; letter-spacing:0.14em;
    text-transform:uppercase; color:var(--accent); font-weight:600; margin-bottom:22px; }
  .kicker .dot { width:9px; height:9px; border-radius:2px; background:var(--sel); display:inline-block; }
  h1 { font-size:76px; line-height:1.02; font-weight:800; letter-spacing:-0.02em; }
  h1 .thin { font-weight:300; color:var(--muted); }
  .tag { margin-top:20px; font-size:27px; color:var(--ink); font-weight:400; }
  .tag b { color:var(--accent); font-weight:600; }
  .sub { margin-top:14px; font-size:18px; color:var(--muted); }
  .rule { width:88px; height:5px; background:var(--accent); border-radius:3px; margin:30px 0 26px; }
  .badges { display:flex; gap:12px; flex-wrap:wrap; }
  .badge { font-size:15px; color:var(--muted); border:1px solid #30363d; background:var(--panel);
    padding:7px 14px; border-radius:999px; }
  .badge b { color:var(--ink); font-weight:600; }
  .art { flex:0 0 auto; margin-right:8px; }
</style></head>
<body>
  <div class="grid"></div>
  <div class="content">
    <div class="left">
      <div class="kicker"><span class="dot"></span>Open-source 3D-printing toolbox</div>
      <h1>STLWarehouse<br><span class="thin">3d build &amp; render</span></h1>
      <div class="rule"></div>
      <div class="tag"><b>Build</b> &middot; <b>Render</b> &middot; <b>Texture</b> — one model, one viewport</div>
      <div class="sub">Cut, repair, lithophane &amp; studio-render STL / OBJ / 3MF models</div>
      <div class="badges" style="margin-top:30px;">
        <span class="badge"><b>Tauri 2</b> + Rust</span>
        <span class="badge"><b>three.js</b> WebGL</span>
        <span class="badge"><b>AGPL-3.0</b></span>
        <span class="badge"><b>Windows</b></span>
      </div>
    </div>
    <div class="art">
      <svg width="420" height="420" viewBox="0 0 420 420" fill="none" xmlns="http://www.w3.org/2000/svg">
        <g stroke="#4f8dff" stroke-width="2" stroke-linejoin="round" opacity="0.95">
          <!-- isometric wireframe cube -->
          <path d="M210 40 L360 125 L210 210 L60 125 Z"/>
          <path d="M60 125 L60 295 L210 380 L210 210"/>
          <path d="M360 125 L360 295 L210 380"/>
          <!-- top face grid -->
          <path d="M135 82.5 L285 167.5 M285 82.5 L135 167.5" opacity="0.45"/>
          <path d="M110 125 L260 210 M310 125 L160 210" opacity="0.0"/>
          <!-- left face grid -->
          <path d="M60 210 L210 295 M60 252.5 L210 337.5" opacity="0.45"/>
          <path d="M135 167.5 L135 337.5 M172.5 188.75 L172.5 358.75" opacity="0.3"/>
          <!-- right face grid -->
          <path d="M360 210 L210 295 M360 252.5 L210 337.5" opacity="0.45"/>
          <path d="M285 167.5 L285 337.5 M247.5 188.75 L247.5 358.75" opacity="0.3"/>
        </g>
        <!-- selection accent vertices -->
        <g fill="#ffc400">
          <circle cx="210" cy="40" r="6"/><circle cx="360" cy="125" r="6"/>
          <circle cx="60" cy="125" r="6"/><circle cx="210" cy="210" r="6"/>
          <circle cx="60" cy="295" r="6"/><circle cx="360" cy="295" r="6"/>
          <circle cx="210" cy="380" r="6"/>
        </g>
      </svg>
    </div>
  </div>
</body></html>`;

fs.mkdirSync(new URL('../docs', import.meta.url).pathname.replace(/^\//, ''), { recursive: true });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: [
    '--no-sandbox',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-social-profile',
    '--disable-gpu-sandbox',
  ],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 640, deviceScaleFactor: 1 });
await page.setContent(HTML, { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 400));
await page.screenshot({ path: OUT });
await browser.close();
console.log('social-preview.png written to', OUT);
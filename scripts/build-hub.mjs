/* Activity Haven – Hub build step (runs on Netlify at every deploy)
 * -----------------------------------------------------------------
 * Reads the Program Hub Google Sheet and writes the program information
 * into the pages as plain HTML, so search engines and AI tools (which
 * often don't run JavaScript) can read it.
 *
 * The pages' own JavaScript still loads the live Sheet in the visitor's
 * browser and replaces this built copy, so staff edits show up instantly.
 *
 * Safety rules:
 *  - If the Sheet can't be reached, the last good copy is used instead
 *    (saved on the live site at /_hub/snapshot.json by the previous build).
 *  - If neither is available, the pages are left exactly as they are.
 *  - This script never fails the build.
 *
 * Needs no extra packages (plain Node 18 or newer).
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();
const SHEET_ID = '1tvGtCqroniAThEteWph0f4Bg1f_aiV0JqQU3M4ZTcOk';
const GVIZ = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json`;
const HUB_URL = GVIZ;                                        // same call programs.html uses
const SPOTLIGHT_URL = GVIZ + '&headers=1&sheet=Spotlight';   // same call the homepage uses
const SNAPSHOT_FILE = '_hub/snapshot.json';
const LIVE_SITE = (process.env.URL || 'https://dazzling-stardust-a4aed1.netlify.app').replace(/\/+$/, '');
const TZ = 'America/Toronto';
const LOGO_URL = 'https://i0.wp.com/activityhaven.org/wp-content/uploads/2025/11/ActivityHaven_50AnniLogo_IconFullColour.jpg?fit=993%2C1088&ssl=1';
const WEEKDAY_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const log = (...a) => console.log('[hub-build]', ...a);

/* =================== fetching =================== */

async function getText(url, tries = 3) {
  let lastErr;
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'follow' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (i < tries) await new Promise(r => setTimeout(r, 2000 * i));
    }
  }
  throw lastErr;
}

// gviz wraps its JSON in a function call; strip that wrapper (same as the pages do).
function extractJson(text) {
  return JSON.parse(text.substring(text.indexOf('{'), text.lastIndexOf('}') + 1));
}

// Keep only what the pages use: each cell's value (and column headings).
function slimTable(table, maxCols) {
  const cut = arr => (maxCols ? arr.slice(0, maxCols) : arr);
  return {
    parsedNumHeaders: table.parsedNumHeaders || 0,
    cols: cut(table.cols || []).map(c => ({ label: c && c.label ? String(c.label) : '' })),
    rows: (table.rows || []).map(r => ({
      c: cut((r && r.c) || []).map(c => (c && c.v != null ? { v: c.v } : null))
    }))
  };
}

async function getSheetTable(url, maxCols) {
  const json = extractJson(await getText(url));
  if (json.status === 'error' || !json.table) throw new Error('Sheet answered with an error');
  return slimTable(json.table, maxCols);
}

async function getLastGoodCopy() {
  try {
    const snap = JSON.parse(await getText(`${LIVE_SITE}/${SNAPSHOT_FILE}`, 2));
    log('Loaded last good copy from', `${LIVE_SITE}/${SNAPSHOT_FILE}`, '(built', snap.builtAt + ')');
    return snap;
  } catch (err) {
    log('No last good copy available:', err.message);
    return null;
  }
}

/* =================== shared helpers (same rules as the pages) =================== */

function cellText(row, i) {
  if (i < 0) return '';
  const c = row.c && row.c[i];
  return c && c.v != null ? String(c.v).trim() : '';
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatRoomLabel(room) {
  if (!room) return '';
  const trimmed = String(room).trim();
  return /^([1-9]|10)$/.test(trimmed) ? '📍 Room ' + escapeHtml(trimmed) : '📍 ' + escapeHtml(trimmed);
}

function timeKey(t) {
  if (!t) return Infinity;
  const s = t.trim();
  if (/^anytime$/i.test(s)) return Infinity;
  const m = s.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!m) return Infinity;
  let h = parseInt(m[1], 10);
  const mi = m[2] ? parseInt(m[2], 10) : 0;
  let ap = m[3] ? m[3].toLowerCase() : null;
  if (!ap) {
    if (h === 12) ap = 'pm';
    else if (h >= 8 && h <= 11) ap = 'am';
    else if (h >= 1 && h <= 7) ap = 'pm';
    else ap = 'am';
  }
  if (ap === 'pm' && h !== 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return h * 60 + mi;
}
const byTime = (a, b) => timeKey(a.time) - timeKey(b.time);

// "Now" as a Peterborough wall-clock date (Netlify's servers run on UTC).
function torontoNow() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: TZ }));
}

function hubPrograms(hub) {
  const headerRows = hub.parsedNumHeaders || 0;
  return hub.rows.map((r, i) => ({
    sheetRow: i + 1 + headerRows,
    day: cellText(r, 0),
    program: cellText(r, 1),
    time: cellText(r, 2),
    room: cellText(r, 3),
    type: cellText(r, 4) || 'Drop-in',
    status: cellText(r, 5),
    image: cellText(r, 6),
    video: cellText(r, 7),
    leaders: cellText(r, 8),
    description: cellText(r, 9),
    notice: cellText(r, 10)
  })).filter(p => p.day && p.program);
}

/* ---------- each program's own page address ---------- */

function slugify(str) {
  return String(str).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// "Thursday" + "Recreational Table Tennis" -> /programs/thursday-recreational-table-tennis/
// Gives every row (in Sheet order) its own address; a repeat gets -2, -3...
function assignPages(all) {
  const used = new Set();
  const pages = {};
  all.forEach(p => {
    const daySlug = slugify(p.day);
    const progSlug = slugify(p.program) || 'program';
    let base = progSlug.startsWith(daySlug.split('-')[0] + '-') ? progSlug : `${daySlug}-${progSlug}`;
    base = base.slice(0, 90).replace(/-+$/, '') || 'program';
    let slug = base, n = 2;
    while (used.has(slug)) slug = `${base}-${n++}`;
    used.add(slug);
    p.slug = slug;
    p.page = `/programs/${slug}/`;
    // Looked up by "day|program" (old links) and by "day|program|time" (to tell
    // apart two rows with the same name on the same day).
    const key = p.day + '|' + p.program;
    if (!pages[key]) pages[key] = p.page;
    if (!pages[key + '|' + p.time]) pages[key + '|' + p.time] = p.page;
  });
  return pages;
}

/* =================== page writing =================== */

function readPage(file) {
  const p = path.join(ROOT, file);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}
function writePage(file, html) {
  fs.writeFileSync(path.join(ROOT, file), html);
}

// Replace what sits between <!--HUB:name--> and <!--/HUB:name-->.
function fillMarker(html, name, content, file) {
  const re = new RegExp(`(<!--HUB:${name}-->)[\\s\\S]*?(<!--/HUB:${name}-->)`);
  if (!re.test(html)) {
    log(`  ${file}: marker "${name}" not found — skipped`);
    return html;
  }
  return html.replace(re, (_, a, b) => a + content + b);
}

// JSON that is safe to place inside a <script> tag.
function scriptJson(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

/* ---------- programs.html ---------- */

function eventDateValue(dayStr, now) {
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
    'august', 'september', 'october', 'november', 'december'];
  const m = String(dayStr).toLowerCase()
    .match(/(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})/);
  if (!m) return Infinity;
  const d = new Date(now.getFullYear(), MONTHS.indexOf(m[1]), parseInt(m[2], 10));
  const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 6, now.getDate());
  if (d < sixMonthsAgo) d.setFullYear(d.getFullYear() + 1);
  return d.getTime();
}

function buildProgramsPage(all, pages) {
  const file = 'programs.html';
  let html = readPage(file);
  if (html == null) return;
  const now = torontoNow();
  const list = all.filter(p => !p.status);

  const seen = [];
  WEEKDAY_ORDER.forEach(d => { if (list.some(p => p.day === d) && !seen.includes(d)) seen.push(d); });
  const others = [];
  list.forEach(p => { if (!seen.includes(p.day) && !others.includes(p.day)) others.push(p.day); });
  others.map((d, i) => ({ d, i, t: eventDateValue(d, now) }))
    .sort((a, b) => (a.t - b.t) || (a.i - b.i))
    .forEach(x => seen.push(x.d));

  let out = '';
  seen.forEach(day => {
    const dayPrograms = list.filter(p => p.day === day).slice().sort(byTime);
    if (!dayPrograms.length) return;
    out += `<div class="day-group day-${day.replace(/[^a-zA-Z0-9]+/g, '-')}"><h2>${escapeHtml(day)}</h2><div class="card-grid">`;
    dayPrograms.forEach(p => {
      const link = p.page || `program.html?day=${encodeURIComponent(p.day)}&amp;program=${encodeURIComponent(p.program)}`;
      out += `
          <a class="card" data-type="${escapeHtml(p.type)}" href="${link}">
            <div class="card-body">
              <h3>${escapeHtml(p.program)}</h3>
              <div class="meta">
                <span>🕒 ${escapeHtml(p.time)}</span>
                <span>${formatRoomLabel(p.room)}</span>
              </div>
              <span class="type-badge">${escapeHtml(p.type)}</span>
              <span class="card-more">Details →</span>
            </div>
          </a>`;
    });
    out += `</div></div>`;
  });

  // The data the page's search and day/type filters use if the live Sheet can't be reached.
  const data = list.map(p => ({
    day: p.day, program: p.program, time: p.time, room: p.room, type: p.type,
    status: p.status, image: p.image, video: p.video, leaders: p.leaders, description: p.description
  }));

  html = fillMarker(html, 'programs', out || '<p class="state-msg">No programs are listed right now.</p>', file);
  html = fillMarker(html, 'count', `${list.length} program${list.length === 1 ? '' : 's'} found`, file);
  html = fillMarker(html, 'data',
    `<script type="application/json" id="hubPrograms">${scriptJson(data)}</script>` +
    `<script type="application/json" id="hubProgramPages">${scriptJson(pages)}</script>`, file);
  writePage(file, html);
  log(`  ${file}: ${list.length} programs written`);
}

/* ---------- drop-in-poster.html ---------- */

function simpleOrderedDays(programs) {
  const seen = [];
  WEEKDAY_ORDER.forEach(d => { if (programs.some(p => p.day === d) && !seen.includes(d)) seen.push(d); });
  programs.forEach(p => { if (!seen.includes(p.day)) seen.push(p.day); });
  return seen;
}

function buildDropInPoster(all) {
  const file = 'drop-in-poster.html';
  let html = readPage(file);
  if (html == null) return;
  const programs = all.filter(p => !p.status && p.type === 'Drop-in');
  if (!programs.length) { log(`  ${file}: no drop-ins found — left as is`); return; }

  const today = torontoNow().toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric' });
  const ordered = simpleOrderedDays(programs).flatMap(day => programs.filter(p => p.day === day).slice().sort(byTime));
  const pages = [];
  for (let i = 0; i < ordered.length; i += 26) pages.push(ordered.slice(i, i + 26));

  let out = '';
  pages.forEach((pageRows, pageIdx) => {
    const pageNote = pages.length > 1 ? ` — Page ${pageIdx + 1} of ${pages.length}` : '';
    out += `<div class="poster-block"><div class="poster-frame">
      <div class="poster-header">
        <img src="${LOGO_URL}" alt="Activity Haven logo">
        <h1>Activity Haven Drop-in Program Schedule${pageNote}</h1>
      </div>
      <div class="poster-subline">
        <span>$3 user fee each program</span>
        <span class="updated">Last updated ${today}</span>
      </div>`;
    out += `<table class="poster-table"><thead><tr><th>Day</th><th>Program</th><th>Time</th><th>Room</th></tr></thead><tbody>`;
    pageRows.forEach((p, i) => {
      out += `<tr${i % 2 === 1 ? ' class="alt"' : ''}>
            <td class="day">${escapeHtml(p.day)}</td>
            <td class="name">${escapeHtml(p.program)}</td>
            <td class="time">🕒 ${escapeHtml(p.time)}</td>
            <td class="room">${formatRoomLabel(p.room)}</td>
          </tr>`;
    });
    out += `</tbody></table></div></div>`;
  });

  html = fillMarker(html, 'state', '<p class="state-msg" id="stateMsg" style="display:none">Loading the live schedule…</p>', file);
  html = fillMarker(html, 'poster', out, file);
  writePage(file, html);
  log(`  ${file}: ${programs.length} drop-ins written`);
}

/* ---------- instructional-poster.html ---------- */

function buildInstructionalPoster(all) {
  const file = 'instructional-poster.html';
  let html = readPage(file);
  if (html == null) return;
  const programs = all.filter(p => !p.status && p.type === 'Instructional');
  if (!programs.length) { log(`  ${file}: no classes found — left as is`); return; }

  const now = torontoNow();
  const monday = new Date(now);
  monday.setDate(now.getDate() + ((1 - now.getDay() + 7) % 7));
  const friday = new Date(monday);
  friday.setDate(monday.getDate() + 4);
  const fmt = d => d.toLocaleDateString('en-CA', { month: 'long', day: 'numeric' });
  const week = `${fmt(monday)} to ${fmt(friday)}`;

  const days = simpleOrderedDays(programs);
  const byDay = {};
  days.forEach(day => { byDay[day] = programs.filter(p => p.day === day).slice().sort(byTime); });

  const pages = [];
  let current = [], currentRows = 0;
  days.forEach(day => {
    const rows = byDay[day].length;
    if (currentRows > 0 && currentRows + rows > 20) { pages.push(current); current = []; currentRows = 0; }
    current.push(day);
    currentRows += rows;
  });
  if (current.length) pages.push(current);

  let rowIndex = 0;
  let out = '';
  pages.forEach((pageDays, pageIdx) => {
    const pageNote = pages.length > 1 ? ` — Page ${pageIdx + 1} of ${pages.length}` : '';
    out += `<div class="poster-block"><div class="poster-frame">
      <div class="poster-header">
        <img src="${LOGO_URL}" alt="Activity Haven logo">
        <div>
          <div class="org-name">Activity Haven Recreation Centre</div>
          <h1>Instructional Classes${pageNote}</h1>
        </div>
      </div>
      <div class="poster-subline">
        <span>$3 user fee applies to every class, in addition to the session fee shown below.</span>
        <span class="updated">Week of ${week}</span>
      </div>`;
    pageDays.forEach(day => {
      out += `<div class="day-group"><div class="day-heading">${escapeHtml(day)}</div><div class="prog-list">`;
      byDay[day].forEach(p => {
        const m = p.description.match(/\$([\d.]+)/);
        const fee = m ? '$' + m[1] : '';
        out += `<div class="prog-row${rowIndex % 2 === 1 ? ' alt' : ''}">
              <span class="time">${escapeHtml(p.time)}</span>
              <span class="desc">${escapeHtml(p.program)}</span>
              <span class="room">${formatRoomLabel(p.room)}</span>
              <span class="fee">${escapeHtml(fee)}</span>
            </div>`;
        rowIndex++;
      });
      out += `</div></div>`;
    });
    out += `</div></div>`;
  });

  html = fillMarker(html, 'state', '<p class="state-msg" id="stateMsg" style="display:none">Loading the live schedule…</p>', file);
  html = fillMarker(html, 'poster', out, file);
  writePage(file, html);
  log(`  ${file}: ${programs.length} classes written`);
}

/* ---------- program.html -> one page per program ---------- */

function cleanCost(p) {
  const isInstructional = (p.type || '').trim().toLowerCase() === 'instructional';
  const m = isInstructional && p.description ? p.description.match(/(session fee[^.]*\.)/i) : null;
  const cost = m ? m[1].trim() : '';
  const desc = cost ? p.description.replace(cost, '').replace(/\s{2,}/g, ' ').trim() : p.description;
  return { cost, desc };
}

function youTubeId(raw) {
  const pats = [/youtu\.be\/([a-zA-Z0-9_-]{11})/, /youtube\.com\/watch\?[^#]*\bv=([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/, /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/];
  for (const re of pats) { const m = raw.match(re); if (m) return m[1]; }
  return '';
}

function detailCardHtml(p, ahImageLink) {
  let media = '';
  if (p.video && /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(p.video)) {
    media = `<div class="detail-video-wrap">
             <video class="detail-video-native" autoplay muted loop playsinline preload="auto">
               <source src="${escapeHtml(p.video)}" type="video/mp4">
             </video>
           </div>`;
  } else if (p.video && youTubeId(p.video)) {
    const id = youTubeId(p.video);
    const src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&loop=1&playlist=${id}&controls=0&playsinline=1&rel=0&modestbranding=1&iv_load_policy=3`;
    media = `<div class="detail-video-wrap">
             <iframe class="detail-video" src="${escapeHtml(src)}" title="${escapeHtml(p.program)} video"
                     allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                     allowfullscreen loading="lazy"></iframe>
           </div>`;
  } else if (p.video) {
    const m = p.video.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
    const src = m ? `https://drive.google.com/file/d/${m[1]}/preview` : p.video;
    media = `<div class="detail-video-wrap">
             <iframe class="detail-video" src="${escapeHtml(src)}" title="${escapeHtml(p.program)} video" allow="autoplay" allowfullscreen loading="lazy"></iframe>
           </div>`;
  } else if (p.image) {
    let raw = ahImageLink(p.image);
    const m = raw.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (m) raw = `https://drive.google.com/thumbnail?id=${m[1]}&sz=w1000`;
    const src = escapeHtml(raw);
    media = `<div class="detail-image-wrap" style="--poster:url(&quot;${src}&quot;)">
             <div class="detail-image-skeleton"></div>
             <a class="detail-image-link" href="${src}" target="_blank" rel="noopener" title="Open full size">
               <img class="detail-image is-loaded" src="${src}" alt="${escapeHtml(p.program)}"
                    onload="this.classList.add('is-loaded'); this.closest('.detail-image-wrap').querySelector('.detail-image-skeleton').style.display='none';"
                    onerror="this.closest('.detail-image-wrap').style.display='none';">
             </a>
           </div>`;
  }
  const { cost, desc } = cleanCost(p);
  const known = { paused: 'Paused', rescheduled: 'Rescheduled', cancelled: 'Cancelled', ended: 'Ended' };
  const sKey = (p.status || '').trim().toLowerCase();
  const statusBadge = known[sKey] ? `<span class="status-badge" data-status="${sKey}">${known[sKey]}</span>` : '';
  const notice = p.notice
    ? `<div class="notice-box"><span class="notice-icon">📌</span><div><strong>Notice</strong>${escapeHtml(p.notice)}</div></div>` : '';
  return `
        <div class="detail-card" data-type="${escapeHtml(p.type)}">
          ${media}
          <span class="type-badge">${escapeHtml(p.type)}</span>${statusBadge}
          <h1>${escapeHtml(p.program)}</h1>
          <div class="detail-meta">
            <div><span class="label">Day</span>${escapeHtml(p.day)}</div>
            <div><span class="label">Time</span>${escapeHtml(p.time)}</div>
            <div><span class="label">Room</span>${escapeHtml(p.room)}</div>
            ${p.leaders ? `<div><span class="label">Led by</span>${escapeHtml(p.leaders)}</div>` : ''}
            ${cost ? `<div><span class="label">Cost</span>${escapeHtml(cost)}</div>` : ''}
          </div>
          ${notice}
          <p class="detail-desc">${escapeHtml(desc)}</p>
        </div>`;
}

function metaDescription(p) {
  const { desc } = cleanCost(p);
  const when = [p.day, p.time].filter(Boolean).join(', ');
  let text = `${p.program} at Activity Haven Recreation Centre, Peterborough` + (when ? ` — ${when}.` : '.');
  if (desc) text += ' ' + desc;
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > 160) text = text.slice(0, 157).replace(/\s+\S*$/, '') + '…';
  return text;
}

function buildProgramPages(all, pages) {
  const file = 'program.html';
  const template = readPage(file);
  if (template == null) return;
  const ahImageLink = loadImageLinkHelper();

  // Start from an empty /programs/ folder, so removed programs don't linger.
  const outDir = path.join(ROOT, 'programs');
  fs.rmSync(outDir, { recursive: true, force: true });

  let count = 0;
  all.forEach(p => {
    const title = `${p.program} — ${p.day} | Activity Haven Recreation Centre`;
    const desc = metaDescription(p);
    const pageUrl = LIVE_SITE + p.page;
    let html = template;
    // Pages live one folder down, so make the page's own links (scripts, videos,
    // "Back to all programs") work from the site's top level.
    html = fillMarker(html, 'base', '<base href="/">', file);
    html = html.replace(/<title id="pageTitle">[^<]*<\/title>/, `<title id="pageTitle">${escapeHtml(title)}</title>`);
    html = html.replace(/<meta name="description" id="pageDesc" content="[^"]*">/,
      `<meta name="description" id="pageDesc" content="${escapeHtml(desc)}">`);
    html = fillMarker(html, 'meta',
      `<link rel="canonical" href="${escapeHtml(pageUrl)}">` +
      `<meta property="og:type" content="website"><meta property="og:title" content="${escapeHtml(p.program + ' — ' + p.day)}">` +
      `<meta property="og:description" content="${escapeHtml(desc)}"><meta property="og:url" content="${escapeHtml(pageUrl)}">`, file);
    html = fillMarker(html, 'detail', detailCardHtml(p, ahImageLink), file);
    const match = { ...p };
    delete match.slug; delete match.page;
    html = fillMarker(html, 'program',
      `<script>window.AH_BUILT_PROGRAM = ${scriptJson({ day: p.day, program: p.program, match })};</script>`, file);
    const dir = path.join(outDir, p.slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), html);
    count++;
  });
  log(`  /programs/: ${count} program pages written`);

  // program.html itself: old links (program.html?day=…&program=…) forward to the new pages.
  const html = fillMarker(template, 'pages', `<script>window.AH_PROGRAM_PAGES = ${scriptJson(pages)};</script>`, file);
  writePage(file, html);
  log(`  ${file}: old-style links now forward to the program pages`);
}

/* ---------- index.html: "What's Not To Miss" ---------- */

// Load the site's own image-links.js so pictures resolve exactly as they do in the browser.
function loadImageLinkHelper() {
  try {
    const code = readPage('image-links.js');
    if (!code) return u => u;
    const win = {};
    vm.runInNewContext(code, {
      window: win, console: { warn() {}, log() {} },
      document: { body: null, addEventListener() {} },
      btoa: s => Buffer.from(s, 'binary').toString('base64'),
      unescape, encodeURIComponent, Date, Math, String
    });
    return win.ahImageLink || (u => u);
  } catch (err) {
    log('  image-links.js could not be loaded (images used as typed):', err.message);
    return u => u;
  }
}

function buildSpotlight(spot) {
  const file = 'index.html';
  let html = readPage(file);
  if (html == null) return;

  const ahImageLink = loadImageLinkHelper();
  const driveToDirect = url => {
    url = ahImageLink(url);
    const m = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]+)/);
    return m ? 'https://lh3.googleusercontent.com/d/' + m[1] : url;
  };

  const labels = (spot.cols || []).map(c => String(c.label || '').trim().toLowerCase());
  const find = (names, fallback) => { for (const n of names) { const i = labels.indexOf(n); if (i >= 0) return i; } return fallback; };
  const hasHeadings = labels.includes('title');
  const col = {
    order: find(['order'], -1), show: find(['show', 'status'], hasHeadings ? -1 : 0),
    title: find(['title'], 1), image: find(['image', 'photo', 'picture'], 2),
    video: find(['video'], 3), desc: find(['description', 'text'], 4), link: find(['link', 'url'], 5)
  };
  const items = (spot.rows || []).map((r, idx) => ({
    order: parseFloat(cellText(r, col.order)), show: cellText(r, col.show).toLowerCase(),
    title: cellText(r, col.title), image: cellText(r, col.image), video: cellText(r, col.video),
    description: cellText(r, col.desc), link: cellText(r, col.link), idx
  })).filter(s => (s.title || s.image || s.video) && (s.show === '' || s.show === 'yes' || s.show === 'y'))
    .sort((a, b) => {
      const ao = isNaN(a.order) ? Infinity : a.order, bo = isNaN(b.order) ? Infinity : b.order;
      return (ao - bo) || (a.idx - b.idx);
    }).slice(0, 3);

  if (!items.length) { log(`  ${file}: no "Not To Miss" items showing — left as is`); return; }

  const cards = items.map(s => {
    let media = '', tools = '';
    const label = s.title || 'Poster';
    if (s.image) {
      const src = escapeHtml(driveToDirect(s.image));
      media = `<button type="button" class="spotlight-poster" data-poster="${src}" data-label="${escapeHtml(label)}" aria-label="View ${escapeHtml(label)} full screen">` +
        `<img class="spotlight-media" src="${src}" alt="${escapeHtml(label)}" onerror="this.closest('.spotlight-card').style.display='none'"></button>`;
      tools = '<div class="spotlight-tools">' +
        `<button type="button" data-action="full" data-poster="${src}" data-label="${escapeHtml(label)}">Full screen ⤢</button>` +
        `<button type="button" data-action="print" data-poster="${src}">Print 🖨</button></div>`;
    } else if (s.video) {
      media = `<video class="spotlight-media" src="${escapeHtml(s.video)}#t=0.5" controls muted playsinline preload="metadata"></video>`;
    }
    let body = '';
    if (s.title) body += `<h3>${escapeHtml(s.title)}</h3>`;
    if (s.description) body += `<p>${escapeHtml(s.description)}</p>`;
    if (s.link) body += `<a class="spotlight-link" href="${escapeHtml(s.link)}">Learn more →</a>`;
    return `<div class="spotlight-card${body ? '' : ' poster-only'}">${media}${tools}${body ? `<div class="spotlight-body">${body}</div>` : ''}</div>`;
  }).join('');

  // index.html is not edited by hand for this: the build finds the empty
  // "What's Not To Miss" box and fills it in.
  const anchor = /<p class="spotlight-state" id="spotlightState"[^>]*>Loading…<\/p><div class="spotlight-grid" id="spotlightGrid">[\s\S]*?<\/div><\/div><\/section>/;
  if (!anchor.test(html)) { log(`  ${file}: "What's Not To Miss" box not found — skipped`); return; }
  html = html.replace(anchor, () =>
    `<p class="spotlight-state" id="spotlightState" style="display:none">Loading…</p><div class="spotlight-grid" id="spotlightGrid">${cards}</div></div></section>`);

  // If a visitor's browser can't reach the Sheet, keep the built cards instead of hiding the section.
  html = html.replace(
    "}catch(err){section.style.display='none';console.error(err);}",
    "}catch(err){if(!grid.children.length)section.style.display='none';console.error(err);}"
  );
  writePage(file, html);
  log(`  ${file}: ${items.length} "Not To Miss" item(s) written`);
}

/* =================== main =================== */

async function main() {
  log('Reading the Program Hub Sheet…');
  let hub = null, spotlight = null, source = 'Sheet';

  try {
    hub = await getSheetTable(HUB_URL, 12);
    if (!hubPrograms(hub).length) throw new Error('Sheet came back with no programs');
  } catch (err) {
    log('Could not read the HUB tab:', err.message);
    hub = null;
  }
  try {
    spotlight = await getSheetTable(SPOTLIGHT_URL);
  } catch (err) {
    log('Could not read the Spotlight tab:', err.message);
  }

  if (!hub || !spotlight) {
    const last = await getLastGoodCopy();
    if (last) {
      if (!hub && last.hub) { hub = last.hub; source = 'last good copy'; }
      if (!spotlight && last.spotlight) spotlight = last.spotlight;
    }
  }

  if (hub) {
    log(`Writing program pages (from ${source})…`);
    const all = hubPrograms(hub);
    let pages = {};
    try {
      pages = assignPages(all);
      buildProgramPages(all, pages);
    } catch (err) {
      log('  Problem making the program pages — old-style links kept:', err.message);
      all.forEach(p => { delete p.page; });
      pages = {};
    }
    for (const step of [buildProgramsPage, buildDropInPoster, buildInstructionalPoster]) {
      try { step(all, pages); } catch (err) { log('  Problem in', step.name, '— that page left as is:', err.message); }
    }
  } else {
    log('No program data at all — program pages left exactly as they were (they still load live in the browser).');
  }

  if (spotlight) {
    try { buildSpotlight(spotlight); } catch (err) { log('  Problem in the homepage step — left as is:', err.message); }
  }

  // Save this copy so the next build can fall back to it.
  if (hub || spotlight) {
    fs.mkdirSync(path.join(ROOT, '_hub'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, SNAPSHOT_FILE), JSON.stringify({
      builtAt: new Date().toISOString(), source, hub, spotlight
    }));
    log('Saved', SNAPSHOT_FILE);
  }
  log('Done.');
}

main()
  .catch(err => log('Unexpected problem — pages left as they were:', err && err.stack || err))
  .finally(() => process.exit(0));

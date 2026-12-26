/* לשונית מדיה: הקטנת סרטונים ותמונות והוספת לוגו.
   הכל רץ בדפדפן, שום קובץ לא נשלח לשרת. קידוד הסרטונים: ספריית Mediabunny (בתיקיית lib) */
const $ = id => document.getElementById(id);
const MB = 1e6;
const MAX_PIXELS = 16e6; // מעל זה ספארי באייפון עלול להחזיר תמונה ריקה
const LOGO_KEY = 'media_logo';
const OPTS_KEY = 'media_opts';

let items = [];        // {file, video, w, h, dur, fps, codec, bitrate, audio, audioRate, frame, error}
let results = [];      // {name, blob, before}
let mode = 'video';
let logo = null;
let running = null;    // {cancelled, conversion}
let toastT;
let loadId = 0;

/* ---------- helpers ---------- */
const size = b => b >= MB ? (b / MB).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1000)) + ' KB';
const time = s => Math.floor(s / 60) + ':' + String(Math.round(s % 60) % 60).padStart(2, '0');
const base = n => n.replace(/\.[^.]+$/, '');
const even = n => Math.max(2, Math.round(n / 2) * 2);
const isVideo = f => /^video\//.test(f.type) || /\.(mp4|mov|m4v|mkv|webm)$/i.test(f.name);
const isImage = f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif|bmp|gif)$/i.test(f.name);
const chipVal = id => $(id).querySelector('[aria-pressed=true]').dataset.v;
const toBlob = (c, t, q) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new UserError('אין מספיק זיכרון לתמונה הזאת')), t, q));
class UserError extends Error {}

function toast(t) { const el = $('toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 4000); }
function progress(t, p) { $('vStatus').textContent = t; $('vProg').style.width = Math.round((p || 0) * 100) + '%'; }
function press(id, v) { $(id).querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.v === v))); }

let mbLib;
function lib() {
  if (!('VideoEncoder' in window)) throw new UserError('הדפדפן הזה לא יודע לעבד סרטונים. צריך ספארי או כרום מעודכן');
  mbLib = mbLib || import('./lib/mediabunny.min.mjs').catch(e => { mbLib = null; throw e; });
  return mbLib;
}

function loadImg(src) {
  return new Promise((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => no(new Error('image'));
    i.src = src;
  });
}
async function openImage(file) {
  const url = URL.createObjectURL(file);
  try { return await loadImg(url); }
  catch (e) {
    throw new UserError(/\.hei[cf]$/i.test(file.name) ? 'הדפדפן הזה לא פותח תמונות HEIC. באייפון זה עובד' : 'לא הצלחתי לקרוא את התמונה');
  } finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
}

/* ---------- logo ---------- */
const useLogo = () => mode === 'logo' || $('vAddLogo').checked;

function drawLogo(x, W, H) {
  const w = Math.max(16, W * $('vLogoSize').value / 100), h = w * logo.height / logo.width;
  const m = Math.max(8, W * .03), c = chipVal('vCorner');
  x.save();
  x.globalAlpha = $('vLogoOp').value / 100;
  x.drawImage(logo, c[1] === 'r' ? W - w - m : m, c[0] === 'b' ? H - h - m : m, w, h);
  x.restore();
}
function showLogo() {
  $('vLogoImg').hidden = !logo;
  if (logo) $('vLogoImg').src = logo.src;
  $('vLogoBtn').textContent = logo ? 'החלפת לוגו' : 'בחירת לוגו';
}
$('vLogoBtn').onclick = () => $('vLogoPick').click();
$('vLogoPick').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const im = await openImage(f), k = Math.min(1, 1000 / Math.max(im.width, im.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/png');
    logo = await loadImg(url);
    try { localStorage.setItem(LOGO_KEY, url); } catch (err) { toast('הלוגו מוכן, אבל לא נשמר לפעם הבאה'); }
    showLogo(); refresh();
  } catch (err) { toast(err instanceof UserError ? err.message : 'לא הצלחתי לקרוא את הלוגו'); }
};

/* ---------- reading files ---------- */
async function readVideo(it) {
  const M = await lib();
  const input = new M.Input({ source: new M.BlobSource(it.file), formats: M.ALL_FORMATS });
  try {
    const v = await input.getPrimaryVideoTrack();
    if (!v) throw new UserError('לא מצאתי סרטון בקובץ');
    if (!await v.canDecode()) throw new UserError('הדפדפן הזה לא יודע לפתוח את סוג הסרטון הזה');
    it.w = await v.getDisplayWidth(); it.h = await v.getDisplayHeight(); it.codec = await v.getCodec();
    it.dur = await input.computeDuration();
    const st = await v.computePacketStats(200);
    it.fps = st.averagePacketRate; it.bitrate = st.averageBitrate;
    const a = await pickAudio(input);
    it.audio = !!a;
    it.audioRate = a ? (await a.computePacketStats(200)).averageBitrate : 0;
    const sink = new M.CanvasSink(v, { width: Math.min(900, it.w), fit: 'contain' });
    const start = await v.getFirstTimestamp();
    const fr = await sink.getCanvas(Math.max(start, Math.min(1, it.dur / 2)));
    it.frame = fr && fr.canvas;
  } finally { input.dispose(); }
}
// באייפונים חדשים יש גם ערוץ קול מרחבי שדפדפנים לא פותחים. לוקחים את הראשון שאפשר לפתוח
async function pickAudio(input) {
  const all = await input.getAudioTracks();
  for (const a of all) if (await a.canDecode()) return a;
  if (all.length) throw new UserError('הדפדפן הזה לא יודע לפתוח את הקול בסרטון');
  return null;
}
async function readImage(it) {
  const im = await openImage(it.file);
  it.w = im.naturalWidth; it.h = im.naturalHeight;
  it.frame = draw(im, it.w, it.h, 900);
}
function draw(src, w, h, long) {
  const k = Math.min(1, long / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

$('vPick').onchange = async e => {
  const list = [...e.target.files]; e.target.value = '';
  if (!list.length || running) return;
  const ok = list.filter(f => mode === 'video' ? isVideo(f) : mode === 'image' ? isImage(f) : isVideo(f) || isImage(f));
  if (ok.length < list.length) toast(mode === 'video' ? 'כאן מוסיפים רק סרטונים' : mode === 'image' ? 'כאן מוסיפים רק תמונות' : 'דילגתי על קבצים שאינם תמונה או סרטון');
  const id = loadId, added = ok.map(file => ({ file, video: isVideo(file), loading: true }));
  items.push(...added); clearResults(); refresh();
  for (const it of added) {
    try { await (it.video ? readVideo(it) : readImage(it)); }
    catch (err) { console.error(err); it.error = err instanceof UserError ? err.message : 'לא הצלחתי לקרוא את הקובץ'; }
    it.loading = false;
    if (id !== loadId) return;
    refresh();
  }
};
$('vList').onclick = e => {
  const b = e.target.closest('[data-i]'); if (!b || running) return;
  items.splice(+b.dataset.i, 1); clearResults(); refresh();
};

/* ---------- video plan ---------- */
function plan(it, mb) {
  const longSrc = Math.max(it.w, it.h), logoOn = useLogo();
  if (mode === 'logo') {
    // בלי הקטנה: שומרים על הגודל המקורי. H264 צריך יותר נפח מ HEVC לאותה איכות
    const k = /hevc|av1|vp9/.test(it.codec) ? 1.6 : 1.15;
    return { long: longSrc, rate: Math.min(40e6, Math.max(2e6, it.bitrate * k)), limit: 0 };
  }
  const limit = mb * MB;
  if (it.file.size <= limit * .97 && !logoOn) return { keep: true, limit };
  const audio = it.audio ? Math.min(it.audioRate || 128e3, 128e3) : 0;
  const rate = limit * 8 * .94 / it.dur - audio;
  if (rate < 250e3) return { tooLong: true, limit };
  const long = Math.min(longSrc, rate >= 2.5e6 ? 1920 : rate >= .9e6 ? 1280 : 854);
  // אין טעם בקצב גבוה מהמקור. H264 צריך יותר נפח מ HEVC לאותה איכות
  const cap = it.bitrate * (/hevc|av1|vp9/.test(it.codec) ? 1.6 : 1);
  return { long, rate: Math.min(rate, cap), limit, fps: it.fps > 31 && rate < 6e6 ? 30 : 0 };
}
function qualityText() {
  const vids = items.filter(i => i.video && i.dur);
  if (!vids.length) return '';
  const mb = +chipVal('vMb'), plans = vids.map(v => plan(v, mb));
  if (plans.some(p => p.tooLong)) {
    const fit = [...$('vMb').querySelectorAll('.chip')].map(c => +c.dataset.v).find(m => m > mb && vids.every(v => !plan(v, m).tooLong));
    return fit ? `הסרטון ארוך מדי לגודל הזה. אפשר לבחור ${fit} MB` : 'הסרטון ארוך מדי גם לגודל הכי גדול. כדאי לקצר אותו קודם';
  }
  if (plans.every(p => p.keep)) return 'כבר קטן מספיק, יישאר באיכות המקורית';
  const enc = plans.filter(p => !p.keep), r = Math.min(...enc.map(p => p.rate / Math.pow(p.long / 1280, 1.4)));
  const long = Math.min(...enc.map(p => p.long));
  const label = r >= 2.2e6 ? 'גבוהה' : r >= .9e6 ? 'טובה' : 'נמוכה, כדאי לבחור גודל גדול יותר';
  return `איכות צפויה: ${label} (${long >= 1900 ? '1080p' : long >= 1270 ? '720p' : long >= 850 ? '480p' : 'כמו המקור'})`;
}

/* ---------- UI state ---------- */
function clearResults() { results.forEach(r => r.url && URL.revokeObjectURL(r.url)); results = []; $('vRes').hidden = true; progress('', 0); }
function refresh() {
  const logoOn = useLogo();
  $('vMbCard').hidden = mode !== 'video';
  $('vImgCard').hidden = mode !== 'image';
  $('vAddLogoRow').hidden = mode === 'logo';
  $('vLogoCard').hidden = !logoOn;
  $('vFilesTitle').textContent = mode === 'video' ? '2. הסרטונים' : mode === 'image' ? '2. התמונות' : '2. הקבצים';
  $('vDropT').textContent = items.length ? 'הוספת קבצים נוספים' : mode === 'video' ? 'בחירת סרטונים' : mode === 'image' ? 'בחירת תמונות' : 'בחירת תמונות וסרטונים';
  $('vPick').accept = mode === 'video' ? 'video/*,.mov,.mp4,.m4v' : mode === 'image' ? 'image/*,.heic' : 'image/*,video/*,.heic,.mov';
  $('vGo').textContent = mode === 'logo' ? 'הוספת הלוגו' : 'הקטנה';
  $('vLogoSizeL').textContent = $('vLogoSize').value + '% מהרוחב';
  $('vLogoOpL').textContent = $('vLogoOp').value + '%';
  $('vQL').textContent = $('vQ').value;

  const list = $('vList'); list.textContent = '';
  items.forEach((it, i) => {
    const row = document.createElement('div'); row.className = 'fbar';
    const t = document.createElement('div');
    const n = document.createElement('div'); n.className = 'fname'; n.textContent = it.file.name;
    const s = document.createElement('div'); s.className = 'hint'; s.style.margin = '0';
    s.textContent = it.loading ? 'קורא את הקובץ...' : it.error || (it.video ? `${time(it.dur)} דקות, ${size(it.file.size)}` : `${it.w}×${it.h}, ${size(it.file.size)}`);
    t.append(n, s);
    const b = document.createElement('button'); b.className = 'btn'; b.textContent = 'הסרה'; b.dataset.i = i; b.disabled = !!running;
    row.append(t, b); list.append(row);
  });

  $('vQuality').textContent = mode === 'video' ? qualityText() : '';
  const first = items.find(i => i.frame), pv = $('vPreview');
  pv.hidden = !(logoOn && logo && first);
  if (!pv.hidden) {
    pv.width = first.frame.width; pv.height = first.frame.height;
    const x = pv.getContext('2d'); x.drawImage(first.frame, 0, 0); drawLogo(x, pv.width, pv.height);
  }
  const good = items.filter(i => !i.error);
  const tooLong = mode === 'video' && good.some(i => i.dur && plan(i, +chipVal('vMb')).tooLong);
  $('vGo').disabled = !!running || !good.length || good.some(i => i.loading) || tooLong || (logoOn && !logo);
  $('vStop').hidden = !running;
}
function saveOpts() {
  try {
    localStorage.setItem(OPTS_KEY, JSON.stringify({ mb: chipVal('vMb'), side: chipVal('vSide'), q: $('vQ').value, corner: chipVal('vCorner'), ls: $('vLogoSize').value, lo: $('vLogoOp').value }));
  } catch (e) { /* אחסון חסום, לא נורא */ }
}
for (const id of ['vMode', 'vMb', 'vSide', 'vCorner']) $(id).addEventListener('click', e => {
  const b = e.target.closest('.chip'); if (!b || running) return;
  press(id, b.dataset.v);
  if (id === 'vMode' && mode !== b.dataset.v) { mode = b.dataset.v; items = []; loadId++; }
  clearResults(); saveOpts(); refresh();
});
for (const id of ['vQ', 'vLogoSize', 'vLogoOp']) $(id).oninput = () => { if (running) return; clearResults(); saveOpts(); refresh(); };
$('vAddLogo').onchange = () => { clearResults(); refresh(); };

/* ---------- work ---------- */
async function doImage(it) {
  const im = await openImage(it.file);
  const long = mode === 'logo' ? Infinity : +chipVal('vSide');
  const c = draw(im, im.naturalWidth, im.naturalHeight, long);
  if (useLogo()) drawLogo(c.getContext('2d'), c.width, c.height);
  const blob = await toBlob(c, 'image/jpeg', mode === 'logo' ? .95 : $('vQ').value / 100);
  c.width = c.height = 0;
  // תמונה שכבר קטנה לא צריכה לגדול
  if (mode === 'image' && !useLogo() && blob.size >= it.file.size && /jpe?g$/i.test(it.file.type)) return { name: it.file.name, blob: it.file };
  return { name: base(it.file.name) + (useLogo() ? '_logo' : '') + '.jpg', blob };
}

async function doVideo(it, job, onProgress) {
  const p = plan(it, +chipVal('vMb'));
  if (p.tooLong) throw new UserError('הסרטון ארוך מדי לגודל הזה');
  if (p.keep && it.file.type === 'video/mp4') return { name: it.file.name, blob: it.file };
  const M = await lib(), name = base(it.file.name) + (useLogo() ? '_logo' : '_small') + '.mp4';
  let rate = p.rate, blob;
  // המקודד של המכשיר לא תמיד מדייק בגודל, אז אם יצא גדול מדי מנסים שוב בקצב נמוך יותר
  for (let turn = 0; turn < 3; turn++) {
    blob = await encode(M, it, p, rate, job, onProgress, turn);
    if (!p.limit || blob.size <= p.limit) return { name, blob };
    if (p.keep) break;
    rate *= p.limit / blob.size * .95;
  }
  throw new UserError('לא הצלחתי להגיע לגודל הזה. כדאי לבחור גודל גדול יותר');
}

async function encode(M, it, p, rate, job, onProgress, turn) {
  const input = new M.Input({ source: new M.BlobSource(it.file), formats: M.ALL_FORMATS });
  const target = new M.BufferTarget();
  const output = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  try {
    const mainV = await input.getPrimaryVideoTrack(), mainA = await pickAudio(input);
    let video = {};
    if (!p.keep) {
      const k = p.long / Math.max(it.w, it.h), W = even(it.w * k), H = even(it.h * k), logoOn = useLogo();
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const x = c.getContext('2d', { alpha: false }); x.imageSmoothingQuality = 'high';
      video = {
        codec: 'avc', quality: new M.Quality({ bitrate: Math.round(rate), bitrateMode: 'variable' }),
        forceTranscode: true, allowTransformationMetadata: false, keyFrameInterval: 4,
        processedWidth: W, processedHeight: H,
        process: s => { s.draw(x, 0, 0, W, H); if (logoOn) drawLogo(x, W, H); return c; },
      };
      if (p.fps) video.frameRate = p.fps;
    }
    const audio = { codec: 'aac' };
    if (!p.keep && it.audioRate > 140e3 && mode !== 'logo') Object.assign(audio, { quality: new M.Quality({ bitrate: 128e3 }), forceTranscode: true });
    const conv = await M.Conversion.init({
      input, output, showWarnings: false,
      video: t => t.id === mainV.id ? video : { discard: true },
      audio: t => mainA && t.id === mainA.id ? audio : { discard: true },
    });
    const lost = conv.discardedTracks.filter(d => d.reason !== 'discarded_by_user' && (d.track.id === mainV.id || (mainA && d.track.id === mainA.id)));
    if (!conv.isValid || lost.length) throw new UserError(lost.some(d => d.track.type === 'audio') ? 'הדפדפן הזה לא יודע לשמור את הקול. צריך iOS 26 ומעלה, או כרום במחשב' : 'הדפדפן הזה לא יודע לעבד את הסרטון');
    if (job.cancelled) throw new Error('cancelled');
    job.conversion = conv;
    conv.onProgress = v => onProgress(v, turn);
    await conv.execute();
    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally { job.conversion = null; input.dispose(); }
}

$('vGo').onclick = async () => {
  if (running) return;
  const job = running = { cancelled: false, conversion: null };
  clearResults(); refresh();
  let lock = null;
  const keepAwake = async () => { try { if (!document.hidden) lock = await navigator.wakeLock.request('screen'); } catch (e) { /* לא נתמך */ } };
  await keepAwake(); document.addEventListener('visibilitychange', keepAwake);
  const todo = items.filter(i => !i.error), failed = [];
  for (let i = 0; i < todo.length && !job.cancelled; i++) {
    const it = todo[i], n = todo.length > 1 ? `${i + 1} מתוך ${todo.length}. ` : '';
    const step = (v, turn) => progress(`${n}${turn ? 'מדייק את הגודל' : 'מעבד'}, ${Math.round(v * 100)}%`, (i + v) / todo.length);
    step(0, 0);
    try {
      const r = await (it.video ? doVideo(it, job, step) : doImage(it));
      results.push({ ...r, before: it.file.size });
    } catch (e) {
      if (job.cancelled) break;
      console.error(e); failed.push(`${it.file.name}: ${e instanceof UserError ? e.message : 'משהו השתבש בעיבוד'}`);
    }
  }
  document.removeEventListener('visibilitychange', keepAwake);
  if (lock) lock.release().catch(() => {});
  running = null; refresh();
  progress(job.cancelled ? 'נעצר' : failed.join(' · '), 0);
  if (results.length) showResults();
};
$('vStop').onclick = () => { if (!running) return; running.cancelled = true; if (running.conversion) running.conversion.cancel(); $('vStatus').textContent = 'עוצר...'; };

/* ---------- results ---------- */
const asFiles = () => {
  const used = new Set();
  return results.map(r => {
    let n = r.name, i = 2;
    while (used.has(n)) n = r.name.replace(/(\.[^.]+)$/, ` (${i++})$1`);
    used.add(n);
    return new File([r.blob], n, { type: r.blob.type });
  });
};
function showResults() {
  const after = results.reduce((s, r) => s + r.blob.size, 0), before = results.reduce((s, r) => s + r.before, 0);
  $('vSize').textContent = size(after);
  $('vSub').textContent = (results.length > 1 ? `${results.length} קבצים, ` : '') + (after === before ? 'נשאר כמו המקור' : `במקום ${size(before)}`);
  let can = false;
  try { can = !!navigator.canShare && navigator.canShare({ files: asFiles() }); } catch (e) { /* אין שיתוף */ }
  $('vShare').hidden = !can;
  $('vSave').classList.toggle('sel', !can);
  $('vNote').textContent = can ? 'בשיתוף בוחרים וואטסאפ. כדי שוואטסאפ לא יוריד עוד איכות, שומרים בקבצים ושולחים כמסמך.' : '';
  $('vRes').hidden = false;
  $('vRes').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
$('vShare').onclick = async () => {
  try { await navigator.share({ files: asFiles() }); }
  catch (e) { if (e.name !== 'AbortError') { console.error(e); toast('השיתוף לא עבד. אפשר לשמור ולשלוח משם'); } }
};
$('vSave').onclick = async () => {
  let files = asFiles(), f = files[0];
  if (files.length > 1 && window.JSZip) {
    const z = new JSZip(); files.forEach(x => z.file(x.name, x));
    f = new File([await z.generateAsync({ type: 'blob', compression: 'STORE' })], 'מדיה.zip', { type: 'application/zip' });
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};

/* ---------- start ---------- */
try {
  const o = JSON.parse(localStorage.getItem(OPTS_KEY) || '{}');
  if (o.mb) press('vMb', o.mb); if (o.side) press('vSide', o.side); if (o.corner) press('vCorner', o.corner);
  if (o.q) $('vQ').value = o.q; if (o.ls) $('vLogoSize').value = o.ls; if (o.lo) $('vLogoOp').value = o.lo;
  const l = localStorage.getItem(LOGO_KEY);
  if (l) loadImg(l).then(im => { logo = im; showLogo(); refresh(); }, () => {});
} catch (e) { /* אחסון חסום */ }
showLogo(); refresh();

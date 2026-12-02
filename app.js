const $ = (id) => document.getElementById(id);
const FONTS = ['Cairo','Tajawal','Almarai','Changa','El Messiri','Lalezar','Reem Kufi','Aref Ruqaa','Amiri','Noto Naskh Arabic','Noto Kufi Arabic','IBM Plex Sans Arabic','Readex Pro','Harmattan','Mada','Markazi Text','Rakkas','Scheherazade New','Lateef','Katibeh','Jomhuria','Baloo Bhaijaan 2','Kufam','Lemonada','Vazirmatn'];
FONTS.forEach((f) => { const o = document.createElement('option'); o.value = f; o.textContent = f; o.style.fontFamily = `"${f}"`; $('font').appendChild(o); });
let segs = [], file = null, url = null, worker = null, busy = false, active = -1;
const v = $('v'), ov = $('ov');

/* ---------- file ---------- */
$('drop').onclick = () => $('file').click();
['dragover','dragenter'].forEach((e) => $('drop').addEventListener(e, (x) => { x.preventDefault(); $('drop').classList.add('on'); }));
['dragleave','drop'].forEach((e) => $('drop').addEventListener(e, (x) => { x.preventDefault(); $('drop').classList.remove('on'); }));
$('drop').addEventListener('drop', (e) => { if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]); });
$('file').onchange = (e) => e.target.files[0] && setFile(e.target.files[0]);
function setFile(f) {
  file = f; if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(f); v.src = url; v.load();
  $('drop').textContent = '✓ ' + f.name; $('go').disabled = false; $('srtin').disabled = false; segs = []; renderList();
  v.onloadedmetadata = () => { fitOverlay(); draw(); };
}
function fitOverlay() { ov.style.width = v.clientWidth + 'px'; ov.style.height = v.clientHeight + 'px'; ov.width = v.videoWidth || 640; ov.height = v.videoHeight || 360; ov.style.left = v.offsetLeft + 'px'; ov.style.top = v.offsetTop + 'px'; }
new ResizeObserver(() => { fitOverlay(); draw(); }).observe($('stage'));

/* ---------- transcription ---------- */
async function decodeAudio(f) {
  const buf = await f.arrayBuffer();
  const AC = window.AudioContext || window.webkitAudioContext;
  let ctx;
  try { ctx = new AC({ sampleRate: 16000 }); } catch { ctx = new AC(); }
  const ab = await new Promise((res, rej) => ctx.decodeAudioData(buf, res, rej));
  let ch = ab.getChannelData(0);
  if (ab.numberOfChannels > 1) { const c2 = ab.getChannelData(1); const m = new Float32Array(ch.length); for (let i = 0; i < m.length; i++) m[i] = (ch[i] + c2[i]) / 2; ch = m; }
  if (ab.sampleRate !== 16000) {
    const len = Math.round(ch.length * 16000 / ab.sampleRate); const o = new Float32Array(len);
    for (let i = 0; i < len; i++) { const p = i * ab.sampleRate / 16000, i0 = Math.floor(p), fr = p - i0; o[i] = ch[i0] * (1 - fr) + (ch[Math.min(i0 + 1, ch.length - 1)] * fr); }
    ch = o;
  }
  ctx.close && ctx.close();
  return ch;
}
function setMsg(t) { $('msg').textContent = t; }
const CLOUD = 'https://athar-caption-ai.mnmohamed-546-a65.workers.dev/';
function splitWindows(audio, sec) {
  const sr = 16000, n = audio.length, out = []; let start = 0;
  while (n - start > sec * sr * 1.25) {
    const target = start + sec * sr, lo = target - 3 * sr, hi = Math.min(n - sr, target + 3 * sr);
    let best = target, bestE = Infinity;
    for (let p = lo; p < hi; p += 800) { let e = 0; for (let k = 0; k < 800; k += 8) { const x = audio[p + k] || 0; e += x * x; } if (e < bestE) { bestE = e; best = p; } }
    out.push([start, best]); start = best;
  }
  out.push([start, n]); return out;
}
function toWav(f32) {
  const buf = new ArrayBuffer(44 + f32.length * 2), dv = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + f32.length * 2, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, f32.length * 2, true);
  for (let i = 0; i < f32.length; i++) { const s = Math.max(-1, Math.min(1, f32[i])); dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return buf;
}
function addPart(chunks, off) {
  const part = fromChunks(chunks.map((c) => ({ text: c.text, timestamp: [c.timestamp[0] + off, (c.timestamp[1] == null ? c.timestamp[0] + 3 : c.timestamp[1]) + off] })));
  segs = segs.concat(part).sort((x, y) => x.s - y.s);
  for (let i = 0; i < segs.length - 1; i++) if (segs[i].e > segs[i + 1].s) segs[i].e = segs[i + 1].s;
  if (!document.activeElement || document.activeElement.tagName !== 'TEXTAREA') renderList();
  draw(); setExportEnabled();
}
async function runCloud(audio, wins, lang) {
  let done = 0, next = 0, fails = 0;
  const worker = async () => {
    while (next < wins.length) {
      const k = next++, [a, b] = wins[k]; let ok = false;
      for (let t = 0; t < 3 && !ok; t++) {
        try {
          const r = await fetch(CLOUD + '?lang=' + (lang === 'arabic' ? 'ar' : lang === 'auto' ? 'auto' : lang.slice(0, 2)), { method: 'POST', body: toWav(audio.subarray(a, b)) });
          if (!r.ok) throw new Error('http ' + r.status);
          const j = await r.json(); if (j.error) throw new Error(j.error);
          addPart((j.segments || []).filter((s) => s.text).map((s) => ({ text: s.text, timestamp: [s.start, s.end] })), a / 16000); ok = true;
        } catch (e) { if (t === 2) fails++; else await new Promise((r) => setTimeout(r, 800 * (t + 1))); }
      }
      done++; $('pb').style.width = (30 + done / wins.length * 68) + '%'; setMsg(`بيكتب الكلام... ${done}/${wins.length} (الكابشن بيظهر وانت مستني)`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (fails === wins.length) throw new Error('cloud-failed');
  if (fails) setMsg(`تنبيه: ${fails} جزء ما اتكتبش، ضيفه من المحرر.`);
}
function runLocal(audio, wins, lang) {
  return new Promise((resolve, reject) => {
    if (!worker) worker = new Worker('worker.js', { type: 'module' });
    const dev = ($('dev').value !== 'cpu' && navigator.gpu) ? 'webgpu' : 'wasm';
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'status') setMsg(m.text);
      else if (m.type === 'device') window.__dev = m.device;
      else if (m.type === 'dl') { $('pb').style.width = (30 + (m.total ? m.loaded / m.total * 25 : 3)) + '%'; setMsg(`تحميل النموذج ${(m.loaded / 1048576).toFixed(0)} / ${(m.total / 1048576).toFixed(0)} MB`); }
      else if (m.type === 'part') { addPart(m.chunks, m.offset); $('pb').style.width = (55 + m.done / m.total * 43) + '%'; setMsg(`بيكتب الكلام... ${m.done}/${m.total}`); }
      else if (m.type === 'done') resolve();
      else if (m.type === 'error') reject(new Error(m.message));
    };
    worker.onerror = (e) => reject(new Error(e.message || 'worker error'));
    const copy = new Float32Array(audio);
    worker.postMessage({ type: 'run', audio: copy, wins, model: $('model').value, device: dev, lang }, [copy.buffer]);
  });
}
$('go').onclick = async () => {
  if (busy || !file) return; busy = true; $('go').disabled = true; $('pb').style.width = '3%'; segs = []; renderList();
  const t0 = performance.now(); window.__t0 = t0;
  const tmr = setInterval(() => { if (!window.__stage) setMsg(`بيتم تجهيز الصوت من الفيديو (${(file.size / 1048576).toFixed(0)}MB)... ${Math.round((performance.now() - t0) / 1000)} ث`); }, 500);
  window.__stage = 0; window.__tmr = tmr; setMsg('بيتم تجهيز الصوت من الفيديو...');
  try {
    let audio;
    try { audio = await Promise.race([decodeAudio(file), new Promise((_, r) => setTimeout(() => r(new Error('تجهيز الصوت أخد وقت طويل. جرب فيديو أصغر أو Chrome')), 180000))]); } finally { window.__stage = 1; }
    $('pb').style.width = '30%';
    const lang = $('lang').value; let mode = $('mode').value;
    if (mode === 'cloud') {
      try { await runCloud(audio, splitWindows(audio, 50), lang); window.__dev = 'cloud'; }
      catch (e) { if (e.message !== 'cloud-failed') throw e; setMsg('السيرفر السريع مش متاح دلوقتي، بشغل على جهازك...'); segs = []; mode = 'local'; }
    }
    if (mode === 'local') await runLocal(audio, splitWindows(audio, 28), lang);
    clearInterval(tmr); const secs = Math.round((performance.now() - t0) / 1000); window.__secs = secs; $('pb').style.width = '100%';
    renderList(); draw(); setExportEnabled();
    setMsg(`تم في ${secs} ثانية (${segs.length} كابشن، ${window.__dev === 'cloud' ? 'سيرفر سريع' : window.__dev === 'webgpu' ? 'كارت الشاشة' : 'المعالج'}). راجعهم وعدّل أي كلمة.`);
  } catch (err) { clearInterval(tmr); setMsg('حصل خطأ: ' + err.message); $('pb').style.width = '0'; }
  busy = false; $('go').disabled = false;
};

function fromChunks(chunks) {
  const maxw = Math.max(1, +$('maxw').value || 5), out = [];
  let prev = '';
  for (const c of chunks) {
    const text = (c.text || '').replace(/\s+/g, ' ').trim(); if (!text) continue;
    let [s, e] = c.timestamp; if (e == null) e = s + 3;
    if (text === prev) continue; prev = text;
    const words = text.split(' '); const n = Math.ceil(words.length / maxw); const per = Math.ceil(words.length / n);
    const tot = words.join('').length || 1; let used = 0;
    for (let i = 0; i < n; i++) {
      const part = words.slice(i * per, (i + 1) * per); const len = part.join('').length;
      const a = s + (e - s) * used / tot; used += len; const b = s + (e - s) * used / tot;
      out.push({ s: a, e: b, t: part.join(' ') });
    }
  }
  for (let i = 0; i < out.length - 1; i++) if (out[i].e > out[i + 1].s) out[i].e = out[i + 1].s;
  return out.filter((x) => x.e - x.s > 0.05);
}

/* ---------- SRT ---------- */
function fmt(t, comma) { t = Math.max(0, t); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = Math.floor(t % 60), ms = Math.round((t % 1) * 1000); const p = (x, n = 2) => String(x).padStart(n, '0'); return `${p(h)}:${p(m)}:${p(s)}${comma ? ',' : '.'}${p(Math.min(ms, 999), 3)}`; }
function parseT(x) { const m = x.trim().replace(',', '.').split(':').map(Number); return m.length === 3 ? m[0] * 3600 + m[1] * 60 + m[2] : m.length === 2 ? m[0] * 60 + m[1] : m[0]; }
function toSRT() { return segs.map((g, i) => `${i + 1}\n${fmt(g.s, 1)} --> ${fmt(g.e, 1)}\n${g.t}\n`).join('\n'); }
function toVTT() { return 'WEBVTT\n\n' + segs.map((g) => `${fmt(g.s)} --> ${fmt(g.e)}\n${g.t}\n`).join('\n'); }
function save(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type })); a.download = name; a.click(); }
$('srt').onclick = () => save('captions.srt', toSRT(), 'text/plain');
$('vtt').onclick = () => save('captions.vtt', toVTT(), 'text/vtt');
$('srtin').onclick = () => $('srtfile').click();
$('srtfile').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return; const txt = (await f.text()).replace(/^\ufeff/, '').replace(/\r/g, '');
  segs = txt.split(/\n\n+/).map((b) => { const L = b.split('\n').filter(Boolean); const i = L.findIndex((l) => l.includes('-->')); if (i < 0) return null; const [a, c] = L[i].split('-->'); return { s: parseT(a), e: parseT(c.trim().split(' ')[0]), t: L.slice(i + 1).join(' ') }; }).filter(Boolean);
  renderList(); draw(); setExportEnabled();
};
function setExportEnabled() { const on = segs.length > 0; $('exp').disabled = !on; $('srt').disabled = !on; $('vtt').disabled = !on; }

/* ---------- editor list ---------- */
function renderList() {
  const L = $('list'); L.innerHTML = ''; $('cnt').textContent = segs.length ? segs.length + ' كابشن' : '';
  if (!segs.length) { L.innerHTML = '<div class="note">هيظهر النص هنا بعد الكتابة التلقائية.</div>'; return; }
  segs.forEach((g, i) => {
    const d = document.createElement('div'); d.className = 'seg'; d.id = 'seg' + i;
    d.innerHTML = `<div class="t"><input value="${fmt(g.s)}" data-k="s"><span>←</span><input value="${fmt(g.e)}" data-k="e"><button class="sec" data-a="go">▶</button><button class="sec" data-a="merge">دمج مع اللي بعده</button><button class="sec" data-a="del">حذف</button></div><textarea></textarea>`;
    const ta = d.querySelector('textarea'); ta.value = g.t;
    ta.oninput = () => { g.t = ta.value; draw(); };
    d.querySelectorAll('input').forEach((inp) => inp.onchange = () => { const x = parseT(inp.value); if (!isNaN(x)) g[inp.dataset.k] = x; inp.value = fmt(g[inp.dataset.k]); draw(); });
    d.querySelector('[data-a=go]').onclick = () => { v.currentTime = g.s + 0.01; draw(); };
    d.querySelector('[data-a=del]').onclick = () => { segs.splice(i, 1); renderList(); draw(); setExportEnabled(); };
    d.querySelector('[data-a=merge]').onclick = () => { if (segs[i + 1]) { g.t += ' ' + segs[i + 1].t; g.e = segs[i + 1].e; segs.splice(i + 1, 1); renderList(); draw(); } };
    L.appendChild(d);
  });
}
$('add').onclick = () => { const t = v.currentTime || 0; segs.push({ s: t, e: t + 2, t: 'نص جديد' }); segs.sort((a, b) => a.s - b.s); renderList(); draw(); setExportEnabled(); };

/* ---------- caption drawing ---------- */
function style() { return { font: $('font').value, size: +$('size').value / 100, pos: +$('pos').value / 100, col: $('col').value, strk: $('strk').value, sw: +$('sw').value, bgm: $('bgm').value, bgc: $('bgc').value, bga: +$('bga').value / 100, bold: $('bold').value, hl: $('hl').value === '1', hlc: $('hlc').value }; }
function rgba(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${n >> 8 & 255},${n & 255},${a})`; }
function wrap(ctx, text, maxW) { const words = text.split(' '); const lines = []; let cur = []; for (const w of words) { const t = [...cur, w].join(' '); if (cur.length && ctx.measureText(t).width > maxW) { lines.push(cur); cur = [w]; } else cur.push(w); } if (cur.length) lines.push(cur); return lines; }
function drawCaption(ctx, W, H, t, st) {
  const g = segs.find((x) => t >= x.s && t < x.e); if (!g || !g.t.trim()) return;
  const fs = Math.round(H * st.size); ctx.save();
  ctx.font = `${st.bold} ${fs}px "${st.font}", Cairo, sans-serif`; ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  const lines = wrap(ctx, g.t.trim(), W * 0.88), lh = fs * 1.45;
  let y = H - H * st.pos - (lines.length - 1) * lh / 2 - lh / 2; y += lh / 2;
  const tot = g.t.replace(/\s/g, '').length || 1; const prog = (t - g.s) / (g.e - g.s); let acc = 0; const hlTarget = prog * tot;
  if (st.bgm === 'box') {
    const mw = Math.max(...lines.map((l) => ctx.measureText(l.join(' ')).width)); const pad = fs * 0.35;
    ctx.fillStyle = rgba(st.bgc, st.bga); const x = W / 2 - mw / 2 - pad, yy = y - lh / 2 - pad * 0.2, w = mw + pad * 2, h = lh * lines.length + pad * 0.4, r = fs * 0.3;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, yy, w, h, r) : ctx.rect(x, yy, w, h); ctx.fill();
  }
  lines.forEach((l, i) => {
    const ly = y + i * lh, text = l.join(' ');
    if (st.sw > 0) { ctx.strokeStyle = st.strk; ctx.lineWidth = fs * st.sw / 40; ctx.strokeText(text, W / 2, ly); }
    ctx.fillStyle = st.col; ctx.fillText(text, W / 2, ly);
    if (st.hl) { // redraw the current word in highlight colour (proportional timing)
      let pos = 0; for (let k = 0; k < l.length; k++) { const wl = l[k].length; if (hlTarget >= acc && hlTarget < acc + wl) { pos = k; break; } acc += wl; if (k === l.length - 1) pos = -1; }
      if (pos >= 0) {
        const full = ctx.measureText(text).width; const before = l.slice(0, pos).join(' '); const wd = l[pos];
        // RTL: words earlier in the array sit on the right
        const bw = before ? ctx.measureText(before + ' ').width : 0; const ww = ctx.measureText(wd).width;
        const right = W / 2 + full / 2 - bw; ctx.textAlign = 'right'; ctx.fillStyle = st.hlc; ctx.fillText(wd, right, ly); ctx.textAlign = 'center';
      }
    }
  });
  ctx.restore();
}
function draw() { if (!ov.width) return; const c = ov.getContext('2d'); c.clearRect(0, 0, ov.width, ov.height); drawCaption(c, ov.width, ov.height, v.currentTime, style()); }
['font','size','pos','col','strk','sw','bgm','bgc','bga','bold','hl','hlc'].forEach((id) => $(id).oninput = () => { if (id === 'font') document.fonts.load(`700 30px "${$('font').value}"`, 'مرحبا').then(draw); draw(); });
$('font').value = 'Cairo';

/* ---------- player ---------- */
$('play').onclick = () => { if (v.paused) v.play(); else v.pause(); };
v.onplay = () => $('play').textContent = '❚❚ إيقاف'; v.onpause = () => $('play').textContent = '▶ تشغيل';
$('seek').oninput = () => { v.currentTime = v.duration * $('seek').value / 1000; draw(); };
function tick() { if (v.duration) { $('seek').value = v.currentTime / v.duration * 1000; $('tm').textContent = fmt(v.currentTime).slice(3, 8) + ' / ' + fmt(v.duration).slice(3, 8); }
  draw(); const i = segs.findIndex((x) => v.currentTime >= x.s && v.currentTime < x.e);
  if (i !== active) { active = i; document.querySelectorAll('.seg.act').forEach((e) => e.classList.remove('act')); const el = $('seg' + i); if (el) { el.classList.add('act'); if (!v.paused) el.scrollIntoView({ block: 'nearest' }); } }
  requestAnimationFrame(tick); }
tick();

/* ---------- export (burn captions into video) ---------- */
$('exp').onclick = async () => {
  if (!segs.length || !file) return; $('exp').disabled = true; v.pause();
  const st = style(); await document.fonts.load(`${st.bold} 30px "${st.font}"`, 'مرحبا');
  const sc = Math.min(1, 1920 / Math.max(v.videoWidth, v.videoHeight));
  const W = Math.round(v.videoWidth * sc / 2) * 2, H = Math.round(v.videoHeight * sc / 2) * 2;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d');
  const ac = new (window.AudioContext || window.webkitAudioContext)(); const src = ac.createMediaElementSource(v); const dst = ac.createMediaStreamDestination(); src.connect(dst);
  const stream = cv.captureStream(30); dst.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
  const types = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.4d002a,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc3,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const mt = types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)); if (!mt) { $('emsg').textContent = 'المتصفح مش بيدعم التصدير. استخدم Chrome أو Safari حديث.'; $('exp').disabled = false; return; }
  const rec = new MediaRecorder(stream, { mimeType: mt, videoBitsPerSecond: Math.min(16e6, Math.max(4e6, W * H * 6)) }); const parts = []; rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const done = new Promise((r) => rec.onstop = r);
  v.currentTime = 0; await new Promise((r) => { v.onseeked = r; }); v.onseeked = null;
  rec.start(500); await v.play(); $('emsg').textContent = 'بيتصدّر... سيب الصفحة مفتوحة';
  const loop = () => { if (v.ended || v.paused && v.currentTime >= v.duration - 0.05) return; c.drawImage(v, 0, 0, W, H); drawCaption(c, W, H, v.currentTime, st); $('eb').style.width = (v.currentTime / v.duration * 100) + '%'; requestAnimationFrame(loop); };
  loop();
  await new Promise((r) => { v.onended = r; });
  c.drawImage(v, 0, 0, W, H); drawCaption(c, W, H, v.duration - 0.01, st); await new Promise((r) => setTimeout(r, 400));
  rec.stop(); await done; v.onended = null; $('eb').style.width = '100%';
  const ext = mt.includes('mp4') ? 'mp4' : 'webm'; const blob = new Blob(parts, { type: mt.split(';')[0] });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'captioned.' + ext; a.click();
  $('emsg').innerHTML = `خلص ✓ (${ext.toUpperCase()}، ${(blob.size / 1048576).toFixed(1)}MB). <a style="color:#22c1a1" href="${a.href}" download="captioned.${ext}">اضغط هنا لو التحميل ما بدأش</a>`;
  try { ac.close(); } catch {} v.currentTime = 0; $('exp').disabled = false;
};

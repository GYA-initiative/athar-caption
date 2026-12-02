import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2';
env.allowLocalModels = false;
try { if (self.crossOriginIsolated) env.backends.onnx.wasm.numThreads = Math.min(4, self.navigator.hardwareConcurrency || 2); } catch (e) {}
let asr = null, loadedKey = '';
const post = (m) => self.postMessage(m);

async function load(model, device) {
  const key = model + '|' + device;
  if (asr && loadedKey === key) return;
  asr = null;
  const big = model.includes('large');
  const dtype = device === 'webgpu' ? { encoder_model: 'fp16', decoder_model_merged: 'q4' } : 'q8';
  const files = {};
  asr = await pipeline('automatic-speech-recognition', model, {
    device, dtype,
    progress_callback: (p) => {
      if (p.status === 'progress' && p.file) {
        files[p.file] = { l: p.loaded, t: p.total };
        let l = 0, t = 0;
        for (const k in files) { l += files[k].l; t += files[k].t; }
        post({ type: 'dl', loaded: l, total: t });
      }
    },
  });
  loadedKey = key;
}

async function transcribe(d, device) {
  await load(d.model, device);
  post({ type: 'device', device });
  post({ type: 'status', text: 'بيكتب الكلام من الفيديو...' });
  let n = 0;
  for (const [a, b] of d.wins) {
    const opts = { return_timestamps: true, task: 'transcribe' };
    if (d.lang && d.lang !== 'auto') opts.language = d.lang;
    const out = await asr(d.audio.subarray(a, b), opts);
    n++;
    post({ type: 'part', chunks: out.chunks || [{ text: out.text, timestamp: [0, (b - a) / 16000] }], offset: a / 16000, done: n, total: d.wins.length });
  }
}
self.onmessage = async (e) => {
  const d = e.data;
  if (d.type !== 'run') return;
  try {
    post({ type: 'status', text: 'تحميل النموذج (أول مرة فقط، بعدها بيتخزن في المتصفح)...' });
    try { await transcribe(d, d.device); }
    catch (err) {
      if (d.device === 'webgpu') { post({ type: 'status', text: 'كارت الشاشة مش مدعوم عندك، بشغل على المعالج...' }); asr = null; await transcribe(d, 'wasm'); }
      else throw err;
    }
    post({ type: 'done' });
  } catch (err) {
    post({ type: 'error', message: String(err && err.message || err) });
  }
};

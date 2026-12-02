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
  const total = Math.max(1, Math.ceil(d.audio.length / 16000 / 20));
  let done = 0;
  const opts = {
    return_timestamps: true, chunk_length_s: 30, stride_length_s: 5, task: 'transcribe',
    chunk_callback: () => { done++; post({ type: 'prog', value: Math.min(0.98, done / total) }); },
  };
  if (d.lang && d.lang !== 'auto') opts.language = d.lang;
  return await asr(d.audio, opts);
}
self.onmessage = async (e) => {
  const d = e.data;
  if (d.type !== 'run') return;
  try {
    let out;
    post({ type: 'status', text: 'تحميل النموذج (أول مرة فقط، بعدها بيتخزن في المتصفح)...' });
    try { out = await transcribe({ ...d, audio: d.audio }, d.device); }
    catch (err) {
      if (d.device === 'webgpu') { post({ type: 'status', text: 'كارت الشاشة مش مدعوم عندك، بشغل على المعالج...' }); asr = null; out = await transcribe(d, 'wasm'); }
      else throw err;
    }
    post({ type: 'done', chunks: out.chunks || [{ text: out.text, timestamp: [0, d.audio.length / 16000] }] });
  } catch (err) {
    post({ type: 'error', message: String(err && err.message || err) });
  }
};

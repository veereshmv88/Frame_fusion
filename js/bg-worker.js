/**
 * ============================================================
 * Background Removal Web Worker (js/bg-worker.js)
 * Runs @imgly/background-removal off the main thread so the phone UI never freezes.
 * Reports both download (fetch) and inference (compute) progress stages.
 * ============================================================
 */
let removeBgFn = null;

async function ensureLibrary() {
  if (!removeBgFn) {
    self.postMessage({ id: 0, type: 'status', stage: 'loading-lib' });
    const mod = await import('https://esm.sh/@imgly/background-removal@1.5.5');
    removeBgFn = mod.removeBackground;
  }
  return removeBgFn;
}

self.onmessage = async (e) => {
  const { id, action, blob, model } = e.data;

  try {
    const removeBackground = await ensureLibrary();
    const chosenModel = model || 'medium';

    if (action === 'preload') {
      const tiny = new OffscreenCanvas(2, 2);
      const tinyBlob = await tiny.convertToBlob({ type: 'image/png' });
      await removeBackground(tinyBlob, {
        model: chosenModel,
        progress: (key, current, total) => {
          if (total > 0) {
            self.postMessage({ id, type: 'progress', key, pct: Math.round((current / total) * 100) });
          }
        }
      });
      self.postMessage({ id, type: 'preloaded' });
      return;
    }

    if (action === 'remove') {
      self.postMessage({ id, type: 'progress', key: 'init', pct: 5 });
      const resultBlob = await removeBackground(blob, {
        model: chosenModel,
        progress: (key, current, total) => {
          if (total > 0) {
            self.postMessage({ id, type: 'progress', key, pct: Math.round((current / total) * 100) });
          }
        }
      });
      self.postMessage({ id, type: 'done', blob: resultBlob });
    }
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err.message || 'Worker background removal failed' });
  }
};

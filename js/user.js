/**
 * ============================================================
 * Sticker Creator - Redesigned User Page (js/user.js)
 * Preserves 100% of Supabase, Web Worker, SW, WebP & Retry logic;
 * adds Welcome screen flow, top-bar step navigation, dark mode,
 * draggable bottom sheet, and celebration confetti.
 * ============================================================
 */

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'];
const isLowEndDevice = (navigator.deviceMemory && navigator.deviceMemory <= 2) ||
                       (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);
const MAX_AI_IMAGE_DIM = isLowEndDevice ? 640 : 1024;
const AI_MODEL_SIZE = isLowEndDevice ? 'small' : 'medium';
const CANVAS_SIZE = 340;

const $ = (id) => document.getElementById(id);

function getDeviceId() {
  let id = localStorage.getItem('sticker_device_id');
  if (!id) {
    id = 'dev_' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    localStorage.setItem('sticker_device_id', id);
  }
  return id;
}

const state = {
  settings: { event_name: 'Club Sticker Studio', theme_color: '#FF6B2C', logo_url: '', creation_open: true },
  quotes: [],
  selectedCategory: 'All',
  selectedQuote: null,
  originalImg: null,
  cutoutImg: null,
  keepOriginal: false,
  brushMode: 'erase',
  brushSize: 24,
  brushHistory: [],
  shape: 'freecut',
  bgType: 'transparent',
  undoStack: [],
  redoStack: [],
  isRestoringHistory: false,
  isSubmitting: false,
  pendingUpload: null,
  currentStep: 1
};

let sb = null;
let fCanvas = null;
let bgLayer = null;
let borderLayer = null;
let subjectObj = null;
let quoteGroup = null;
let rafPending = false;
let bgWorker = null;
let workerJobId = 0;
const workerCallbacks = new Map();

// ==========================================
// 1. Dark Mode Toggle & Service Worker
// ==========================================
(function initTheme() {
  if (localStorage.getItem('sticker_ui_theme') === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
  $('btnThemeToggle').addEventListener('click', () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    if (isDark) {
      document.documentElement.removeAttribute('data-theme');
      localStorage.setItem('sticker_ui_theme', 'light');
    } else {
      document.documentElement.setAttribute('data-theme', 'dark');
      localStorage.setItem('sticker_ui_theme', 'dark');
    }
  });
})();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

function initBgWorker() {
  if (typeof Worker === 'undefined') return;
  try {
    bgWorker = new Worker('/js/bg-worker.js', { type: 'module' });
    bgWorker.onmessage = (e) => {
      const { id, type, pct, key, blob, message } = e.data;
      const cb = workerCallbacks.get(id);
      if (!cb) return;
      if (type === 'progress' && cb.onProgress) cb.onProgress(pct, key);
      if (type === 'preloaded' || type === 'done') {
        workerCallbacks.delete(id);
        cb.resolve(blob);
      }
      if (type === 'error') {
        workerCallbacks.delete(id);
        cb.reject(new Error(message));
      }
    };
    runWorkerTask('preload', null, (pct) => {
      $('preloadBadge').textContent = `AI ${pct}%`;
    }).then(() => {
      $('preloadBadge').textContent = 'AI Ready';
    }).catch(() => {
      $('preloadBadge').textContent = 'Ready';
    });
  } catch (_) {
    bgWorker = null;
  }
}

function runWorkerTask(action, blob, onProgress) {
  return new Promise((resolve, reject) => {
    if (!bgWorker) return reject(new Error('Web Worker unavailable'));
    const id = ++workerJobId;
    workerCallbacks.set(id, { resolve, reject, onProgress });
    bgWorker.postMessage({ id, action, blob, model: AI_MODEL_SIZE });
  });
}

// ==========================================
// 2. Navigation, Helpers & Realtime Settings
// ==========================================
function scheduleCanvasRender() {
  if (!fCanvas || rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    fCanvas.renderAll();
    rafPending = false;
  });
}

function debounce(fn, delay = 60) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

function showError(msg) {
  const el = $('errorAlert');
  el.textContent = msg;
  el.classList.add('visible');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  setTimeout(() => el.classList.remove('visible'), 6000);
}

function updateOnlineBanner() {
  $('offlineBanner').style.display = navigator.onLine ? 'none' : 'flex';
}
window.addEventListener('online', () => { updateOnlineBanner(); initApp(); });
window.addEventListener('offline', updateOnlineBanner);
$('btnRetryConnection').addEventListener('click', () => initApp());

function goToStep(stepNum) {
  state.currentStep = stepNum;
  document.querySelectorAll('.step-section').forEach((s) => s.classList.remove('active'));
  $(`step${stepNum}`).classList.add('active');

  // Top bar: back button & "1 of 4" badge on screens 2..5; hide My Stickers during steps 2..4 so topbar never crowds
  $('btnTopBack').style.display = (stepNum > 1 && stepNum < 5) ? 'inline-flex' : 'none';
  $('btnMyStickers').style.display = (stepNum === 1 || stepNum === 5) ? 'inline-flex' : 'none';
  if (stepNum === 1) {
    $('stepBadge').style.display = 'none';
  } else {
    $('stepBadge').style.display = 'inline-block';
    $('stepBadge').textContent = `${stepNum - 1} of 4`;
  }

  $('appShell').classList.toggle('wide-welcome', stepNum === 1);
  $('appShell').classList.toggle('wide-editor', stepNum === 4);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

$('btnTopBack').addEventListener('click', () => {
  if (state.currentStep > 1 && state.currentStep < 5) {
    goToStep(state.currentStep - 1);
  }
});

// ==========================================
// 1.5 Participant Profile (Name + USN, Saved Once Per Device)
// ==========================================
function loadSavedProfile() {
  const savedName = (localStorage.getItem('sticker_user_name') || '').trim();
  const savedUsn = (localStorage.getItem('sticker_user_usn') || '').trim();
  if (savedName && savedUsn) {
    $('creatorName').value = savedName;
    $('creatorUsn').value = savedUsn;
    $('savedProfileText').textContent = `${savedName} (${savedUsn})`;
    $('savedProfileBox').style.display = 'flex';
    $('profileInputsBox').style.display = 'none';
  } else {
    $('savedProfileBox').style.display = 'none';
    $('profileInputsBox').style.display = 'block';
  }
}

$('btnEditProfile').addEventListener('click', () => {
  $('savedProfileBox').style.display = 'none';
  $('profileInputsBox').style.display = 'block';
  $('creatorName').focus();
});

$('btnGetStarted').addEventListener('click', () => {
  const name = $('creatorName').value.trim();
  const usn = $('creatorUsn').value.trim().toUpperCase();
  if (!name) {
    $('profileInputsBox').style.display = 'block';
    $('creatorName').focus();
    return showError('Please enter your Full Name.');
  }
  if (!usn || usn.length < 4) {
    $('profileInputsBox').style.display = 'block';
    $('creatorUsn').focus();
    return showError('Please enter a valid USN (e.g. 1MS23CS001).');
  }
  $('creatorUsn').value = usn;
  localStorage.setItem('sticker_user_name', name);
  localStorage.setItem('sticker_user_usn', usn);
  loadSavedProfile();
  goToStep(2);
});

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

async function initApp() {
  updateOnlineBanner();
  sb = window.getSupabaseClient ? window.getSupabaseClient() : null;
  if (!sb) {
    $('configBanner').classList.add('visible');
    return;
  }

  try {
    const [settingsRes, quotesRes] = await Promise.all([
      sb.from('settings').select('*').eq('id', 1).single(),
      sb.from('quotes').select('id, text, category').eq('is_active', true).order('created_at', { ascending: false })
    ]);

    if (settingsRes.error) throw settingsRes.error;
    if (quotesRes.error) throw quotesRes.error;

    if (settingsRes.data) state.settings = settingsRes.data;
    state.quotes = quotesRes.data || [];

    applyEventSettings();
    renderQuotes();
    subscribeSettingsRealtime();
  } catch (err) {
    $('offlineBanner').style.display = 'flex';
    showError('Could not connect to Supabase. Check your network and tap Retry.');
  }
}

function subscribeSettingsRealtime() {
  sb.channel('user-settings-sync')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'settings', filter: 'id=eq.1' }, (payload) => {
      if (payload.new) {
        state.settings = payload.new;
        applyEventSettings();
      }
    })
    .subscribe();
}

function applyEventSettings() {
  const { event_name, logo_url, theme_color, creation_open } = state.settings;
  $('eventName').textContent = event_name || 'Club Sticker Studio';
  document.title = event_name || 'Sticker Creator';

  if (theme_color) document.documentElement.style.setProperty('--theme-color', theme_color);
  if (logo_url) {
    $('eventLogo').src = logo_url;
    $('eventLogo').classList.add('visible');
    $('eventEmoji').style.display = 'none';
  }

  const closed = creation_open === false;
  $('closedBanner').classList.toggle('visible', closed);
  $('btnGetStarted').disabled = closed;
  $('btnChooseGallery').disabled = closed;
  $('btnTakePhoto').disabled = closed;
  if ($('btnSaveSticker')) $('btnSaveSticker').disabled = closed || state.isSubmitting;
}

// ==========================================
// 3. Screen 2: Upload & Resize (<=1024px)
// ==========================================
$('btnChooseGallery').addEventListener('click', () => $('galleryInput').click());
$('btnTakePhoto').addEventListener('click', () => $('cameraInput').click());
$('galleryInput').addEventListener('change', (e) => handleFileSelect(e.target.files[0]));
$('cameraInput').addEventListener('change', (e) => handleFileSelect(e.target.files[0]));

function handleFileSelect(file) {
  if (!file) return;
  if (!sb) return showError('Supabase is not configured in js/config.js.');
  if (!state.settings.creation_open) return showError('Sticker creation is currently closed.');
  if (!ALLOWED_TYPES.includes(file.type)) {
    return showError('Unsupported file type. Please choose PNG, JPG, WEBP, or GIF.');
  }
  if (file.size > MAX_FILE_SIZE) {
    return showError('File is too large! Please choose an image under 10 MB.');
  }

  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = async () => {
      const { resizedImg, resizedBlob } = await resizeImageIfNeeded(img, MAX_AI_IMAGE_DIM);
      state.originalImg = resizedImg;
      state.cutoutImg = null;
      state.keepOriginal = false;
      $('keepOriginalToggle').checked = false;
      runBackgroundRemoval(resizedBlob);
    };
    img.onerror = () => showError('Could not read that image. Try another photo.');
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

function resizeImageIfNeeded(img, maxDim) {
  return new Promise((resolve) => {
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.round(img.width * scale);
    const h = Math.round(img.height * scale);
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    off.getContext('2d').drawImage(img, 0, 0, w, h);
    off.toBlob((blob) => {
      const resizedImg = new Image();
      resizedImg.onload = () => resolve({ resizedImg, resizedBlob: blob });
      resizedImg.src = URL.createObjectURL(blob);
    }, 'image/webp', 0.9);
  });
}

async function runBackgroundRemoval(imageBlob) {
  $('uploadDropCard').style.display = 'none';
  $('bgLoader').style.display = 'block';
  $('cutoutWorkspace').style.display = 'none';

  let currentPct = 5;
  let lastWorkerUpdate = Date.now();
  const setBgProgress = (pct, label) => {
    currentPct = Math.max(currentPct, Math.min(100, Math.round(pct)));
    $('bgProgressBar').style.width = `${currentPct}%`;
    $('bgProgressPct').textContent = `${currentPct}%`;
    if (label) $('bgLoaderText').textContent = label;
  };

  setBgProgress(8, 'Preparing photo...');

  // Smoothly advance inference progress when model is cached or computing on CPU
  const progressTimer = setInterval(() => {
    const idleMs = Date.now() - lastWorkerUpdate;
    if (idleMs > 350 && currentPct < 94) {
      const step = currentPct < 50 ? 4 : currentPct < 80 ? 2 : 1;
      const label = currentPct < 45 ? 'Loading AI model...' : 'Cutting out subject...';
      setBgProgress(currentPct + step, label);
    }
  }, 300);

  try {
    let resultBlob;
    if (bgWorker) {
      resultBlob = await runWorkerTask('remove', imageBlob, (pct, key) => {
        lastWorkerUpdate = Date.now();
        if (key && key.startsWith('fetch')) {
          // Model download stage maps to 10% -> 60%
          setBgProgress(10 + pct * 0.5, `Downloading AI model... ${pct}%`);
        } else if (key && key.startsWith('compute')) {
          // Inference stage maps to 60% -> 95%
          setBgProgress(60 + pct * 0.35, 'Cutting out subject...');
        } else {
          setBgProgress(Math.max(currentPct, pct), 'Removing background...');
        }
      });
    } else {
      const { removeBackground } = await import('https://esm.sh/@imgly/background-removal@1.5.5');
      resultBlob = await removeBackground(imageBlob, {
        model: AI_MODEL_SIZE,
        progress: (key, current, total) => {
          if (total > 0) {
            lastWorkerUpdate = Date.now();
            const pct = Math.round((current / total) * 100);
            setBgProgress(10 + pct * 0.85, 'Removing background...');
          }
        }
      });
    }

    clearInterval(progressTimer);
    setBgProgress(100, 'Cutout complete!');

    const cutout = new Image();
    cutout.onload = () => {
      state.cutoutImg = cutout;
      $('bgLoader').style.display = 'none';
      $('cutoutWorkspace').style.display = 'block';
      initTouchupCanvas();
    };
    cutout.src = URL.createObjectURL(resultBlob);
  } catch (err) {
    clearInterval(progressTimer);
    showError('Auto cutout unavailable—switched to Keep Original Background (you can still use Eraser!).');
    state.cutoutImg = state.originalImg;
    state.keepOriginal = true;
    $('keepOriginalToggle').checked = true;
    $('bgLoader').style.display = 'none';
    $('cutoutWorkspace').style.display = 'block';
    initTouchupCanvas();
  }
}

let origScaledCanvas = null;
let isBrushing = false;

function getTouchupCtx() {
  return $('touchupCanvas').getContext('2d', { willReadFrequently: true });
}

function initTouchupCanvas() {
  const ctx = getTouchupCtx();
  ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
  const src = state.keepOriginal ? state.originalImg : (state.cutoutImg || state.originalImg);
  const scale = Math.min((CANVAS_SIZE - 20) / src.width, (CANVAS_SIZE - 20) / src.height);
  const w = src.width * scale;
  const h = src.height * scale;
  const x = (CANVAS_SIZE - w) / 2;
  const y = (CANVAS_SIZE - h) / 2;
  ctx.drawImage(src, x, y, w, h);

  origScaledCanvas = document.createElement('canvas');
  origScaledCanvas.width = CANVAS_SIZE;
  origScaledCanvas.height = CANVAS_SIZE;
  origScaledCanvas.getContext('2d').drawImage(state.originalImg, x, y, w, h);

  state.brushHistory = [ctx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE)];
  $('brushToolbar').style.display = state.keepOriginal ? 'none' : 'flex';
}

$('keepOriginalToggle').addEventListener('change', (e) => {
  state.keepOriginal = e.target.checked;
  initTouchupCanvas();
});

$('btnBrushErase').addEventListener('click', () => {
  state.brushMode = 'erase';
  $('btnBrushErase').className = 'btn btn-sm btn-accent';
  $('btnBrushRestore').className = 'btn btn-sm btn-secondary';
});

$('btnBrushRestore').addEventListener('click', () => {
  state.brushMode = 'restore';
  $('btnBrushRestore').className = 'btn btn-sm btn-accent';
  $('btnBrushErase').className = 'btn btn-sm btn-secondary';
});

$('brushSize').addEventListener('input', (e) => { state.brushSize = Number(e.target.value); });

$('btnBrushUndo').addEventListener('click', () => {
  if (state.brushHistory.length > 1) {
    state.brushHistory.pop();
    getTouchupCtx().putImageData(state.brushHistory[state.brushHistory.length - 1], 0, 0);
  }
});

function paintBrushAt(x, y) {
  if (state.keepOriginal) return;
  const ctx = getTouchupCtx();
  const r = state.brushSize / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  if (state.brushMode === 'erase') ctx.clearRect(x - r, y - r, r * 2, r * 2);
  else if (origScaledCanvas) ctx.drawImage(origScaledCanvas, 0, 0);
  ctx.restore();
}

const touchupCanvas = $('touchupCanvas');
function getPointerPos(canvas, clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((clientX - rect.left) / rect.width) * canvas.width,
    y: ((clientY - rect.top) / rect.height) * canvas.height
  };
}

touchupCanvas.addEventListener('pointerdown', (e) => {
  if (state.keepOriginal) return;
  isBrushing = true;
  touchupCanvas.setPointerCapture(e.pointerId);
  const pos = getPointerPos(touchupCanvas, e.clientX, e.clientY);
  paintBrushAt(pos.x, pos.y);
});

touchupCanvas.addEventListener('pointermove', (e) => {
  if (!isBrushing) return;
  const pos = getPointerPos(touchupCanvas, e.clientX, e.clientY);
  paintBrushAt(pos.x, pos.y);
});

touchupCanvas.addEventListener('pointerup', () => {
  if (!isBrushing) return;
  isBrushing = false;
  state.brushHistory.push(getTouchupCtx().getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE));
  if (state.brushHistory.length > 20) state.brushHistory.shift();
});

$('btnToStep3').addEventListener('click', () => goToStep(3));

// ==========================================
// 4. Screen 3: Quote Picker
// ==========================================
$('categoryChips').addEventListener('click', (e) => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  document.querySelectorAll('#categoryChips .chip').forEach((c) => c.classList.remove('active'));
  btn.classList.add('active');
  state.selectedCategory = btn.dataset.cat;
  renderQuotes();
});

function renderQuotes() {
  const grid = $('quoteGrid');
  grid.innerHTML = '';

  const noQuoteBtn = document.createElement('button');
  noQuoteBtn.type = 'button';
  noQuoteBtn.className = `quote-card ${state.selectedQuote === null ? 'selected' : ''}`;
  noQuoteBtn.innerHTML = `<span class="quote-badge">Optional</span><div style="font-weight: 700;">No Quote (Photo Only)</div>`;
  noQuoteBtn.onclick = () => { state.selectedQuote = null; renderQuotes(); };
  grid.appendChild(noQuoteBtn);

  const filtered = state.quotes.filter((q) =>
    state.selectedCategory === 'All' || q.category === state.selectedCategory
  );

  filtered.forEach((q) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `quote-card ${state.selectedQuote?.id === q.id ? 'selected' : ''}`;
    card.innerHTML = `<span class="quote-badge">${escapeHtml(q.category)}</span><div style="font-weight: 700;">${escapeHtml(q.text)}</div>`;
    card.onclick = () => { state.selectedQuote = q; renderQuotes(); };
    grid.appendChild(card);
  });
}

$('btnToStep4').addEventListener('click', () => {
  goToStep(4);
  initStickerEditor();
});

// ==========================================
// 5. Screen 4: Editor & Draggable Glass Bottom Sheet
// ==========================================
function toggleEditorSheet(forceExpand) {
  const sheet = $('editorSheet');
  const expanded = forceExpand !== undefined ? forceExpand : !sheet.classList.contains('expanded');
  sheet.classList.toggle('expanded', expanded);
  const toggleBtn = $('btnToggleSheet');
  if (toggleBtn) {
    toggleBtn.style.transform = expanded ? 'rotate(180deg)' : 'rotate(0deg)';
  }
}

$('sheetHandleWrap').addEventListener('click', () => toggleEditorSheet());
$('btnToggleSheet')?.addEventListener('click', () => toggleEditorSheet());

// Reliable drag up/down on both the handle AND the tab bar
let dragStartY = 0;
let dragStartX = 0;
let isDraggingSheet = false;

function onSheetDragStart(clientX, clientY) {
  dragStartX = clientX;
  dragStartY = clientY;
  isDraggingSheet = true;
}

function onSheetDragEnd(clientX, clientY) {
  if (!isDraggingSheet) return;
  isDraggingSheet = false;
  const dy = clientY - dragStartY;
  const dx = Math.abs(clientX - dragStartX);
  // Only trigger if vertical swipe is clear (ignores horizontal tab scrolling)
  if (Math.abs(dy) > 22 && Math.abs(dy) > dx) {
    toggleEditorSheet(dy < 0);
  }
}

['sheetHandleWrap'].forEach((id) => {
  const el = $(id);
  if (!el) return;
  el.addEventListener('pointerdown', (e) => onSheetDragStart(e.clientX, e.clientY));
  el.addEventListener('pointerup', (e) => onSheetDragEnd(e.clientX, e.clientY));
});

const sheetTabsEl = document.querySelector('.sheet-tabs');
if (sheetTabsEl) {
  sheetTabsEl.addEventListener('touchstart', (e) => onSheetDragStart(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
  sheetTabsEl.addEventListener('touchend', (e) => onSheetDragEnd(e.changedTouches[0].clientX, e.changedTouches[0].clientY), { passive: true });
}

// 1-Tap Color Swatches -> sync hidden/compact color input & trigger input event
document.querySelectorAll('.swatch-row').forEach((row) => {
  const targetId = row.dataset.swatchTarget;
  row.querySelectorAll('.swatch-dot').forEach((dot) => {
    dot.addEventListener('click', () => {
      row.querySelectorAll('.swatch-dot').forEach((d) => d.classList.remove('active'));
      dot.classList.add('active');
      const input = $(targetId);
      if (input) {
        input.value = dot.dataset.color;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
  });
});

// Live numeric readout pills on sliders
const sliderReadouts = [
  ['textSize', 'textSizeVal', (v) => `${v}px`],
  ['textStrokeWidth', 'textStrokeVal', (v) => `${v}px`],
  ['textCurve', 'textCurveVal', (v) => `${v}°`],
  ['borderThickness', 'borderThicknessVal', (v) => `${v}px`]
];
sliderReadouts.forEach(([inputId, pillId, fmt]) => {
  const inp = $(inputId);
  const pill = $(pillId);
  if (inp && pill) {
    inp.addEventListener('input', () => { pill.textContent = fmt(inp.value); });
  }
});

// (Swipe/drag handled above via onSheetDragStart/End)

function initStickerEditor() {
  if (!fCanvas) {
    fCanvas = new fabric.Canvas('stickerCanvas', { preserveObjectStacking: true, selection: true });
    setupPinchAndRotateGestures();
    fCanvas.on('object:modified', () => {
      updateDieCutBorder();
      saveUndoSnapshot();
    });
  }

  fCanvas.clear();
  state.undoStack = [];
  state.redoStack = [];
  bgLayer = null;
  borderLayer = null;
  subjectObj = null;
  quoteGroup = null;

  const dataUrl = $('touchupCanvas').toDataURL('image/png');
  fabric.Image.fromURL(dataUrl, (img) => {
    img.set({
      left: CANVAS_SIZE / 2, top: CANVAS_SIZE / 2, originX: 'center', originY: 'center',
      cornerColor: state.settings.theme_color || '#FF6B2C', cornerStyle: 'circle', transparentCorners: false
    });
    subjectObj = img;
    fCanvas.add(subjectObj);
    applyShapeAndBackground();
    applyEffectsToSubject();
    updateDieCutBorder();
    renderQuoteOnCanvas('bottom');
    scheduleCanvasRender();
    saveUndoSnapshot();
  });
}

document.querySelectorAll('.tool-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tool-tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.tool-panel').forEach((p) => p.classList.remove('active'));
    tab.classList.add('active');
    $(tab.dataset.tab).classList.add('active');
  });
});

function updateDieCutBorder() {
  if (!fCanvas || !subjectObj) return;
  if (borderLayer) { fCanvas.remove(borderLayer); borderLayer = null; }

  const thickness = Number($('borderThickness').value);
  if (thickness <= 0) { scheduleCanvasRender(); return; }
  const color = $('borderColor').value;

  if (state.shape !== 'freecut') {
    const shapeObj = createShapeObject(state.shape, 290 + thickness * 2);
    shapeObj.set({
      left: CANVAS_SIZE / 2, top: CANVAS_SIZE / 2, originX: 'center', originY: 'center',
      fill: color, selectable: false, evented: false
    });
    borderLayer = shapeObj;
    fCanvas.add(borderLayer);
    fCanvas.sendToBack(borderLayer);
    if (bgLayer) fCanvas.sendToBack(bgLayer);
    scheduleCanvasRender();
    return;
  }

  const off = document.createElement('canvas');
  off.width = CANVAS_SIZE;
  off.height = CANVAS_SIZE;
  const octx = off.getContext('2d');
  const el = subjectObj.getElement();

  octx.save();
  octx.translate(subjectObj.left, subjectObj.top);
  octx.rotate((subjectObj.angle * Math.PI) / 180);
  octx.scale(subjectObj.scaleX * (subjectObj.flipX ? -1 : 1), subjectObj.scaleY * (subjectObj.flipY ? -1 : 1));
  octx.drawImage(el, -el.width / 2, -el.height / 2);
  octx.restore();

  const sil = document.createElement('canvas');
  sil.width = CANVAS_SIZE;
  sil.height = CANVAS_SIZE;
  const sctx = sil.getContext('2d');
  // 8-direction stamp is 2x faster and visually identical
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    sctx.drawImage(off, Math.cos(a) * thickness, Math.sin(a) * thickness);
  }
  sctx.globalCompositeOperation = 'source-in';
  sctx.fillStyle = color;
  sctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

  // Create Fabric image synchronously from canvas element (no slow toDataURL/fromURL)
  borderLayer = new fabric.Image(sil, { left: 0, top: 0, selectable: false, evented: false });
  fCanvas.add(borderLayer);
  fCanvas.sendToBack(borderLayer);
  if (bgLayer) fCanvas.sendToBack(bgLayer);
  scheduleCanvasRender();
}

const debouncedBorderUpdate = debounce(updateDieCutBorder, 60);
$('borderThickness').addEventListener('input', debouncedBorderUpdate);
$('borderColor').addEventListener('input', debouncedBorderUpdate);

function createShapeObject(shapeName, size = 290) {
  const half = size / 2;
  if (shapeName === 'circle') return new fabric.Circle({ radius: half });
  if (shapeName === 'square') return new fabric.Rect({ width: size, height: size });
  if (shapeName === 'rounded') return new fabric.Rect({ width: size, height: size, rx: 36, ry: 36 });
  if (shapeName === 'heart') {
    const path = 'M 0 -45 C -35 -95, -110 -45, -110 10 C -110 65, -40 100, 0 130 C 40 100, 110 65, 110 10 C 110 -45, 35 -95, 0 -45 Z';
    const p = new fabric.Path(path);
    const scale = size / 240;
    p.set({ scaleX: scale, scaleY: scale });
    return p;
  }
  if (shapeName === 'star') {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? half : half * 0.45;
      const a = (Math.PI / 5) * i - Math.PI / 2;
      pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
    }
    return new fabric.Polygon(pts);
  }
  return new fabric.Rect({ width: CANVAS_SIZE, height: CANVAS_SIZE });
}

document.querySelectorAll('.shape-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.shape-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.shape = btn.dataset.shape;
    applyShapeAndBackground();
    updateDieCutBorder();
    saveUndoSnapshot();
  });
});

document.querySelectorAll('.bg-type-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.bg-type-btn').forEach((b) => { b.className = 'btn btn-sm btn-secondary bg-type-btn'; });
    btn.className = 'btn btn-sm btn-accent bg-type-btn';
    state.bgType = btn.dataset.bg;
    $('bgSolidOpts').style.display = state.bgType === 'solid' ? 'block' : 'none';
    $('bgGradOpts').style.display = state.bgType === 'gradient' ? 'grid' : 'none';
    $('bgPatternOpts').style.display = state.bgType === 'pattern' ? 'block' : 'none';
    applyShapeAndBackground();
  });
});

['bgColor1', 'bgGrad1', 'bgGrad2', 'bgPatternStyle'].forEach((id) => {
  $(id).addEventListener('input', debounce(applyShapeAndBackground, 50));
});

function createPatternCanvas(style) {
  const p = document.createElement('canvas');
  p.width = 40;
  p.height = 40;
  const ctx = p.getContext('2d');
  ctx.fillStyle = '#fff3cd';
  ctx.fillRect(0, 0, 40, 40);
  if (style === 'dots') {
    ctx.fillStyle = '#ff7675';
    ctx.beginPath();
    ctx.arc(10, 10, 5, 0, Math.PI * 2);
    ctx.arc(30, 30, 5, 0, Math.PI * 2);
    ctx.fill();
  } else if (style === 'stripes') {
    ctx.strokeStyle = '#74b9ff';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(-10, 40); ctx.lineTo(40, -10);
    ctx.moveTo(0, 50); ctx.lineTo(50, 0);
    ctx.stroke();
  } else if (style === 'checker') {
    ctx.fillStyle = '#a29bfe';
    ctx.fillRect(0, 0, 20, 20);
    ctx.fillRect(20, 20, 20, 20);
  } else {
    ['#ff7675', '#55efc4', '#74b9ff', '#fdcb6e'].forEach((c, idx) => {
      ctx.fillStyle = c;
      ctx.fillRect((idx * 9 + 4) % 34, (idx * 13 + 6) % 34, 6, 6);
    });
  }
  return p;
}

function applyShapeAndBackground() {
  if (!fCanvas || !subjectObj) return;
  if (bgLayer) { fCanvas.remove(bgLayer); bgLayer = null; }

  if (state.shape === 'freecut') {
    subjectObj.set('clipPath', null);
  } else {
    const clip = createShapeObject(state.shape, 290);
    clip.set({ left: CANVAS_SIZE / 2, top: CANVAS_SIZE / 2, originX: 'center', originY: 'center', absolutePositioned: true });
    subjectObj.set('clipPath', clip);
  }

  if (state.bgType !== 'transparent') {
    const bgShape = state.shape === 'freecut'
      ? new fabric.Rect({ width: CANVAS_SIZE, height: CANVAS_SIZE })
      : createShapeObject(state.shape, 290);

    bgShape.set({ left: CANVAS_SIZE / 2, top: CANVAS_SIZE / 2, originX: 'center', originY: 'center', selectable: false, evented: false });

    if (state.bgType === 'solid') bgShape.set('fill', $('bgColor1').value);
    else if (state.bgType === 'gradient') {
      bgShape.set('fill', new fabric.Gradient({
        type: 'linear',
        coords: { x1: 0, y1: 0, x2: bgShape.width || 290, y2: bgShape.height || 290 },
        colorStops: [{ offset: 0, color: $('bgGrad1').value }, { offset: 1, color: $('bgGrad2').value }]
      }));
    } else if (state.bgType === 'pattern') {
      bgShape.set('fill', new fabric.Pattern({ source: createPatternCanvas($('bgPatternStyle').value), repeat: 'repeat' }));
    }
    bgLayer = bgShape;
    fCanvas.add(bgLayer);
    fCanvas.sendToBack(bgLayer);
  }
  scheduleCanvasRender();
}

function renderQuoteOnCanvas(forcePos) {
  if (!fCanvas) return;
  let prevLeft = CANVAS_SIZE / 2;
  let prevTop = CANVAS_SIZE - 46;
  if (quoteGroup) {
    prevLeft = quoteGroup.left;
    prevTop = quoteGroup.top;
    fCanvas.remove(quoteGroup);
    quoteGroup = null;
  }
  if (!state.selectedQuote) { scheduleCanvasRender(); return; }

  if (forcePos === 'top') prevTop = 44;
  if (forcePos === 'center') prevTop = CANVAS_SIZE / 2;
  if (forcePos === 'bottom') prevTop = CANVAS_SIZE - 46;

  const text = state.selectedQuote.text;
  const fontFamily = $('fontFamily').value;
  const fontSize = Number($('textSize').value);
  const fill = $('textColor').value;
  const stroke = $('textStrokeColor').value;
  const strokeWidth = Number($('textStrokeWidth').value);
  const curve = Number($('textCurve').value);
  const shadow = $('textShadow').checked
    ? new fabric.Shadow({ color: 'rgba(0,0,0,0.45)', blur: 6, offsetX: 2, offsetY: 3 })
    : null;

  if (curve === 0) {
    // Use Textbox so long quotes wrap cleanly onto 2-3 readable lines instead of overflowing
    quoteGroup = new fabric.Textbox(text, {
      left: prevLeft, top: prevTop, originX: 'center', originY: 'center',
      width: CANVAS_SIZE - 32,
      fontFamily, fontSize, fill, stroke, strokeWidth, paintFirst: 'stroke', shadow, textAlign: 'center',
      splitByGrapheme: false
    });
  } else {
    // Clamp arc angle to max 150 degrees so long quotes never loop into a full circle
    const chars = Array.from(text);
    const radius = Math.max(85, 320 - Math.abs(curve) * 2.1);
    const maxArc = Math.PI * 0.85;
    const rawAngle = (chars.length * fontSize * 0.54) / radius;
    const totalAngle = Math.min(maxArc, rawAngle);
    const effectiveFontSize = rawAngle > maxArc
      ? Math.max(10, Math.floor(fontSize * (maxArc / rawAngle)))
      : fontSize;
    const startAngle = -totalAngle / 2;
    const isUp = curve > 0;
    const letterObjs = chars.map((ch, i) => {
      const ratio = chars.length > 1 ? i / (chars.length - 1) : 0.5;
      const angle = startAngle + ratio * totalAngle;
      return new fabric.Text(ch, {
        left: radius * Math.sin(angle),
        top: isUp ? -radius * (1 - Math.cos(angle)) : radius * (1 - Math.cos(angle)),
        originX: 'center', originY: 'center',
        angle: ((isUp ? -angle : angle) * 180) / Math.PI,
        fontFamily, fontSize: effectiveFontSize, fill, stroke, strokeWidth, paintFirst: 'stroke', shadow
      });
    });
    quoteGroup = new fabric.Group(letterObjs, { left: prevLeft, top: prevTop, originX: 'center', originY: 'center' });
  }

  // Auto-fit if still wider than canvas
  const maxTextWidth = CANVAS_SIZE - 24;
  if (quoteGroup.width > maxTextWidth) {
    const fitScale = maxTextWidth / quoteGroup.width;
    quoteGroup.set({ scaleX: fitScale, scaleY: fitScale });
  }

  fCanvas.add(quoteGroup);
  fCanvas.bringToFront(quoteGroup);
  scheduleCanvasRender();
}

const debouncedRenderQuote = debounce(() => renderQuoteOnCanvas(), 50);
['fontFamily', 'textSize', 'textColor', 'textStrokeColor', 'textStrokeWidth', 'textCurve', 'textShadow']
  .forEach((id) => $(id).addEventListener('input', debouncedRenderQuote));

document.querySelectorAll('.text-pos-btn').forEach((btn) => {
  btn.addEventListener('click', () => renderQuoteOnCanvas(btn.dataset.pos));
});

function applyEffectsToSubject() {
  if (!subjectObj) return;
  const scale = Number($('subjScale').value) / 100;
  subjectObj.set({ scaleX: scale, scaleY: scale, angle: Number($('subjRotate').value) });

  if ($('fxGlow').checked) {
    subjectObj.set('shadow', new fabric.Shadow({ color: state.settings.theme_color || '#FF6B2C', blur: 22, offsetX: 0, offsetY: 0 }));
  } else if ($('fxShadow').checked) {
    subjectObj.set('shadow', new fabric.Shadow({ color: 'rgba(0,0,0,0.35)', blur: 12, offsetX: 3, offsetY: 5 }));
  } else {
    subjectObj.set('shadow', null);
  }

  const filters = [];
  const brightness = Number($('fxBrightness').value) / 100;
  const contrast = Number($('fxContrast').value) / 100;
  const saturation = Number($('fxSaturation').value) / 100;
  if (brightness !== 0) filters.push(new fabric.Image.filters.Brightness({ brightness }));
  if (contrast !== 0) filters.push(new fabric.Image.filters.Contrast({ contrast }));
  if (saturation !== 0) filters.push(new fabric.Image.filters.Saturation({ saturation }));

  const preset = $('filterPreset').value;
  if (preset === 'bw') filters.push(new fabric.Image.filters.Grayscale());
  if (preset === 'sepia') filters.push(new fabric.Image.filters.Sepia());
  if (preset === 'vintage') filters.push(new fabric.Image.filters.Vintage());
  if (preset === 'popart') {
    filters.push(new fabric.Image.filters.Contrast({ contrast: 0.4 }));
    filters.push(new fabric.Image.filters.Saturation({ saturation: 0.7 }));
  }

  subjectObj.filters = filters;
  subjectObj.applyFilters();
  scheduleCanvasRender();
}

const debouncedEffects = debounce(applyEffectsToSubject, 90);
['subjScale', 'subjRotate', 'fxBrightness', 'fxContrast', 'fxSaturation', 'filterPreset', 'fxShadow', 'fxGlow']
  .forEach((id) => $(id).addEventListener('input', debouncedEffects));
['subjScale', 'subjRotate'].forEach((id) => $(id).addEventListener('change', updateDieCutBorder));

$('btnFlipX').addEventListener('click', () => {
  if (!subjectObj) return;
  subjectObj.set('flipX', !subjectObj.flipX);
  updateDieCutBorder();
  scheduleCanvasRender();
});

$('btnFlipY').addEventListener('click', () => {
  if (!subjectObj) return;
  subjectObj.set('flipY', !subjectObj.flipY);
  updateDieCutBorder();
  scheduleCanvasRender();
});

document.querySelectorAll('.deco-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!fCanvas) return;
    const deco = new fabric.Text(btn.dataset.deco, {
      left: CANVAS_SIZE / 2 + (Math.random() * 40 - 20),
      top: CANVAS_SIZE / 2 + (Math.random() * 40 - 20),
      originX: 'center', originY: 'center', fontSize: 48
    });
    fCanvas.add(deco);
    fCanvas.setActiveObject(deco);
    scheduleCanvasRender();
    saveUndoSnapshot();
  });
});

$('btnDeleteSelected').addEventListener('click', () => {
  const active = fCanvas?.getActiveObject();
  if (active && active !== subjectObj && active !== quoteGroup) {
    fCanvas.remove(active);
    scheduleCanvasRender();
    saveUndoSnapshot();
  } else {
    showError('Tap an emoji or decoration on the canvas first to delete it.');
  }
});

function saveUndoSnapshot() {
  if (state.isRestoringHistory || !fCanvas) return;
  state.undoStack.push(JSON.stringify(fCanvas.toJSON()));
  if (state.undoStack.length > 20) state.undoStack.shift();
  state.redoStack = [];
}

$('btnUndo').addEventListener('click', () => {
  if (state.undoStack.length <= 1) return;
  state.isRestoringHistory = true;
  state.redoStack.push(state.undoStack.pop());
  fCanvas.loadFromJSON(state.undoStack[state.undoStack.length - 1], () => {
    scheduleCanvasRender();
    state.isRestoringHistory = false;
  });
});

$('btnRedo').addEventListener('click', () => {
  if (state.redoStack.length === 0) return;
  state.isRestoringHistory = true;
  const next = state.redoStack.pop();
  state.undoStack.push(next);
  fCanvas.loadFromJSON(next, () => {
    scheduleCanvasRender();
    state.isRestoringHistory = false;
  });
});

$('btnResetDesign').addEventListener('click', () => {
  $('borderThickness').value = 10;
  $('borderColor').value = '#ffffff';
  $('textCurve').value = 0;
  $('subjScale').value = 100;
  $('subjRotate').value = 0;
  $('fxBrightness').value = 0;
  $('fxContrast').value = 0;
  $('fxSaturation').value = 0;
  $('filterPreset').value = 'none';
  state.shape = 'freecut';
  state.bgType = 'transparent';
  initStickerEditor();
});

function setupPinchAndRotateGestures() {
  const el = fCanvas.upperCanvasEl;
  let initialDist = 0, initialAngle = 0, startScale = 1, startRotation = 0;
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      const target = fCanvas.getActiveObject() || subjectObj;
      if (!target) return;
      const [t1, t2] = e.touches;
      initialDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      initialAngle = (Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX) * 180) / Math.PI;
      startScale = target.scaleX;
      startRotation = target.angle;
    }
  }, { passive: true });

  el.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && initialDist > 0) {
      const target = fCanvas.getActiveObject() || subjectObj;
      if (!target) return;
      const [t1, t2] = e.touches;
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const angle = (Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX) * 180) / Math.PI;
      const newScale = Math.min(3, Math.max(0.25, startScale * (dist / initialDist)));
      target.set({ scaleX: newScale, scaleY: newScale, angle: startRotation + (angle - initialAngle) });
      scheduleCanvasRender();
    }
  }, { passive: true });
}

// ==========================================
// 6. Screen 5: Upload, Confetti & Success
// ==========================================
function launchConfetti() {
  const canvas = $('confettiCanvas');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const ctx = canvas.getContext('2d');
  const colors = ['#FF6B2C', '#B6F03C', '#1A1A1A', '#ECE8FF', '#F59E0B'];
  const parts = Array.from({ length: 65 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * 140,
    w: 7 + Math.random() * 6,
    h: 7 + Math.random() * 6,
    vy: 3 + Math.random() * 4,
    vx: (Math.random() - 0.5) * 3,
    rot: Math.random() * 360,
    color: colors[Math.floor(Math.random() * colors.length)]
  }));

  let frame = 0;
  function tick() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    parts.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.rot += 4;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate((p.rot * Math.PI) / 180);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });
    if (++frame < 110) requestAnimationFrame(tick);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  requestAnimationFrame(tick);
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
}

async function generateStickerAssets() {
  const fullDataUrl = fCanvas.toDataURL({ format: 'png', multiplier: 2 });
  const img = new Image();
  await new Promise((res) => { img.onload = res; img.src = fullDataUrl; });

  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = 680;
  fullCanvas.height = 680;
  fullCanvas.getContext('2d').drawImage(img, 0, 0, 680, 680);

  let fullBlob = await canvasToBlob(fullCanvas, 'image/webp', 0.90);
  let ext = 'webp';
  if (!fullBlob || fullBlob.type !== 'image/webp') {
    fullBlob = await canvasToBlob(fullCanvas, 'image/png', 0.92);
    ext = 'png';
  }

  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 300;
  thumbCanvas.height = 300;
  thumbCanvas.getContext('2d').drawImage(img, 0, 0, 300, 300);
  const thumbBlob = await canvasToBlob(thumbCanvas, `image/${ext}`, 0.80);

  return { fullBlob, thumbBlob, ext };
}

async function retryWithBackoff(fn, attempts = 3) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (err.message && (err.message.includes('Rate limit') || err.message.includes('policy'))) throw err;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, i)));
    }
  }
  throw lastErr;
}

async function performUpload(assets) {
  const { fullBlob, thumbBlob, ext } = assets;
  const baseName = `stk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const fullPath = `${baseName}.${ext}`;
  const thumbPath = `thumbs/${baseName}.${ext}`;

  $('uploadProgressBar').style.width = '40%';
  $('uploadProgressPct').textContent = '40%';
  $('uploadStatusText').textContent = 'Uploading sticker...';

  await retryWithBackoff(async () => {
    const [upFull, upThumb] = await Promise.all([
      sb.storage.from('stickers').upload(fullPath, fullBlob, { contentType: `image/${ext}`, cacheControl: '31536000', upsert: false }),
      sb.storage.from('stickers').upload(thumbPath, thumbBlob, { contentType: `image/${ext}`, cacheControl: '31536000', upsert: false })
    ]);
    if (upFull.error) throw upFull.error;
    if (upThumb.error) throw upThumb.error;
  });

  $('uploadProgressBar').style.width = '80%';
  $('uploadProgressPct').textContent = '80%';
  $('uploadStatusText').textContent = 'Saving to event gallery...';

  const fullUrl = sb.storage.from('stickers').getPublicUrl(fullPath).data.publicUrl;
  const thumbUrl = sb.storage.from('stickers').getPublicUrl(thumbPath).data.publicUrl;
  const name = ($('creatorName').value.trim() || localStorage.getItem('sticker_user_name') || 'Anonymous').slice(0, 50);
  const usn = ($('creatorUsn').value.trim() || localStorage.getItem('sticker_user_usn') || '').toUpperCase().slice(0, 20);
  const creatorLabel = usn ? `${name} (${usn})` : name;

  await retryWithBackoff(async () => {
    const { error } = await sb.from('stickers').insert({
      creator_name: creatorLabel,
      usn,
      quote_id: state.selectedQuote ? state.selectedQuote.id : null,
      image_url: fullUrl,
      thumb_url: thumbUrl,
      device_id: getDeviceId()
    });
    if (error) throw error;
  });

  $('uploadProgressBar').style.width = '100%';
  $('uploadProgressPct').textContent = '100%';

  // Save to local "My Stickers" list so the participant can view & download anytime
  saveToMyStickers({
    url: fullUrl,
    thumbUrl,
    quote: state.selectedQuote ? state.selectedQuote.text : '',
    createdAt: new Date().toISOString()
  });
}

// ==========================================
// 7.5 My Stickers History (Local Device Gallery)
// ==========================================
function getMyStickers() {
  try {
    return JSON.parse(localStorage.getItem('sticker_my_history') || '[]');
  } catch (_) {
    return [];
  }
}

function saveToMyStickers(entry) {
  const list = getMyStickers();
  list.unshift(entry);
  localStorage.setItem('sticker_my_history', JSON.stringify(list.slice(0, 60)));
  updateMyStickersCount();
}

function updateMyStickersCount() {
  const count = getMyStickers().length;
  if ($('myStickersCount')) $('myStickersCount').textContent = count;
}

function openMyStickers() {
  document.querySelectorAll('.step-section').forEach((s) => s.classList.remove('active'));
  $('myStickersSection').classList.add('active');
  $('btnTopBack').style.display = 'none';
  $('stepBadge').style.display = 'none';
  $('appShell').classList.remove('wide-editor');

  const grid = $('myStickersGrid');
  const list = getMyStickers();
  grid.innerHTML = '';

  if (list.length === 0) {
    grid.innerHTML = '<div class="card" style="grid-column: 1 / -1; text-align: center; color: var(--muted);">You haven\'t created any stickers yet. Tap Back to make your first one!</div>';
    return;
  }

  list.forEach((stk, idx) => {
    const item = document.createElement('div');
    item.className = 'sticker-item';
    const timeStr = new Date(stk.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    item.innerHTML = `
      <img class="sticker-thumb checkerboard" src="${stk.thumbUrl || stk.url}" alt="My Sticker" loading="lazy" />
      <div class="sticker-meta">
        <div style="font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
          ${escapeHtml(stk.quote || 'Custom Sticker')}
        </div>
        <div style="color: var(--muted); font-size: 0.72rem; margin-bottom: 8px;">${timeStr}</div>
        <button class="btn btn-sm btn-dark btn-block dl-my-btn" type="button" style="min-height: 36px;">Download</button>
      </div>
    `;
    item.querySelector('.dl-my-btn').onclick = async () => {
      try {
        const res = await fetch(stk.url);
        const blob = await res.blob();
        const ext = stk.url.includes('.webp') ? 'webp' : 'png';
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `my-sticker-${idx + 1}.${ext}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } catch (_) {
        showError('Could not download sticker right now.');
      }
    };
    grid.appendChild(item);
  });
}

$('btnMyStickers').addEventListener('click', openMyStickers);
$('btnViewMyStickers').addEventListener('click', openMyStickers);
$('btnCloseMyStickers').addEventListener('click', () => goToStep(state.currentStep || 1));

$('btnSaveSticker').addEventListener('click', async () => {
  if (!fCanvas || !sb || state.isSubmitting) return;
  if (!state.settings.creation_open) return showError('Sticker creation is currently closed.');

  state.isSubmitting = true;
  $('btnSaveSticker').disabled = true;
  fCanvas.discardActiveObject();
  fCanvas.renderAll();

  goToStep(5);
  $('savingLoader').style.display = 'block';
  $('uploadFailedBox').style.display = 'none';
  $('saveSuccess').style.display = 'none';
  $('uploadProgressBar').style.width = '15%';
  $('uploadProgressPct').textContent = '15%';

  try {
    const assets = await generateStickerAssets();
    state.pendingUpload = assets;

    // Preview only — do NOT auto-download; user can tap Download Sticker if they want
    const previewUrl = URL.createObjectURL(assets.fullBlob);
    $('finalPreviewImg').src = previewUrl;
    $('btnManualDownload').href = previewUrl;
    $('btnManualDownload').download = `my-sticker.${assets.ext}`;

    await performUpload(assets);

    state.pendingUpload = null;
    $('savingLoader').style.display = 'none';
    $('saveSuccess').style.display = 'block';
    launchConfetti();
  } catch (err) {
    $('savingLoader').style.display = 'none';
    $('uploadFailedBox').style.display = 'block';
    $('uploadFailMsg').textContent = err.message || 'Network error while uploading. Your sticker is saved on your phone.';
  } finally {
    state.isSubmitting = false;
    $('btnSaveSticker').disabled = !state.settings.creation_open;
  }
});

$('btnRetryUpload').addEventListener('click', async () => {
  if (!state.pendingUpload) return;
  $('savingLoader').style.display = 'block';
  $('uploadFailedBox').style.display = 'none';
  try {
    await performUpload(state.pendingUpload);
    state.pendingUpload = null;
    $('savingLoader').style.display = 'none';
    $('saveSuccess').style.display = 'block';
    launchConfetti();
  } catch (err) {
    $('savingLoader').style.display = 'none';
    $('uploadFailedBox').style.display = 'block';
    $('uploadFailMsg').textContent = err.message || 'Still unable to reach server.';
  }
});

$('btnBackFromFail').addEventListener('click', () => goToStep(4));

$('btnCreateAnother').addEventListener('click', () => {
  $('galleryInput').value = '';
  $('cameraInput').value = '';
  $('uploadDropCard').style.display = 'block';
  $('bgLoader').style.display = 'none';
  $('cutoutWorkspace').style.display = 'none';
  state.selectedQuote = null;
  renderQuotes();
  goToStep(2);
});

window.addEventListener('DOMContentLoaded', () => {
  loadSavedProfile();
  updateMyStickersCount();
  initBgWorker();
  initApp();
});

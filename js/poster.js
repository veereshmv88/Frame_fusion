/**
 * ============================================================
 * Minimal Poster Upload Page (js/poster.js)
 * Connects to the second Supabase project (getPosterSupabaseClient)
 * ============================================================
 */
const MAX_POSTER_SIZE = 10 * 1024 * 1024;
const ALLOWED_POSTER_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];

const $ = (id) => document.getElementById(id);
let posterSb = null;
let selectedFile = null;

// Dark mode sync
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

function showPosterMsg(msg, isSuccess = false) {
  const errEl = $('posterError');
  const okEl = $('posterSuccess');
  errEl.classList.remove('visible');
  okEl.classList.remove('visible');
  const target = isSuccess ? okEl : errEl;
  target.textContent = msg;
  target.classList.add('visible');
  setTimeout(() => target.classList.remove('visible'), 5000);
}

window.addEventListener('DOMContentLoaded', () => {
  posterSb = window.getPosterSupabaseClient ? window.getPosterSupabaseClient() : null;

  // Auto-fill Name & USN if already saved on device
  const savedName = localStorage.getItem('sticker_user_name') || '';
  const savedUsn = localStorage.getItem('sticker_user_usn') || '';
  if (savedName) $('posterName').value = savedName;
  if (savedUsn) $('posterUsn').value = savedUsn;

  $('btnChoosePoster').addEventListener('click', () => $('posterFileInput').click());

  $('posterFileInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!ALLOWED_POSTER_TYPES.includes(file.type)) {
      return showPosterMsg('Please choose a PNG, JPG, or WEBP image.');
    }
    if (file.size > MAX_POSTER_SIZE) {
      return showPosterMsg('Poster image must be under 10 MB.');
    }

    selectedFile = file;
    $('posterPreview').src = URL.createObjectURL(file);
    $('posterPreview').style.display = 'block';
    $('posterEmptyHint').style.display = 'none';
    $('btnUploadPoster').disabled = false;
  });

  $('btnUploadPoster').addEventListener('click', async () => {
    if (!selectedFile || !posterSb) {
      return showPosterMsg('Please select a poster image first.');
    }

    const name = $('posterName').value.trim().slice(0, 50);
    const usn = $('posterUsn').value.trim().toUpperCase().slice(0, 20);

    if (!name) {
      $('posterName').focus();
      return showPosterMsg('Please enter your Full Name.');
    }
    if (!usn || usn.length < 4) {
      $('posterUsn').focus();
      return showPosterMsg('Please enter a valid USN.');
    }

    $('posterUsn').value = usn;
    localStorage.setItem('sticker_user_name', name);
    localStorage.setItem('sticker_user_usn', usn);

    $('btnUploadPoster').disabled = true;
    $('btnChoosePoster').disabled = true;
    $('posterProgressWrap').style.display = 'block';
    $('posterProgressBar').style.width = '40%';
    $('posterProgressPct').textContent = '40%';

    try {
      const ext = selectedFile.name.split('.').pop() || 'png';
      const fileName = `poster_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

      const { error: upErr } = await posterSb.storage
        .from('posters')
        .upload(fileName, selectedFile, { cacheControl: '31536000', upsert: false });

      if (upErr) throw upErr;

      $('posterProgressBar').style.width = '80%';
      $('posterProgressPct').textContent = '80%';

      const pubUrl = posterSb.storage.from('posters').getPublicUrl(fileName).data.publicUrl;
      const uploaderName = `${name} (${usn})`;

      const { error: insErr } = await posterSb.from('posters').insert({
        uploader_name: uploaderName,
        title: '',
        image_url: pubUrl
      });

      if (insErr) throw insErr;

      $('posterProgressBar').style.width = '100%';
      $('posterProgressPct').textContent = '100%';

      // Show Done screen with uploaded poster preview
      $('posterDoneImg').src = pubUrl;
      $('posterUploadCard').style.display = 'none';
      $('posterDoneCard').style.display = 'block';

      // Reset form inputs in background
      selectedFile = null;
      $('posterFileInput').value = '';
      $('posterPreview').style.display = 'none';
      $('posterEmptyHint').style.display = 'block';
    } catch (err) {
      showPosterMsg(err.message || 'Upload failed. Please try again.');
    } finally {
      $('btnChoosePoster').disabled = false;
      $('btnUploadPoster').disabled = !selectedFile;
      $('posterProgressWrap').style.display = 'none';
    }
  });

  $('btnUploadAnotherPoster').addEventListener('click', () => {
    $('posterDoneCard').style.display = 'none';
    $('posterUploadCard').style.display = 'block';
  });
});

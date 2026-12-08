/**
 * ============================================================
 * Sticker Creator - Redesigned Admin Page (js/admin.js)
 * Preserves 100% of Supabase Auth, RPC stats, Realtime INSERTs,
 * paginated gallery, batched ZIP, and CRUD; adds pill tab switching,
 * quick creation toggle, FAB modal, and dark mode.
 * ============================================================
 */

const $ = (id) => document.getElementById(id);
const PAGE_SIZE = 24;

let sb = null;
let posterSb = null;
let allQuotes = [];
let loadedStickers = [];
let galleryOffset = 0;
let hasMoreStickers = true;
let realtimeChannel = null;
let galleryMode = 'grouped'; // 'grouped' | 'all'
let selectedUsnKey = null;   // when drilling down into one user's stickers

// Dark mode toggle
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

function showAlert(msg, isSuccess = false) {
  const errEl = $('adminAlert');
  const okEl = $('adminSuccess');
  errEl.classList.remove('visible');
  okEl.classList.remove('visible');
  const target = isSuccess ? okEl : errEl;
  target.textContent = msg;
  target.classList.add('visible');
  setTimeout(() => target.classList.remove('visible'), 4500);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

function cleanupRealtime() {
  if (realtimeChannel && sb) {
    sb.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
}

window.addEventListener('beforeunload', cleanupRealtime);

function showLogin() {
  $('loginCard').style.display = 'block';
  $('dashboard').style.display = 'none';
  $('btnLogout').style.display = 'none';
  cleanupRealtime();
}

function showDashboard() {
  $('loginCard').style.display = 'none';
  $('dashboard').style.display = 'block';
  $('btnLogout').style.display = 'inline-flex';
  loadAllDashboardData();
  subscribeRealtimeInserts();
}

// ==========================================
// 1. Auth & Tab Navigation
// ==========================================
window.addEventListener('DOMContentLoaded', async () => {
  sb = window.getSupabaseClient ? window.getSupabaseClient() : null;
  posterSb = window.getPosterSupabaseClient ? window.getPosterSupabaseClient() : null;
  if (!sb) {
    $('configBanner').classList.add('visible');
    $('loginCard').style.display = 'none';
    return;
  }

  const { data: { session } } = await sb.auth.getSession();
  if (session) showDashboard();
  else showLogin();

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawInput = $('adminEmail').value.trim();
    const email = rawInput.includes('@') ? rawInput : `${rawInput}@club.com`;
    const password = $('adminPassword').value;
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) return showAlert(error.message || 'Login failed.');
    $('adminPassword').value = '';
    showDashboard();
  });

  $('btnLogout').addEventListener('click', async () => {
    await sb.auth.signOut();
    showLogin();
  });

  // Pill Tabs (Gallery | Quotes | Upload | Settings)
  document.querySelectorAll('.admin-tabs .chip').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.admin-tabs .chip').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.admin-tab-panel').forEach((p) => p.classList.remove('active'));
      tab.classList.add('active');
      $(tab.dataset.panel).classList.add('active');
    });
  });

  // Add Quote FAB Modal
  $('fabAddQuote').addEventListener('click', () => {
    $('addQuoteModal').style.display = 'flex';
    $('newQuoteText').focus();
  });
  $('btnCloseQuoteModal').addEventListener('click', () => { $('addQuoteModal').style.display = 'none'; });
  $('addQuoteModal').addEventListener('click', (e) => {
    if (e.target.id === 'addQuoteModal') $('addQuoteModal').style.display = 'none';
  });

  // Lightbox
  $('btnCloseLightbox').addEventListener('click', () => { $('stickerLightbox').style.display = 'none'; });
  $('lightboxStage')?.addEventListener('click', (e) => {
    if (e.target.id === 'lightboxStage') $('stickerLightbox').style.display = 'none';
  });
  $('btnLightboxDownload')?.addEventListener('click', async () => {
    const src = $('lightboxImg').src;
    if (!src) return;
    const res = await fetch(src);
    const blob = await res.blob();
    const ext = src.includes('.webp') ? 'webp' : 'png';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `download_${Date.now()}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
});

// ==========================================
// 2. Dashboard Data, RPC Stats & Realtime INSERTs
// ==========================================
async function loadAllDashboardData() {
  await Promise.all([loadSettings(), loadQuotes(), loadStats(), resetAndLoadGallery(), loadPosters()]);
}

async function loadStats() {
  const { data, error } = await sb.rpc('get_sticker_stats');
  if (error || !data || !data[0]) return;
  const row = data[0];
  $('statTotalStickers').textContent = row.total_stickers ?? 0;
  $('statMostUsedQuote').textContent = row.most_used_count > 0
    ? `${row.most_used_quote} (${row.most_used_count})`
    : 'None yet';
}

function subscribeRealtimeInserts() {
  if (realtimeChannel || !sb) return;
  realtimeChannel = sb
    .channel('stickers-inserts-only')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'stickers' }, (payload) => {
      if (!payload.new) return;
      loadedStickers.unshift(payload.new);
      renderGalleryView();
      const cur = parseInt($('statTotalStickers').textContent || '0', 10);
      $('statTotalStickers').textContent = cur + 1;
    })
    .subscribe();
}

// ==========================================
// 3. Settings & Quick Creation Toggle
// ==========================================
async function loadSettings() {
  const { data, error } = await sb.from('settings').select('*').eq('id', 1).single();
  if (error) return showAlert('Could not load settings: ' + error.message);

  const isOpen = data.creation_open !== false;
  $('setEventName').value = data.event_name || '';
  $('setThemeColor').value = data.theme_color || '#FF6B2C';
  $('setIsOpen').checked = isOpen;
  $('quickCreationToggle').checked = isOpen;
  $('quickStatusLabel').textContent = isOpen ? 'Open' : 'Closed';
  if (data.theme_color) document.documentElement.style.setProperty('--theme-color', data.theme_color);
}

$('quickCreationToggle')?.addEventListener('change', async (e) => {
  const isOpen = e.target.checked;
  $('setIsOpen').checked = isOpen;
  $('quickStatusLabel').textContent = isOpen ? 'Open' : 'Closed';
  const { error } = await sb.from('settings').update({ creation_open: isOpen }).eq('id', 1);
  if (error) return showAlert(error.message);
  showAlert(`Sticker creation ${isOpen ? 'opened' : 'closed'}!`, true);
});

$('settingsForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const isOpen = $('setIsOpen').checked;
  const updates = {
    event_name: $('setEventName').value.trim() || 'Club Sticker Studio',
    theme_color: $('setThemeColor').value,
    creation_open: isOpen
  };

  const logoFile = $('setLogoFile').files[0];
  if (logoFile) {
    if (logoFile.size > 10 * 1024 * 1024) return showAlert('Logo must be under 10 MB.');
    const ext = logoFile.name.split('.').pop() || 'png';
    const path = `logo_${Date.now()}.${ext}`;
    const { error: upErr } = await sb.storage.from('event-assets').upload(path, logoFile, {
      cacheControl: '31536000', upsert: true
    });
    if (upErr) return showAlert('Logo upload failed: ' + upErr.message);
    updates.logo_url = sb.storage.from('event-assets').getPublicUrl(path).data.publicUrl;
  }

  const { error } = await sb.from('settings').update(updates).eq('id', 1);
  if (error) return showAlert('Failed to save settings: ' + error.message);

  $('setLogoFile').value = '';
  $('quickCreationToggle').checked = isOpen;
  $('quickStatusLabel').textContent = isOpen ? 'Open' : 'Closed';
  document.documentElement.style.setProperty('--theme-color', updates.theme_color);
  showAlert('Event settings saved!', true);
});

$('btnRemoveLogo')?.addEventListener('click', async () => {
  const { error } = await sb.from('settings').update({ logo_url: '' }).eq('id', 1);
  if (error) return showAlert(error.message);
  showAlert('Logo removed.', true);
});

// ==========================================
// 4. Quotes Manager
// ==========================================
async function loadQuotes() {
  const { data, error } = await sb.from('quotes').select('*').order('created_at', { ascending: false });
  if (error) return showAlert('Could not load quotes: ' + error.message);
  allQuotes = data || [];
  const activeCount = allQuotes.filter((q) => q.is_active).length;
  $('statQuotesCount').textContent = `${activeCount}/${allQuotes.length}`;
  renderQuotesList();
}

function renderQuotesList() {
  const list = $('quotesList');
  list.innerHTML = '';
  if (allQuotes.length === 0) {
    list.innerHTML = '<div class="card empty-state" style="text-align:center; color: var(--muted);">No quotes yet. Tap + to add one!</div>';
    return;
  }

  allQuotes.forEach((q) => {
    const row = document.createElement('div');
    row.className = 'quote-row';
    row.innerHTML = `
      <div style="flex: 1; min-width: 180px;">
        <span class="quote-badge">${escapeHtml(q.category)}</span>
        <div style="font-weight: 700; ${q.is_active ? '' : 'text-decoration: line-through; opacity: 0.48;'}">
          ${escapeHtml(q.text)}
        </div>
      </div>
      <div style="display: flex; gap: 8px; align-items: center;">
        <label class="switch" title="Enable/Disable">
          <input type="checkbox" class="toggle-chk" ${q.is_active ? 'checked' : ''} />
          <span class="slider"></span>
        </label>
        <button class="icon-circle-btn edit-btn" type="button" title="Edit" style="width: 40px; height: 40px;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
        </button>
        <button class="icon-circle-btn del-btn" type="button" title="Delete" style="width: 40px; height: 40px; color: var(--danger);">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
        </button>
      </div>
    `;

    row.querySelector('.toggle-chk').onchange = async (e) => {
      const { error } = await sb.from('quotes').update({ is_active: e.target.checked }).eq('id', q.id);
      if (error) return showAlert(error.message);
      await loadQuotes();
    };

    row.querySelector('.edit-btn').onclick = async () => {
      const newText = prompt('Edit quote text:', q.text);
      if (newText === null || !newText.trim()) return;
      const newCat = prompt('Category (Funny, Motivational, Club Theme, Love, Custom):', q.category) || q.category;
      const { error } = await sb.from('quotes').update({ text: newText.trim(), category: newCat.trim() }).eq('id', q.id);
      if (error) return showAlert(error.message);
      await loadQuotes();
    };

    row.querySelector('.del-btn').onclick = async () => {
      if (!confirm('Delete this quote?')) return;
      const { error } = await sb.from('quotes').delete().eq('id', q.id);
      if (error) return showAlert(error.message);
      await loadQuotes();
    };

    list.appendChild(row);
  });
}

$('addQuoteForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('newQuoteText').value.trim();
  const category = $('newQuoteCategory').value;
  if (!text) return;
  const { error } = await sb.from('quotes').insert({ text, category, is_active: true });
  if (error) return showAlert(error.message);
  $('newQuoteText').value = '';
  $('addQuoteModal').style.display = 'none';
  showAlert('Quote added!', true);
  await loadQuotes();
});

// ==========================================
// 5. Paginated Gallery, Group-by-USN, Lightbox & Batched ZIP
// ==========================================
async function resetAndLoadGallery() {
  galleryOffset = 0;
  hasMoreStickers = true;
  loadedStickers = [];
  await loadNextGalleryPage();
}

async function loadNextGalleryPage() {
  if (!hasMoreStickers) return;
  // In grouped mode, load up to 1000 so all user groups are accurate
  const pageSize = galleryMode === 'grouped' ? 1000 : PAGE_SIZE;
  const { data, error } = await sb
    .from('stickers')
    .select('id, creator_name, usn, quote_id, image_url, thumb_url, created_at')
    .order('created_at', { ascending: false })
    .range(galleryOffset, galleryOffset + pageSize - 1);

  if (error) return showAlert('Could not load gallery: ' + error.message);

  const rows = data || [];
  loadedStickers = loadedStickers.concat(rows);
  galleryOffset += rows.length;
  hasMoreStickers = rows.length === pageSize;
  $('btnLoadMore').style.display = hasMoreStickers ? 'inline-flex' : 'none';

  renderGalleryView();
}

function getGroupKey(stk) {
  const usn = (stk.usn || '').trim().toUpperCase();
  if (usn) return usn;
  // Fallback for stickers created before usn column or by admin
  return (stk.creator_name || 'Anonymous').trim();
}

function renderGalleryView() {
  const grid = $('galleryGrid');
  grid.innerHTML = '';

  if (loadedStickers.length === 0) {
    $('userDrillHeader').style.display = 'none';
    grid.innerHTML = '<div class="card empty-state" style="grid-column: 1 / -1; text-align: center; color: var(--muted);">No stickers yet. Share your link or QR code!</div>';
    return;
  }

  // Case 1: Drilled into a single USN/user
  if (galleryMode === 'grouped' && selectedUsnKey) {
    const userStickers = loadedStickers.filter((s) => getGroupKey(s) === selectedUsnKey);
    $('userDrillHeader').style.display = 'flex';
    $('drillUserTitle').textContent = userStickers[0]?.creator_name || selectedUsnKey;
    $('drillUserCount').textContent = `${userStickers.length} sticker${userStickers.length === 1 ? '' : 's'}`;
    userStickers.forEach((stk) => grid.appendChild(buildStickerCard(stk)));
    return;
  }

  $('userDrillHeader').style.display = 'none';

  // Case 2: Grouped by USN cards
  if (galleryMode === 'grouped') {
    const groups = new Map();
    loadedStickers.forEach((stk) => {
      const key = getGroupKey(stk);
      if (!groups.has(key)) {
        groups.set(key, { key, label: stk.creator_name || key, usn: stk.usn || '', items: [] });
      }
      groups.get(key).items.push(stk);
    });

    groups.forEach((grp) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'sticker-item';
      card.style.cssText = 'text-align: left; cursor: pointer; padding: 0; font-family: inherit;';
      const preview = grp.items[0]?.thumb_url || grp.items[0]?.image_url || '';
      card.innerHTML = `
        <img class="sticker-thumb checkerboard" src="${preview}" alt="${escapeHtml(grp.label)}" loading="lazy" />
        <div class="sticker-meta">
          <div style="font-weight: 800; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            ${escapeHtml(grp.usn || grp.label)}
          </div>
          <div style="font-size: 0.76rem; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            ${escapeHtml(grp.label)}
          </div>
          <span class="quote-badge" style="margin: 6px 0 0; background: var(--theme-soft); color: var(--theme-color);">
            ${grp.items.length} sticker${grp.items.length === 1 ? '' : 's'}
          </span>
        </div>
      `;
      card.onclick = () => {
        selectedUsnKey = grp.key;
        renderGalleryView();
      };
      grid.appendChild(card);
    });
    return;
  }

  // Case 3: Flat chronological view ("All")
  loadedStickers.forEach((stk) => grid.appendChild(buildStickerCard(stk)));
}

$('btnViewGrouped')?.addEventListener('click', () => {
  galleryMode = 'grouped';
  selectedUsnKey = null;
  $('btnViewGrouped').className = 'btn btn-sm btn-dark';
  $('btnViewGrouped').style.cssText = 'min-height: 34px; padding: 4px 12px;';
  $('btnViewAll').className = 'btn btn-sm btn-secondary';
  $('btnViewAll').style.cssText = 'min-height: 34px; padding: 4px 12px; border: none; background: transparent;';
  resetAndLoadGallery();
});

$('btnViewAll')?.addEventListener('click', () => {
  galleryMode = 'all';
  selectedUsnKey = null;
  $('btnViewAll').className = 'btn btn-sm btn-dark';
  $('btnViewAll').style.cssText = 'min-height: 34px; padding: 4px 12px;';
  $('btnViewGrouped').className = 'btn btn-sm btn-secondary';
  $('btnViewGrouped').style.cssText = 'min-height: 34px; padding: 4px 12px; border: none; background: transparent;';
  resetAndLoadGallery();
});

$('btnBackToGroups')?.addEventListener('click', () => {
  selectedUsnKey = null;
  renderGalleryView();
});

$('btnDownloadUserZip')?.addEventListener('click', async () => {
  if (!selectedUsnKey) return;
  const userStickers = loadedStickers.filter((s) => getGroupKey(s) === selectedUsnKey);
  if (userStickers.length === 0) return;

  const btn = $('btnDownloadUserZip');
  btn.disabled = true;
  btn.textContent = 'Zipping...';
  try {
    const zip = new JSZip();
    await Promise.all(
      userStickers.map(async (stk, idx) => {
        const res = await fetch(stk.image_url);
        const blob = await res.blob();
        const ext = stk.image_url.includes('.webp') ? 'webp' : 'png';
        zip.file(`${idx + 1}_${selectedUsnKey.replace(/[^a-z0-9_-]/gi, '_')}_${stk.id.slice(0, 6)}.${ext}`, blob);
      })
    );
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedUsnKey.replace(/[^a-z0-9_-]/gi, '_')}_stickers.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    showAlert('Failed to create user ZIP: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Download User ZIP';
  }
});

function buildStickerCard(stk) {
  const quoteMap = {};
  allQuotes.forEach((q) => { quoteMap[q.id] = q.text; });

  const item = document.createElement('div');
  item.className = 'sticker-item';
  const timeStr = new Date(stk.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const quoteText = stk.quote_id && quoteMap[stk.quote_id] ? quoteMap[stk.quote_id] : '';
  const thumbSrc = stk.thumb_url || stk.image_url;

  item.innerHTML = `
    <div class="sticker-overlay-actions">
      <button class="mini-icon-btn dl-btn" type="button" title="Download">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
      </button>
      <button class="mini-icon-btn danger del-btn" type="button" title="Delete">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/></svg>
      </button>
    </div>
    <img class="sticker-thumb checkerboard" src="${thumbSrc}" alt="Sticker by ${escapeHtml(stk.creator_name)}" loading="lazy" style="cursor: zoom-in;" />
    <div class="sticker-meta">
      <div style="font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(stk.creator_name)}</div>
      <div style="color: var(--muted); font-size: 0.72rem;">${timeStr}</div>
    </div>
  `;

  item.querySelector('.sticker-thumb').onclick = () => {
    $('lightboxImg').src = stk.image_url;
    $('lightboxImg').classList.add('checkerboard');
    $('lightboxMeta').textContent = `${stk.creator_name}${quoteText ? ` • "${quoteText}"` : ''}`;
    $('stickerLightbox').style.display = 'flex';
  };

  item.querySelector('.dl-btn').onclick = async () => {
    try {
      const res = await fetch(stk.image_url);
      const blob = await res.blob();
      const ext = stk.image_url.includes('.webp') ? 'webp' : 'png';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(stk.creator_name || 'sticker').replace(/[^a-z0-9]/gi, '_')}_${stk.id.slice(0, 6)}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (_) {
      showAlert('Could not download sticker.');
    }
  };

  item.querySelector('.del-btn').onclick = async () => {
    if (!confirm('Delete this sticker permanently?')) return;
    const { error: dbErr } = await sb.from('stickers').delete().eq('id', stk.id);
    if (dbErr) return showAlert(dbErr.message);

    const paths = [];
    const fullPart = stk.image_url.split('/stickers/')[1];
    if (fullPart) paths.push(decodeURIComponent(fullPart));
    if (stk.thumb_url) {
      const thumbPart = stk.thumb_url.split('/stickers/')[1];
      if (thumbPart) paths.push(decodeURIComponent(thumbPart));
    }
    if (paths.length) await sb.storage.from('stickers').remove(paths);

    item.remove();
    await loadStats();
  };

  return item;
}

$('btnLoadMore')?.addEventListener('click', loadNextGalleryPage);
$('btnRefreshGallery')?.addEventListener('click', async () => {
  await Promise.all([loadStats(), resetAndLoadGallery()]);
});

$('btnDownloadZip')?.addEventListener('click', async () => {
  const btn = $('btnDownloadZip');
  btn.disabled = true;
  btn.textContent = 'Fetching...';

  try {
    let allRows = [];
    let from = 0;
    while (true) {
      const { data, error } = await sb
        .from('stickers')
        .select('id, creator_name, image_url')
        .order('created_at', { ascending: false })
        .range(from, from + 999);
      if (error) throw error;
      if (!data || data.length === 0) break;
      allRows = allRows.concat(data);
      if (data.length < 1000) break;
      from += 1000;
    }

    if (allRows.length === 0) return showAlert('No stickers to download yet.');

    const zip = new JSZip();
    const batchSize = 10;
    for (let i = 0; i < allRows.length; i += batchSize) {
      const batch = allRows.slice(i, i + batchSize);
      btn.textContent = `Zipping ${Math.min(i + batchSize, allRows.length)}/${allRows.length}`;
      await Promise.all(
        batch.map(async (stk, idx) => {
          const res = await fetch(stk.image_url);
          const blob = await res.blob();
          const ext = stk.image_url.includes('.webp') ? 'webp' : 'png';
          const safeName = (stk.creator_name || 'sticker').replace(/[^a-z0-9_-]/gi, '_');
          zip.file(`${i + idx + 1}_${safeName}_${stk.id.slice(0, 6)}.${ext}`, blob);
        })
      );
    }

    btn.textContent = 'Building ZIP...';
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'club-stickers.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    showAlert('Failed to create ZIP: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Download All (ZIP)';
  }
});

$('adminUploadForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const file = $('adminStickerFile').files[0];
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) return showAlert('File must be under 10 MB.');

  const ext = file.name.split('.').pop() || 'png';
  const fileName = `admin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
  const { error: upErr } = await sb.storage.from('stickers').upload(fileName, file, { cacheControl: '31536000' });
  if (upErr) return showAlert('Upload failed: ' + upErr.message);

  const pubUrl = sb.storage.from('stickers').getPublicUrl(fileName).data.publicUrl;
  const label = $('adminStickerLabel').value.trim() || 'Admin (Ready-Made)';
  const { error: insErr } = await sb.from('stickers').insert({
    creator_name: label,
    quote_id: null,
    image_url: pubUrl,
    thumb_url: pubUrl
  });
  if (insErr) return showAlert(insErr.message);

  $('adminStickerFile').value = '';
  $('adminStickerLabel').value = '';
  showAlert('Ready-made sticker uploaded!', true);
  await Promise.all([loadStats(), resetAndLoadGallery()]);
});

// ==========================================
// 6. Poster Images Section (2nd Supabase Server)
// ==========================================
$('btnSubUploadSticker')?.addEventListener('click', () => {
  $('btnSubUploadSticker').classList.add('active');
  $('btnSubPosterImages').classList.remove('active');
  $('subUploadSticker').style.display = 'block';
  $('subPosterImages').style.display = 'none';
});

$('btnSubPosterImages')?.addEventListener('click', () => {
  $('btnSubPosterImages').classList.add('active');
  $('btnSubUploadSticker').classList.remove('active');
  $('subUploadSticker').style.display = 'none';
  $('subPosterImages').style.display = 'block';
  loadPosters();
});

$('btnRefreshPosters')?.addEventListener('click', loadPosters);

async function loadPosters() {
  if (!posterSb) return;
  const { data, error } = await posterSb
    .from('posters')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);

  if (error) return showAlert('Could not load posters: ' + error.message);

  const posters = data || [];
  if ($('posterCountBadge')) $('posterCountBadge').textContent = posters.length;

  const grid = $('postersGrid');
  if (!grid) return;
  grid.innerHTML = '';

  if (posters.length === 0) {
    grid.innerHTML = '<div class="card empty-state" style="grid-column: 1 / -1; text-align: center; color: var(--muted);">No poster images uploaded yet. Share poster.html!</div>';
    return;
  }

  posters.forEach((p) => {
    const item = document.createElement('div');
    item.className = 'sticker-item';
    const timeStr = new Date(p.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    item.innerHTML = `
      <div class="sticker-overlay-actions">
        <button class="mini-icon-btn dl-poster-btn" type="button" title="Download">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
        </button>
        <button class="mini-icon-btn danger del-poster-btn" type="button" title="Delete">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/></svg>
        </button>
      </div>
      <img class="sticker-thumb" src="${p.image_url}" alt="${escapeHtml(p.title || p.uploader_name)}" loading="lazy" style="cursor: zoom-in; object-fit: cover; padding: 0;" />
      <div class="sticker-meta">
        <div style="font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(p.uploader_name)}</div>
        ${p.title ? `<div style="color: var(--theme-color); font-size: 0.74rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(p.title)}</div>` : ''}
        <div style="color: var(--muted); font-size: 0.72rem;">${timeStr}</div>
      </div>
    `;

    item.querySelector('.sticker-thumb').onclick = () => {
      $('lightboxImg').src = p.image_url;
      $('lightboxImg').classList.remove('checkerboard');
      $('lightboxMeta').textContent = `${p.uploader_name}${p.title ? ` • ${p.title}` : ''}`;
      $('stickerLightbox').style.display = 'flex';
    };

    item.querySelector('.dl-poster-btn').onclick = async () => {
      const res = await fetch(p.image_url);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `poster_${p.id.slice(0, 6)}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    };

    item.querySelector('.del-poster-btn').onclick = async () => {
      if (!confirm('Delete this poster?')) return;
      const { error: delErr } = await posterSb.from('posters').delete().eq('id', p.id);
      if (delErr) return showAlert(delErr.message);
      const part = p.image_url.split('/posters/')[1];
      if (part) await posterSb.storage.from('posters').remove([decodeURIComponent(part)]);
      item.remove();
      loadPosters();
    };

    grid.appendChild(item);
  });
}

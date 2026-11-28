// ===== Sozlama =====
// Bo'sh qoldiring: sayt birinchi ochilganda o'zi so'raydi va telefonda eslab qoladi.
const SUPABASE_URL = '';
const SUPABASE_KEY = '';

function cfg(value, key, label) {
  let v = (value || localStorage.getItem(key) || '').trim();
  if (!v) {
    v = (prompt(label) || '').trim();
    if (v) localStorage.setItem(key, v);
  }
  return v;
}
const SB_URL = cfg(SUPABASE_URL, 'sb_url', 'Supabase Project URL (https://...supabase.co):').replace(/\/+$/, '');
const SB_KEY = cfg(SUPABASE_KEY, 'sb_key', 'Supabase anon public key:');
if (!SB_URL || !SB_KEY) {
  document.body.innerHTML = '<div class="p-6 text-center space-y-3"><p>Supabase ma\'lumotlari kiritilmadi.</p><button onclick="location.reload()" class="bg-sky-500 text-white rounded-xl px-4 py-2">Qayta urinish</button></div>';
  throw new Error('Supabase sozlanmagan');
}
const sb = supabase.createClient(SB_URL, SB_KEY);

// ===== Holat =====
const $ = id => document.getElementById(id);
const esc = s => (s ?? '').toString().replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hhmm = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dmId = (a, b) => 'dm:' + [a, b].sort().join('|');
const isOnline = u => !!u && Date.now() - new Date(u.last_seen).getTime() < 45000;
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '#';      // javascript: havolalardan himoya
const first = s => ([...(s || '?')][0] || '?').toUpperCase();      // emoji ismlar buzilmasin
const cache = new Map();                                            // javob (reply) uchun xabarlar

let me = localStorage.getItem('chat_name') || '';
let room = null, rooms = [], users = [];
let msgs = new Map();
let pending = null;            // {type:'reply'|'edit', id}
let typChan = null, lastTyping = 0, typTimer = null;
let searching = false, usersLoading = false, qTimer = null, started = false;

const canPost = () => !!room && (room.kind !== 'channel' || room.owner === me);

// ===== Kirish =====
async function login(name) {
  name = name.replace(/\|/g, '').trim().slice(0, 30);
  if (!name) return;
  // "ali" va "Ali" bitta odam bo'lsin
  const ex = await sb.from('chat_users').select('name').ilike('name', name.replace(/[%_\\]/g, '\\$&')).limit(1);
  if (ex.data && ex.data[0]) name = ex.data[0].name;
  const { error } = await sb.from('chat_users').upsert({ name, last_seen: new Date().toISOString() });
  if (error) {
    if (confirm('Xato: ' + error.message + '\n\nSupabase URL/kalit noto\'g\'ri yoki 1-supabase.sql ishga tushirilmagan bo\'lishi mumkin.\n\nURL va kalitni qayta kiritasizmi?')) {
      localStorage.removeItem('sb_url'); localStorage.removeItem('sb_key'); location.reload();
    }
    return;
  }
  me = name;
  localStorage.setItem('chat_name', me);
  start();
}

async function heartbeat() {
  await sb.from('chat_users').upsert({ name: me, last_seen: new Date().toISOString() });
}

async function start() {
  if (started) return;
  started = true;
  $('login').classList.add('hidden');
  $('app').classList.remove('hidden');
  $('me').textContent = me;
  await heartbeat();
  await Promise.all([loadRooms(), loadUsers()]);
  setInterval(heartbeat, 20000);
  setInterval(loadUsers, 20000);
  sb.channel('global')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_messages' }, onMsgChange)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'rooms' }, () => loadRooms())
    .subscribe();
  if (innerWidth >= 768) openRoom(rooms.find(r => r.id === 'general'));
}

// ===== Sidebar =====
async function loadRooms() {
  const { data } = await sb.from('rooms').select('*').order('created_at');
  rooms = data || [];
  renderSidebar();
}

async function loadUsers() {
  if (usersLoading) return;
  usersLoading = true;
  let data = null;
  try { ({ data } = await sb.from('chat_users').select('name,last_seen').order('name')); } catch {}
  usersLoading = false;
  if (!data) return;                                 // tarmoq xatosida eski ro'yxat qoladi
  const seen = new Set();
  users = data.filter(u => {                         // o'zingiz va takrorlar chiqmaydi
    const k = u.name.trim().toLowerCase();
    if (!k || k === me.trim().toLowerCase() || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  renderSidebar();
  updateHeader();
}

function item(id, icon, title, sub, online) {
  return `<button data-rid="${esc(id)}" data-title="${esc(title)}" class="w-full flex items-center gap-3 px-4 py-2 hover:bg-slate-50 text-left">
    <div class="relative w-11 h-11 rounded-full bg-sky-100 text-sky-700 flex items-center justify-center font-semibold shrink-0">${icon}
      ${online ? '<span class="absolute bottom-0 right-0 w-3 h-3 bg-green-500 border-2 border-white rounded-full"></span>' : ''}
    </div>
    <div class="min-w-0"><div class="truncate font-medium">${esc(title)}</div><div class="text-xs text-slate-400 truncate">${esc(sub)}</div></div>
  </button>`;
}

function renderSidebar() {
  $('rooms-list').innerHTML = rooms.map(r =>
    item(r.id, r.kind === 'channel' ? '📢' : '👥', r.title, r.kind === 'channel' ? 'Kanal' : 'Guruh')).join('');
  $('users-list').innerHTML = users.length
    ? users.map(u => item(dmId(me, u.name), esc(first(u.name)), u.name, isOnline(u) ? 'onlayn' : 'oxirgi marta ' + hhmm(u.last_seen), isOnline(u))).join('')
    : '<div class="px-4 py-2 text-sm text-slate-400">Hozircha boshqa foydalanuvchi yo\'q</div>';
}

$('sidebar').addEventListener('click', e => {
  const b = e.target.closest('[data-rid]');
  if (!b) return;
  const id = b.dataset.rid;
  openRoom(rooms.find(r => r.id === id) || { id, kind: 'dm', title: b.dataset.title });
});

// ===== Chat xonasi =====
function updateHeader() {
  if (!room) return;
  let s = room.kind === 'channel' ? 'Kanal' : room.kind === 'group' ? 'Guruh' : '';
  if (room.kind === 'dm') {
    const n = room.id.slice(3).split('|').find(x => x !== me);
    const u = users.find(x => x.name === n);
    s = isOnline(u) ? 'onlayn' : u ? 'oxirgi marta ' + hhmm(u.last_seen) : '';
  }
  $('status').textContent = s;
}

async function openRoom(r) {
  if (!r) return;
  cancelPending();
  room = r;
  msgs.clear();
  searching = false;
  $('searchbar').classList.add('hidden');
  $('q').value = '';
  $('typing').textContent = '';
  $('sidebar').classList.add('hidden');
  $('chatpane').classList.remove('hidden');
  if (innerWidth < 768 && !history.state?.chat) history.pushState({ chat: 1 }, '');   // telefon "Orqaga" tugmasi uchun
  $('title').textContent = r.title;
  updateHeader();
  $('inputbar').classList.toggle('hidden', !canPost());
  $('readonly').classList.toggle('hidden', canPost());
  $('messages').innerHTML = '<p class="ph text-center text-slate-400 mt-8">Yuklanmoqda…</p>';
  if (typChan) sb.removeChannel(typChan);
  typChan = sb.channel('typing:' + r.id)
    .on('broadcast', { event: 'typing' }, ({ payload }) => showTyping(payload.name))
    .subscribe();
  await loadMessages();
  markRead();
}

async function loadMessages() {
  const r = room;
  const { data, error } = await sb.from('chat_messages').select('*').eq('room_id', r.id)
    .order('created_at', { ascending: false }).limit(300);
  if (room !== r || searching) return;
  if (!error) { await fillReplies(data || []); if (room !== r || searching) return; }
  if (error) {
    $('messages').innerHTML = `<p class="ph text-center text-red-500 mt-8">Xato: ${esc(error.message)}</p>`;
    return;
  }
  msgs.clear();
  (data || []).reverse().forEach(m => msgs.set(m.id, m));
  renderAll([...msgs.values()]);
  scrollBottom();
}

function showList() {
  $('chatpane').classList.add('hidden');
  $('sidebar').classList.remove('hidden');
  room = null;
  $('typing').textContent = '';
  cancelPending();
}
$('back').onclick = () => history.state?.chat ? history.back() : showList();
addEventListener('popstate', showList);

// Ilovaga qaytganda (telefon uxlab turgandan keyin) hammasini yangilash
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !started) return;
  heartbeat(); loadUsers(); loadRooms();
  if (room && !searching) loadMessages().then(markRead); else markRead();
});

// ===== Xabarlarni chizish =====
function msgHTML(m) {
  const mine = m.sender === me;
  const rp = m.reply_to ? (msgs.get(m.reply_to) || cache.get(m.reply_to)) : null;
  let body = '';
  if (m.reply_to) {
    body += `<div class="border-l-2 border-sky-500 pl-2 mb-1 text-xs text-slate-500 truncate">${rp ? esc(rp.sender) + ': ' + esc(rp.content || (rp.file_type === 'image' ? '🖼 Rasm' : rp.file_type === 'audio' ? '🎤 Ovozli xabar' : '📎 Fayl')) : '↩️ Xabar'}</div>`;
  }
  if (m.file_url) {
    if (m.file_type === 'image') body += `<img src="${esc(safeUrl(m.file_url))}" class="rounded-lg max-h-64 mb-1" loading="lazy">`;
    else if (m.file_type === 'audio') body += `<audio controls src="${esc(safeUrl(m.file_url))}" class="max-w-full"></audio>`;
    else body += `<a href="${esc(safeUrl(m.file_url))}" target="_blank" rel="noopener" class="underline break-all">📎 ${esc(m.content || 'Fayl')}</a>`;
  }
  if (m.content && m.file_type !== 'file') body += `<div class="whitespace-pre-wrap break-words">${esc(m.content)}</div>`;

  const rx = Object.entries(m.reactions || {}).filter(([, v]) => v.length).map(([e, v]) =>
    `<button data-act="react" data-e="${esc(e)}" class="px-1.5 rounded-full bg-black/10 text-xs ${v.includes(me) ? 'ring-1 ring-sky-500' : ''}">${esc(e)} ${v.length}</button>`).join('');

  const ticks = mine ? (room.kind === 'dm' && m.is_read ? '<span class="text-sky-500">✓✓</span>' : room.kind === 'dm' ? '✓' : '✓') : '';
  const acts = `<div class="acts hidden mt-1 flex flex-wrap gap-3 text-base">
    ${canPost() ? '<button data-act="reply">↩️</button>' : ''}
    ${['👍', '❤️', '😂', '🔥'].map(e => `<button data-act="react" data-e="${e}">${e}</button>`).join('')}
    ${mine && !m.file_url ? '<button data-act="edit">✏️</button>' : ''}
    ${mine ? '<button data-act="del">🗑</button>' : ''}
  </div>`;

  return `<div data-id="${m.id}" class="flex ${mine ? 'justify-end' : ''}">
    <div class="max-w-[85%] md:max-w-[65%] rounded-2xl px-3 py-2 shadow-sm ${mine ? 'bg-sky-100' : 'bg-white'}">
      ${!mine && room.kind !== 'dm' ? `<div class="text-xs font-semibold text-sky-700">${esc(m.sender)}</div>` : ''}
      ${body}
      ${rx ? `<div class="flex flex-wrap gap-1 mt-1">${rx}</div>` : ''}
      <div class="text-[11px] text-slate-400 text-right mt-0.5">${m.edited ? 'tahrirlangan · ' : ''}${hhmm(m.created_at)} ${ticks}</div>
      ${acts}
    </div>
  </div>`;
}

function renderAll(list) {
  $('messages').innerHTML = list.length
    ? list.map(msgHTML).join('')
    : `<p class="ph text-center text-slate-400 mt-8">${searching ? 'Hech narsa topilmadi' : 'Hozircha xabar yo\'q'}</p>`;
}

function scrollBottom() { const b = $('messages'); b.scrollTop = b.scrollHeight; }

async function fillReplies(list) {
  const need = [...new Set(list.map(m => m.reply_to).filter(id => id && !msgs.has(id) && !cache.has(id)))];
  if (!need.length) return;
  const { data } = await sb.from('chat_messages').select('*').in('id', need);
  (data || []).forEach(x => cache.set(x.id, x));
}

function upsertMsg(m) {
  if (!room || m.room_id !== room.id) return;
  msgs.set(m.id, m);
  const box = $('messages');
  const el = box.querySelector(`[data-id="${m.id}"]`);
  if (el) { el.outerHTML = msgHTML(m); return; }      // tahrir/reaksiya qidiruvda ham yangilanadi
  if (searching) return;
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 150;
  box.querySelector('.ph')?.remove();
  box.insertAdjacentHTML('beforeend', msgHTML(m));
  if (near || m.sender === me) scrollBottom();
}

function removeMsg(id) {
  msgs.delete(id);
  $('messages').querySelector(`[data-id="${id}"]`)?.remove();
}

function onMsgChange(p) {
  if (p.eventType === 'DELETE') return removeMsg(p.old.id);
  const m = p.new;
  upsertMsg(m);
  if (p.eventType !== 'INSERT' || m.sender === me) return;
  if (room && m.room_id === room.id) markRead();
  else if (m.room_id.startsWith('dm:') && m.room_id.slice(3).split('|').includes(me)) {
    toast(m.sender + ': ' + (m.content || '📎'));
  }
}

async function markRead() {
  if (!room || room.kind !== 'dm' || document.hidden) return;
  await sb.from('chat_messages').update({ is_read: true })
    .eq('room_id', room.id).neq('sender', me).eq('is_read', false);
}

// ===== Xabar amallari =====
$('messages').addEventListener('click', async e => {
  const wrap = e.target.closest('[data-id]');
  if (!wrap) return;
  const id = +wrap.dataset.id, m = msgs.get(id);
  const btn = e.target.closest('[data-act]');
  if (!btn) {
    if (!e.target.closest('a,audio')) wrap.querySelector('.acts')?.classList.toggle('hidden');
    return;
  }
  if (!m) return;
  const act = btn.dataset.act;
  if (act === 'reply') setPending('reply', id, '↩️ ' + m.sender + ': ' + (m.content || 'Fayl'));
  else if (act === 'edit') { setPending('edit', id, '✏️ Tahrirlash'); $('input').value = m.content || ''; }
  else if (act === 'del') {
    if (!confirm('Xabar o\'chirilsinmi?')) return;
    const { error } = await sb.from('chat_messages').delete().eq('id', id);
    if (error) alert(error.message);
    else {
      removeMsg(id);
      if (m.file_url) sb.storage.from('chat-files').remove([decodeURIComponent(m.file_url.split('/').pop())]);
    }
  } else if (act === 'react') {
    const em = btn.dataset.e, r = { ...(m.reactions || {}) }, set = new Set(r[em] || []);
    set.has(me) ? set.delete(me) : set.add(me);
    r[em] = [...set];
    if (!r[em].length) delete r[em];
    const { data } = await sb.from('chat_messages').update({ reactions: r }).eq('id', id).select().single();
    if (data) upsertMsg(data);
  }
});

function setPending(type, id, text) {
  pending = { type, id };
  $('banner').classList.remove('hidden');
  $('banner-text').textContent = text;
  $('input').focus();
}
function cancelPending() {
  if (pending?.type === 'edit') $('input').value = '';
  pending = null;
  $('banner').classList.add('hidden');
}
$('banner-x').onclick = cancelPending;

// ===== Yuborish =====
async function send() {
  const t = $('input').value.trim();
  if (!t || !canPost()) return;
  $('input').value = '';
  if (pending?.type === 'edit') {
    const id = pending.id;
    cancelPending();
    const { data, error } = await sb.from('chat_messages').update({ content: t, edited: true }).eq('id', id).select().single();
    if (error) { $('input').value = t; return alert(error.message); }
    return upsertMsg(data);
  }
  const row = { room_id: room.id, sender: me, content: t };
  if (pending?.type === 'reply') row.reply_to = pending.id;
  cancelPending();
  const { data, error } = await sb.from('chat_messages').insert(row).select().single();
  if (error) { $('input').value = t; return alert('Yuborilmadi: ' + error.message); }
  upsertMsg(data);
}
$('send').onclick = send;
$('input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) send(); });

// "Yozmoqda..." (Realtime broadcast)
$('input').addEventListener('input', () => {
  if (typChan && Date.now() - lastTyping > 2000) {
    lastTyping = Date.now();
    typChan.send({ type: 'broadcast', event: 'typing', payload: { name: me } });
  }
});
function showTyping(name) {
  $('typing').textContent = name + ' yozmoqda…';
  clearTimeout(typTimer);
  typTimer = setTimeout(() => { $('typing').textContent = ''; }, 3000);
}

// ===== Fayl va ovoz =====
async function sendFile(file, name, r = room) {
  if (!r || (r.kind === 'channel' && r.owner !== me)) return;
  toast('⏳ Yuklanmoqda…');
  const path = Date.now() + '_' + Math.random().toString(36).slice(2, 6) + '_' + (name || file.name).replace(/[^\w.\-]/g, '_');
  const up = await sb.storage.from('chat-files').upload(path, file, { contentType: file.type || 'application/octet-stream' });
  if (up.error) return alert('Yuklanmadi: ' + up.error.message);
  const url = sb.storage.from('chat-files').getPublicUrl(path).data.publicUrl;
  const type = file.type.startsWith('image/') ? 'image' : file.type.startsWith('audio/') ? 'audio' : 'file';
  const { data, error } = await sb.from('chat_messages').insert({
    room_id: r.id, sender: me, file_url: url, file_type: type, content: type === 'file' ? file.name : null
  }).select().single();
  if (error) return alert(error.message);
  upsertMsg(data);
}
$('file').onchange = e => { const f = e.target.files[0]; if (f) sendFile(f); e.target.value = ''; };

let rec = null, chunks = [];
$('mic').onclick = async () => {
  if (rec) { rec.stop(); return; }
  const r = room;                       // yozib bo'lguncha boshqa chatga o'tsangiz ham to'g'ri joyga ketadi
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    rec = new MediaRecorder(stream);
    chunks = [];
    rec.ondataavailable = e => chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      const type = (rec.mimeType || 'audio/webm').split(';')[0];
      rec = null;
      $('mic').classList.remove('bg-red-500', 'text-white', 'animate-pulse');
      const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
      const file = new File([new Blob(chunks, { type })], 'ovoz.' + ext, { type });
      await sendFile(file, file.name, r);
    };
    rec.start();
    $('mic').classList.add('bg-red-500', 'text-white', 'animate-pulse');
  } catch {
    alert('Mikrofonga ruxsat berilmadi');
  }
};

// ===== Qidiruv =====
$('search-btn').onclick = () => {
  const bar = $('searchbar');
  if (bar.classList.contains('hidden')) { bar.classList.remove('hidden'); $('q').focus(); }
  else { bar.classList.add('hidden'); $('q').value = ''; if (searching) { searching = false; loadMessages(); } }
};
$('q').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(doSearch, 350); });
async function doSearch() {
  const q = $('q').value.trim();
  if (!q) { if (searching) { searching = false; loadMessages(); } return; }
  searching = true;
  const r = room;
  const { data } = await sb.from('chat_messages').select('*').eq('room_id', r.id)
    .ilike('content', '%' + q.replace(/[%_\\]/g, '\\$&') + '%')
    .order('created_at', { ascending: false }).limit(100);
  if (!searching || room !== r || $('q').value.trim() !== q) return;
  msgs.clear();
  await fillReplies(data || []);
  (data || []).forEach(m => msgs.set(m.id, m));
  renderAll((data || []).slice().reverse());
}

// ===== Guruh / kanal ochish =====
$('new-room').onclick = () => { $('modal').classList.remove('hidden'); $('rname').focus(); };
$('rname').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) $('rcreate').click(); });
$('rcancel').onclick = () => $('modal').classList.add('hidden');
$('rcreate').onclick = async () => {
  const title = $('rname').value.trim();
  if (!title) return;
  const id = 'r_' + Date.now().toString(36);
  const { error } = await sb.from('rooms').insert({ id, kind: $('rkind').value, title, owner: me });
  if (error) return alert(error.message);
  $('modal').classList.add('hidden');
  $('rname').value = '';
  await loadRooms();
  openRoom(rooms.find(r => r.id === id));
};

// ===== Boshqa =====
function toast(t) {
  const d = $('toast');
  d.textContent = t;
  d.classList.remove('hidden');
  clearTimeout(d._t);
  d._t = setTimeout(() => d.classList.add('hidden'), 3500);
}
$('logout').onclick = () => { localStorage.removeItem('chat_name'); location.reload(); };
$('login-btn').onclick = () => login($('name').value);
$('name').addEventListener('keydown', e => { if (e.key === 'Enter') login($('name').value); });

if (history.state?.chat) history.replaceState(null, '');
if (me) start();

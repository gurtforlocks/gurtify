'use strict';
const $ = id => document.getElementById(id);
const audio = $('audio');
const AUDIUS = 'https://api.audius.co/v1';

// ---------- storage ----------
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('g.' + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem('g.' + k, JSON.stringify(v)); } catch { toast('Storage is full or blocked'); } };
let albums = load('albums', []);
let files = [];

const dbp = new Promise((ok, no) => {
  const r = indexedDB.open('gurtify', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function db(mode, fn) {
  const d = await dbp;
  return new Promise((ok, no) => {
    const tx = d.transaction('files', mode), req = fn(tx.objectStore('files'));
    tx.oncomplete = () => ok(req.result);
    tx.onerror = tx.onabort = () => no(tx.error);
  });
}

// ---------- helpers ----------
let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500);
}
const fmt = s => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const norm = s => (s || '').toLowerCase()
  .replace(/\(.*?\)|\[.*?\]/g, '')
  .replace(/ - .*(remaster|version|edit|mix).*$/, '')
  .replace(/[^\p{L}\p{N}]+/gu, '');
const icon = () => new URL('icon-512.png', location.href).href;
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
const thumb = art => {
  const t = el('div', { className: 'thumb' });
  if (art) t.style.backgroundImage = `url("${encodeURI(art)}")`;
  return t;
};

// ---------- Audius ----------
async function audius(path, params = {}) {
  const q = new URLSearchParams({ app_name: 'gurtify', ...params });
  const key = load('audiusKey', '');
  if (key) q.set('api_key', key);
  const r = await fetch(`${AUDIUS}${path}?${q}`);
  if (!r.ok) throw new Error('Audius error ' + r.status);
  return (await r.json()).data || [];
}
const fromAudius = t => ({
  key: 'a:' + t.id, audiusId: t.id, title: t.title, artist: t.user?.name || 'Unknown',
  art: t.artwork?.['480x480'] || t.artwork?.['150x150'] || '', duration: t.duration
});
const streamUrl = id => {
  const key = load('audiusKey', '');
  return `${AUDIUS}/tracks/${encodeURIComponent(id)}/stream?app_name=gurtify${key ? '&api_key=' + encodeURIComponent(key) : ''}`;
};

// ---------- lists ----------
function renderTracks(ul, tracks) {
  ul.replaceChildren(...tracks.map((t, i) => {
    const li = el('li', {}, thumb(t.art),
      el('div', { className: 'meta' }, el('b', { textContent: t.title }), el('span', { textContent: t.artist })));
    li.dataset.key = t.key;
    li.classList.toggle('current', queue[index]?.key === t.key);
    li.onclick = () => playList(tracks, i);
    return li;
  }));
  if (!tracks.length) ul.append(el('p', { className: 'empty', textContent: 'Nothing here yet.' }));
}

let searchSeq = 0;
async function search(q) {
  const seq = ++searchSeq;
  $('homeTitle').textContent = q ? 'Results' : 'Trending on Audius';
  try {
    const data = await audius(q ? '/tracks/search' : '/tracks/trending', q ? { query: q } : {});
    if (seq === searchSeq) renderTracks($('results'), data.map(fromAudius));
  } catch (e) {
    if (seq === searchSeq) { $('results').replaceChildren(); toast(e.message); }
  }
}

// ---------- queue and playback ----------
let queue = [], index = -1, playToken = 0, objectUrl = '';

function findFile(t) {
  const title = norm(t.title), artist = norm(t.artist);
  return files.find(f => norm(f.title) === title && (!f.artist || !artist || norm(f.artist).includes(artist) || artist.includes(norm(f.artist))));
}

// Turns a track into something playable. Imported tracks: your files first, then Audius.
async function resolve(t) {
  if (t.fileId || t.audiusId) return t;
  const f = findFile(t);
  if (f) { t.fileId = f.id; return t; }
  const hits = await audius('/tracks/search', { query: `${t.artist} ${t.title}` });
  const artist = norm(t.artist), title = norm(t.title);
  const hit = hits.find(h => norm(h.user?.name) === artist && norm(h.title).includes(title));
  if (!hit) return null;
  t.audiusId = hit.id;
  t.duration = hit.duration;
  t.art = t.art || fromAudius(hit).art;
  return t;
}

function playList(list, i) { stopSoundCloud(); queue = list.slice(); index = i; start(); }

async function start(skipped = 0) {
  const token = ++playToken;
  const t = queue[index];
  if (!t) return;
  audio.pause();
  showTrack(t);
  let ok = null;
  try { ok = await resolve(t); } catch (e) { toast(e.message); }
  if (token !== playToken) return;
  if (!ok) {
    toast(`No audio found for "${t.title}". Add the file in Library.`);
    if (skipped < 4 && index < queue.length - 1) { index++; start(skipped + 1); }
    return;
  }
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = '';
  if (t.fileId) {
    const rec = files.find(f => f.id === t.fileId);
    if (!rec) return toast('That file was removed');
    audio.src = objectUrl = URL.createObjectURL(rec.blob);
  } else audio.src = streamUrl(t.audiusId);
  showTrack(t);
  audio.play().catch(() => toast('Tap play to start'));
  // look up the next song early so it can start while the phone is locked
  if (queue[index + 1]) resolve(queue[index + 1]).catch(() => {});
}

function next() { if (sc.on) return sc.widget.next(); if (index < queue.length - 1) { index++; start(); } }
function prev() {
  if (sc.on) return sc.widget.prev();
  if (audio.currentTime > 3 || index <= 0) audio.currentTime = 0;
  else { index--; start(); }
}
const play = () => { sc.on ? sc.widget.play() : audio.play(); };
const pause = () => { sc.on ? sc.widget.pause() : audio.pause(); };
const seekTo = s => { if (sc.on) sc.widget.seekTo(s * 1000); else audio.currentTime = s; };
function toggle() {
  if (sc.on) sc.widget.toggle();
  else if (audio.src) audio.paused ? audio.play() : audio.pause();
}
// what is playing right now, from either player
function nowPlaying() {
  if (sc.on) return sc.track && { t: sc.track, position: sc.position, duration: sc.track.duration, playing: sc.playing };
  const t = queue[index];
  return t && { t, position: audio.currentTime || 0, duration: isFinite(audio.duration) ? audio.duration : t.duration || 0, playing: !audio.paused && !audio.ended };
}

// ---------- SoundCloud (its own official player) ----------
const sc = { on: false, widget: null, track: null, position: 0, playing: false };
const defaultArtists = [
  { name: 'YoungBoy', url: 'https://soundcloud.com/nba-youngboy' },
  { name: 'Quando Rondo', url: 'https://soundcloud.com/quandorondo' }
];
let artists = load('artists', defaultArtists);

function renderArtists() {
  $('artists').replaceChildren(...artists.map(a => el('button', { className: 'btn ghost', textContent: a.name, onclick: () => openSoundCloud(a.url) })));
}
function setPlayIcon(playing) {
  $('playIcon').setAttribute('d', playing ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5l11 7-11 7z');
}
function scChanged(playing) {
  if (!sc.on) return;
  sc.playing = playing;
  setPlayIcon(playing);
  nativeState();
  presence();
}
function scTrack() {
  sc.widget.getCurrentSound(s => {
    if (!sc.on || !s) return;
    sc.track = {
      key: 'sc:' + s.id, title: s.title || 'SoundCloud', artist: s.user?.username || 'SoundCloud',
      art: (s.artwork_url || s.user?.avatar_url || '').replace('-large', '-t500x500'), duration: (s.duration || 0) / 1000
    };
    showTrack(sc.track);
    nativeState();
    presence();
  });
}
function openSoundCloud(url) {
  if (!window.SC) return toast("SoundCloud didn't load. Check your internet.");
  playToken++;
  audio.pause();
  Object.assign(sc, { on: true, track: null, position: 0, playing: false });
  $('sc').hidden = false;
  if (sc.widget) {
    sc.widget.load(url, { auto_play: true, callback: scTrack });
    return;
  }
  $('sc').src = 'https://w.soundcloud.com/player/?' + new URLSearchParams({ url, auto_play: 'true', color: '22c55e' });
  const w = sc.widget = SC.Widget($('sc'));
  const E = SC.Widget.Events;
  w.bind(E.READY, scTrack);
  w.bind(E.PLAY, () => { if (!sc.on) return w.pause(); scTrack(); scChanged(true); });
  w.bind(E.PAUSE, () => scChanged(false));
  w.bind(E.FINISH, () => scChanged(false));
  w.bind(E.SEEK, e => { sc.position = e.currentPosition / 1000; scChanged(sc.playing); });
  w.bind(E.PLAY_PROGRESS, e => {
    if (!sc.on) return;
    const at = e.currentPosition / 1000, d = at - sc.position, length = sc.track?.duration || 0;
    sc.position = at;
    if (d > 0 && d < 2) addListened(d);
    $('now').textContent = fmt(at);
    $('left').textContent = '-' + fmt(length - at);
    if (!seeking && length) $('seek').value = at / length * 1000;
  });
}
function stopSoundCloud() {
  if (!sc.on) return;
  sc.on = false;
  sc.widget?.pause();
}
// drop short share links saved by the earlier version, the player can't open them
artists = artists.filter(a => !a.url.startsWith('https://on.soundcloud.com/'));

function addSoundCloud(link) {
  let u;
  try { u = new URL(link); } catch { u = null; }
  if (!u || !/^((www|m)\.)?soundcloud\.com$/.test(u.hostname) || u.pathname === '/') return toast("That isn't a SoundCloud link");
  const url = 'https://soundcloud.com' + u.pathname.replace(/\/$/, '');
  if (!artists.some(a => a.url === url)) {
    artists.push({ name: url.split('/').at(-1).replace(/[-_]+/g, ' '), url });
    save('artists', artists);
    renderArtists();
  }
  openSoundCloud(url);
}
// the Android app calls this with the full address behind a short link
window.gurtifyResolved = url => url ? addSoundCloud(url) : toast("Couldn't open that short link");

$('scForm').onsubmit = e => {
  e.preventDefault();
  // share text can have words around the link, so pick the link out
  const found = $('scLink').value.match(/(https?:\/\/)?([a-z]+\.)?soundcloud\.com\/[^\s]+/i);
  if (!found) return toast('Paste a SoundCloud link');
  const link = found[0].replace(/^(https?:\/\/)?/i, 'https://');
  $('scLink').value = '';
  if (!/\/\/on\.soundcloud\.com\//i.test(link)) return addSoundCloud(link);
  if (window.Android?.resolve) { toast('Opening link…'); window.Android.resolve(link); }
  else toast('Short link: open it in your browser, then paste the full address');
};

function showTrack(t) {
  $('player').hidden = false;
  $('title').textContent = t.title;
  $('artist').textContent = t.artist;
  $('art').src = t.art || 'icon-192.png';
  document.title = `${t.title} · Gurtify`;
  document.querySelectorAll('.list li').forEach(li => li.classList.toggle('current', li.dataset.key === t.key));
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title, artist: t.artist, album: t.album || 'Gurtify',
      artwork: [{ src: t.art || icon(), sizes: '512x512' }]
    });
  }
}

// ---------- lock screen ----------
// In the Android app the phone's controls are drawn natively.
function nativeState() {
  const n = nowPlaying();
  if (!window.Android || !n) return;
  window.Android.update(n.t.title, n.t.artist, n.t.art || '', n.duration, n.position, n.playing);
}
window.gurtifyControl = (action, seconds) => {
  if (action === 'play') play();
  else if (action === 'pause') pause();
  else if (action === 'next') next();
  else if (action === 'prev') prev();
  else if (action === 'seek') seekTo(seconds);
};
if ('mediaSession' in navigator) {
  const actions = {
    play, pause,
    previoustrack: prev, nexttrack: next,
    seekto: d => seekTo(d.seekTime)
  };
  for (const [name, fn] of Object.entries(actions)) {
    try { navigator.mediaSession.setActionHandler(name, fn); } catch { /* not supported here */ }
  }
}
function positionState() {
  if (!navigator.mediaSession?.setPositionState || !isFinite(audio.duration)) return;
  try {
    navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: audio.playbackRate });
  } catch { /* ignore */ }
}

// ---------- listening time ----------
const today = () => new Date().toLocaleDateString('en-CA');
let listened = load('listened', { total: 0, day: today(), today: 0 });
let lastTick = 0;
function count() {
  const now = audio.currentTime, d = now - lastTick;
  lastTick = now;
  if (!audio.paused && !audio.seeking && d > 0 && d < 2) addListened(d);
}
function addListened(seconds) {
  if (listened.day !== today()) { listened.day = today(); listened.today = 0; }
  listened.total += seconds;
  listened.today += seconds;
}
function stats() {
  $('stats').textContent = `Today: ${Math.floor(listened.today / 60)} min. All time: ${Math.floor(listened.total / 60)} min.`;
}

// ---------- Discord ----------
let rpcTimer;
function preview() {
  const verb = $('rpcType').selectedOptions[0].text;
  $('preview').textContent = `${verb} ${$('rpcName').value.trim() || 'Gurtify'}`;
}
function presence(delay = 600) {
  clearTimeout(rpcTimer);
  rpcTimer = setTimeout(sendPresence, delay);
}
async function sendPresence() {
  if (window.Android) return;
  const n = nowPlaying(), t = n?.t;
  const on = load('rpcOn', false) && load('discordId', '') && n?.playing;
  const body = !on ? { clear: true } : {
    clientId: load('discordId', ''),
    type: Number(load('rpcType', '2')),
    name: load('rpcName', '') || 'Gurtify',
    title: t.title, artist: t.artist, album: t.album || '',
    art: t.art?.startsWith('https://') ? t.art : '',
    position: n.position,
    duration: n.duration,
    minutes: load('rpcMins', false) ? Math.floor(listened.today / 60) : null
  };
  try {
    const r = await fetch('api/presence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    $('discordState').textContent = j.ok ? (body.clear ? 'Ready.' : 'Showing on Discord.') : j.error;
  } catch {
    $('discordState').textContent = 'Needs Gurtify running from your computer (see README).';
  }
}

// ---------- audio events ----------
function playingState() {
  if (sc.on) return;
  const playing = !audio.paused;
  $('playIcon').setAttribute('d', playing ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5l11 7-11 7z');
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  positionState();
  nativeState();
  presence();
}
audio.onplaying = audio.onpause = audio.onseeked = audio.ondurationchange = playingState;
audio.onended = () => { index < queue.length - 1 ? next() : playingState(); };
audio.onerror = () => { if (audio.getAttribute('src')) toast("That song wouldn't load"); };
audio.ontimeupdate = () => {
  if (sc.on) return;
  count();
  $('now').textContent = fmt(audio.currentTime);
  $('left').textContent = '-' + fmt(audio.duration - audio.currentTime || 0);
  if (!seeking) $('seek').value = audio.duration ? audio.currentTime / audio.duration * 1000 : 0;
};
setInterval(() => { save('listened', listened); stats(); }, 5000);
setInterval(() => { if (nowPlaying()?.playing) sendPresence(); }, 30000);

let seeking = false;
$('seek').oninput = () => { seeking = true; };
$('seek').onchange = () => {
  const length = nowPlaying()?.duration;
  if (length) seekTo($('seek').value / 1000 * length);
  seeking = false;
};
$('play').onclick = toggle;
$('next').onclick = next;
$('prev').onclick = prev;

// ---------- local files ----------
async function readTags(file) {
  const out = {};
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (String.fromCharCode(...head.slice(0, 3)) !== 'ID3' || head[3] < 3) return out;
    const sync = a => (a[0] << 21) | (a[1] << 14) | (a[2] << 7) | a[3];
    const size = Math.min(sync(head.slice(6, 10)), 8e6);
    const b = new Uint8Array(await file.slice(10, 10 + size).arrayBuffer());
    const names = { TIT2: 'title', TPE1: 'artist', TALB: 'album', TRCK: 'track' };
    for (let p = 0; p + 10 <= b.length;) {
      const id = String.fromCharCode(...b.slice(p, p + 4));
      const s = b.slice(p + 4, p + 8);
      const len = head[3] === 4 ? sync(s) : new DataView(b.buffer, p + 4, 4).getUint32(0);
      if (!len || id[0] === '\0') break;
      if (names[id]) {
        const enc = ['latin1', 'utf-16', 'utf-16be', 'utf-8'][b[p + 10]] || 'utf-8';
        out[names[id]] = new TextDecoder(enc).decode(b.slice(p + 11, p + 10 + len)).replace(/\0+$/, '').trim();
      }
      p += 10 + len;
    }
  } catch { /* fall back to the file name */ }
  return out;
}
$('files').onchange = async e => {
  let added = 0;
  for (const file of e.target.files) {
    const tags = await readTags(file);
    const base = file.name.replace(/\.[^.]+$/, '').replace(/^\d+[\s._-]+/, '');
    const parts = base.split(' - ');
    const rec = {
      id: `${file.name}:${file.size}`,
      title: tags.title || parts.at(-1),
      artist: tags.artist || (parts.length > 1 ? parts[0] : ''),
      album: tags.album || '', track: parseInt(tags.track) || 0, blob: file
    };
    try { await db('readwrite', s => s.put(rec)); added++; }
    catch { toast('Not enough space for ' + file.name); break; }
  }
  e.target.value = '';
  await loadFiles();
  if (added) toast(`Added ${added} file${added > 1 ? 's' : ''}`);
};
const fromFile = f => ({ key: 'f:' + f.id, fileId: f.id, title: f.title, artist: f.artist || 'Unknown', album: f.album, art: '' });
async function loadFiles() {
  try { files = await db('readonly', s => s.getAll()); } catch { files = []; }
  renderTracks($('fileList'), files.map(fromFile));
}

// ---------- albums ----------
const albumKey = a => norm(a.artist) + '|' + norm(a.name);
function addAlbums(list) {
  const map = new Map(albums.map(a => [albumKey(a), a]));
  for (const a of list) {
    const old = map.get(albumKey(a));
    map.set(albumKey(a), { ...old, ...a, art: a.art || old?.art || '', tracks: a.tracks?.length ? a.tracks : old?.tracks || [] });
  }
  albums = [...map.values()].sort((a, b) => a.artist.localeCompare(b.artist));
  save('albums', albums);
  renderAlbums();
}
function renderAlbums() {
  $('albums').replaceChildren(...albums.map(a => {
    const b = el('button', {}, thumb(a.art), el('b', { textContent: a.name }), el('span', { textContent: a.artist }));
    b.onclick = () => openAlbum(a);
    return b;
  }));
  if (!albums.length) $('albums').append(el('p', { textContent: 'Import from Spotify in Settings.' }));
}
// data-export albums have no track list, so look it up in Apple's public catalogue
async function fetchTracklist(a) {
  const get = async url => (await (await fetch(url)).json()).results || [];
  const found = await get('https://itunes.apple.com/search?' + new URLSearchParams({ term: `${a.artist} ${a.name}`, entity: 'album', limit: '10' }));
  const m = found.find(r => norm(r.artistName) === norm(a.artist) && norm(r.collectionName) === norm(a.name));
  if (!m) return;
  const songs = (await get(`https://itunes.apple.com/lookup?id=${m.collectionId}&entity=song`)).filter(r => r.wrapperType === 'track');
  a.tracks = songs.map(s => ({ title: s.trackName, artist: s.artistName }));
  a.art = a.art || (m.artworkUrl100 || '').replace('100x100', '600x600');
  a.full = true;
  save('albums', albums);
}
let openSeq = 0;
async function openAlbum(a) {
  const seq = ++openSeq;
  $('albumList').hidden = true;
  $('albumView').hidden = false;
  const draw = () => {
    $('albumHead').replaceChildren(el('h2', { textContent: a.name }), el('p', { textContent: a.artist }));
    renderTracks($('albumTracks'), (a.tracks || []).map((t, i) => ({
      key: `s:${albumKey(a)}:${i}`, title: t.title, artist: t.artist || a.artist, album: a.name, art: a.art
    })));
  };
  draw();
  if (!a.full) {
    try { await fetchTracklist(a); } catch { toast("Couldn't load the full track list"); }
    if (seq === openSeq) { draw(); renderAlbums(); }
  }
}
$('back').onclick = () => { openSeq++; $('albumView').hidden = true; $('albumList').hidden = false; };

// ---------- Spotify import: data file ----------
$('libFile').onchange = async e => {
  try {
    const data = JSON.parse(await e.target.files[0].text());
    const liked = data.tracks || [];
    const list = (data.albums || []).map(a => ({
      name: a.album, artist: a.artist,
      tracks: liked.filter(t => t.album === a.album && t.artist === a.artist).map(t => ({ title: t.track, artist: t.artist }))
    })).filter(a => a.name && a.artist);
    if (!list.length) throw new Error();
    addAlbums(list);
    toast(`Imported ${list.length} albums`);
  } catch { toast('No albums found in that file'); }
  e.target.value = '';
};

// ---------- Spotify import: sign in (PKCE) ----------
const redirectUri = location.origin + location.pathname.replace(/index\.html$/, '');
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
$('spotifyBtn').onclick = async () => {
  const id = $('spotifyId').value.trim();
  if (!id) return toast('Paste your Spotify Client ID first');
  if (!crypto.subtle) return toast('Sign in needs https, or http://127.0.0.1 on your computer');
  const verifier = b64(crypto.getRandomValues(new Uint8Array(48)));
  const state = b64(crypto.getRandomValues(new Uint8Array(12)));
  save('pkce', { verifier, state, id });
  const challenge = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: id, response_type: 'code', redirect_uri: redirectUri, scope: 'user-library-read',
    state, code_challenge_method: 'S256', code_challenge: challenge
  });
};
async function finishSpotify() {
  const p = new URLSearchParams(location.search);
  if (!p.has('code') && !p.has('error')) return;
  history.replaceState(null, '', redirectUri);
  const saved = load('pkce', null);
  if (!saved || p.get('state') !== saved.state || !p.get('code')) return toast('Spotify sign-in was cancelled');
  show('library');
  toast('Importing your albums…');
  try {
    const tok = await (await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: redirectUri, client_id: saved.id, code_verifier: saved.verifier })
    })).json();
    if (!tok.access_token) throw new Error(tok.error_description || 'sign-in failed');
    const api = async url => {
      const r = await fetch(url, { headers: { Authorization: 'Bearer ' + tok.access_token } });
      if (!r.ok) throw new Error('Spotify error ' + r.status);
      return r.json();
    };
    let url = 'https://api.spotify.com/v1/me/albums?limit=50', n = 0;
    while (url) {
      const page = await api(url);
      const list = [];
      for (const { album } of page.items) {
        let tp = album.tracks || await api(`https://api.spotify.com/v1/albums/${album.id}/tracks?limit=50`);
        const tracks = [...tp.items];
        while (tp.next) { tp = await api(tp.next); tracks.push(...tp.items); }
        list.push({
          name: album.name, artist: album.artists[0].name, art: album.images?.[0]?.url || '', full: true,
          tracks: tracks.map(t => ({ title: t.name, artist: t.artists[0].name }))
        });
      }
      addAlbums(list);
      n += list.length;
      url = page.next;
    }
    toast(`Imported ${n} albums`);
  } catch (e) { toast('Import failed: ' + e.message); }
}

// ---------- navigation and settings ----------
function show(view) {
  document.querySelectorAll('.view').forEach(v => v.hidden = v.id !== view);
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  stats();
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => show(b.dataset.view));
$('searchForm').onsubmit = e => { e.preventDefault(); search($('q').value.trim()); $('q').blur(); };
for (const id of ['spotifyId', 'discordId', 'rpcName', 'rpcType', 'rpcOn', 'rpcMins', 'audiusKey']) {
  const input = $(id), prop = input.type === 'checkbox' ? 'checked' : 'value';
  input[prop] = load(id, input[prop]);
  input.addEventListener('input', () => {
    save(id, prop === 'value' ? input.value.trim() : input.checked);
    preview();
    presence(1500);
  });
}
$('redirect').textContent = redirectUri;
if (window.Android) $('discordState').textContent = "Discord status isn't in the Android app yet.";
if ('serviceWorker' in navigator && !window.Android) navigator.serviceWorker.register('sw.js').catch(() => {});

preview();
stats();
renderAlbums();
renderArtists();
loadFiles().then(finishSpotify);
search('');

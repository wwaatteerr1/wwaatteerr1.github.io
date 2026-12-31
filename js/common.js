let user = { name: '', coins: 0, color: '#8ac926' };

const STORAGE_USERS_KEY = 'zzapblox_users';
const STORAGE_SESSION_KEY = 'zzapblox_session';
const LEGACY_USER_KEY = 'zzapblox_user';
const TABS = ['home', 'omok', 'chess', 'othello', 'diamond', 'jewel', 'clicker', 'avatar', 'rank'];

function loadUsers() {
  try {
    const raw = localStorage.getItem(STORAGE_USERS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.assign(Object.create(null), parsed)
      : Object.create(null);
  } catch (e) {
    return Object.create(null);
  }
}

function sanitizeUser(data, fallbackName) {
  const obj = data && typeof data === 'object' ? data : {};
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 16) : (fallbackName || '');
  const coins = typeof obj.coins === 'number' && Number.isFinite(obj.coins) && obj.coins >= 0 ? Math.floor(obj.coins) : 0;
  const color = typeof obj.color === 'string' && /^#[0-9a-fA-F]{3,6}$/.test(obj.color) ? obj.color : '#8ac926';
  return { name, coins, color };
}

const INVITE_PARAMS = ['room', 'chess', 'othello', 'diamond'];

function copyTextWithFeedback(text, btnId, doneLabel, origLabel) {
  if (!text) return;
  const btn = document.getElementById(btnId);
  const done = () => {
    if (!btn) return;
    btn.textContent = doneLabel;
    setTimeout(() => { btn.textContent = origLabel; }, 1500);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => omokFallbackCopy(text, done));
  } else {
    omokFallbackCopy(text, done);
  }
}

function buildInviteLink(paramKey, code) {
  const url = new URL(window.location.href);
  INVITE_PARAMS.forEach((p) => url.searchParams.delete(p));
  url.searchParams.set(paramKey, code);
  return url.toString();
}

function applyInviteParam(paramKey, inputId, state, setMode, setStatus, label) {
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get(paramKey) || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (raw.length !== 6) return false;
  if (state.mode !== 'online') setMode('online');
  const input = document.getElementById(inputId);
  if (input && !input.disabled) {
    input.value = raw;
    setStatus(`초대받은 ${label} 방 코드(${raw})가 입력되었습니다. [입장하기]를 눌러주세요.`);
  }
  return true;
}

function grantCoins(bonus) {
  user.coins += bonus;
  saveUser();
  updateUI();
}

function switchTab(tab) {
  if (!TABS.includes(tab)) return;
  TABS.forEach((t) => {
    const section = document.getElementById('tab-' + t);
    const btn = document.getElementById('nav-' + t);
    if (section) section.classList.toggle('hidden', t !== tab);
    if (btn) btn.classList.toggle('active', t === tab);
  });
  if (tab === 'omok') {
    omokInitCanvas();
    omokDrawBoard();
  } else if (tab === 'chess') {
    chessRenderBoard();
  } else if (tab === 'othello') {
    othelloRenderBoard();
  } else if (tab === 'diamond') {
    diamondInitCanvas();
    diamondDrawBoard();
  } else if (tab === 'jewel') {
    if (typeof jewelInit === 'function') jewelInit();
  } else if (tab === 'rank') {
    updateLeaderboard();
  }
}

function init() {
  const users = loadUsers();
  const activeName = localStorage.getItem(STORAGE_SESSION_KEY);
  if (activeName && Object.prototype.hasOwnProperty.call(users, activeName)) {
    user = sanitizeUser(users[activeName], activeName);
    showApp();
    return;
  }
  const legacyRaw = localStorage.getItem(LEGACY_USER_KEY);
  if (legacyRaw) {
    try {
      const legacyUser = sanitizeUser(JSON.parse(legacyRaw));
      if (legacyUser.name) {
        user = legacyUser;
        saveUser();
        localStorage.removeItem(LEGACY_USER_KEY);
        showApp();
      }
    } catch (e) {
      localStorage.removeItem(LEGACY_USER_KEY);
    }
  }
}

function login() {
  const name = document.getElementById('username').value.trim().slice(0, 16);
  if (!name) return alert('닉네임을 입력해주세요!');
  const users = loadUsers();
  user = Object.prototype.hasOwnProperty.call(users, name)
    ? sanitizeUser(users[name], name)
    : { name, coins: 0, color: '#8ac926' };
  saveUser();
  showApp();
}

document.getElementById('username').addEventListener('keydown', (evt) => {
  if (evt.key === 'Enter') login();
});

function logout() {
  omokDisconnect(false);
  chessDisconnect(false);
  othelloDisconnect(false);
  diamondDisconnect(false);
  localStorage.removeItem(STORAGE_SESSION_KEY);
  localStorage.removeItem(LEGACY_USER_KEY);
  user = { name: '', coins: 0, color: '#8ac926' };
  document.getElementById('app-screen').classList.add('hidden');
  document.getElementById('auth-screen').classList.remove('hidden');
}

function changeAvatarColor(color) {
  if (!/^#[0-9a-fA-F]{3,6}$/.test(color)) return;
  user.color = color;
  saveUser();
  updateUI();
  omokSyncProfile();
  chessSyncProfile();
  othelloSyncProfile();
  diamondSyncProfile();
}

function clickCoin() {
  user.coins += 1;
  saveUser();
  updateUI();
}

function saveUser() {
  if (!user.name) return;
  const users = loadUsers();
  users[user.name] = user;
  localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(users));
  localStorage.setItem(STORAGE_SESSION_KEY, user.name);
}

function showApp() {
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('app-screen').classList.remove('hidden');
  omokInitCanvas();
  updateUI();
  omokDrawBoard();
  const invitedOmok = omokApplyInviteFromUrl();
  const invitedChess = chessApplyInviteFromUrl();
  const invitedOthello = othelloApplyInviteFromUrl();
  const invitedDiamond = diamondApplyInviteFromUrl();
  switchTab(invitedDiamond ? 'diamond' : (invitedOthello ? 'othello' : (invitedChess ? 'chess' : (invitedOmok ? 'omok' : 'home'))));
}

function updateUI() {
  document.getElementById('display-name').textContent = user.name;
  document.getElementById('hero-name').textContent = user.name;
  document.getElementById('coin-count').textContent = user.coins;
  document.getElementById('clicker-coin-count').textContent = user.coins;
  document.getElementById('top-avatar').style.background = user.color;
  document.getElementById('avatar-torso').style.background = user.color;

  document.querySelectorAll('.color-btn').forEach((btn) => {
    btn.classList.toggle('selected', btn.dataset.color === user.color);
  });

  updateLeaderboard();
  if (typeof omokRenderPlayers === 'function') { try { omokRenderPlayers(); } catch (e) { console.error('[ui] omokRenderPlayers:', e); } }
  if (typeof chessRenderPlayers === 'function') { try { chessRenderPlayers(); } catch (e) { console.error('[ui] chessRenderPlayers:', e); } }
  if (typeof othelloRenderPlayers === 'function') { try { othelloRenderPlayers(); } catch (e) { console.error('[ui] othelloRenderPlayers:', e); } }
  if (typeof diamondRenderPlayers === 'function') { try { diamondRenderPlayers(); } catch (e) { console.error('[ui] diamondRenderPlayers:', e); } }
}

function updateLeaderboard() {
  const board = document.getElementById('leaderboard');
  const users = loadUsers();
  const allPlayers = Object.keys(users)
    .map((key) => {
      const parsed = sanitizeUser(users[key], key);
      return { name: parsed.name, coins: parsed.coins, color: parsed.color, isMe: parsed.name === user.name };
    })
    .filter((p) => p.name)
    .sort((a, b) => (b.coins - a.coins) || a.name.localeCompare(b.name, 'ko'));

  if (user.name && !allPlayers.some((p) => p.isMe)) {
    allPlayers.push({ name: user.name, coins: user.coins, color: user.color, isMe: true });
    allPlayers.sort((a, b) => (b.coins - a.coins) || a.name.localeCompare(b.name, 'ko'));
  }

  board.textContent = '';
  if (allPlayers.length === 0) {
    const empty = document.createElement('li');
    empty.textContent = '아직 등록된 사용자가 없습니다.';
    board.appendChild(empty);
    return;
  }

  allPlayers.forEach((p, index) => {
    const li = document.createElement('li');
    if (p.isMe) li.className = 'me';
    const nameSpan = document.createElement('span');
    const coinSpan = document.createElement('span');

    nameSpan.textContent = `${index + 1}위 · ${p.name}${p.isMe ? ' (나)' : ''}`;
    coinSpan.textContent = `${p.coins} 코인`;

    li.append(nameSpan, coinSpan);
    board.appendChild(li);
  });
}

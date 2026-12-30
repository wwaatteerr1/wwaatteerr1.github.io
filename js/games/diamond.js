/* =====================================================================
 * 💎 2~3인 다이아몬드 게임 (Chinese Checkers 간소화 보드)
 * - 한 화면 2~3인 대전 지원
 * - 온라인 방 만들기/입장 (동일 브라우저 탭 간 BroadcastChannel + localStorage 동기화)
 * ===================================================================== */
const DIAMOND_COLORS = ['#e2231a', '#0074e4', '#00b06f'];
const DIAMOND_NAMES = ['빨강', '파랑', '초록'];
const DIAMOND_REACT_MAP = {
  hi: '안녕!',
  nice: '좋은 수!',
  wait: '잠깐만요',
  fun: '재밌네요!',
  again: '한 판 더!'
};

// 축 좌표계 (q, r) 기반 별 모양 다이아몬드 보드 생성 (반지름 4 중앙 육각형 + 6개 삼각형)
const DIAMOND_RADIUS = 4;
function diamondBuildBoardCoords() {
  const coords = [];
  const set = new Set();
  const add = (q, r) => {
    const key = `${q},${r}`;
    if (!set.has(key)) { set.add(key); coords.push({ q, r, key }); }
  };
  const R = DIAMOND_RADIUS;
  for (let q = -R * 2; q <= R * 2; q++) {
    for (let r = -R * 2; r <= R * 2; r++) {
      const s = -q - r;
      // 두 정삼각형의 합집합 = 정확한 121칸 6각 별(육각 별)
      const inTri1 = q <= R && r <= R && s <= R;
      const inTri2 = q >= -R && r >= -R && s >= -R;
      if (inTri1 || inTri2) {
        add(q, r);
      }
    }
  }
  return { coords, set };
}
const DIAMOND_BOARD = diamondBuildBoardCoords();
const DIAMOND_DIRS = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]
];

function diamondGetZone(q, r) {
  const R = DIAMOND_RADIUS;
  const s = -q - r;
  // 시계 방향 구역 번호 (0<->3, 1<->4, 2<->5 마주 봄)
  if (r < -R && q <= R && s <= R) return 0;     // 위 (빨강 출발)
  if (q > R && r >= -R && s >= -R) return 1;    // 우상단 (파랑 목표)
  if (s < -R && q <= R && r <= R) return 2;     // 우하단 (초록 출발)
  if (r > R && q >= -R && s >= -R) return 3;    // 아래 (빨강 목표)
  if (q < -R && r <= R && s <= R) return 4;     // 좌하단 (파랑 출발)
  if (s > R && q >= -R && r >= -R) return 5;    // 좌상단 (초록 목표)
  return -1;
}

const diamondState = {
  mode: 'online',        // 'online' | 'local'
  playerCount: 3,        // 2 | 3
  turn: 0,
  started: false,
  winner: -1,
  pieces: {},            // { "q,r": playerIndex (0,1,2) }
  selected: null,        // "q,r" | null
  validMoves: new Set(), // Set of "q,r"
  canvas: null,
  ctx: null,
  scale: 1,
  // 온라인 방 상태
  roomCode: '',
  isHost: false,
  mySeat: -1,
  players: [],           // [{ id, name, seat, color }]
  channel: null,
  clientId: 'd_' + Math.random().toString(36).slice(2, 10),
  toastTimer: null
};

function diamondGetMyName() {
  return (typeof user !== 'undefined' && user && user.name) ? user.name : '플레이어';
}

function diamondGetStartZones(count) {
  // 2인: 위(0) vs 아래(3) / 3인: 위(0), 좌하(4), 우하(2)
  if (count === 2) {
    return [
      { start: 0, target: 3 },
      { start: 3, target: 0 }
    ];
  }
  return [
    { start: 0, target: 3 },
    { start: 4, target: 1 },
    { start: 2, target: 5 }
  ];
}

function diamondResetPieces(count) {
  diamondState.pieces = {};
  diamondState.selected = null;
  diamondState.validMoves.clear();
  diamondState.winner = -1;
  diamondState.turn = 0;
  const zones = diamondGetStartZones(count);
  DIAMOND_BOARD.coords.forEach(({ q, r, key }) => {
    const z = diamondGetZone(q, r);
    zones.forEach((info, pIdx) => {
      if (z === info.start) diamondState.pieces[key] = pIdx;
    });
  });
}

function diamondSetStatus(msg) {
  const el = document.getElementById('diamond-status');
  if (el) el.textContent = msg;
}

function diamondShowToast(msg) {
  const el = document.getElementById('diamond-react-toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(diamondState.toastTimer);
  diamondState.toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function diamondInitCanvas() {
  const canvas = document.getElementById('diamond-canvas');
  if (!canvas) return;
  diamondState.canvas = canvas;
  diamondState.ctx = canvas.getContext('2d');
  const size = 460;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  diamondState.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  diamondState.scale = size;

  if (!canvas.dataset.bound) {
    canvas.addEventListener('click', diamondHandleCanvasClick);
    canvas.dataset.bound = '1';
  }
  if (Object.keys(diamondState.pieces).length === 0) {
    diamondResetPieces(diamondState.playerCount);
  }
  diamondRenderPlayers();
  diamondDrawBoard();
  diamondScheduleAiTurn();
}

function diamondAxialToPixel(q, r) {
  const size = 460;
  const cx = size / 2;
  const cy = size / 2;
  const step = 16.8;
  const x = cx + step * (Math.sqrt(3) * q + (Math.sqrt(3) / 2) * r);
  const y = cy + step * (1.5 * r);
  return { x, y };
}

function diamondDrawBoard() {
  const ctx = diamondState.ctx;
  if (!ctx) return;
  const size = 460;
  ctx.clearRect(0, 0, size, size);

  // 캔버스 배경
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || '#e9ecef';
  ctx.fillRect(0, 0, size, size);

  const isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const boardFill = isDark ? '#25282b' : '#dfe3e8';
  const boardBorder = isDark ? '#4a4e54' : '#bcc2c9';

  // 6각 별 외곽 보드판
  const starVerts = [
    [4, -8], [4, -4], [8, -4], [4, 0],
    [4, 4], [0, 4], [-4, 8], [-4, 4],
    [-8, 4], [-4, 0], [-4, -4], [0, -4]
  ];
  ctx.save();
  ctx.beginPath();
  starVerts.forEach(([q, r], idx) => {
    const { x, y } = diamondAxialToPixel(q, r);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = 28;
  ctx.strokeStyle = boardBorder;
  ctx.stroke();
  ctx.lineWidth = 24;
  ctx.strokeStyle = boardFill;
  ctx.stroke();
  ctx.fillStyle = boardFill;
  ctx.fill();
  ctx.restore();

  // 인접 칸 연결 격자선
  ctx.beginPath();
  const positiveDirs = [[1, 0], [0, 1], [1, -1]];
  DIAMOND_BOARD.coords.forEach(({ q, r }) => {
    const a = diamondAxialToPixel(q, r);
    for (const [dq, dr] of positiveDirs) {
      const nKey = `${q + dq},${r + dr}`;
      if (DIAMOND_BOARD.set.has(nKey)) {
        const b = diamondAxialToPixel(q + dq, r + dr);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
    }
  });
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.12)';
  ctx.stroke();

  // 플레이어별 출발·목표 구역 색상 매핑
  const activeZones = diamondGetStartZones(diamondState.playerCount);
  const DIAMOND_TINTS = ['rgba(226, 35, 26, 0.18)', 'rgba(0, 116, 228, 0.18)', 'rgba(0, 176, 111, 0.18)'];
  const zoneBorderMap = {};
  const zoneFillMap = {};
  activeZones.forEach((info, pIdx) => {
    zoneBorderMap[info.start] = DIAMOND_COLORS[pIdx];
    zoneFillMap[info.start] = DIAMOND_TINTS[pIdx];
  });

  // 보드 칸 및 말 그리기
  DIAMOND_BOARD.coords.forEach(({ q, r, key }) => {
    const { x, y } = diamondAxialToPixel(q, r);
    const isValid = diamondState.validMoves.has(key);
    const isSelected = diamondState.selected === key;
    const z = diamondGetZone(q, r);

    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.fillStyle = isValid
      ? 'rgba(0, 176, 111, 0.35)'
      : (zoneFillMap[z] || (isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.07)'));
    ctx.fill();
    ctx.lineWidth = isSelected ? 3 : (isValid ? 2 : 1.1);
    ctx.strokeStyle = isSelected
      ? '#ffb703'
      : (isValid ? '#00b06f' : (zoneBorderMap[z] || (isDark ? 'rgba(255, 255, 255, 0.25)' : 'rgba(0, 0, 0, 0.22)')));
    ctx.stroke();

    const pIdx = diamondState.pieces[key];
    if (pIdx !== undefined) {
    ctx.beginPath();
      ctx.arc(x, y, 8.4, 0, Math.PI * 2);
      ctx.fillStyle = DIAMOND_COLORS[pIdx] || '#333';
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.5 : 1.5;
      ctx.strokeStyle = isSelected ? '#ffb703' : '#fff';
      ctx.stroke();
    }
  });
}

function diamondComputeValidMoves(startKey) {
  const moves = new Set();
  const [sq, sr] = startKey.split(',').map(Number);
  // 1칸 인접 이동
  for (const [dq, dr] of DIAMOND_DIRS) {
    const nq = sq + dq;
    const nr = sr + dr;
    const nKey = `${nq},${nr}`;
    if (DIAMOND_BOARD.set.has(nKey) && diamondState.pieces[nKey] === undefined) {
      moves.add(nKey);
    }
  }
  // 연속 점프 이동 (BFS)
  const visited = new Set([startKey]);
  const queue = [[sq, sr]];
  while (queue.length > 0) {
    const [cq, cr] = queue.shift();
    for (const [dq, dr] of DIAMOND_DIRS) {
      const mq = cq + dq;
      const mr = cr + dr;
      const jq = cq + dq * 2;
      const jr = cr + dr * 2;
      const mKey = `${mq},${mr}`;
      const jKey = `${jq},${jr}`;
      if (
        DIAMOND_BOARD.set.has(jKey) &&
        diamondState.pieces[mKey] !== undefined &&
        diamondState.pieces[jKey] === undefined &&
        !visited.has(jKey)
      ) {
        visited.add(jKey);
        moves.add(jKey);
        queue.push([jq, jr]);
      }
    }
  }
  return moves;
}

function diamondCheckWinner() {
  const zones = diamondGetStartZones(diamondState.playerCount);
  for (let pIdx = 0; pIdx < zones.length; pIdx++) {
    const targetZone = zones[pIdx].target;
    const targetCells = DIAMOND_BOARD.coords.filter(({ q, r }) => diamondGetZone(q, r) === targetZone);
    if (targetCells.length > 0 && targetCells.every(({ key }) => diamondState.pieces[key] === pIdx)) {
      return pIdx;
    }
  }
  return -1;
}

function diamondApplyMove(fromKey, toKey, broadcast = true) {
  const piece = diamondState.pieces[fromKey];
  if (piece === undefined) return;
  delete diamondState.pieces[fromKey];
  diamondState.pieces[toKey] = piece;
  diamondState.selected = null;
  diamondState.validMoves.clear();

  const win = diamondCheckWinner();
  if (win >= 0) {
    diamondState.winner = win;
    diamondState.started = false;
    const wName = diamondState.mode === 'online'
      ? (diamondState.players.find(p => p.seat === win)?.name || DIAMOND_NAMES[win])
      : DIAMOND_NAMES[win];
    diamondSetStatus(`🎉 ${wName} 승리! 재대결 또는 새 게임을 시작하세요.`);
    const rematchBtn = document.getElementById('diamond-rematch-btn');
    if (rematchBtn) rematchBtn.classList.remove('hidden');
  } else {
    diamondState.turn = (diamondState.turn + 1) % diamondState.playerCount;
    diamondUpdateTurnStatus();
  if (diamondState?.mode === 'local' && diamondAiEnabled && (diamondState?.winner ?? -1) < 0 && diamondState?.turn > 0 && typeof diamondScheduleAiTurn === 'function') {
    diamondScheduleAiTurn();
  }
  }
  diamondRenderPlayers();
  diamondDrawBoard();
  if (broadcast && diamondState.mode === 'online' && diamondState.roomCode) {
    diamondBroadcast({ type: 'state', state: diamondSerializeState() });
  }
}

function diamondHandleCanvasClick(evt) {
  if (diamondState.winner >= 0) return;
  if (diamondState.mode === 'online') {
    if (!diamondState.started) {
      diamondSetStatus('호스트가 게임을 시작할 때까지 기다려 주세요.');
      return;
    }
    if (diamondState.mySeat !== diamondState.turn) {
      diamondSetStatus('상대방의 차례입니다.');
      return;
    }
  }
  const canvas = diamondState.canvas;
  const rect = canvas.getBoundingClientRect();
  const x = ((evt.clientX - rect.left) / rect.width) * 460;
  const y = ((evt.clientY - rect.top) / rect.height) * 460;

  let bestKey = null;
  let bestDist = 14.5;
  for (const c of DIAMOND_BOARD.coords) {
    const pt = diamondAxialToPixel(c.q, c.r);
    const d = Math.hypot(pt.x - x, pt.y - y);
    if (d < bestDist) {
      bestDist = d;
      bestKey = c.key;
    }
  }
  if (!bestKey) return;

  if (diamondState.selected && diamondState.validMoves.has(bestKey)) {
    diamondApplyMove(diamondState.selected, bestKey, true);
    return;
  }
  if (diamondState.pieces[bestKey] === diamondState.turn) {
    diamondState.selected = bestKey;
    diamondState.validMoves = diamondComputeValidMoves(bestKey);
    diamondDrawBoard();
  }
}

let diamondAiTimer = null;
let diamondAiEnabled = false;
let diamondAiDifficulty = 'normal';

function diamondClearAiTimer() {
  if (diamondAiTimer) {
    clearTimeout(diamondAiTimer);
    diamondAiTimer = null;
  }
}

function diamondGetTargetCenter(playerIdx) {
  const targets = {
    0: { q: 0, r: DIAMOND_RADIUS },
    1: { q: -DIAMOND_RADIUS, r: 0 },
    2: { q: DIAMOND_RADIUS, r: -DIAMOND_RADIUS }
  };
  return targets[playerIdx] || { q: 0, r: 0 };
}

function diamondParseKey(key) {
  const [q, r] = key.split(',').map(Number);
  return { q, r };
}

function diamondHexDist(a, b) {
  return (Math.abs(a.q - b.q) + Math.abs(a.q + a.r - b.q - b.r) + Math.abs(a.r - b.r)) / 2;
}

function diamondCollectJumpChains(startKey) {
  const chains = [];
  const visited = new Set([startKey]);
  const dirs = [[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]];
  function dfs(curKey, depth) {
    const cur = diamondParseKey(curKey);
    let extended = false;
    for (const [dq, dr] of dirs) {
      const midKey = `${cur.q + dq},${cur.r + dr}`;
      const landKey = `${cur.q + dq * 2},${cur.r + dr * 2}`;
      if (!diamondState.pieces[midKey]) continue;
      if (!Object.prototype.hasOwnProperty.call(diamondState.pieces, landKey)) continue;
      if (diamondState.pieces[landKey] !== null) continue;
      if (visited.has(landKey)) continue;
      extended = true;
      visited.add(landKey);
      chains.push({ fromKey: startKey, toKey: landKey, hops: depth + 1 });
      if (depth < 5) dfs(landKey, depth + 1);
      visited.delete(landKey);
    }
    if (!extended && depth > 0) chains.push({ fromKey: startKey, toKey: curKey, hops: depth });
  }
  dfs(startKey, 0);
  return chains;
}

function diamondPickAiMove() {
  const turn = diamondState.turn;
  const goal = diamondGetTargetCenter(turn);
  const moves = [];
  const chainsByFrom = new Map();
  for (const [key, owner] of Object.entries(diamondState.pieces || {})) {
    if (owner !== turn) continue;
    const valid = diamondComputeValidMoves(key) || [];
    for (const toKey of valid) moves.push({ fromKey: key, toKey });
    if (diamondAiDifficulty === 'hard') {
      chainsByFrom.set(key, diamondCollectJumpChains(key));
    }
  }
  if (!moves.length) return null;
  if (diamondAiDifficulty === 'easy') {
    return moves[Math.floor(Math.random() * moves.length)];
  }
  const startZones = diamondGetStartZones(diamondState.playerCount || 2);
  const rawHome = Array.isArray(startZones) ? startZones[turn] : startZones?.[turn];
  const homeList = Array.isArray(rawHome) ? rawHome : (rawHome instanceof Set ? Array.from(rawHome) : (rawHome && typeof rawHome === 'object' ? Object.values(rawHome).flat() : []));
  const homeZone = new Set(homeList);
  let best = moves[0];
  let bestScore = -Infinity;
  for (const m of moves) {
    const from = diamondParseKey(m.fromKey);
    const to = diamondParseKey(m.toKey);
    const gain = diamondHexDist(from, goal) - diamondHexDist(to, goal);
    let score = gain * 10;
    if (diamondAiDifficulty === 'hard') {
      const chains = chainsByFrom.get(m.fromKey) || [];
      const chainMatch = chains.find(c => c.toKey === m.toKey);
      const maxChainHops = chains.reduce((acc, c) => Math.max(acc, c.hops || 0), 0);
      const hops = chainMatch ? chainMatch.hops : (diamondHexDist(from, to) >= 2 ? 2 : 1);
      const chainBonus = hops * 6 + (chainMatch && hops === maxChainHops && hops >= 2 ? 5 : 0);
      const leftHome = homeZone.has(m.fromKey) && !homeZone.has(m.toKey) ? 10 : 0;
      const inGoalZone = diamondGetZone(to.q, to.r) === turn;
      const goalZoneBonus = inGoalZone ? 14 : 0;
      const goalDepthBonus = inGoalZone ? Math.max(0, 12 - diamondHexDist(to, goal)) * 1.5 : 0;
      const oppPressure = diamondEstimateOpponentPressure(turn, m);
      const jitter = ((m.fromKey.charCodeAt(0) * 13 + m.toKey.charCodeAt(0) * 7) % 5) * 0.15;
      score = gain * 15 + chainBonus + leftHome + goalZoneBonus + goalDepthBonus - oppPressure + jitter;
    }
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

function diamondEstimateOpponentPressure(aiTurn, candidateMove) {
  const pieces = diamondState?.pieces || {};
  const playerCount = diamondState?.playerCount || 2;
  const simPieces = { ...pieces };
  if (simPieces[candidateMove.fromKey] === aiTurn) {
    delete simPieces[candidateMove.fromKey];
    simPieces[candidateMove.toKey] = aiTurn;
  }
  let maxOppGain = 0;
  for (let p = 0; p < playerCount; p++) {
    if (p === aiTurn) continue;
    const oppGoal = diamondGetTargetCenter(p);
    for (const [k, owner] of Object.entries(simPieces)) {
      if (owner !== p) continue;
      const from = diamondParseKey(k);
      const valid = diamondComputeValidMoves(k) || [];
      for (const toKey of valid) {
        const to = diamondParseKey(toKey);
        const g = diamondHexDist(from, oppGoal) - diamondHexDist(to, oppGoal);
        if (g > maxOppGain) maxOppGain = g;
      }
    }
  }
  return maxOppGain * 4.5;
}

function diamondScheduleAiTurn() {
  diamondClearAiTimer();
  const mode = diamondState?.mode ?? 'local';
  const entryWinner = diamondState?.winner;
  const entryFinished = entryWinner !== null && entryWinner !== undefined && entryWinner !== -1;
  if (!diamondAiEnabled || mode !== 'local' || entryFinished || diamondState?.turn === 0) {
    console.warn('[diamond-ai] skip schedule:', { diamondAiEnabled, mode, turn: diamondState?.turn, winner: entryWinner });
    return;
  }
  diamondAiTimer = setTimeout(() => {
    diamondAiTimer = null;
    try {
      const mode = diamondState?.mode ?? 'local';
      const winner = diamondState?.winner;
      const finished = winner !== null && winner !== undefined && winner !== -1;
      if (!diamondAiEnabled || mode !== 'local' || finished || diamondState?.turn === 0) return;
      const move = diamondPickAiMove();
      const fromKey = move?.fromKey ?? move?.from;
      const toKey = move?.toKey ?? move?.to;
      if (!fromKey || !toKey) {
        console.warn('[diamond-ai] invalid move:', move);
        return;
      }
      console.log('[diamond-ai] applying', { turn: diamondState?.turn, fromKey, toKey });
      diamondApplyMove(fromKey, toKey, false);
      console.log('[diamond-ai] applied', { nextTurn: diamondState?.turn, winner: diamondState?.winner });
      if (typeof diamondDrawBoard === 'function') diamondDrawBoard();
      if (typeof diamondRenderPlayers === 'function') diamondRenderPlayers();
      diamondUpdateTurnStatus();
    } catch (err) {
      console.error('[diamond-ai] turn failed:', err);
    }
  }, 380);
}

function diamondChangeAiMode() {
  const el = document.getElementById('diamond-ai-mode');
  diamondAiEnabled = el ? el.value === 'ai' : false;
  diamondClearAiTimer();
  diamondRenderPlayers();
  diamondUpdateTurnStatus();
  diamondScheduleAiTurn();
}

function diamondChangeAiDifficulty() {
  const el = document.getElementById('diamond-ai-diff');
  if (el) diamondAiDifficulty = el.value;
}

function diamondGetGoalZones(count) {
  const starts = diamondGetStartZones(count);
  if (count === 2) {
    return { 0: starts[1] || [], 1: starts[0] || [] };
  }
  return {
    0: starts[1] || [],
    1: starts[2] || [],
    2: starts[0] || []
  };
}

function diamondDrawGoalOverlays(ctx) {
  const count = diamondState.playerCount || 2;
  const goals = diamondGetGoalZones(count);
  ctx.save();
  for (const [pIdxStr, keys] of Object.entries(goals)) {
    const pIdx = Number(pIdxStr);
    if (diamondAiEnabled && diamondState.mode === 'local' && pIdx === 0) {
      // 인간(0번) 목표 강조
    }
    const color = DIAMOND_COLORS[pIdx] || '#666';
    ctx.strokeStyle = color;
    ctx.globalAlpha = diamondState.turn === pIdx ? 0.55 : 0.25;
    ctx.lineWidth = 2;
    for (const key of keys) {
      const [q, r] = key.split(',').map(Number);
      const { x, y } = diamondAxialToPixel(q, r);
      ctx.beginPath();
      ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function diamondUpdateTurnStatus() {
  if (diamondState.winner >= 0) return;
  const label = diamondState.mode === 'online'
    ? (diamondState.players.find(p => p.seat === diamondState.turn)?.name || DIAMOND_NAMES[diamondState.turn])
    : DIAMOND_NAMES[diamondState.turn];
  diamondSetStatus(`현재 차례: ${label} (${DIAMOND_NAMES[diamondState.turn]})`);
}

function diamondRenderPlayers() {
  const wrap = document.getElementById('diamond-players');
  if (!wrap) return;
  let html = '';
  for (let i = 0; i < diamondState.playerCount; i++) {
    const active = (diamondState.started || diamondState.mode === 'local') && diamondState.turn === i && diamondState.winner < 0;
    const onlineP = diamondState.players.find(p => p.seat === i);
    const name = diamondState.mode === 'online'
      ? (onlineP ? onlineP.name : '대기 중...')
      : `${DIAMOND_NAMES[i]} 플레이어`;
    html += `<div class="omok-player ${active ? 'active' : ''}">
      <span class="omok-dot diamond-dot-${i}"></span>
      <span>${name}</span>
    </div>`;
  }
  wrap.innerHTML = html;
}

function diamondSetMode(mode) {
  diamondState.mode = mode === 'local' ? 'local' : 'online';
  const tOnline = document.getElementById('diamond-tab-online');
  const tLocal = document.getElementById('diamond-tab-local');
  const pOnline = document.getElementById('diamond-online-panel');
  const pLocal = document.getElementById('diamond-local-panel');
  const rematchBtn = document.getElementById('diamond-rematch-btn');
  if (tOnline) tOnline.classList.toggle('active', diamondState.mode === 'online');
  if (tLocal) tLocal.classList.toggle('active', diamondState.mode === 'local');
  if (pOnline) pOnline.classList.toggle('hidden', diamondState.mode !== 'online');
  if (pLocal) pLocal.classList.toggle('hidden', diamondState.mode !== 'local');
  if (rematchBtn) rematchBtn.classList.add('hidden');

  if (diamondState.mode === 'local') {
    diamondDisconnect(false);
    diamondRestartLocal();
  } else {
    diamondResetPieces(diamondState.playerCount);
    diamondState.started = false;
    diamondSetStatus('방 만들기 또는 방 코드 입장으로 대전을 시작하세요. (최대 3명)');
    diamondRenderPlayers();
    diamondDrawBoard();
  }
}

function diamondChangeLocalCount() {
  const sel = document.getElementById('diamond-local-count');
  const val = sel ? parseInt(sel.value, 10) : 3;
  diamondState.playerCount = val === 2 ? 2 : 3;
  diamondRestartLocal();
}

function diamondRestartLocal() {
  diamondState.mode = 'local';
  diamondState.started = true;
  const rematchBtn = document.getElementById('diamond-rematch-btn');
  if (rematchBtn) rematchBtn.classList.add('hidden');
  diamondResetPieces(diamondState.playerCount);
  diamondUpdateTurnStatus();
  diamondRenderPlayers();
  diamondDrawBoard();
}

function diamondSerializeState() {
  return {
    playerCount: diamondState.playerCount,
    turn: diamondState.turn,
    started: diamondState.started,
    winner: diamondState.winner,
    pieces: diamondState.pieces,
    players: diamondState.players
  };
}

function diamondOpenChannel(code) {
  if (diamondState.channel) {
    try { diamondState.channel.close(); } catch (e) {}
  }
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel('zzapblox_diamond_' + code);
    ch.onmessage = (evt) => diamondHandleNetMessage(evt.data);
    diamondState.channel = ch;
  }
}

function diamondBroadcast(payload) {
  if (!diamondState.roomCode) return;
  const msg = { ...payload, from: diamondState.clientId, code: diamondState.roomCode };
  if (diamondState.channel) {
    try { diamondState.channel.postMessage(msg); } catch (e) {}
  }
  try {
    localStorage.setItem('zzapblox_diamond_room_' + diamondState.roomCode, JSON.stringify(diamondSerializeState()));
  } catch (e) {}
}

function diamondHandleNetMessage(msg) {
  if (!msg || msg.from === diamondState.clientId || msg.code !== diamondState.roomCode) return;
  if (msg.type === 'join' && diamondState.isHost) {
    if (!diamondState.players.some(p => p.id === msg.id) && diamondState.players.length < 3) {
      const seat = [0, 1, 2].find(s => !diamondState.players.some(p => p.seat === s));
      diamondState.players.push({ id: msg.id, name: msg.name, seat, color: DIAMOND_COLORS[seat] });
      diamondState.playerCount = Math.max(2, diamondState.players.length);
      diamondSetStatus(`방 대기 중 (${diamondState.players.length}/3명) - 호스트가 시작할 수 있습니다.`);
      diamondBroadcast({ type: 'state', state: diamondSerializeState() });
      diamondRenderPlayers();
    }
  } else if (msg.type === 'state' && msg.state) {
    const st = msg.state;
    diamondState.playerCount = st.playerCount;
    diamondState.turn = st.turn;
    diamondState.started = st.started;
    diamondState.winner = st.winner;
    diamondState.pieces = st.pieces || {};
    diamondState.players = st.players || [];
    const me = diamondState.players.find(p => p.id === diamondState.clientId);
    if (me) diamondState.mySeat = me.seat;
    diamondRenderPlayers();
    diamondDrawBoard();
    if (diamondState.winner >= 0) {
      const wName = diamondState.players.find(p => p.seat === diamondState.winner)?.name || DIAMOND_NAMES[diamondState.winner];
      diamondSetStatus(`🎉 ${wName} 승리!`);
    } else if (diamondState.started) {
      diamondUpdateTurnStatus();
    } else {
      diamondSetStatus(`방 대기 중 (${diamondState.players.length}/3명)`);
    }
  } else if (msg.type === 'react') {
    diamondShowToast(`${msg.name}: ${DIAMOND_REACT_MAP[msg.key] || msg.key}`);
  }
}

function diamondCreateRoom() {
  const code = Math.random().toString(36).slice(2, 8).toUpperCase();
  diamondState.mode = 'online';
  diamondState.roomCode = code;
  diamondState.isHost = true;
  diamondState.mySeat = 0;
  diamondState.started = false;
  diamondState.playerCount = 2;
  diamondState.players = [{ id: diamondState.clientId, name: diamondGetMyName(), seat: 0, color: DIAMOND_COLORS[0] }];
  diamondResetPieces(diamondState.playerCount);
  diamondOpenChannel(code);
  diamondBroadcast({ type: 'state', state: diamondSerializeState() });

  const codeBox = document.getElementById('diamond-code-box');
  const codeText = document.getElementById('diamond-code-text');
  const startBtn = document.getElementById('diamond-start-btn');
  const leaveBtn = document.getElementById('diamond-leave-btn');
  const reacts = document.getElementById('diamond-reacts');
  if (codeBox) codeBox.classList.remove('hidden');
  if (codeText) codeText.textContent = code;
  if (startBtn) startBtn.classList.remove('hidden');
  if (leaveBtn) leaveBtn.classList.remove('hidden');
  if (reacts) reacts.classList.remove('hidden');

  diamondSetStatus(`방이 생성되었습니다! 코드(${code})를 공유하거나 바로 시작하세요.`);
  diamondRenderPlayers();
  diamondDrawBoard();
}

function diamondJoinRoom() {
  const input = document.getElementById('diamond-room-input');
  const code = (input ? input.value : '').trim().toUpperCase();
  if (code.length < 4) {
    diamondSetStatus('올바른 방 코드를 입력해 주세요.');
    return;
  }
  diamondState.mode = 'online';
  diamondState.roomCode = code;
  diamondState.isHost = false;
  diamondState.started = false;
  diamondOpenChannel(code);
  try {
    const saved = localStorage.getItem('zzapblox_diamond_room_' + code);
    if (saved) {
      const st = JSON.parse(saved);
      diamondState.players = st.players || [];
      diamondState.playerCount = st.playerCount || 2;
      diamondState.pieces = st.pieces || {};
    }
  } catch (e) {}
  if (diamondState.channel) {
    diamondState.channel.postMessage({
      type: 'join',
      code,
      from: diamondState.clientId,
      id: diamondState.clientId,
      name: diamondGetMyName()
    });
  }
  const codeBox = document.getElementById('diamond-code-box');
  const codeText = document.getElementById('diamond-code-text');
  const leaveBtn = document.getElementById('diamond-leave-btn');
  const reacts = document.getElementById('diamond-reacts');
  if (codeBox) codeBox.classList.remove('hidden');
  if (codeText) codeText.textContent = code;
  if (leaveBtn) leaveBtn.classList.remove('hidden');
  if (reacts) reacts.classList.remove('hidden');
  diamondSetStatus(`방(${code})에 입장 요청을 보냈습니다.`);
  diamondRenderPlayers();
  diamondDrawBoard();
}

function diamondHostStartGame() {
  if (!diamondState.isHost) return;
  diamondState.playerCount = Math.max(2, Math.min(3, diamondState.players.length));
  diamondState.started = true;
  diamondResetPieces(diamondState.playerCount);
  diamondUpdateTurnStatus();
  diamondBroadcast({ type: 'state', state: diamondSerializeState() });
  diamondRenderPlayers();
  diamondDrawBoard();
}

function diamondLeaveRoom() {
  diamondDisconnect(true);
}

function diamondDisconnect(updateMsg = true) {
  diamondClearAiTimer();
  if (diamondState.channel) {
    try { diamondState.channel.close(); } catch (e) {}
    diamondState.channel = null;
  }
  diamondState.roomCode = '';
  diamondState.isHost = false;
  diamondState.mySeat = -1;
  diamondState.started = false;
  diamondState.players = [];
  ['diamond-code-box', 'diamond-start-btn', 'diamond-leave-btn', 'diamond-reacts', 'diamond-rematch-btn'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
  if (updateMsg) {
    diamondSetStatus('연결을 끊었습니다. 다시 방을 만들거나 입장하세요.');
    diamondRenderPlayers();
  }
}

function diamondCopyCode() {
  if (!diamondState.roomCode) return;
  navigator.clipboard?.writeText(diamondState.roomCode).catch(() => {});
  diamondShowToast('방 코드가 복사되었습니다!');
}

function diamondCopyInviteLink() {
  if (!diamondState.roomCode) return;
  const url = new URL(window.location.href);
  url.searchParams.set('diamond', diamondState.roomCode);
  navigator.clipboard?.writeText(url.toString()).catch(() => {});
  diamondShowToast('초대 링크가 복사되었습니다!');
}

function diamondRequestRematch() {
  if (diamondState.mode === 'local') {
    diamondRestartLocal();
    return;
  }
  if (diamondState.isHost) {
    diamondHostStartGame();
  } else {
    diamondShowToast('호스트가 재대결을 시작할 수 있습니다.');
  }
}

function diamondSendReaction(key) {
  const label = DIAMOND_REACT_MAP[key] || key;
  diamondShowToast(`나: ${label}`);
  if (diamondState.mode === 'online' && diamondState.roomCode) {
    diamondBroadcast({ type: 'react', key, name: diamondGetMyName() });
  }
}

function diamondSyncProfile() {
  const me = diamondState.players.find(p => p.id === diamondState.clientId);
  if (me) {
    me.name = diamondGetMyName();
    diamondRenderPlayers();
  }
}

function diamondApplyInviteFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('diamond');
    if (code) {
      const input = document.getElementById('diamond-room-input');
      if (input) input.value = code.toUpperCase();
      return true;
    }
  } catch (e) {}
  return false;
}

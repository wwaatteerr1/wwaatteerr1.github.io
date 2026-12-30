/* 2인 네트워크 오목 (WebRTC P2P - PeerJS + 한 화면 2인 대전) */
const OMOK_SIZE = 15;
const OMOK_CANVAS_SIZE = 450;
const OMOK_PAD = 24;
const OMOK_STEP = (OMOK_CANVAS_SIZE - OMOK_PAD * 2) / (OMOK_SIZE - 1);
const OMOK_PEER_PREFIX = 'zzapblox-omok-v1-';
const OMOK_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const OMOK_PEERJS_URLS = [
  'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js',
  'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js'
];
const OMOK_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];
const OMOK_REACTIONS = {
  hi: '안녕!',
  nice: '좋은 수!',
  wait: '잠깐만요',
  fun: '재밌네요!',
  again: '한 판 더!'
};

let omokPeerLoadPromise = null;
let omokCanvasReady = false;
let omokCtx = null;

const omokState = {
  mode: 'online',
  board: omokCreateEmptyBoard(),
  turn: 1,
  myStone: 1,
  gameOver: false,
  winner: null,
  winLine: [],
  lastMove: null,
  hoverCell: null,
  moveCount: 0,
  rewarded: false,
  peer: null,
  conn: null,
  connected: false,
  role: null,
  roomCode: '',
  opp: { name: '대기 중', color: '#888888' },
  rematchRequestedByMe: false,
  rematchRequestedByOpp: false,
  aiLevel: 'normal',
  aiTimer: null,
  attemptId: 0,
  connTimer: null,
  reactTimer: null
};

function omokCreateEmptyBoard() {
  return Array.from({ length: OMOK_SIZE }, () => Array(OMOK_SIZE).fill(0));
}

function omokSafeColor(c, fallback) {
  return typeof c === 'string' && /^#[0-9a-fA-F]{3,6}$/.test(c) ? c : fallback;
}

function omokSafeName(n, fallback) {
  if (typeof n !== 'string') return fallback;
  const t = n.trim().slice(0, 16);
  return t || fallback;
}

function omokGenCode() {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += OMOK_CODE_CHARS[Math.floor(Math.random() * OMOK_CODE_CHARS.length)];
  }
  return code;
}

function omokSetStatus(msg) {
  const el = document.getElementById('omok-status');
  if (el) el.textContent = msg;
}

function omokShowReact(text) {
  const el = document.getElementById('omok-react-toast');
  if (!el) return;
  el.textContent = text;
  clearTimeout(omokState.reactTimer);
  omokState.reactTimer = setTimeout(() => { el.textContent = ''; }, 3000);
}

function omokLoadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      script.remove();
      reject(new Error('timeout'));
    }, 10000);
    script.src = url;
    script.async = true;
    script.onload = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    script.onerror = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      script.remove();
      reject(new Error('load error'));
    };
    document.head.appendChild(script);
  });
}

function omokLoadPeerJS() {
  if (typeof window.Peer === 'function') return Promise.resolve();
  if (omokPeerLoadPromise) return omokPeerLoadPromise;
  omokPeerLoadPromise = (async () => {
    for (const url of OMOK_PEERJS_URLS) {
      try {
        await omokLoadScript(url);
        if (typeof window.Peer === 'function') return;
      } catch (e) {}
    }
    omokPeerLoadPromise = null;
    throw new Error('PeerJS 로드 실패');
  })();
  return omokPeerLoadPromise;
}

function omokInitCanvas() {
  const canvas = document.getElementById('omok-canvas');
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = OMOK_CANVAS_SIZE * dpr;
  canvas.height = OMOK_CANVAS_SIZE * dpr;
  omokCtx = canvas.getContext('2d');
  if (omokCtx) omokCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (omokCanvasReady) return;
  omokCanvasReady = true;

  canvas.addEventListener('pointermove', (evt) => {
    if (evt.pointerType === 'touch') return;
    const cell = omokGetCellFromEvent(evt);
    const prev = omokState.hoverCell;
    if ((prev && cell && prev.row === cell.row && prev.col === cell.col) || (!prev && !cell)) return;
    omokState.hoverCell = cell;
    omokDrawBoard();
  });
  canvas.addEventListener('pointerleave', () => {
    if (!omokState.hoverCell) return;
    omokState.hoverCell = null;
    omokDrawBoard();
  });
  canvas.addEventListener('click', (evt) => {
    const cell = omokGetCellFromEvent(evt);
    if (cell) omokHandleBoardClick(cell.row, cell.col);
  });

  const roomInput = document.getElementById('omok-room-input');
  if (roomInput) {
    roomInput.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter') omokJoinRoom();
    });
  }
}

function omokGetCellFromEvent(evt) {
  const canvas = document.getElementById('omok-canvas');
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const x = ((evt.clientX - rect.left) / rect.width) * OMOK_CANVAS_SIZE;
  const y = ((evt.clientY - rect.top) / rect.height) * OMOK_CANVAS_SIZE;
  const col = Math.round((x - OMOK_PAD) / OMOK_STEP);
  const row = Math.round((y - OMOK_PAD) / OMOK_STEP);
  if (row < 0 || row >= OMOK_SIZE || col < 0 || col >= OMOK_SIZE) return null;
  const px = OMOK_PAD + col * OMOK_STEP;
  const py = OMOK_PAD + row * OMOK_STEP;
  if (Math.hypot(x - px, y - py) > OMOK_STEP * 0.55) return null;
  return { row, col };
}

function omokCanMoveNow() {
  if (omokState.gameOver) return false;
  if (omokState.mode === 'local') return true;
  if (omokState.mode === 'ai') return omokState.turn === omokState.myStone;
  return omokState.connected && omokState.turn === omokState.myStone;
}

function omokDrawBoard() {
  if (!omokCtx) return;
  const ctx = omokCtx;
  const bgGrad = ctx.createLinearGradient(0, 0, OMOK_CANVAS_SIZE, OMOK_CANVAS_SIZE);
  bgGrad.addColorStop(0, '#ebca8c');
  bgGrad.addColorStop(1, '#cfa15e');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, OMOK_CANVAS_SIZE, OMOK_CANVAS_SIZE);

  ctx.strokeStyle = '#5a3f1f';
  ctx.lineWidth = 1.1;
  for (let i = 0; i < OMOK_SIZE; i++) {
    const pos = OMOK_PAD + i * OMOK_STEP;
    ctx.beginPath();
    ctx.moveTo(OMOK_PAD, pos);
    ctx.lineTo(OMOK_CANVAS_SIZE - OMOK_PAD, pos);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pos, OMOK_PAD);
    ctx.lineTo(pos, OMOK_CANVAS_SIZE - OMOK_PAD);
    ctx.stroke();
  }

  ctx.strokeStyle = '#422c14';
  ctx.lineWidth = 2;
  ctx.strokeRect(OMOK_PAD, OMOK_PAD, OMOK_CANVAS_SIZE - OMOK_PAD * 2, OMOK_CANVAS_SIZE - OMOK_PAD * 2);

  const stars = [[3, 3], [3, 11], [7, 7], [11, 3], [11, 11]];
  ctx.fillStyle = '#422c14';
  for (const [r, c] of stars) {
    ctx.beginPath();
    ctx.arc(OMOK_PAD + c * OMOK_STEP, OMOK_PAD + r * OMOK_STEP, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  if (omokState.hoverCell && omokCanMoveNow()) {
    const { row, col } = omokState.hoverCell;
    if (omokState.board[row][col] === 0) {
      const px = OMOK_PAD + col * OMOK_STEP;
      const py = OMOK_PAD + row * OMOK_STEP;
      const previewStone = omokState.mode === 'local' ? omokState.turn : omokState.myStone;
      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = previewStone === 1 ? '#191b1d' : '#f8f9fa';
      ctx.beginPath();
      ctx.arc(px, py, OMOK_STEP * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  const radius = OMOK_STEP * 0.43;
  for (let r = 0; r < OMOK_SIZE; r++) {
    for (let c = 0; c < OMOK_SIZE; c++) {
      const stone = omokState.board[r][c];
      if (!stone) continue;
      const px = OMOK_PAD + c * OMOK_STEP;
      const py = OMOK_PAD + r * OMOK_STEP;

      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetX = 1;
      ctx.shadowOffsetY = 2;
      const g = ctx.createRadialGradient(px - radius * 0.3, py - radius * 0.3, radius * 0.1, px, py, radius);
      if (stone === 1) {
        g.addColorStop(0, '#5a5f66');
        g.addColorStop(1, '#121416');
      } else {
        g.addColorStop(0, '#ffffff');
        g.addColorStop(1, '#cfd4da');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (stone === 2) {
        ctx.strokeStyle = '#9aa0a6';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  if (omokState.lastMove) {
    const { row, col } = omokState.lastMove;
    const px = OMOK_PAD + col * OMOK_STEP;
    const py = OMOK_PAD + row * OMOK_STEP;
    ctx.fillStyle = '#e2231a';
    ctx.beginPath();
    ctx.arc(px, py, 3.6, 0, Math.PI * 2);
    ctx.fill();
  }

  if (omokState.winLine.length > 0) {
    ctx.strokeStyle = '#ffb703';
    ctx.lineWidth = 3;
    for (const pt of omokState.winLine) {
      const px = OMOK_PAD + pt.c * OMOK_STEP;
      const py = OMOK_PAD + pt.r * OMOK_STEP;
      ctx.beginPath();
      ctx.arc(px, py, radius + 1.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

function omokCheckWin(board, row, col, stone) {
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (const [dr, dc] of dirs) {
    const line = [{ r: row, c: col }];
    for (let step = 1; step < OMOK_SIZE; step++) {
      const r = row + dr * step;
      const c = col + dc * step;
      if (r < 0 || r >= OMOK_SIZE || c < 0 || c >= OMOK_SIZE || board[r][c] !== stone) break;
      line.push({ r, c });
    }
    for (let step = 1; step < OMOK_SIZE; step++) {
      const r = row - dr * step;
      const c = col - dc * step;
      if (r < 0 || r >= OMOK_SIZE || c < 0 || c >= OMOK_SIZE || board[r][c] !== stone) break;
      line.push({ r, c });
    }
    if (line.length >= 5) return line;
  }
  return null;
}

const OMOK_AI_LABELS = { easy: '쉬움', normal: '보통', hard: '어려움' };

function omokClearAiTimer() {
  if (omokState.aiTimer) {
    clearTimeout(omokState.aiTimer);
    omokState.aiTimer = null;
  }
}

function omokSetAiLevel(level) {
  if (!Object.prototype.hasOwnProperty.call(OMOK_AI_LABELS, level)) return;
  omokState.aiLevel = level;
  ['easy', 'normal', 'hard'].forEach((lv) => {
    const btn = document.getElementById('omok-ai-' + lv);
    if (!btn) return;
    btn.classList.toggle('omok-btn-blue', lv === level);
    btn.classList.toggle('omok-btn-sub', lv !== level);
  });
  if (omokState.mode === 'ai') {
    omokResetBoard(1);
    omokSetStatus(`AI 대전 (${OMOK_AI_LABELS[level]}) 시작! 내 차례(흑돌)입니다.`);
  }
}

function omokGetCandidateCells(board) {
  if (omokState.moveCount === 0) return [{ row: 7, col: 7 }];
  const candidates = [];
  for (let r = 0; r < OMOK_SIZE; r++) {
    for (let c = 0; c < OMOK_SIZE; c++) {
      if (board[r][c] !== 0) continue;
      let near = false;
      for (let dr = -2; dr <= 2 && !near; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < OMOK_SIZE && nc >= 0 && nc < OMOK_SIZE && board[nr][nc] !== 0) {
            near = true;
            break;
          }
        }
      }
      if (near) candidates.push({ row: r, col: c });
    }
  }
  if (candidates.length === 0) {
    for (let r = 0; r < OMOK_SIZE; r++) {
      for (let c = 0; c < OMOK_SIZE; c++) {
        if (board[r][c] === 0) candidates.push({ row: r, col: c });
      }
    }
  }
  return candidates;
}

function omokEvalCellPattern(board, row, col, stone) {
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  let total = 0;
  let openThrees = 0;
  let fours = 0;
  for (const [dr, dc] of dirs) {
    let count = 1;
    let openEnds = 0;
    for (let step = 1; step < 5; step++) {
      const r = row + dr * step;
      const c = col + dc * step;
      if (r < 0 || r >= OMOK_SIZE || c < 0 || c >= OMOK_SIZE) break;
      if (board[r][c] === stone) count++;
      else { if (board[r][c] === 0) openEnds++; break; }
    }
    for (let step = 1; step < 5; step++) {
      const r = row - dr * step;
      const c = col - dc * step;
      if (r < 0 || r >= OMOK_SIZE || c < 0 || c >= OMOK_SIZE) break;
      if (board[r][c] === stone) count++;
      else { if (board[r][c] === 0) openEnds++; break; }
    }
    // 한 칸 띄어진 패턴(점프 3/4) 보조 체크
    let gapBonus = 0;
    if (count < 5) {
      for (const sgn of [1, -1]) {
        const r1 = row + dr * sgn;
        const c1 = col + dc * sgn;
        if (r1 >= 0 && r1 < OMOK_SIZE && c1 >= 0 && c1 < OMOK_SIZE && board[r1][c1] === 0) {
          let jumpCount = 0;
          for (let step = 2; step < 5; step++) {
            const r = row + dr * sgn * step;
            const c = col + dc * sgn * step;
            if (r < 0 || r >= OMOK_SIZE || c < 0 || c >= OMOK_SIZE) break;
            if (board[r][c] === stone) jumpCount++;
            else break;
          }
          if (count + jumpCount >= 4) gapBonus = Math.max(gapBonus, 2400);
          else if (count + jumpCount === 3 && openEnds >= 1) gapBonus = Math.max(gapBonus, 900);
        }
      }
    }
    if (count >= 5) total += 100000;
    else if (count === 4 && openEnds === 2) { total += 18000; fours++; }
    else if (count === 4 && openEnds === 1) { total += 3200; fours++; }
    else if (count === 3 && openEnds === 2) { total += 2600; openThrees++; }
    else if (count === 3 && openEnds === 1) total += 320;
    else if (count === 2 && openEnds === 2) total += 220;
    else if (count === 2 && openEnds === 1) total += 30;
    else if (openEnds > 0) total += 5;
    total += gapBonus;
  }
  // 복합 위협(사사, 사삼, 쌍삼) 가산점
  if (fours >= 2) total += 16000;
  else if (fours >= 1 && openThrees >= 1) total += 14000;
  else if (openThrees >= 2) total += 9000;
  return total;
}

function omokScoreStaticMove(board, cell, aiStone, playerStone, atkW, defW, centerW) {
  const atk = omokEvalCellPattern(board, cell.row, cell.col, aiStone);
  const def = omokEvalCellPattern(board, cell.row, cell.col, playerStone);
  const centerDist = Math.abs(cell.row - 7) + Math.abs(cell.col - 7);
  let score = atk * atkW + def * defW - centerDist * centerW;
  if (atk >= 100000) score += 1000000;
  else if (def >= 100000) score += 500000;
  else if (atk >= 16000) score += 120000;
  else if (def >= 16000) score += 80000;
  else if (atk >= 9000) score += 25000;
  else if (def >= 9000) score += 18000;
  return { cell, atk, def, score };
}

function omokChooseAiMove() {
  const board = omokState.board;
  const aiStone = omokState.myStone === 1 ? 2 : 1;
  const playerStone = omokState.myStone;
  const candidates = omokGetCandidateCells(board);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const level = omokState.aiLevel;
  if (level === 'easy') {
    if (Math.random() < 0.75) {
      for (const cell of candidates) {
        if (omokEvalCellPattern(board, cell.row, cell.col, aiStone) >= 100000) return cell;
      }
      for (const cell of candidates) {
        if (omokEvalCellPattern(board, cell.row, cell.col, playerStone) >= 100000) return cell;
      }
    }
    const easyScored = candidates.map((cell) => omokScoreStaticMove(board, cell, aiStone, playerStone, 0.9, 0.85, 0.8));
    easyScored.sort((a, b) => b.score - a.score);
    const pickRange = Math.min(6, easyScored.length);
    return easyScored[Math.floor(Math.random() * pickRange)].cell;
  }

  const isHard = level === 'hard';
  const atkW = isHard ? 1.18 : 1.05;
  const defW = isHard ? 1.12 : 1.02;
  const centerW = isHard ? 3.0 : 1.6;
  const scored = candidates.map((cell) => omokScoreStaticMove(board, cell, aiStone, playerStone, atkW, defW, centerW));
  scored.sort((a, b) => b.score - a.score);

  // 즉시 승리 또는 필수 방어(5목/열린4/쌍삼 이상)
  if (scored[0].score >= 80000) {
    const topScore = scored[0].score;
    const topTies = scored.filter((item) => item.score >= topScore - 2);
    return topTies[Math.floor(Math.random() * topTies.length)].cell;
  }

  // 어려움: 상위 후보에 대해 1수 상대 응수 탐색(2-ply)
  if (isHard) {
    const beam = scored.slice(0, Math.min(12, scored.length));
    let bestItem = beam[0];
    let bestNet = -Infinity;
    for (const item of beam) {
      board[item.cell.row][item.cell.col] = aiStone;
      const nextCandidates = omokGetCandidateCells(board);
      let oppBest = 0;
      for (const nc of nextCandidates) {
        const oppScore = omokScoreStaticMove(board, nc, playerStone, aiStone, 1.08, 1.0, 2.0).score;
        if (oppScore > oppBest) oppBest = oppScore;
      }
      board[item.cell.row][item.cell.col] = 0;
      const net = item.score - oppBest * 0.85;
      if (net > bestNet) {
        bestNet = net;
        bestItem = item;
      }
    }
    return bestItem.cell;
  }

  // 보통: 상위 2개 수 중 85% 확률로 최선 수 선택
  const pickRange = Math.min(2, scored.length);
  const topSlice = scored.slice(0, pickRange);
  const idx = Math.random() < 0.85 ? 0 : Math.floor(Math.random() * topSlice.length);
  return topSlice[idx].cell;
}

function omokScheduleAiMove() {
  omokClearAiTimer();
  if (omokState.mode !== 'ai' || omokState.gameOver || omokState.turn === omokState.myStone) return;
  const delay = omokState.aiLevel === 'hard' ? 420 : (omokState.aiLevel === 'normal' ? 360 : 300);
  omokState.aiTimer = setTimeout(() => {
    omokState.aiTimer = null;
    if (omokState.mode !== 'ai' || omokState.gameOver || omokState.turn === omokState.myStone) return;
    let move = null;
    try { move = omokChooseAiMove(); } catch (e) { console.error('[omok] ai move:', e); }
    if (!move) {
      const emptyCells = [];
      for (let r = 0; r < OMOK_SIZE; r++) {
        for (let c = 0; c < OMOK_SIZE; c++) {
          if (omokState.board[r][c] === 0) emptyCells.push({ row: r, col: c });
        }
      }
      if (emptyCells.length === 0) {
        omokState.gameOver = true;
        omokState.winner = 0;
        omokClearAiTimer();
        omokDrawBoard();
        try { omokRenderPlayers(); } catch (e) { console.error('[omok] render:', e); }
        try { omokUpdateControls(); } catch (e) { console.error('[omok] controls:', e); }
        try { omokAwardCoins(0); } catch (e) { console.error('[omok] award:', e); }
        return;
      }
      move = emptyCells[0];
    }
    if (!move) return;
    try {
      omokApplyMove(move.row, move.col, omokState.turn, omokState.moveCount + 1);
    } catch (e) {
      console.error('[omok] ai apply:', e);
      omokDrawBoard();
      try { omokRenderPlayers(); } catch (err) { console.error('[omok] render:', err); }
      try { omokUpdateControls(); } catch (err) { console.error('[omok] controls:', err); }
      omokSetStatus('AI 착수 처리 중 오류가 발생했습니다. 다시 시도하거나 [새 판 시작]을 눌러주세요.');
    }
  }, delay);
}

function omokResetBoard(myStone) {
  omokClearAiTimer();
  omokState.board = omokCreateEmptyBoard();
  omokState.turn = 1;
  omokState.myStone = myStone;
  omokState.gameOver = false;
  omokState.winner = null;
  omokState.winLine = [];
  omokState.lastMove = null;
  omokState.moveCount = 0;
  omokState.rewarded = false;
  omokState.rematchRequestedByMe = false;
  omokState.rematchRequestedByOpp = false;
  omokRenderPlayers();
  omokUpdateControls();
  omokDrawBoard();
  if (omokState.mode === 'ai' && omokState.turn !== omokState.myStone) {
    omokScheduleAiMove();
  }
}

function omokSetMode(mode) {
  if (omokState.mode === mode) return;
  omokDisconnect(false);
  omokClearAiTimer();
  omokState.mode = mode;
  document.getElementById('omok-tab-online').classList.toggle('active', mode === 'online');
  document.getElementById('omok-tab-local').classList.toggle('active', mode === 'local');
  document.getElementById('omok-tab-ai').classList.toggle('active', mode === 'ai');
  document.getElementById('omok-online-panel').classList.toggle('hidden', mode !== 'online');
  document.getElementById('omok-ai-panel').classList.toggle('hidden', mode !== 'ai');
  if (mode === 'local') {
    omokResetBoard(1);
    omokSetStatus('한 화면 2인 대전 시작! 흑돌 차례입니다.');
  } else if (mode === 'ai') {
    omokResetBoard(1);
    omokSetStatus(`AI 대전 (${OMOK_AI_LABELS[omokState.aiLevel]}) 시작! 내 차례(흑돌)입니다.`);
  } else {
    omokResetBoard(1);
    omokSetStatus('방 만들기 또는 방 코드 입장으로 대전을 시작하세요.');
  }
  omokShowReact('');
}

function omokUpdateControls() {
  const isOnline = omokState.mode === 'online';
  const hasSession = Boolean(omokState.peer || omokState.conn || omokState.roomCode);
  const createBtn = document.getElementById('omok-create-btn');
  const joinBtn = document.getElementById('omok-join-btn');
  const roomInput = document.getElementById('omok-room-input');
  const leaveBtn = document.getElementById('omok-leave-btn');
  const codeBox = document.getElementById('omok-code-box');
  const codeText = document.getElementById('omok-code-text');
  const rematchBtn = document.getElementById('omok-rematch-btn');
  const reacts = document.getElementById('omok-reacts');

  if (createBtn) createBtn.disabled = hasSession;
  if (joinBtn) joinBtn.disabled = hasSession;
  if (roomInput) roomInput.disabled = hasSession;
  if (leaveBtn) leaveBtn.classList.toggle('hidden', !(isOnline && hasSession));
  if (codeBox) codeBox.classList.toggle('hidden', !(isOnline && omokState.role === 'host' && omokState.roomCode));
  if (codeText && omokState.roomCode) codeText.textContent = omokState.roomCode;
  if (reacts) reacts.classList.toggle('hidden', !(isOnline && omokState.connected));

  if (rematchBtn) {
    const showRematch = omokState.gameOver && (!isOnline || omokState.connected);
    rematchBtn.classList.toggle('hidden', !showRematch);
    if (showRematch) {
      if (!isOnline) {
        rematchBtn.disabled = false;
        rematchBtn.textContent = '다시 시작 (선공 교대)';
      } else if (omokState.rematchRequestedByMe) {
        rematchBtn.disabled = true;
        rematchBtn.textContent = '상대 수락 대기 중...';
      } else if (omokState.rematchRequestedByOpp) {
        rematchBtn.disabled = false;
        rematchBtn.textContent = '재대결 수락 (흑·백 교대)';
      } else {
        rematchBtn.disabled = false;
        rematchBtn.textContent = '재대결 요청';
      }
    }
  }
}

function omokRenderPlayers() {
  const p1Card = document.getElementById('omok-p1-card');
  const p2Card = document.getElementById('omok-p2-card');
  if (!p1Card || !p2Card) return;

  const isLocal = omokState.mode === 'local';
  const isAi = omokState.mode === 'ai';
  const p1Stone = omokState.myStone;
  const p2Stone = p1Stone === 1 ? 2 : 1;

  const myName = omokSafeName(user.name, '나');
  const myColor = omokSafeColor(user.color, '#8ac926');
  const oppName = isLocal
    ? '친구 (로컬)'
    : (isAi ? `AI (${OMOK_AI_LABELS[omokState.aiLevel]})` : omokSafeName(omokState.opp.name, '대기 중'));
  const oppColor = isLocal ? '#1982c4' : (isAi ? '#6f42c1' : omokSafeColor(omokState.opp.color, '#888888'));

  document.getElementById('omok-p1-avatar').style.background = myColor;
  document.getElementById('omok-p2-avatar').style.background = oppColor;
  document.getElementById('omok-p1-name').textContent = isLocal ? `${myName} (P1)` : `${myName} (나)`;
  document.getElementById('omok-p2-name').textContent = oppName;

  const p1Dot = document.getElementById('omok-p1-dot');
  const p2Dot = document.getElementById('omok-p2-dot');
  if (p1Dot) p1Dot.className = 'omok-stone-dot ' + (p1Stone === 1 ? 'black' : 'white');
  if (p2Dot) p2Dot.className = 'omok-stone-dot ' + (p2Stone === 1 ? 'black' : 'white');
  const p1Label = document.getElementById('omok-p1-label'); if (p1Label) { const d = p1Dot || document.createElement('i'); d.id = 'omok-p1-dot'; d.className = 'omok-stone-dot ' + (p1Stone === 1 ? 'black' : 'white'); p1Label.replaceChildren(d, document.createTextNode(p1Stone === 1 ? '흑돌 (선공)' : '백돌 (후공)')); }
  const p2Label = document.getElementById('omok-p2-label'); if (p2Label) { const d = p2Dot || document.createElement('i'); d.id = 'omok-p2-dot'; d.className = 'omok-stone-dot ' + (p2Stone === 1 ? 'black' : 'white'); p2Label.replaceChildren(d, document.createTextNode(p2Stone === 1 ? '흑돌 (선공)' : '백돌 (후공)')); }

  const active = !omokState.gameOver && (isLocal || isAi || omokState.connected);
  p1Card.classList.toggle('active-turn', active && omokState.turn === p1Stone);
  p2Card.classList.toggle('active-turn', active && omokState.turn === p2Stone);
}

function omokHandleBoardClick(row, col) {
  if (!omokCanMoveNow()) return;
  if (omokState.board[row][col] !== 0) return;
  const stone = omokState.mode === 'local' ? omokState.turn : omokState.myStone;
  const seq = omokState.moveCount + 1;
  omokApplyMove(row, col, stone, seq);
  if (omokState.mode === 'online') {
    omokSend({ type: 'move', row, col, seq });
  }
}

function omokApplyMove(row, col, stone, seq) {
  omokState.board[row][col] = stone;
  omokState.lastMove = { row, col };
  omokState.moveCount = seq;

  const winLine = omokCheckWin(omokState.board, row, col, stone);
  if (winLine) {
    omokState.gameOver = true;
    omokState.winner = stone;
    omokState.winLine = winLine;
    omokClearAiTimer();
    omokDrawBoard();
    try { omokRenderPlayers(); } catch (e) { console.error('[omok] render:', e); }
    try { omokUpdateControls(); } catch (e) { console.error('[omok] controls:', e); }
    try { omokAwardCoins(stone); } catch (e) { console.error('[omok] award:', e); }
    return;
    omokDrawBoard();
    omokRenderPlayers();
    omokUpdateControls();
    return;
  }

  if (omokState.moveCount >= OMOK_SIZE * OMOK_SIZE || !omokState.board.some((r) => r.includes(0))) {
    omokState.gameOver = true;
    omokState.winner = 0;
    omokClearAiTimer();
    omokDrawBoard();
    try { omokRenderPlayers(); } catch (e) { console.error('[omok] render:', e); }
    try { omokUpdateControls(); } catch (e) { console.error('[omok] controls:', e); }
    try { omokAwardCoins(0); } catch (e) { console.error('[omok] award:', e); }
    return;
    omokDrawBoard();
    omokRenderPlayers();
    omokUpdateControls();
    return;
  }

  omokState.turn = stone === 1 ? 2 : 1;
  if (omokState.mode === 'local') {
    const turnText = omokState.turn === 1 ? '흑돌' : '백돌';
    omokSetStatus(`${turnText} 차례입니다.`);
  } else if (omokState.mode === 'ai') {
    if (omokState.turn === omokState.myStone) {
      omokSetStatus(`내 차례입니다! (${omokState.myStone === 1 ? '흑돌' : '백돌'})`);
    } else {
      omokSetStatus(`AI(${OMOK_AI_LABELS[omokState.aiLevel]})가 생각 중...`);
    }
  } else if (omokState.turn === omokState.myStone) {
    omokSetStatus(`내 차례입니다! (${omokState.myStone === 1 ? '흑돌' : '백돌'})`);
  } else {
    omokSetStatus(`상대(${omokState.opp.name})가 두는 중...`);
  }
  omokDrawBoard();
  omokRenderPlayers();
  if (omokState.mode === 'ai' && omokState.turn !== omokState.myStone) {
    omokScheduleAiMove();
  }
}

function omokAwardCoins(winner) {
  if (omokState.rewarded) return;
  omokState.rewarded = true;
  let bonus = 0;
  let msg = '';
  if (omokState.mode === 'local') {
    bonus = 10;
    const winLabel = winner === 0 ? '무승부!' : (winner === 1 ? '흑돌 승리!' : '백돌 승리!');
    msg = `${winLabel} 참여 보상 +${bonus} 코인`;
  } else if (omokState.mode === 'ai') {
    const winRewards = { easy: 20, normal: 35, hard: 60 };
    if (winner === 0) {
      bonus = 15;
      msg = `무승부! AI(${OMOK_AI_LABELS[omokState.aiLevel]}) 보상 +${bonus} 코인`;
    } else if (winner === omokState.myStone) {
      bonus = winRewards[omokState.aiLevel] || 35;
      msg = `AI(${OMOK_AI_LABELS[omokState.aiLevel]}) 승리! 축하합니다 +${bonus} 코인`;
    } else {
      bonus = 5;
      msg = `AI(${OMOK_AI_LABELS[omokState.aiLevel]})에게 패배했습니다. 참여 보상 +${bonus} 코인`;
    }
  } else if (winner === 0) {
    bonus = 20;
    msg = `무승부! 보상 +${bonus} 코인`;
  } else if (winner === omokState.myStone) {
    bonus = 50;
    msg = `승리! 축하합니다 +${bonus} 코인`;
  } else {
    bonus = 10;
    msg = `아쉽게 패배했습니다. 참여 보상 +${bonus} 코인`;
  }
  try { grantCoins(bonus); } catch (e) { console.error('[omok] grantCoins:', e); }
  omokSetStatus(msg);
}

function omokSend(payload) {
  if (omokState.conn && omokState.conn.open) {
    try { omokState.conn.send(payload); } catch (e) {}
  }
}

function omokSyncProfile() {
  if (omokState.mode === 'online' && omokState.connected) {
    omokSend({ type: 'hello', name: user.name, color: user.color });
  }
}

function omokSendReaction(id) {
  if (omokState.mode !== 'online' || !omokState.connected) return;
  if (!Object.prototype.hasOwnProperty.call(OMOK_REACTIONS, id)) return;
  omokSend({ type: 'react', id });
  omokShowReact(`나: ${OMOK_REACTIONS[id]}`);
}

function omokRequestRematch() {
  if (!omokState.gameOver) return;
  if (omokState.mode === 'local' || omokState.mode === 'ai') {
    const nextStone = omokState.myStone === 1 ? 2 : 1;
    omokResetBoard(nextStone);
    if (omokState.mode === 'ai') {
      omokSetStatus(nextStone === 1
        ? `새 대국 시작! 내가 흑돌(선공)입니다.`
        : `새 대국 시작! AI(${OMOK_AI_LABELS[omokState.aiLevel]})가 흑돌(선공)로 먼저 둡니다.`);
    } else {
      omokSetStatus('새 대국 시작! 흑돌 차례입니다.');
    }
    return;
  }
  if (!omokState.connected) return;
  if (omokState.rematchRequestedByOpp) {
    omokSend({ type: 'rematch_accept' });
    omokStartRematch();
  } else if (!omokState.rematchRequestedByMe) {
    omokState.rematchRequestedByMe = true;
    omokSend({ type: 'rematch_request' });
    omokSetStatus('상대방에게 재대결을 요청했습니다.');
    omokUpdateControls();
  }
}

function omokStartRematch() {
  const nextMyStone = omokState.myStone === 1 ? 2 : 1;
  omokResetBoard(nextMyStone);
  omokSetStatus(nextMyStone === 1
    ? '재대결 시작! 내가 흑돌(선공)입니다.'
    : '재대결 시작! 상대가 흑돌(선공)입니다.');
}

function omokCopyCode() {
  copyTextWithFeedback(omokState.roomCode, 'omok-copy-btn', '복사됨!', '코드 복사');
}

function omokCopyInviteLink() {
  if (!omokState.roomCode) return;
  copyTextWithFeedback(buildInviteLink('room', omokState.roomCode), 'omok-copy-link-btn', '링크 복사됨!', '초대 링크 복사');
}

function omokApplyInviteFromUrl() {
  return applyInviteParam('room', 'omok-room-input', omokState, omokSetMode, omokSetStatus, '오목');
}

function omokFallbackCopy(text, cb) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch (e) {}
  ta.remove();
  cb();
}

function omokBindConn(conn, isHost, myAttempt) {
  omokState.conn = conn;
  conn.on('open', () => {
    if (omokState.attemptId !== myAttempt) { try { conn.close(); } catch (e) {} return; }
    clearTimeout(omokState.connTimer);
    omokState.connected = true;
    omokSend({ type: 'hello', name: user.name, color: user.color });
    omokResetBoard(isHost ? 1 : 2);
    omokSetStatus(isHost
      ? '친구가 입장했습니다! 내 차례(흑돌)입니다.'
      : '연결 완료! 상대(흑돌)의 첫 수를 기다리는 중...');
  });
  conn.on('data', (data) => {
    if (omokState.attemptId !== myAttempt) return;
    omokHandleNetData(data);
  });
  conn.on('close', () => {
    if (omokState.attemptId !== myAttempt) return;
    const wasConnected = omokState.connected;
    omokDisconnect(true);
    omokSetStatus(wasConnected
      ? '상대방과 연결이 끊어졌습니다.'
      : '연결이 종료되었습니다. 방 코드를 확인해 주세요.');
  });
  conn.on('error', () => {
    if (omokState.attemptId !== myAttempt) return;
    omokDisconnect(true);
    omokSetStatus('연결 중 오류가 발생했습니다. 다시 시도해 주세요.');
  });
}

function omokHandleNetData(data) {
  if (!data || typeof data !== 'object') return;
  switch (data.type) {
    case 'hello': {
      omokState.opp = {
        name: omokSafeName(data.name, '친구'),
        color: omokSafeColor(data.color, '#1982c4')
      };
      omokRenderPlayers();
      break;
    }
    case 'move': {
      if (!omokState.connected || omokState.gameOver) return;
      const { row, col, seq } = data;
      if (!Number.isInteger(row) || !Number.isInteger(col) || !Number.isInteger(seq)) return;
      if (row < 0 || row >= OMOK_SIZE || col < 0 || col >= OMOK_SIZE) return;
      const oppStone = omokState.myStone === 1 ? 2 : 1;
      if (omokState.turn !== oppStone) return;
      if (seq !== omokState.moveCount + 1) return;
      if (omokState.board[row][col] !== 0) return;
      omokApplyMove(row, col, oppStone, seq);
      break;
    }
    case 'rematch_request': {
      if (!omokState.gameOver) return;
      if (omokState.rematchRequestedByMe) {
        omokSend({ type: 'rematch_accept' });
        omokStartRematch();
      } else {
        omokState.rematchRequestedByOpp = true;
        omokSetStatus('상대방이 재대결을 요청했습니다! [재대결 수락]을 눌러주세요.');
        omokUpdateControls();
      }
      break;
    }
    case 'rematch_accept': {
      if (!omokState.gameOver) return;
      omokStartRematch();
      break;
    }
    case 'react': {
      if (typeof data.id === 'string' && Object.prototype.hasOwnProperty.call(OMOK_REACTIONS, data.id)) {
        omokShowReact(`${omokState.opp.name}: ${OMOK_REACTIONS[data.id]}`);
      }
      break;
    }
    case 'full': {
      omokDisconnect(false);
      omokSetStatus('이미 2명이 대전 중인 방입니다.');
      break;
    }
    case 'leave': {
      omokDisconnect(true);
      omokSetStatus('상대방이 방을 나갔습니다.');
      break;
    }
  }
}

async function omokCreateRoom(retryCount = 0, existingAttempt = null) {
  let myAttempt = existingAttempt;
  if (retryCount === 0) {
    omokDisconnect(false);
    myAttempt = ++omokState.attemptId;
    omokSetStatus('네트워크 모듈 불러오는 중...');
    try {
      await omokLoadPeerJS();
    } catch (e) {
      if (omokState.attemptId !== myAttempt) return;
      omokSetStatus('네트워크 연결 모듈을 불러오지 못했습니다. [한 화면 2인 대전]을 이용해 주세요.');
      return;
    }
    if (omokState.attemptId !== myAttempt) return;
  }

  const code = omokGenCode();
  let peer;
  try {
    peer = new Peer(OMOK_PEER_PREFIX + code, { config: { iceServers: OMOK_ICE_SERVERS } });
  } catch (e) {
    omokSetStatus('WebRTC 연결을 시작할 수 없습니다.');
    return;
  }
  omokState.peer = peer;
  omokState.role = 'host';
  omokState.roomCode = code;
  omokState.myStone = 1;
  omokUpdateControls();
  omokSetStatus('방 생성 중...');

  peer.on('open', () => {
    if (omokState.attemptId !== myAttempt) { try { peer.destroy(); } catch (e) {} return; }
    omokSetStatus('방 생성 완료! 친구에게 코드나 초대 링크를 공유하고 기다리는 중...');
    omokUpdateControls();
  });
  peer.on('connection', (conn) => {
    if (omokState.attemptId !== myAttempt) { try { conn.close(); } catch (e) {} return; }
    if (omokState.conn && omokState.conn.open) {
      conn.on('open', () => {
        try { conn.send({ type: 'full' }); conn.close(); } catch (e) {}
      });
      return;
    }
    omokBindConn(conn, true, myAttempt);
  });
  peer.on('error', (err) => {
    if (omokState.attemptId !== myAttempt) return;
    if (err && err.type === 'unavailable-id' && retryCount < 3) {
      try { peer.destroy(); } catch (e) {}
      omokState.peer = null;
      omokCreateRoom(retryCount + 1, myAttempt);
      return;
    }
    omokDisconnect(true);
    omokSetStatus('방 생성에 실패했습니다. 네트워크 상태를 확인하고 다시 시도해 주세요.');
  });
}

async function omokJoinRoom() {
  const input = document.getElementById('omok-room-input');
  const code = (input ? input.value : '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) {
    omokSetStatus('6자리 방 코드를 정확히 입력해 주세요.');
    return;
  }
  omokDisconnect(false);
  const myAttempt = ++omokState.attemptId;
  omokSetStatus('네트워크 모듈 불러오는 중...');
  try {
    await omokLoadPeerJS();
  } catch (e) {
    if (omokState.attemptId !== myAttempt) return;
    omokSetStatus('네트워크 연결 모듈을 불러오지 못했습니다. [한 화면 2인 대전]을 이용해 주세요.');
    return;
  }
  if (omokState.attemptId !== myAttempt) return;

  let peer;
  try {
    peer = new Peer({ config: { iceServers: OMOK_ICE_SERVERS } });
  } catch (e) {
    omokSetStatus('WebRTC 연결을 시작할 수 없습니다.');
    return;
  }
  omokState.peer = peer;
  omokState.role = 'guest';
  omokState.roomCode = code;
  omokState.myStone = 2;
  omokUpdateControls();
  omokSetStatus(`방(${code})에 연결 중...`);

  omokState.connTimer = setTimeout(() => {
    if (omokState.attemptId !== myAttempt || omokState.connected) return;
    omokDisconnect(true);
    omokSetStatus('연결 시간이 초과되었습니다. 방 코드와 네트워크 환경을 확인해 주세요.');
  }, 15000);

  peer.on('open', () => {
    if (omokState.attemptId !== myAttempt) { try { peer.destroy(); } catch (e) {} return; }
    const conn = peer.connect(OMOK_PEER_PREFIX + code, { reliable: true });
    omokBindConn(conn, false, myAttempt);
  });
  peer.on('error', (err) => {
    if (omokState.attemptId !== myAttempt) return;
    omokDisconnect(true);
    if (err && err.type === 'peer-unavailable') {
      omokSetStatus('해당 방 코드를 찾을 수 없습니다. 코드를 다시 확인해 주세요.');
    } else {
      omokSetStatus('연결에 실패했습니다. 네트워크 상태를 확인해 주세요.');
    }
  });
}

function omokLeaveRoom() {
  omokDisconnect(false);
  omokResetBoard(1);
  omokSetStatus('방에서 나왔습니다. 새로 방을 만들거나 코드를 입력해 주세요.');
}

function omokDisconnect(keepBoard) {
  omokClearAiTimer();
  omokState.attemptId += 1;
  clearTimeout(omokState.connTimer);
  omokState.connTimer = null;
  if (omokState.conn) {
    try {
      if (omokState.conn.open) omokState.conn.send({ type: 'leave' });
      omokState.conn.close();
    } catch (e) {}
    omokState.conn = null;
  }
  if (omokState.peer) {
    try { omokState.peer.destroy(); } catch (e) {}
    omokState.peer = null;
  }
  omokState.connected = false;
  omokState.role = null;
  omokState.roomCode = '';
  omokState.opp = { name: '대기 중', color: '#888888' };
  omokState.rematchRequestedByMe = false;
  omokState.rematchRequestedByOpp = false;
  if (!keepBoard) {
    omokState.board = omokCreateEmptyBoard();
    omokState.turn = 1;
    omokState.gameOver = false;
    omokState.winner = null;
    omokState.winLine = [];
    omokState.lastMove = null;
    omokState.moveCount = 0;
    omokState.rewarded = false;
  }
  omokRenderPlayers();
  omokUpdateControls();
  omokDrawBoard();
}

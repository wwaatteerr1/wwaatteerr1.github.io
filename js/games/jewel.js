const JEWEL_SIZE = 8;
const JEWEL_MAX_MOVES = 20;
const JEWEL_TYPES = [
  { id: 0, icon: '💎', color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.18)' },
  { id: 1, icon: '❤️', color: '#fb7185', bg: 'rgba(251, 113, 133, 0.18)' },
  { id: 2, icon: '💚', color: '#4ade80', bg: 'rgba(74, 222, 128, 0.18)' },
  { id: 3, icon: '💛', color: '#facc15', bg: 'rgba(250, 204, 21, 0.2)' },
  { id: 4, icon: '💜', color: '#c084fc', bg: 'rgba(192, 132, 252, 0.18)' },
  { id: 5, icon: '🧡', color: '#fb923c', bg: 'rgba(251, 146, 60, 0.18)' }
];
const JEWEL_BEST_KEY = 'zzapblox_jewel_best';

const jewelState = {
  board: [],
  selected: null,
  score: 0,
  best: 0,
  movesLeft: JEWEL_MAX_MOVES,
  combo: 0,
  busy: false,
  gameOver: false,
  initialized: false,
  dragStart: null
};

function jewelLoadBest() {
  try {
    const saved = parseInt(localStorage.getItem(JEWEL_BEST_KEY) || '0', 10);
    return Number.isFinite(saved) && saved >= 0 ? saved : 0;
  } catch (e) {
    return 0;
  }
}

function jewelSaveBest(val) {
  try {
    localStorage.setItem(JEWEL_BEST_KEY, String(val));
  } catch (e) {}
}

function jewelRandType() {
  return Math.floor(Math.random() * JEWEL_TYPES.length);
}

function jewelSetStatus(msg) {
  const el = document.getElementById('jewel-status');
  if (el) el.textContent = msg;
}

function jewelUpdateHud() {
  const s = document.getElementById('jewel-score');
  const m = document.getElementById('jewel-moves');
  const b = document.getElementById('jewel-best');
  const c = document.getElementById('jewel-combo');
  if (s) s.textContent = String(jewelState.score);
  if (m) m.textContent = String(jewelState.movesLeft);
  if (b) b.textContent = String(jewelState.best);
  if (c) c.textContent = jewelState.combo > 1 ? `x${jewelState.combo}` : '-';
}

function jewelFindMatches(board) {
  const matched = new Set();
  for (let r = 0; r < JEWEL_SIZE; r++) {
    let run = 1;
    for (let c = 1; c <= JEWEL_SIZE; c++) {
      if (c < JEWEL_SIZE && board[r][c] !== null && board[r][c] === board[r][c - 1]) {
        run++;
      } else {
        if (run >= 3 && board[r][c - 1] !== null) {
          for (let k = c - run; k < c; k++) matched.add(`${r},${k}`);
        }
        run = 1;
      }
    }
  }
  for (let c = 0; c < JEWEL_SIZE; c++) {
    let run = 1;
    for (let r = 1; r <= JEWEL_SIZE; r++) {
      if (r < JEWEL_SIZE && board[r][c] !== null && board[r][c] === board[r - 1][c]) {
        run++;
      } else {
        if (run >= 3 && board[r - 1][c] !== null) {
          for (let k = r - run; k < r; k++) matched.add(`${k},${c}`);
        }
        run = 1;
      }
    }
  }
  return matched;
}

function jewelHasValidMove(board) {
  for (let r = 0; r < JEWEL_SIZE; r++) {
    for (let c = 0; c < JEWEL_SIZE; c++) {
      const dirs = [[0, 1], [1, 0]];
      for (const [dr, dc] of dirs) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= JEWEL_SIZE || nc >= JEWEL_SIZE) continue;
        const tmp = board[r][c];
        board[r][c] = board[nr][nc];
        board[nr][nc] = tmp;
        const ok = jewelFindMatches(board).size > 0;
        board[nr][nc] = board[r][c];
        board[r][c] = tmp;
        if (ok) return true;
      }
    }
  }
  return false;
}

function jewelCreateBoard() {
  const board = [];
  for (let r = 0; r < JEWEL_SIZE; r++) {
    const row = [];
    for (let c = 0; c < JEWEL_SIZE; c++) {
      let t = jewelRandType();
      let guard = 0;
      while (
        guard < 20 &&
        ((c >= 2 && row[c - 1] === t && row[c - 2] === t) ||
         (r >= 2 && board[r - 1][c] === t && board[r - 2][c] === t))
      ) {
        t = jewelRandType();
        guard++;
      }
      row.push(t);
    }
    board.push(row);
  }
  return board;
}

function jewelShuffleBoard() {
  let guard = 0;
  do {
    jewelState.board = jewelCreateBoard();
    guard++;
  } while (!jewelHasValidMove(jewelState.board) && guard < 15);
}

function jewelRenderBoard(matchedSet) {
  const grid = document.getElementById('jewel-board');
  if (!grid) return;
  grid.innerHTML = '';
  for (let r = 0; r < JEWEL_SIZE; r++) {
    for (let c = 0; c < JEWEL_SIZE; c++) {
      const typeIdx = jewelState.board[r][c];
      const info = JEWEL_TYPES[typeIdx] || JEWEL_TYPES[0];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'jewel-cell';
      btn.dataset.r = String(r);
      btn.dataset.c = String(c);
      btn.style.setProperty('--jewel-bg', info.bg);
      btn.style.setProperty('--jewel-color', info.color);
      if (jewelState.selected && jewelState.selected.r === r && jewelState.selected.c === c) {
        btn.classList.add('selected');
      }
      if (matchedSet && matchedSet.has(`${r},${c}`)) {
        btn.classList.add('matched');
      }
      btn.setAttribute('aria-label', `${r + 1}행 ${c + 1}열 보석`);
      btn.textContent = typeIdx === null ? '' : info.icon;
      btn.addEventListener('click', () => jewelHandleClick(r, c));
      btn.addEventListener('pointerdown', (e) => {
        jewelState.dragStart = { r, c, x: e.clientX, y: e.clientY };
      });
      btn.addEventListener('pointerup', (e) => {
        if (!jewelState.dragStart) return;
        const ds = jewelState.dragStart;
        jewelState.dragStart = null;
        const dx = e.clientX - ds.x;
        const dy = e.clientY - ds.y;
        if (Math.abs(dx) < 18 && Math.abs(dy) < 18) return;
        let nr = ds.r;
        let nc = ds.c;
        if (Math.abs(dx) > Math.abs(dy)) nc += dx > 0 ? 1 : -1;
        else nr += dy > 0 ? 1 : -1;
        if (nr >= 0 && nr < JEWEL_SIZE && nc >= 0 && nc < JEWEL_SIZE) {
          jewelTrySwap(ds.r, ds.c, nr, nc);
        }
      });
      grid.appendChild(btn);
    }
  }
}

function jewelInit() {
  if (!jewelState.initialized) {
    jewelState.best = jewelLoadBest();
    jewelState.initialized = true;
    jewelReset();
    return;
  }
  jewelUpdateHud();
  jewelRenderBoard();
}

function jewelReset() {
  jewelState.score = 0;
  jewelState.movesLeft = JEWEL_MAX_MOVES;
  jewelState.combo = 0;
  jewelState.selected = null;
  jewelState.busy = false;
  jewelState.gameOver = false;
  jewelShuffleBoard();
  jewelUpdateHud();
  jewelRenderBoard();
  jewelSetStatus('같은 보석 3개 이상을 맞춰 보세요! (클릭 또는 드래그로 교환)');
}

function jewelHandleClick(r, c) {
  if (jewelState.busy || jewelState.gameOver) return;
  if (!jewelState.selected) {
    jewelState.selected = { r, c };
    jewelRenderBoard();
    return;
  }
  const prev = jewelState.selected;
  if (prev.r === r && prev.c === c) {
    jewelState.selected = null;
    jewelRenderBoard();
    return;
  }
  const dist = Math.abs(prev.r - r) + Math.abs(prev.c - c);
  if (dist === 1) {
    jewelTrySwap(prev.r, prev.c, r, c);
  } else {
    jewelState.selected = { r, c };
    jewelRenderBoard();
  }
}

function jewelSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jewelCollapseAndRefill() {
  for (let c = 0; c < JEWEL_SIZE; c++) {
    let writeRow = JEWEL_SIZE - 1;
    for (let r = JEWEL_SIZE - 1; r >= 0; r--) {
      if (jewelState.board[r][c] !== null) {
        jewelState.board[writeRow][c] = jewelState.board[r][c];
        if (writeRow !== r) jewelState.board[r][c] = null;
        writeRow--;
      }
    }
    for (let r = writeRow; r >= 0; r--) {
      jewelState.board[r][c] = jewelRandType();
    }
  }
}

async function jewelTrySwap(r1, c1, r2, c2) {
  if (jewelState.busy || jewelState.gameOver) return;
  jewelState.busy = true;
  jewelState.selected = null;

  const tmp = jewelState.board[r1][c1];
  jewelState.board[r1][c1] = jewelState.board[r2][c2];
  jewelState.board[r2][c2] = tmp;

  let matches = jewelFindMatches(jewelState.board);
  if (matches.size === 0) {
    jewelRenderBoard();
    await jewelSleep(160);
    jewelState.board[r2][c2] = jewelState.board[r1][c1];
    jewelState.board[r1][c1] = tmp;
    jewelRenderBoard();
    jewelSetStatus('3개 이상 이어지는 위치로만 교환할 수 있어요.');
    jewelState.busy = false;
    return;
  }

  jewelState.movesLeft = Math.max(0, jewelState.movesLeft - 1);
  jewelState.combo = 0;

  while (matches.size > 0) {
    jewelState.combo++;
    const gained = matches.size * 15 * jewelState.combo;
    jewelState.score += gained;
    if (jewelState.score > jewelState.best) {
      jewelState.best = jewelState.score;
      jewelSaveBest(jewelState.best);
    }
    jewelUpdateHud();
    jewelRenderBoard(matches);
    jewelSetStatus(jewelState.combo > 1 ? `🔥 ${jewelState.combo}연쇄 콤보! +${gained}점` : `✨ +${gained}점!`);
    await jewelSleep(240);

    for (const key of matches) {
      const [mr, mc] = key.split(',').map(Number);
      jewelState.board[mr][mc] = null;
    }
    jewelCollapseAndRefill();
    jewelRenderBoard();
    await jewelSleep(160);
    matches = jewelFindMatches(jewelState.board);
  }

  if (jewelState.movesLeft <= 0) {
    jewelState.gameOver = true;
    const reward = Math.max(10, Math.min(200, Math.floor(jewelState.score / 25)));
    if (typeof grantCoins === 'function') grantCoins(reward);
    jewelSetStatus(`게임 종료! 최종 ${jewelState.score}점 · 보상 +${reward} 코인`);
  } else if (!jewelHasValidMove(jewelState.board)) {
    jewelShuffleBoard();
    jewelRenderBoard();
    jewelSetStatus('더 이상 움직일 수 없어 보석을 새로 섞었어요!');
  }

  jewelState.busy = false;
  jewelUpdateHud();
}

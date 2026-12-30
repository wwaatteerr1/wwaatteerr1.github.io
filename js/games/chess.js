/* 2인 네트워크 체스 (WebRTC P2P - PeerJS + 한 화면 2인 대전) */
const CHESS_PEER_PREFIX = 'zzapblox-chess-v1-';
const CHESS_GLYPHS = {
  wK: '♔', wQ: '♕', wR: '♖', wB: '♗', wN: '♘', wP: '♙',
  bK: '♚', bQ: '♛', bR: '♜', bB: '♝', bN: '♞', bP: '♟'
};
const chessState = {
  mode: 'online',
  board: null,
  turn: 'w',
  myColor: 'w',
  castling: { wK: true, wQ: true, bK: true, bQ: true },
  enPassant: null,
  selected: null,
  legalMoves: [],
  lastMove: null,
  moveCount: 0,
  gameOver: false,
  winner: null,
  rewarded: false,
  peer: null,
  conn: null,
  connected: false,
  role: null,
  roomCode: '',
  opp: { name: '대기 중', color: '#888888' },
  rematchRequestedByMe: false,
  rematchRequestedByOpp: false,
  attemptId: 0,
  connTimer: null,
  reactTimer: null
};

function chessCreateInitialBoard() {
  const back = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
  const b = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (let c = 0; c < 8; c++) {
    b[0][c] = 'b' + back[c];
    b[1][c] = 'bP';
    b[6][c] = 'wP';
    b[7][c] = 'w' + back[c];
  }
  return b;
}

function chessCloneBoard(b) {
  return b.map((row) => row.slice());
}

function chessInBounds(r, c) {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

function chessFindKing(board, color) {
  const target = color + 'K';
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (board[r][c] === target) return { r, c };
    }
  }
  return null;
}

function chessIsSquareAttacked(board, row, col, byColor) {
  const pawnDir = byColor === 'w' ? 1 : -1;
  for (const dc of [-1, 1]) {
    const pr = row + pawnDir;
    const pc = col + dc;
    if (chessInBounds(pr, pc) && board[pr][pc] === byColor + 'P') return true;
  }
  const knightMoves = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  for (const [dr, dc] of knightMoves) {
    const nr = row + dr, nc = col + dc;
    if (chessInBounds(nr, nc) && board[nr][nc] === byColor + 'N') return true;
  }
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const kr = row + dr, kc = col + dc;
      if (chessInBounds(kr, kc) && board[kr][kc] === byColor + 'K') return true;
    }
  }
  const ortho = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (const [dr, dc] of ortho) {
    let r = row + dr, c = col + dc;
    while (chessInBounds(r, c)) {
      const p = board[r][c];
      if (p) {
        if (p[0] === byColor && (p[1] === 'R' || p[1] === 'Q')) return true;
        break;
      }
      r += dr; c += dc;
    }
  }
  const diag = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  for (const [dr, dc] of diag) {
    let r = row + dr, c = col + dc;
    while (chessInBounds(r, c)) {
      const p = board[r][c];
      if (p) {
        if (p[0] === byColor && (p[1] === 'B' || p[1] === 'Q')) return true;
        break;
      }
      r += dr; c += dc;
    }
  }
  return false;
}

function chessIsInCheck(board, color) {
  const king = chessFindKing(board, color);
  if (!king) return false;
  return chessIsSquareAttacked(board, king.r, king.c, color === 'w' ? 'b' : 'w');
}

function chessApplyOnBoard(board, move, enPassant) {
  const nb = chessCloneBoard(board);
  const piece = nb[move.fromR][move.fromC];
  nb[move.fromR][move.fromC] = null;
  if (piece[1] === 'P' && enPassant && move.toR === enPassant.r && move.toC === enPassant.c && !board[move.toR][move.toC]) {
    nb[move.fromR][move.toC] = null;
  }
  if (piece[1] === 'K' && Math.abs(move.toC - move.fromC) === 2) {
    if (move.toC === 6) { nb[move.toR][5] = nb[move.toR][7]; nb[move.toR][7] = null; }
    else if (move.toC === 2) { nb[move.toR][3] = nb[move.toR][0]; nb[move.toR][0] = null; }
  }
  if (piece[1] === 'P' && (move.toR === 0 || move.toR === 7)) {
    const promo = ['Q', 'R', 'B', 'N'].includes(move.promo) ? move.promo : 'Q';
    nb[move.toR][move.toC] = piece[0] + promo;
  } else {
    nb[move.toR][move.toC] = piece;
  }
  return nb;
}

function chessGetPseudoMoves(board, r, c, castling, enPassant) {
  const piece = board[r][c];
  if (!piece) return [];
  const color = piece[0];
  const type = piece[1];
  const opp = color === 'w' ? 'b' : 'w';
  const moves = [];

  if (type === 'P') {
    const dir = color === 'w' ? -1 : 1;
    const startRow = color === 'w' ? 6 : 1;
    if (chessInBounds(r + dir, c) && !board[r + dir][c]) {
      moves.push({ fromR: r, fromC: c, toR: r + dir, toC: c });
      if (r === startRow && !board[r + dir * 2][c]) {
        moves.push({ fromR: r, fromC: c, toR: r + dir * 2, toC: c });
      }
    }
    for (const dc of [-1, 1]) {
      const nr = r + dir, nc = c + dc;
      if (!chessInBounds(nr, nc)) continue;
      if (board[nr][nc] && board[nr][nc][0] === opp) {
        moves.push({ fromR: r, fromC: c, toR: nr, toC: nc, cap: true });
      } else if (enPassant && enPassant.r === nr && enPassant.c === nc) {
        moves.push({ fromR: r, fromC: c, toR: nr, toC: nc, cap: true });
      }
    }
  } else if (type === 'N') {
    for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
      const nr = r + dr, nc = c + dc;
      if (chessInBounds(nr, nc) && (!board[nr][nc] || board[nr][nc][0] === opp)) {
        moves.push({ fromR: r, fromC: c, toR: nr, toC: nc, cap: Boolean(board[nr][nc]) });
      }
    }
  } else if (type === 'B' || type === 'R' || type === 'Q') {
    const dirs = [];
    if (type === 'R' || type === 'Q') dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
    if (type === 'B' || type === 'Q') dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
    for (const [dr, dc] of dirs) {
      let nr = r + dr, nc = c + dc;
      while (chessInBounds(nr, nc)) {
        if (!board[nr][nc]) moves.push({ fromR: r, fromC: c, toR: nr, toC: nc });
        else {
          if (board[nr][nc][0] === opp) moves.push({ fromR: r, fromC: c, toR: nr, toC: nc, cap: true });
          break;
        }
        nr += dr; nc += dc;
      }
    }
  } else if (type === 'K') {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr, nc = c + dc;
        if (chessInBounds(nr, nc) && (!board[nr][nc] || board[nr][nc][0] === opp)) {
          moves.push({ fromR: r, fromC: c, toR: nr, toC: nc, cap: Boolean(board[nr][nc]) });
        }
      }
    }
    const homeRow = color === 'w' ? 7 : 0;
    if (r === homeRow && c === 4 && !chessIsSquareAttacked(board, homeRow, 4, opp)) {
      if (castling[color + 'K'] && board[homeRow][7] === color + 'R' && !board[homeRow][5] && !board[homeRow][6] &&
          !chessIsSquareAttacked(board, homeRow, 5, opp) && !chessIsSquareAttacked(board, homeRow, 6, opp)) {
        moves.push({ fromR: homeRow, fromC: 4, toR: homeRow, toC: 6 });
      }
      if (castling[color + 'Q'] && board[homeRow][0] === color + 'R' && !board[homeRow][1] && !board[homeRow][2] && !board[homeRow][3] &&
          !chessIsSquareAttacked(board, homeRow, 3, opp) && !chessIsSquareAttacked(board, homeRow, 2, opp)) {
        moves.push({ fromR: homeRow, fromC: 4, toR: homeRow, toC: 2 });
      }
    }
  }
  return moves;
}

function chessGetLegalMovesForSquare(r, c) {
  const piece = chessState.board[r][c];
  if (!piece) return [];
  const color = piece[0];
  return chessGetPseudoMoves(chessState.board, r, c, chessState.castling, chessState.enPassant).filter((m) => {
    const nb = chessApplyOnBoard(chessState.board, m, chessState.enPassant);
    return !chessIsInCheck(nb, color);
  });
}

function chessHasAnyLegalMove(color) {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = chessState.board[r][c];
      if (p && p[0] === color && chessGetLegalMovesForSquare(r, c).length > 0) return true;
    }
  }
  return false;
}

function chessSetStatus(msg) {
  const el = document.getElementById('chess-status');
  if (el) el.textContent = msg;
}

function chessShowReact(text) {
  const el = document.getElementById('chess-react-toast');
  if (!el) return;
  el.textContent = text;
  clearTimeout(chessState.reactTimer);
  chessState.reactTimer = setTimeout(() => { el.textContent = ''; }, 3000);
}

function chessCanMoveNow() {
  if (chessState.gameOver) return false;
  if (chessState.mode === 'local') return true;
  return chessState.connected && chessState.turn === chessState.myColor;
}

function chessResetBoard(myColor) {
  chessState.board = chessCreateInitialBoard();
  chessState.turn = 'w';
  chessState.myColor = myColor;
  chessState.castling = { wK: true, wQ: true, bK: true, bQ: true };
  chessState.enPassant = null;
  chessState.selected = null;
  chessState.legalMoves = [];
  chessState.lastMove = null;
  chessState.moveCount = 0;
  chessState.gameOver = false;
  chessState.winner = null;
  chessState.rewarded = false;
  chessState.rematchRequestedByMe = false;
  chessState.rematchRequestedByOpp = false;
  chessRenderPlayers();
  chessUpdateControls();
  chessRenderBoard();
}

function chessSetMode(mode) {
  if (chessState.mode === mode) return;
  chessDisconnect(false);
  chessState.mode = mode;
  document.getElementById('chess-tab-online').classList.toggle('active', mode === 'online');
  document.getElementById('chess-tab-local').classList.toggle('active', mode === 'local');
  document.getElementById('chess-online-panel').classList.toggle('hidden', mode !== 'online');
  chessResetBoard('w');
  chessSetStatus(mode === 'local'
    ? '한 화면 2인 체스 시작! 백(선공) 차례입니다.'
    : '방 만들기 또는 방 코드 입장으로 대전을 시작하세요.');
  chessShowReact('');
}

function chessUpdateControls() {
  const isOnline = chessState.mode === 'online';
  const hasSession = Boolean(chessState.peer || chessState.conn || chessState.roomCode);
  const createBtn = document.getElementById('chess-create-btn');
  const joinBtn = document.getElementById('chess-join-btn');
  const roomInput = document.getElementById('chess-room-input');
  const leaveBtn = document.getElementById('chess-leave-btn');
  const codeBox = document.getElementById('chess-code-box');
  const codeText = document.getElementById('chess-code-text');
  const rematchBtn = document.getElementById('chess-rematch-btn');
  const reacts = document.getElementById('chess-reacts');

  if (createBtn) createBtn.disabled = hasSession;
  if (joinBtn) joinBtn.disabled = hasSession;
  if (roomInput) roomInput.disabled = hasSession;
  if (leaveBtn) leaveBtn.classList.toggle('hidden', !(isOnline && hasSession));
  if (codeBox) codeBox.classList.toggle('hidden', !(isOnline && chessState.role === 'host' && chessState.roomCode));
  if (codeText && chessState.roomCode) codeText.textContent = chessState.roomCode;
  if (reacts) reacts.classList.toggle('hidden', !(isOnline && chessState.connected));

  if (rematchBtn) {
    const showRematch = chessState.gameOver && (!isOnline || chessState.connected);
    rematchBtn.classList.toggle('hidden', !showRematch);
    if (showRematch) {
      if (!isOnline) {
        rematchBtn.disabled = false;
        rematchBtn.textContent = '다시 시작 (진영 교대)';
      } else if (chessState.rematchRequestedByMe) {
        rematchBtn.disabled = true;
        rematchBtn.textContent = '상대 수락 대기 중...';
      } else if (chessState.rematchRequestedByOpp) {
        rematchBtn.disabled = false;
        rematchBtn.textContent = '재대결 수락 (흑·백 교대)';
      } else {
        rematchBtn.disabled = false;
        rematchBtn.textContent = '재대결 요청';
      }
    }
  }
}

function chessRenderPlayers() {
  const p1Card = document.getElementById('chess-p1-card');
  const p2Card = document.getElementById('chess-p2-card');
  if (!p1Card || !p2Card) return;
  const isLocal = chessState.mode === 'local';
  const p1Color = chessState.myColor;
  const p2Color = p1Color === 'w' ? 'b' : 'w';
  document.getElementById('chess-p1-avatar').style.background = omokSafeColor(user.color, '#8ac926');
  document.getElementById('chess-p2-avatar').style.background = isLocal ? '#1982c4' : omokSafeColor(chessState.opp.color, '#888888');
  document.getElementById('chess-p1-name').textContent = isLocal ? `${omokSafeName(user.name, '나')} (P1)` : `${omokSafeName(user.name, '나')} (나)`;
  document.getElementById('chess-p2-name').textContent = isLocal ? '친구 (로컬)' : omokSafeName(chessState.opp.name, '대기 중');
  document.getElementById('chess-p1-dot').className = 'omok-stone-dot ' + (p1Color === 'w' ? 'white' : 'black');
  document.getElementById('chess-p2-dot').className = 'omok-stone-dot ' + (p2Color === 'w' ? 'white' : 'black');
  document.getElementById('chess-p1-label').textContent = p1Color === 'w' ? '백 (선공)' : '흑 (후공)';
  document.getElementById('chess-p2-label').textContent = p2Color === 'w' ? '백 (선공)' : '흑 (후공)';
  const active = !chessState.gameOver && (isLocal || chessState.connected);
  p1Card.classList.toggle('active-turn', active && chessState.turn === p1Color);
  p2Card.classList.toggle('active-turn', active && chessState.turn === p2Color);
}

function chessRenderBoard() {
  const el = document.getElementById('chess-board');
  if (!el) return;
  if (!chessState.board) chessState.board = chessCreateInitialBoard();
  const flipped = chessState.mode === 'online' && chessState.myColor === 'b';
  const inCheckColor = !chessState.gameOver && chessIsInCheck(chessState.board, chessState.turn) ? chessState.turn : null;
  const kingCheck = inCheckColor ? chessFindKing(chessState.board, inCheckColor) : null;

  el.textContent = '';
  for (let vr = 0; vr < 8; vr++) {
    for (let vc = 0; vc < 8; vc++) {
      const r = flipped ? 7 - vr : vr;
      const c = flipped ? 7 - vc : vc;
      const sq = document.createElement('div');
      sq.className = 'chess-sq ' + ((r + c) % 2 === 0 ? 'light' : 'dark');
      if (chessState.lastMove && ((chessState.lastMove.fromR === r && chessState.lastMove.fromC === c) || (chessState.lastMove.toR === r && chessState.lastMove.toC === c))) {
        sq.classList.add('last-move');
      }
      if (chessState.selected && chessState.selected.r === r && chessState.selected.c === c) {
        sq.classList.add('selected');
      }
      if (kingCheck && kingCheck.r === r && kingCheck.c === c) {
        sq.classList.add('in-check');
      }
      const lm = chessState.legalMoves.find((m) => m.toR === r && m.toC === c);
      if (lm) sq.classList.add(lm.cap ? 'legal-cap' : 'legal-dot');
      const piece = chessState.board[r][c];
      if (piece) {
        const span = document.createElement('span');
        span.className = 'chess-piece ' + (piece[0] === 'w' ? 'white' : 'black');
        span.textContent = CHESS_GLYPHS[piece] || '';
        sq.appendChild(span);
      }
      sq.addEventListener('click', () => chessHandleSquareClick(r, c));
      el.appendChild(sq);
    }
  }
}

function chessHandleSquareClick(r, c) {
  if (!chessCanMoveNow()) return;
  const activeColor = chessState.mode === 'local' ? chessState.turn : chessState.myColor;
  const chosen = chessState.legalMoves.find((m) => m.toR === r && m.toC === c);
  if (chosen) {
    const promoEl = document.getElementById('chess-promo-select');
    const promo = promoEl && ['Q', 'R', 'B', 'N'].includes(promoEl.value) ? promoEl.value : 'Q';
    const move = { fromR: chosen.fromR, fromC: chosen.fromC, toR: chosen.toR, toC: chosen.toC, promo };
    const seq = chessState.moveCount + 1;
    chessApplyMove(move, seq);
    if (chessState.mode === 'online') chessSend({ type: 'move', move, seq });
    return;
  }
  const p = chessState.board[r][c];
  if (p && p[0] === activeColor) {
    chessState.selected = { r, c };
    chessState.legalMoves = chessGetLegalMovesForSquare(r, c);
  } else {
    chessState.selected = null;
    chessState.legalMoves = [];
  }
  chessRenderBoard();
}

function chessApplyMove(move, seq) {
  const piece = chessState.board[move.fromR][move.fromC];
  const nextEnPassant = (piece[1] === 'P' && Math.abs(move.toR - move.fromR) === 2)
    ? { r: (move.fromR + move.toR) / 2, c: move.fromC }
    : null;
  chessState.board = chessApplyOnBoard(chessState.board, move, chessState.enPassant);
  chessState.enPassant = nextEnPassant;
  if (piece === 'wK') { chessState.castling.wK = false; chessState.castling.wQ = false; }
  if (piece === 'bK') { chessState.castling.bK = false; chessState.castling.bQ = false; }
  if (move.fromR === 7 && move.fromC === 0) chessState.castling.wQ = false;
  if (move.fromR === 7 && move.fromC === 7) chessState.castling.wK = false;
  if (move.fromR === 0 && move.fromC === 0) chessState.castling.bQ = false;
  if (move.fromR === 0 && move.fromC === 7) chessState.castling.bK = false;
  if (move.toR === 7 && move.toC === 0) chessState.castling.wQ = false;
  if (move.toR === 7 && move.toC === 7) chessState.castling.wK = false;
  if (move.toR === 0 && move.toC === 0) chessState.castling.bQ = false;
  if (move.toR === 0 && move.toC === 7) chessState.castling.bK = false;

  chessState.lastMove = move;
  chessState.selected = null;
  chessState.legalMoves = [];
  chessState.moveCount = seq;
  chessState.turn = chessState.turn === 'w' ? 'b' : 'w';

  const inCheck = chessIsInCheck(chessState.board, chessState.turn);
  const hasMove = chessHasAnyLegalMove(chessState.turn);
  if (!hasMove) {
    chessState.gameOver = true;
    chessState.winner = inCheck ? (chessState.turn === 'w' ? 'b' : 'w') : 'draw';
    chessAwardCoins(chessState.winner);
  } else {
    const turnLabel = chessState.turn === 'w' ? '백' : '흑';
    const checkTxt = inCheck ? ' · 체크!' : '';
    if (chessState.mode === 'local') {
      chessSetStatus(`${turnLabel} 차례입니다.${checkTxt}`);
    } else if (chessState.turn === chessState.myColor) {
      chessSetStatus(`내 차례입니다! (${turnLabel})${checkTxt}`);
    } else {
      chessSetStatus(`상대(${chessState.opp.name})가 두는 중...${checkTxt}`);
    }
  }
  chessRenderBoard();
  chessRenderPlayers();
  chessUpdateControls();
}

function chessAwardCoins(winner) {
  if (chessState.rewarded) return;
  chessState.rewarded = true;
  let bonus = 0;
  let msg = '';
  if (chessState.mode === 'local') {
    bonus = 10;
    const lbl = winner === 'draw' ? '스테일메이트(무승부)!' : (winner === 'w' ? '체크메이트! 백 승리!' : '체크메이트! 흑 승리!');
    msg = `${lbl} 참여 보상 +${bonus} 코인`;
  } else if (winner === 'draw') {
    bonus = 20;
    msg = `무승부(스테일메이트)! 보상 +${bonus} 코인`;
  } else if (winner === chessState.myColor) {
    bonus = 60;
    msg = `체크메이트 승리! 축하합니다 +${bonus} 코인`;
  } else {
    bonus = 10;
    msg = `체크메이트 패배. 참여 보상 +${bonus} 코인`;
  }
  grantCoins(bonus);
  chessSetStatus(msg);
}

function chessSend(payload) {
  if (chessState.conn && chessState.conn.open) {
    try { chessState.conn.send(payload); } catch (e) {}
  }
}

function chessSyncProfile() {
  if (chessState.mode === 'online' && chessState.connected) {
    chessSend({ type: 'hello', name: user.name, color: user.color });
  }
}

function chessSendReaction(id) {
  if (chessState.mode !== 'online' || !chessState.connected) return;
  if (!Object.prototype.hasOwnProperty.call(OMOK_REACTIONS, id)) return;
  chessSend({ type: 'react', id });
  chessShowReact(`나: ${OMOK_REACTIONS[id]}`);
}

function chessRequestRematch() {
  if (!chessState.gameOver) return;
  if (chessState.mode === 'local') {
    chessResetBoard(chessState.myColor === 'w' ? 'b' : 'w');
    chessSetStatus('새 대국 시작! 백(선공) 차례입니다.');
    return;
  }
  if (!chessState.connected) return;
  if (chessState.rematchRequestedByOpp) {
    chessSend({ type: 'rematch_accept' });
    chessStartRematch();
  } else if (!chessState.rematchRequestedByMe) {
    chessState.rematchRequestedByMe = true;
    chessSend({ type: 'rematch_request' });
    chessSetStatus('상대방에게 재대결을 요청했습니다.');
    chessUpdateControls();
  }
}

function chessStartRematch() {
  const nextColor = chessState.myColor === 'w' ? 'b' : 'w';
  chessResetBoard(nextColor);
  chessSetStatus(nextColor === 'w' ? '재대결 시작! 내가 백(선공)입니다.' : '재대결 시작! 상대가 백(선공)입니다.');
}

function chessCopyCode() {
  copyTextWithFeedback(chessState.roomCode, 'chess-copy-btn', '복사됨!', '코드 복사');
}

function chessCopyInviteLink() {
  if (!chessState.roomCode) return;
  copyTextWithFeedback(buildInviteLink('chess', chessState.roomCode), 'chess-copy-link-btn', '링크 복사됨!', '초대 링크 복사');
}

function chessApplyInviteFromUrl() {
  return applyInviteParam('chess', 'chess-room-input', chessState, chessSetMode, chessSetStatus, '체스');
}

function chessBindConn(conn, isHost, myAttempt) {
  chessState.conn = conn;
  conn.on('open', () => {
    if (chessState.attemptId !== myAttempt) { try { conn.close(); } catch (e) {} return; }
    clearTimeout(chessState.connTimer);
    chessState.connected = true;
    chessSend({ type: 'hello', name: user.name, color: user.color });
    chessResetBoard(isHost ? 'w' : 'b');
    chessSetStatus(isHost ? '친구가 입장했습니다! 내 차례(백)입니다.' : '연결 완료! 상대(백)의 첫 수를 기다리는 중...');
  });
  conn.on('data', (data) => { if (chessState.attemptId === myAttempt) chessHandleNetData(data); });
  conn.on('close', () => {
    if (chessState.attemptId !== myAttempt) return;
    const was = chessState.connected;
    chessDisconnect(true);
    chessSetStatus(was ? '상대방과 연결이 끊어졌습니다.' : '연결이 종료되었습니다. 방 코드를 확인해 주세요.');
  });
  conn.on('error', () => {
    if (chessState.attemptId !== myAttempt) return;
    chessDisconnect(true);
    chessSetStatus('연결 중 오류가 발생했습니다. 다시 시도해 주세요.');
  });
}

function chessHandleNetData(data) {
  if (!data || typeof data !== 'object') return;
  switch (data.type) {
    case 'hello':
      chessState.opp = { name: omokSafeName(data.name, '친구'), color: omokSafeColor(data.color, '#1982c4') };
      chessRenderPlayers();
      break;
    case 'move': {
      if (!chessState.connected || chessState.gameOver || !data.move) return;
      const { move, seq } = data;
      if (seq !== chessState.moveCount + 1) return;
      const oppColor = chessState.myColor === 'w' ? 'b' : 'w';
      if (chessState.turn !== oppColor) return;
      const p = chessInBounds(move.fromR, move.fromC) ? chessState.board[move.fromR][move.fromC] : null;
      if (!p || p[0] !== oppColor) return;
      const legal = chessGetLegalMovesForSquare(move.fromR, move.fromC).find((m) => m.toR === move.toR && m.toC === move.toC);
      if (!legal) return;
      chessApplyMove({ fromR: move.fromR, fromC: move.fromC, toR: move.toR, toC: move.toC, promo: move.promo }, seq);
      break;
    }
    case 'rematch_request':
      if (!chessState.gameOver) return;
      if (chessState.rematchRequestedByMe) { chessSend({ type: 'rematch_accept' }); chessStartRematch(); }
      else { chessState.rematchRequestedByOpp = true; chessSetStatus('상대방이 재대결을 요청했습니다! [재대결 수락]을 눌러주세요.'); chessUpdateControls(); }
      break;
    case 'rematch_accept':
      if (chessState.gameOver) chessStartRematch();
      break;
    case 'react':
      if (typeof data.id === 'string' && Object.prototype.hasOwnProperty.call(OMOK_REACTIONS, data.id)) {
        chessShowReact(`${chessState.opp.name}: ${OMOK_REACTIONS[data.id]}`);
      }
      break;
    case 'full':
      chessDisconnect(false);
      chessSetStatus('이미 2명이 대전 중인 방입니다.');
      break;
    case 'leave':
      chessDisconnect(true);
      chessSetStatus('상대방이 방을 나갔습니다.');
      break;
  }
}

async function chessCreateRoom(retryCount = 0, existingAttempt = null) {
  let myAttempt = existingAttempt;
  if (retryCount === 0) {
    chessDisconnect(false);
    myAttempt = ++chessState.attemptId;
    chessSetStatus('네트워크 모듈 불러오는 중...');
    try { await omokLoadPeerJS(); }
    catch (e) { if (chessState.attemptId === myAttempt) chessSetStatus('네트워크 연결 모듈을 불러오지 못했습니다. [한 화면 2인 대전]을 이용해 주세요.'); return; }
    if (chessState.attemptId !== myAttempt) return;
  }
  const code = omokGenCode();
  let peer;
  try { peer = new Peer(CHESS_PEER_PREFIX + code, { config: { iceServers: OMOK_ICE_SERVERS } }); }
  catch (e) { chessSetStatus('WebRTC 연결을 시작할 수 없습니다.'); return; }
  chessState.peer = peer; chessState.role = 'host'; chessState.roomCode = code; chessState.myColor = 'w';
  chessUpdateControls(); chessSetStatus('방 생성 중...');
  peer.on('open', () => {
    if (chessState.attemptId !== myAttempt) { try { peer.destroy(); } catch (e) {} return; }
    chessSetStatus('방 생성 완료! 친구에게 코드나 초대 링크를 공유하고 기다리는 중...');
    chessUpdateControls();
  });
  peer.on('connection', (conn) => {
    if (chessState.attemptId !== myAttempt) { try { conn.close(); } catch (e) {} return; }
    if (chessState.conn && chessState.conn.open) {
      conn.on('open', () => { try { conn.send({ type: 'full' }); conn.close(); } catch (e) {} });
      return;
    }
    chessBindConn(conn, true, myAttempt);
  });
  peer.on('error', (err) => {
    if (chessState.attemptId !== myAttempt) return;
    if (err && err.type === 'unavailable-id' && retryCount < 3) {
      try { peer.destroy(); } catch (e) {} 
      chessState.peer = null;
      chessCreateRoom(retryCount + 1, myAttempt);
      return;
    }
    chessDisconnect(true);
    chessSetStatus('방 생성에 실패했습니다. 네트워크 상태를 확인하고 다시 시도해 주세요.');
  });
}

async function chessJoinRoom() {
  const input = document.getElementById('chess-room-input');
  const code = (input ? input.value : '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) { chessSetStatus('6자리 방 코드를 정확히 입력해 주세요.'); return; }
  chessDisconnect(false);
  const myAttempt = ++chessState.attemptId;
  chessSetStatus('네트워크 모듈 불러오는 중...');
  try { await omokLoadPeerJS(); }
  catch (e) { if (chessState.attemptId === myAttempt) chessSetStatus('네트워크 연결 모듈을 불러오지 못했습니다. [한 화면 2인 대전]을 이용해 주세요.'); return; }
  if (chessState.attemptId !== myAttempt) return;
  let peer;
  try { peer = new Peer({ config: { iceServers: OMOK_ICE_SERVERS } }); }
  catch (e) { chessSetStatus('WebRTC 연결을 시작할 수 없습니다.'); return; }
  chessState.peer = peer; chessState.role = 'guest'; chessState.roomCode = code; chessState.myColor = 'b';
  chessUpdateControls(); chessSetStatus(`방(${code})에 연결 중...`);
  chessState.connTimer = setTimeout(() => {
    if (chessState.attemptId !== myAttempt || chessState.connected) return;
    chessDisconnect(true);
    chessSetStatus('연결 시간이 초과되었습니다. 방 코드와 네트워크 환경을 확인해 주세요.');
  }, 15000);
  peer.on('open', () => {
    if (chessState.attemptId !== myAttempt) { try { peer.destroy(); } catch (e) {} return; }
    chessBindConn(peer.connect(CHESS_PEER_PREFIX + code, { reliable: true }), false, myAttempt);
  });
  peer.on('error', (err) => {
    if (chessState.attemptId !== myAttempt) return;
    chessDisconnect(true);
    chessSetStatus(err && err.type === 'peer-unavailable' ? '해당 방 코드를 찾을 수 없습니다. 코드를 다시 확인해 주세요.' : '연결에 실패했습니다. 네트워크 상태를 확인해 주세요.');
  });
}

function chessLeaveRoom() {
  chessDisconnect(false);
  chessResetBoard('w');
  chessSetStatus('방에서 나왔습니다. 새로 방을 만들거나 코드를 입력해 주세요.');
}

function chessDisconnect(keepBoard) {
  chessState.attemptId += 1;
  clearTimeout(chessState.connTimer);
  chessState.connTimer = null;
  if (chessState.conn) {
    try { if (chessState.conn.open) chessState.conn.send({ type: 'leave' }); chessState.conn.close(); } catch (e) {}
    chessState.conn = null;
  }
  if (chessState.peer) { try { chessState.peer.destroy(); } catch (e) {} chessState.peer = null; }
  chessState.connected = false; chessState.role = null; chessState.roomCode = '';
  chessState.opp = { name: '대기 중', color: '#888888' };
  chessState.rematchRequestedByMe = false; chessState.rematchRequestedByOpp = false;
  if (!keepBoard) {
    chessState.board = chessCreateInitialBoard();
    chessState.turn = 'w'; chessState.castling = { wK: true, wQ: true, bK: true, bQ: true };
    chessState.enPassant = null; chessState.selected = null; chessState.legalMoves = [];
    chessState.lastMove = null; chessState.moveCount = 0; chessState.gameOver = false;
    chessState.winner = null; chessState.rewarded = false;
  }
  chessRenderPlayers();
  chessUpdateControls();
  chessRenderBoard();
}

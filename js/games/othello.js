/* 2인 네트워크 오델로 (WebRTC P2P - PeerJS + 한 화면 2인 대전) */
const OTHELLO_SIZE = 8;
const OTHELLO_PEER_PREFIX = 'zzapblox-othello-v1-';
const OTHELLO_DIRS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const othelloState = {
  mode: 'online',
  board: null,
  turn: 1,
  myColor: 1,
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

function othelloCreateInitialBoard() {
  const b = Array.from({ length: OTHELLO_SIZE }, () => Array(OTHELLO_SIZE).fill(0));
  b[3][3] = 2; b[3][4] = 1;
  b[4][3] = 1; b[4][4] = 2;
  return b;
}

function othelloInBounds(r, c) {
  return r >= 0 && r < OTHELLO_SIZE && c >= 0 && c < OTHELLO_SIZE;
}

function othelloGetFlips(board, row, col, color) {
  if (!othelloInBounds(row, col) || board[row][col] !== 0) return [];
  const opp = color === 1 ? 2 : 1;
  const flips = [];
  for (const [dr, dc] of OTHELLO_DIRS) {
    const line = [];
    let r = row + dr, c = col + dc;
    while (othelloInBounds(r, c) && board[r][c] === opp) {
      line.push({ r, c });
      r += dr; c += dc;
    }
    if (line.length > 0 && othelloInBounds(r, c) && board[r][c] === color) {
      flips.push(...line);
    }
  }
  return flips;
}

function othelloGetValidMoves(board, color) {
  const moves = [];
  for (let r = 0; r < OTHELLO_SIZE; r++) {
    for (let c = 0; c < OTHELLO_SIZE; c++) {
      if (othelloGetFlips(board, r, c, color).length > 0) moves.push({ r, c });
    }
  }
  return moves;
}

function othelloCountDiscs(board) {
  let black = 0, white = 0;
  for (let r = 0; r < OTHELLO_SIZE; r++) {
    for (let c = 0; c < OTHELLO_SIZE; c++) {
      if (board[r][c] === 1) black += 1;
      else if (board[r][c] === 2) white += 1;
    }
  }
  return { black, white };
}

function othelloSetStatus(msg) {
  const el = document.getElementById('othello-status');
  if (el) el.textContent = msg;
}

function othelloShowReact(text) {
  const el = document.getElementById('othello-react-toast');
  if (!el) return;
  el.textContent = text;
  clearTimeout(othelloState.reactTimer);
  othelloState.reactTimer = setTimeout(() => { el.textContent = ''; }, 3000);
}

function othelloCanMoveNow() {
  if (othelloState.gameOver) return false;
  if (othelloState.mode === 'local') return true;
  return othelloState.connected && othelloState.turn === othelloState.myColor;
}

function othelloResetBoard(myColor) {
  othelloState.board = othelloCreateInitialBoard();
  othelloState.turn = 1;
  othelloState.myColor = myColor;
  othelloState.lastMove = null;
  othelloState.moveCount = 0;
  othelloState.gameOver = false;
  othelloState.winner = null;
  othelloState.rewarded = false;
  othelloState.rematchRequestedByMe = false;
  othelloState.rematchRequestedByOpp = false;
  othelloRenderPlayers();
  othelloUpdateControls();
  othelloRenderBoard();
}

function othelloSetMode(mode) {
  if (othelloState.mode === mode) return;
  othelloDisconnect(false);
  othelloState.mode = mode;
  document.getElementById('othello-tab-online').classList.toggle('active', mode === 'online');
  document.getElementById('othello-tab-local').classList.toggle('active', mode === 'local');
  document.getElementById('othello-online-panel').classList.toggle('hidden', mode !== 'online');
  othelloResetBoard(1);
  othelloSetStatus(mode === 'local'
    ? '한 화면 2인 오델로 시작! 흑(선공) 차례입니다.'
    : '방 만들기 또는 방 코드 입장으로 대전을 시작하세요.');
  othelloShowReact('');
}

function othelloUpdateControls() {
  const isOnline = othelloState.mode === 'online';
  const hasSession = Boolean(othelloState.peer || othelloState.conn || othelloState.roomCode);
  const createBtn = document.getElementById('othello-create-btn');
  const joinBtn = document.getElementById('othello-join-btn');
  const roomInput = document.getElementById('othello-room-input');
  const leaveBtn = document.getElementById('othello-leave-btn');
  const codeBox = document.getElementById('othello-code-box');
  const codeText = document.getElementById('othello-code-text');
  const rematchBtn = document.getElementById('othello-rematch-btn');
  const reacts = document.getElementById('othello-reacts');

  if (createBtn) createBtn.disabled = hasSession;
  if (joinBtn) joinBtn.disabled = hasSession;
  if (roomInput) roomInput.disabled = hasSession;
  if (leaveBtn) leaveBtn.classList.toggle('hidden', !(isOnline && hasSession));
  if (codeBox) codeBox.classList.toggle('hidden', !(isOnline && othelloState.role === 'host' && othelloState.roomCode));
  if (codeText && othelloState.roomCode) codeText.textContent = othelloState.roomCode;
  if (reacts) reacts.classList.toggle('hidden', !(isOnline && othelloState.connected));

  if (rematchBtn) {
    const showRematch = othelloState.gameOver && (!isOnline || othelloState.connected);
    rematchBtn.classList.toggle('hidden', !showRematch);
    if (showRematch) {
      if (!isOnline) {
        rematchBtn.disabled = false;
        rematchBtn.textContent = '다시 시작 (선공 교대)';
      } else if (othelloState.rematchRequestedByMe) {
        rematchBtn.disabled = true;
        rematchBtn.textContent = '상대 수락 대기 중...';
      } else if (othelloState.rematchRequestedByOpp) {
        rematchBtn.disabled = false;
        rematchBtn.textContent = '재대결 수락 (흑·백 교대)';
      } else {
        rematchBtn.disabled = false;
        rematchBtn.textContent = '재대결 요청';
      }
    }
  }
}

function othelloRenderPlayers() {
  const p1Card = document.getElementById('othello-p1-card');
  const p2Card = document.getElementById('othello-p2-card');
  if (!p1Card || !p2Card) return;
  const isLocal = othelloState.mode === 'local';
  const p1Color = othelloState.myColor;
  const p2Color = p1Color === 1 ? 2 : 1;
  document.getElementById('othello-p1-avatar').style.background = omokSafeColor(user.color, '#8ac926');
  document.getElementById('othello-p2-avatar').style.background = isLocal ? '#1982c4' : omokSafeColor(othelloState.opp.color, '#888888');
  document.getElementById('othello-p1-name').textContent = isLocal ? `${omokSafeName(user.name, '나')} (P1)` : `${omokSafeName(user.name, '나')} (나)`;
  document.getElementById('othello-p2-name').textContent = isLocal ? '친구 (로컬)' : omokSafeName(othelloState.opp.name, '대기 중');
  document.getElementById('othello-p1-dot').className = 'omok-stone-dot ' + (p1Color === 1 ? 'black' : 'white');
  document.getElementById('othello-p2-dot').className = 'omok-stone-dot ' + (p2Color === 1 ? 'black' : 'white');
  document.getElementById('othello-p1-label').textContent = p1Color === 1 ? '흑 (선공)' : '백 (후공)';
  document.getElementById('othello-p2-label').textContent = p2Color === 1 ? '흑 (선공)' : '백 (후공)';
  const active = !othelloState.gameOver && (isLocal || othelloState.connected);
  p1Card.classList.toggle('active-turn', active && othelloState.turn === p1Color);
  p2Card.classList.toggle('active-turn', active && othelloState.turn === p2Color);
}

function othelloRenderBoard() {
  const el = document.getElementById('othello-board');
  if (!el) return;
  if (!othelloState.board) othelloState.board = othelloCreateInitialBoard();
  const counts = othelloCountDiscs(othelloState.board);
  const bEl = document.getElementById('othello-count-black');
  const wEl = document.getElementById('othello-count-white');
  if (bEl) bEl.textContent = String(counts.black);
  if (wEl) wEl.textContent = String(counts.white);

  const validSet = new Set();
  if (othelloCanMoveNow()) {
    const color = othelloState.mode === 'local' ? othelloState.turn : othelloState.myColor;
    othelloGetValidMoves(othelloState.board, color).forEach((m) => validSet.add(m.r + ',' + m.c));
  }

  el.textContent = '';
  for (let r = 0; r < OTHELLO_SIZE; r++) {
    for (let c = 0; c < OTHELLO_SIZE; c++) {
      const cell = document.createElement('div');
      cell.className = 'othello-cell';
      if (othelloState.lastMove && othelloState.lastMove.r === r && othelloState.lastMove.c === c) {
        cell.classList.add('last-move');
      }
      const val = othelloState.board[r][c];
      if (val === 1 || val === 2) {
        const disc = document.createElement('span');
        disc.className = 'othello-disc ' + (val === 1 ? 'black' : 'white');
        cell.appendChild(disc);
      } else if (validSet.has(r + ',' + c)) {
        cell.classList.add('valid');
      }
      cell.addEventListener('click', () => othelloHandleCellClick(r, c));
      el.appendChild(cell);
    }
  }
}

function othelloHandleCellClick(r, c) {
  if (!othelloCanMoveNow()) return;
  const color = othelloState.mode === 'local' ? othelloState.turn : othelloState.myColor;
  if (othelloGetFlips(othelloState.board, r, c, color).length === 0) return;
  const seq = othelloState.moveCount + 1;
  othelloApplyMove(r, c, color, seq);
  if (othelloState.mode === 'online') othelloSend({ type: 'move', row: r, col: c, seq });
}

function othelloApplyMove(r, c, color, seq) {
  const flips = othelloGetFlips(othelloState.board, r, c, color);
  if (flips.length === 0) return;
  othelloState.board[r][c] = color;
  flips.forEach((pt) => { othelloState.board[pt.r][pt.c] = color; });
  othelloState.lastMove = { r, c };
  othelloState.moveCount = seq;

  const next = color === 1 ? 2 : 1;
  const nextMoves = othelloGetValidMoves(othelloState.board, next);
  const currMoves = othelloGetValidMoves(othelloState.board, color);

  if (nextMoves.length > 0) {
    othelloState.turn = next;
    const lbl = next === 1 ? '흑' : '백';
    if (othelloState.mode === 'local') othelloSetStatus(`${lbl} 차례입니다.`);
    else if (othelloState.turn === othelloState.myColor) othelloSetStatus(`내 차례입니다! (${lbl})`);
    else othelloSetStatus(`상대(${othelloState.opp.name})가 두는 중...`);
  } else if (currMoves.length > 0) {
    othelloState.turn = color;
    const passLbl = next === 1 ? '흑' : '백';
    const keepLbl = color === 1 ? '흑' : '백';
    othelloSetStatus(`${passLbl}이 둘 곳이 없어 패스! ${keepLbl} 차례가 계속됩니다.`);
  } else {
    othelloState.gameOver = true;
    const { black, white } = othelloCountDiscs(othelloState.board);
    othelloState.winner = black > white ? 1 : (white > black ? 2 : 0);
    othelloAwardCoins(othelloState.winner, black, white);
  }
  othelloRenderBoard();
  othelloRenderPlayers();
  othelloUpdateControls();
}

function othelloAwardCoins(winner, black, white) {
  if (othelloState.rewarded) return;
  othelloState.rewarded = true;
  let bonus = 0;
  let msg = '';
  const scoreTxt = `(흑 ${black} : 백 ${white})`;
  if (othelloState.mode === 'local') {
    bonus = 10;
    const lbl = winner === 0 ? '무승부!' : (winner === 1 ? '흑 승리!' : '백 승리!');
    msg = `${lbl} ${scoreTxt} 참여 보상 +${bonus} 코인`;
  } else if (winner === 0) {
    bonus = 20;
    msg = `무승부! ${scoreTxt} 보상 +${bonus} 코인`;
  } else if (winner === othelloState.myColor) {
    bonus = 50;
    msg = `승리! ${scoreTxt} 축하합니다 +${bonus} 코인`;
  } else {
    bonus = 10;
    msg = `패배. ${scoreTxt} 참여 보상 +${bonus} 코인`;
  }
  grantCoins(bonus);
  othelloSetStatus(msg);
}

function othelloSend(payload) {
  if (othelloState.conn && othelloState.conn.open) {
    try { othelloState.conn.send(payload); } catch (e) {}
  }
}

function othelloSyncProfile() {
  if (othelloState.mode === 'online' && othelloState.connected) {
    othelloSend({ type: 'hello', name: user.name, color: user.color });
  }
}

function othelloSendReaction(id) {
  if (othelloState.mode !== 'online' || !othelloState.connected) return;
  if (!Object.prototype.hasOwnProperty.call(OMOK_REACTIONS, id)) return;
  othelloSend({ type: 'react', id });
  othelloShowReact(`나: ${OMOK_REACTIONS[id]}`);
}

function othelloRequestRematch() {
  if (!othelloState.gameOver) return;
  if (othelloState.mode === 'local') {
    othelloResetBoard(othelloState.myColor === 1 ? 2 : 1);
    othelloSetStatus('새 대국 시작! 흑(선공) 차례입니다.');
    return;
  }
  if (!othelloState.connected) return;
  if (othelloState.rematchRequestedByOpp) {
    othelloSend({ type: 'rematch_accept' });
    othelloStartRematch();
  } else if (!othelloState.rematchRequestedByMe) {
    othelloState.rematchRequestedByMe = true;
    othelloSend({ type: 'rematch_request' });
    othelloSetStatus('상대방에게 재대결을 요청했습니다.');
    othelloUpdateControls();
  }
}

function othelloStartRematch() {
  const nextColor = othelloState.myColor === 1 ? 2 : 1;
  othelloResetBoard(nextColor);
  othelloSetStatus(nextColor === 1 ? '재대결 시작! 내가 흑(선공)입니다.' : '재대결 시작! 상대가 흑(선공)입니다.');
}

function othelloCopyCode() {
  copyTextWithFeedback(othelloState.roomCode, 'othello-copy-btn', '복사됨!', '코드 복사');
}

function othelloCopyInviteLink() {
  if (!othelloState.roomCode) return;
  copyTextWithFeedback(buildInviteLink('othello', othelloState.roomCode), 'othello-copy-link-btn', '링크 복사됨!', '초대 링크 복사');
}

function othelloApplyInviteFromUrl() {
  return applyInviteParam('othello', 'othello-room-input', othelloState, othelloSetMode, othelloSetStatus, '오델로');
}

function othelloBindConn(conn, isHost, myAttempt) {
  othelloState.conn = conn;
  conn.on('open', () => {
    if (othelloState.attemptId !== myAttempt) { try { conn.close(); } catch (e) {} return; }
    clearTimeout(othelloState.connTimer);
    othelloState.connected = true;
    othelloSend({ type: 'hello', name: user.name, color: user.color });
    othelloResetBoard(isHost ? 1 : 2);
    othelloSetStatus(isHost ? '친구가 입장했습니다! 내 차례(흑)입니다.' : '연결 완료! 상대(흑)의 첫 수를 기다리는 중...');
  });
  conn.on('data', (data) => { if (othelloState.attemptId === myAttempt) othelloHandleNetData(data); });
  conn.on('close', () => {
    if (othelloState.attemptId !== myAttempt) return;
    const was = othelloState.connected;
    othelloDisconnect(true);
    othelloSetStatus(was ? '상대방과 연결이 끊어졌습니다.' : '연결이 종료되었습니다. 방 코드를 확인해 주세요.');
  });
  conn.on('error', () => {
    if (othelloState.attemptId !== myAttempt) return;
    othelloDisconnect(true);
    othelloSetStatus('연결 중 오류가 발생했습니다. 다시 시도해 주세요.');
  });
}

function othelloHandleNetData(data) {
  if (!data || typeof data !== 'object') return;
  switch (data.type) {
    case 'hello':
      othelloState.opp = { name: omokSafeName(data.name, '친구'), color: omokSafeColor(data.color, '#1982c4') };
      othelloRenderPlayers();
      break;
    case 'move': {
      if (!othelloState.connected || othelloState.gameOver) return;
      const { row, col, seq } = data;
      if (!Number.isInteger(row) || !Number.isInteger(col) || !Number.isInteger(seq)) return;
      if (seq !== othelloState.moveCount + 1) return;
      const oppColor = othelloState.myColor === 1 ? 2 : 1;
      if (othelloState.turn !== oppColor) return;
      if (othelloGetFlips(othelloState.board, row, col, oppColor).length === 0) return;
      othelloApplyMove(row, col, oppColor, seq);
      break;
    }
    case 'rematch_request':
      if (!othelloState.gameOver) return;
      if (othelloState.rematchRequestedByMe) { othelloSend({ type: 'rematch_accept' }); othelloStartRematch(); }
      else { othelloState.rematchRequestedByOpp = true; othelloSetStatus('상대방이 재대결을 요청했습니다! [재대결 수락]을 눌러주세요.'); othelloUpdateControls(); }
      break;
    case 'rematch_accept':
      if (othelloState.gameOver) othelloStartRematch();
      break;
    case 'react':
      if (typeof data.id === 'string' && Object.prototype.hasOwnProperty.call(OMOK_REACTIONS, data.id)) {
        othelloShowReact(`${othelloState.opp.name}: ${OMOK_REACTIONS[data.id]}`);
      }
      break;
    case 'full':
      othelloDisconnect(false);
      othelloSetStatus('이미 2명이 대전 중인 방입니다.');
      break;
    case 'leave':
      othelloDisconnect(true);
      othelloSetStatus('상대방이 방을 나갔습니다.');
      break;
  }
}

async function othelloCreateRoom(retryCount = 0, existingAttempt = null) {
  let myAttempt = existingAttempt;
  if (retryCount === 0) {
    othelloDisconnect(false);
    myAttempt = ++othelloState.attemptId;
    othelloSetStatus('네트워크 모듈 불러오는 중...');
    try { await omokLoadPeerJS(); }
    catch (e) { if (othelloState.attemptId === myAttempt) othelloSetStatus('네트워크 연결 모듈을 불러오지 못했습니다. [한 화면 2인 대전]을 이용해 주세요.'); return; }
    if (othelloState.attemptId !== myAttempt) return;
  }
  const code = omokGenCode();
  let peer;
  try { peer = new Peer(OTHELLO_PEER_PREFIX + code, { config: { iceServers: OMOK_ICE_SERVERS } }); }
  catch (e) { othelloSetStatus('WebRTC 연결을 시작할 수 없습니다.'); return; }
  othelloState.peer = peer; othelloState.role = 'host'; othelloState.roomCode = code; othelloState.myColor = 1;
  othelloUpdateControls(); othelloSetStatus('방 생성 중...');
  peer.on('open', () => {
    if (othelloState.attemptId !== myAttempt) { try { peer.destroy(); } catch (e) {} return; }
    othelloSetStatus('방 생성 완료! 친구에게 코드나 초대 링크를 공유하고 기다리는 중...');
    othelloUpdateControls();
  });
  peer.on('connection', (conn) => {
    if (othelloState.attemptId !== myAttempt) { try { conn.close(); } catch (e) {} return; }
    if (othelloState.conn && othelloState.conn.open) {
      conn.on('open', () => { try { conn.send({ type: 'full' }); conn.close(); } catch (e) {} });
      return;
    }
    othelloBindConn(conn, true, myAttempt);
  });
  peer.on('error', (err) => {
    if (othelloState.attemptId !== myAttempt) return;
    if (err && err.type === 'unavailable-id' && retryCount < 3) {
      try { peer.destroy(); } catch (e) {}
      othelloState.peer = null;
      othelloCreateRoom(retryCount + 1, myAttempt);
      return;
    }
    othelloDisconnect(true);
    othelloSetStatus('방 생성에 실패했습니다. 네트워크 상태를 확인하고 다시 시도해 주세요.');
  });
}

async function othelloJoinRoom() {
  const input = document.getElementById('othello-room-input');
  const code = (input ? input.value : '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) { othelloSetStatus('6자리 방 코드를 정확히 입력해 주세요.'); return; }
  othelloDisconnect(false);
  const myAttempt = ++othelloState.attemptId;
  othelloSetStatus('네트워크 모듈 불러오는 중...');
  try { await omokLoadPeerJS(); }
  catch (e) { if (othelloState.attemptId === myAttempt) othelloSetStatus('네트워크 연결 모듈을 불러오지 못했습니다. [한 화면 2인 대전]을 이용해 주세요.'); return; }
  if (othelloState.attemptId !== myAttempt) return;
  let peer;
  try { peer = new Peer({ config: { iceServers: OMOK_ICE_SERVERS } }); }
  catch (e) { othelloSetStatus('WebRTC 연결을 시작할 수 없습니다.'); return; }
  othelloState.peer = peer; othelloState.role = 'guest'; othelloState.roomCode = code; othelloState.myColor = 2;
  othelloUpdateControls(); othelloSetStatus(`방(${code})에 연결 중...`);
  othelloState.connTimer = setTimeout(() => {
    if (othelloState.attemptId !== myAttempt || othelloState.connected) return;
    othelloDisconnect(true);
    othelloSetStatus('연결 시간이 초과되었습니다. 방 코드와 네트워크 환경을 확인해 주세요.');
  }, 15000);
  peer.on('open', () => {
    if (othelloState.attemptId !== myAttempt) { try { peer.destroy(); } catch (e) {} return; }
    othelloBindConn(peer.connect(OTHELLO_PEER_PREFIX + code, { reliable: true }), false, myAttempt);
  });
  peer.on('error', (err) => {
    if (othelloState.attemptId !== myAttempt) return;
    othelloDisconnect(true);
    othelloSetStatus(err && err.type === 'peer-unavailable' ? '해당 방 코드를 찾을 수 없습니다. 코드를 다시 확인해 주세요.' : '연결에 실패했습니다. 네트워크 상태를 확인해 주세요.');
  });
}

function othelloLeaveRoom() {
  othelloDisconnect(false);
  othelloResetBoard(1);
  othelloSetStatus('방에서 나왔습니다. 새로 방을 만들거나 코드를 입력해 주세요.');
}

function othelloDisconnect(keepBoard) {
  othelloState.attemptId += 1;
  clearTimeout(othelloState.connTimer);
  othelloState.connTimer = null;
  if (othelloState.conn) {
    try { if (othelloState.conn.open) othelloState.conn.send({ type: 'leave' }); othelloState.conn.close(); } catch (e) {}
    othelloState.conn = null;
  }
  if (othelloState.peer) {
    try { othelloState.peer.destroy(); } catch (e) {} 
    othelloState.peer = null;
  }
  othelloState.connected = false; othelloState.role = null; othelloState.roomCode = '';
  othelloState.opp = { name: '대기 중', color: '#888888' };
  othelloState.rematchRequestedByMe = false; othelloState.rematchRequestedByOpp = false;
  if (!keepBoard) {
    othelloState.board = othelloCreateInitialBoard();
    othelloState.turn = 1; othelloState.lastMove = null; othelloState.moveCount = 0;
    othelloState.gameOver = false; othelloState.winner = null; othelloState.rewarded = false;
  }
  othelloRenderPlayers();
  othelloUpdateControls();
  othelloRenderBoard();
}

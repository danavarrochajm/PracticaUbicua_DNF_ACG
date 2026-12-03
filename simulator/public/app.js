const files = 'abcdefgh';
const ranks = '87654321';
const symbols = { wp: '♙', wn: '♘', wb: '♗', wr: '♖', wq: '♕', wk: '♔', bp: '♟', bn: '♞', bb: '♝', br: '♜', bq: '♛', bk: '♚' };
const $ = selector => document.querySelector(selector);
let state;
let mode = {};
let selected = {};
let matchDraft;
const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

async function post(path, body = {}) {
  const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) alert(result.error ?? 'Error de solicitud');
  return result;
}

function renderBoard(id, view) {
  const black = id === 'tablero_B';
  const pieces = view.logicalPieces;
  const occupancy = view.physicalOccupancy;
  const discrepancies = new Map(view.discrepancies.map(item => [item.square, item]));
  const step = view.replicationStep;
  const boardSquares = [];
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const square = `${files[col]}${ranks[row]}`;
    const discrepancy = discrepancies.get(square);
    const highlighted = step && (step.type === 'remove' ? square === step.square : [step.from, step.to].includes(square));
    const classes = ['square', (row + col) % 2 ? 'dark' : 'light', selected[id] === square ? 'selected' : '', highlighted ? 'step' : '', discrepancy ? (discrepancy.to ? 'discrepancy' : 'missing') : ''].filter(Boolean).join(' ');
    const labels = `${col === 0 ? `<span class="coords rank-label">${ranks[row]}</span>` : ''}${row === 7 ? `<span class="coords file-label">${files[col]}</span>` : ''}`;
    boardSquares.push(`<button class="${classes}" data-square="${square}" title="${square}: físico ${occupancy[square] ? 'ocupado' : 'vacío'}">${symbols[pieces[square]] ?? ''}<i class="sensor-dot ${occupancy[square] ? 'on' : ''} ${discrepancy ? 'bad' : ''}"></i>${labels}</button>`);
  }
  const displays = view.displays;
  const oled = (label, address, lines) => `<div class="oled"><div class="oled-label"><span>${label}</span><span>${address}</span></div><div class="oled-lines">${lines.map(safe).join('\n') || 'ESPERAR'}</div></div>`;
  const color = black ? 'NEGRAS' : 'BLANCAS';
  return `<article class="panel board-panel" data-board="${id}">
    <header class="board-header"><div><div class="board-title"><span class="state">${safe(view.status.state)}</span><div><h2>TABLERO ${black ? 'B' : 'A'} <small>${color}</small></h2><p>${id}</p></div></div><div class="meta"><span>SEQ ${view.status.seq}</span><span>TURNO ${view.status.turn}</span><span>MQTT ${view.status.connected ? '●' : '○'}</span></div></div><button data-action="mqtt">${view.status.connected ? 'Disconnect' : 'Reconnect'}</button></header>
    <div class="board-layout"><div class="chess-wrap"><div class="chessboard">${boardSquares.join('')}</div></div><div class="oled-stack">${oled('OLED 1 · ORIGEN / DESDE', '0x3C', displays.oledFrom)}${oled('OLED 2 · DESTINO / HASTA', '0x3D', displays.oledTo)}</div></div>
    <div class="toolbar"><select data-mode><option value="move" ${mode[id] === 'move' ? 'selected' : ''}>Mover 2 clics</option><option value="lift" ${mode[id] === 'lift' ? 'selected' : ''}>Retirar / Lift</option><option value="place" ${mode[id] === 'place' ? 'selected' : ''}>Colocar / Place</option><option value="toggle" ${mode[id] === 'toggle' ? 'selected' : ''}>Alternar LDR</option></select><select data-promotion><option value="queen">Q · Dama</option><option value="rook">R · Torre</option><option value="bishop">B · Alfil</option><option value="knight">N · Caballo</option></select><button data-action="error-demo">Inyectar error</button><button data-action="restore">Restaurar físico</button><button data-action="diagnostics">Diagnóstico 64 LDR</button></div>
  </article>`;
}

function render() {
  if (!state) return;
  $('#broker').textContent = `BROKER ${state.broker.connected ? 'ONLINE' : 'OFFLINE'} · ${state.broker.embedded ? 'AÉDES' : 'EXTERNO'}`;
  $('#broker').className = `badge ${state.broker.connected ? 'ok' : 'warn'}`;
  if (matchDraft === undefined) $('#match').value = state.matchId;
  const [a, b] = state.sync;
  const synced = a.fen === b.fen && a.physical === 64 && b.physical === 64;
  $('#sync').textContent = `${synced ? 'FEN OK' : 'PENDIENTE'} · ${a.physical}/64 + ${b.physical}/64`;
  $('#sync').className = `badge ${synced ? 'ok' : 'warn'}`;
  $('#boards').innerHTML = ['tablero_A', 'tablero_B'].map(id => renderBoard(id, state.boards[id])).join('');
  $('#traffic').innerHTML = state.mqttLog.slice().reverse().map(item => `<details class="traffic-item"><summary class="traffic-top"><strong>${safe(item.topic)}</strong><time>${new Date(item.timestamp).toLocaleTimeString()}</time></summary><pre>${safe(JSON.stringify(item.packet, null, 2))}</pre></details>`).join('') || '<div class="event-detail">Esperando paquetes MQTT…</div>';
  const id = $('#audit-board').value;
  const view = state.boards[id];
  const events = view.auditLog.slice().reverse();
  const history = view.stateHistory.slice().reverse().map((name, index) => ({ type: 'FSM', timestamp: Date.now() - index, details: name }));
  $('#audit').innerHTML = [...events, ...history].slice(0, 40).map(item => `<div class="event"><div class="event-top"><span class="event-name">${safe(item.type)}</span><time>${item.timestamp ? new Date(item.timestamp).toLocaleTimeString() : ''}</time></div><div class="event-detail">${safe(typeof item.details === 'string' ? item.details : JSON.stringify(item.message ?? item.details ?? ''))}</div></div>`).join('');
}

$('#boards').addEventListener('change', async event => {
  const card = event.target.closest('[data-board]');
  if (!card) return;
  const id = card.dataset.board;
  if (event.target.matches('[data-mode]')) mode[id] = event.target.value;
  if (event.target.matches('[data-promotion]')) await post(`/api/boards/${id}/promotion`, { piece: event.target.value });
});

$('#boards').addEventListener('click', async event => {
  const card = event.target.closest('[data-board]');
  if (!card) return;
  const id = card.dataset.board;
  const action = event.target.dataset.action;
  if (action === 'mqtt') return post(`/api/boards/${id}/mqtt/${state.boards[id].status.connected ? 'disconnect' : 'reconnect'}`);
  if (action === 'error-demo' || action === 'restore') return post(`/api/boards/${id}/${action}`);
  if (action === 'diagnostics') {
    const diagnostics = await fetch(`/api/boards/${id}/diagnostics`).then(response => response.json());
    $('#sensor-rows').innerHTML = diagnostics.sensors.map(sensor => `<tr><td>${sensor.square}</td><td>${sensor.mux}</td><td>${sensor.channel}</td><td>${sensor.gpio}</td><td>${sensor.filteredMv?.toFixed(0) ?? '—'}</td><td>${sensor.thresholdMv.toFixed(0)}</td><td class="${sensor.valid ? 'valid' : 'invalid'}">${sensor.valid ? sensor.occupied ? 'OCUPADO' : 'LIBRE' : 'FALLO'}</td></tr>`).join('');
    $('#diagnostics').showModal();
    return;
  }
  const square = event.target.closest('[data-square]')?.dataset.square;
  if (!square) return;
  const actionMode = mode[id] ?? 'move';
  if (actionMode === 'lift' || actionMode === 'place' || actionMode === 'toggle') return post(`/api/boards/${id}/${actionMode}`, { square });
  if (!selected[id]) { selected[id] = square; render(); return; }
  const from = selected[id];
  selected[id] = null;
  const promotion = card.querySelector('[data-promotion]').value;
  await post(`/api/boards/${id}/move`, { from, to: square, promotion });
});

$('#match').addEventListener('input', () => { matchDraft = $('#match').value; });
$('#start').addEventListener('click', async () => { const result = await post('/api/match/start', { match_id: $('#match').value }); if (result.match_id) matchDraft = result.match_id; });
$('#reset').addEventListener('click', async () => { const result = await post('/api/match/reset', { match_id: $('#match').value }); if (result.match_id) matchDraft = result.match_id; });
$('#close-modal').addEventListener('click', () => $('#diagnostics').close());
$('#audit-board').addEventListener('change', render);
const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
socket.addEventListener('message', event => { state = JSON.parse(event.data); render(); });
socket.addEventListener('open', async () => { state = await fetch('/api/state').then(response => response.json()); render(); });
setInterval(async () => { if (!socket || socket.readyState !== WebSocket.OPEN) { state = await fetch('/api/state').then(response => response.json()); render(); } }, 1200);

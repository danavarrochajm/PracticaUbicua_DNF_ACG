export const TOPICS = Object.freeze({
  state: id => `chess/match/${id}/state`, move: id => `chess/match/${id}/move`, sync: id => `chess/match/${id}/sync`,
});
const square = value => typeof value === 'string' && /^[a-h][1-8]$/.test(value);
const timestamp = () => Math.floor(Date.now() / 1000);

export const gameStartMessage = ({ match_id, white_board_id, black_board_id, time_control_sec, timestamp: time = timestamp(), initial_fen }) => ({
  event_type: 'game_start', match_id, timestamp: time, white_board_id, black_board_id, time_control_sec,
  ...(initial_fen ? { initial_fen } : {}),
});

export function moveMessage({ match_id, seq, timestamp: time = timestamp(), board_id, player_color, uci, atomic_actions, game_context }) {
  return { event_type: 'move', match_id, seq, timestamp: time, board_id, player_color, uci, atomic_actions, game_context };
}

export function validateMessage(value) {
  const message = typeof value === 'string' ? JSON.parse(value) : value;
  if (!message || typeof message !== 'object') throw new TypeError('Message must be an object');
  if (message.event_type === 'game_start') {
    const invalidHeader = !message.match_id || !message.white_board_id || !message.black_board_id
      || !Number.isFinite(message.timestamp) || !Number.isFinite(message.time_control_sec);
    if (invalidHeader) throw new TypeError('Invalid game_start');
    return message;
  }
  if (message.event_type === 'move') {
    const invalidHeader = !message.match_id || !Number.isInteger(message.seq) || message.seq < 1
      || !Number.isFinite(message.timestamp) || !message.board_id
      || !['white', 'black'].includes(message.player_color)
      || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(message.uci);
    if (invalidHeader) throw new TypeError('Invalid move header');
    const actions = message.atomic_actions;
    const invalidActions = !actions || !Array.isArray(actions.moves) || !Array.isArray(actions.removals)
      || actions.moves.some(item => !square(item.from) || !square(item.to))
      || actions.removals.some(item => !square(item.at));
    if (invalidActions) throw new TypeError('Invalid atomic_actions');
    const context = message.game_context;
    if (context) {
      const allowed = ['is_castling', 'is_en_passant', 'promoted_to', 'is_check', 'is_mate'];
      const invalidFields = Object.keys(context).some(key => !allowed.includes(key));
      const invalidFlags = ['is_castling', 'is_en_passant', 'is_check', 'is_mate']
        .some(key => key in context && typeof context[key] !== 'boolean');
      const invalidPromotion = 'promoted_to' in context
        && !['queen', 'rook', 'bishop', 'knight', null].includes(context.promoted_to);
      if (invalidFields || invalidFlags || invalidPromotion) throw new TypeError('Invalid game_context');
    }
    return message;
  }
  if (['board_setup', 'resync_request', 'resync_state'].includes(message.event_type)) return message;
  throw new TypeError('Unknown event_type');
}

export const buildAtomicActions = move => move.atomic_actions;

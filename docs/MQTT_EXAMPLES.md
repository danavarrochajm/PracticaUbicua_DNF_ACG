# Especificación y Ejemplos de Mensajes MQTT (JSON v2.0 + Extensiones)

El protocolo preserva íntegramente todos los campos del documento de interoperabilidad **`esquemamqttajedrezinteroperable.pdf` (v2.0)** y los amplía de forma retrocompatible con los metadatos acordados con el profesor (`match_id`, `seq`, `player_color`, `uci`).

---

## 1. Topics MQTT

| Canal | Topic | QoS | Uso |
|---|---|---|---|
| Estado / Inicio | `chess/match/<match_id>/state` | `1` | Inicio de partida (`game_start`) o configuración inicial (`board_setup`). |
| Movimientos | `chess/match/<match_id>/move` | `1` | Publicación y recepción de jugadas validadas (`move`). |
| Sincronización (opcional) | `chess/match/<match_id>/sync` | `1` | Complementario y no obligatorio para clientes básicos: recuperación ante huecos de secuencia (`resync_request` / `resync_state`). |

Suscripciones wildcard soportadas (con filtrado estricto posterior por `match_id` y `board_id`):

```text
chess/match/+/state
chess/match/+/move
chess/match/+/sync
```

---

## 2. Inicio de partida (`game_start`)

Topic: `chess/match/mesa_01/state`

```json
{
  "event_type": "game_start",
  "match_id": "mesa_01",
  "timestamp": 1732620000,
  "white_board_id": "tablero_A",
  "black_board_id": "tablero_B",
  "time_control_sec": 600
}
```

- Cada tablero compara su `BOARD_ID` con `white_board_id` y `black_board_id`. Si no coincide con ninguno, ignora el mensaje (permitiendo múltiples mesas simultáneas).
- Opcionalmente admite `initial_fen`; si no se incluye, se usa la posición inicial estándar del ajedrez.

---

## 3. Jugada normal (`e2e4`)

Topic: `chess/match/mesa_01/move`

```json
{
  "event_type": "move",
  "match_id": "mesa_01",
  "seq": 1,
  "timestamp": 1732620450,
  "board_id": "tablero_A",
  "player_color": "white",
  "uci": "e2e4",
  "atomic_actions": {
    "moves": [
      { "from": "e2", "to": "e4" }
    ],
    "removals": []
  },
  "game_context": {
    "is_castling": false,
    "is_en_passant": false,
    "promoted_to": null,
    "is_check": false,
    "is_mate": false
  }
}
```

---

## 4. Captura normal (`e5xd4`)

Topic: `chess/match/mesa_01/move`

```json
{
  "event_type": "move",
  "match_id": "mesa_01",
  "seq": 10,
  "timestamp": 1732620520,
  "board_id": "tablero_B",
  "player_color": "black",
  "uci": "e5d4",
  "atomic_actions": {
    "moves": [
      { "from": "e5", "to": "d4" }
    ],
    "removals": [
      { "at": "d4" }
    ]
  },
  "game_context": {
    "is_castling": false,
    "is_en_passant": false,
    "promoted_to": null,
    "is_check": false,
    "is_mate": false
  }
}
```

> **Orden físico obligatorio:** el receptor ejecuta primero `removals` (`RETIRAR PIEZA d4` / `ESPERAR`) y solo cuando el LDR confirma que `d4` está vacía muestra `DESDE e5` / `HASTA d4`.

---

## 5. Enroque corto (`e1g1`) y largo (`e1c1`)

### Enroque corto blanco
```json
{
  "event_type": "move",
  "match_id": "mesa_01",
  "seq": 11,
  "timestamp": 1732620550,
  "board_id": "tablero_A",
  "player_color": "white",
  "uci": "e1g1",
  "atomic_actions": {
    "moves": [
      { "from": "e1", "to": "g1" },
      { "from": "h1", "to": "f1" }
    ],
    "removals": []
  },
  "game_context": {
    "is_castling": true,
    "is_en_passant": false,
    "promoted_to": null,
    "is_check": false,
    "is_mate": false
  }
}
```

### Enroque largo blanco
```json
{
  "event_type": "move",
  "match_id": "mesa_01",
  "seq": 11,
  "timestamp": 1732620555,
  "board_id": "tablero_A",
  "player_color": "white",
  "uci": "e1c1",
  "atomic_actions": {
    "moves": [
      { "from": "e1", "to": "c1" },
      { "from": "a1", "to": "d1" }
    ],
    "removals": []
  },
  "game_context": {
    "is_castling": true,
    "is_en_passant": false,
    "promoted_to": null,
    "is_check": false,
    "is_mate": false
  }
}
```

---

## 6. Captura al paso (`e5d6`, víctima en `d5`)

```json
{
  "event_type": "move",
  "match_id": "mesa_01",
  "seq": 13,
  "timestamp": 1732620610,
  "board_id": "tablero_A",
  "player_color": "white",
  "uci": "e5d6",
  "atomic_actions": {
    "moves": [
      { "from": "e5", "to": "d6" }
    ],
    "removals": [
      { "at": "d5" }
    ]
  },
  "game_context": {
    "is_castling": false,
    "is_en_passant": true,
    "promoted_to": null,
    "is_check": false,
    "is_mate": false
  }
}
```

---

## 7. Coronación (`a7a8n` y captura-coronación `a7b8q`)

### Coronación a caballo
```json
{
  "event_type": "move",
  "match_id": "mesa_01",
  "seq": 35,
  "timestamp": 1732621200,
  "board_id": "tablero_A",
  "player_color": "white",
  "uci": "a7a8n",
  "atomic_actions": {
    "moves": [
      { "from": "a7", "to": "a8" }
    ],
    "removals": []
  },
  "game_context": {
    "is_castling": false,
    "is_en_passant": false,
    "promoted_to": "knight",
    "is_check": false,
    "is_mate": false
  }
}
```

Valores válidos de `game_context.promoted_to`: `"queen"`, `"rook"`, `"bishop"`, `"knight"` o `null`. En caso de captura con coronación (ej. `a7b8q`), `atomic_actions.removals` incluye `[{"at": "b8"}]`.

---

## 8. Jaque y Jaque Mate

```json
{
  "event_type": "move",
  "match_id": "mesa_01",
  "seq": 4,
  "timestamp": 1732620490,
  "board_id": "tablero_B",
  "player_color": "black",
  "uci": "d8h4",
  "atomic_actions": {
    "moves": [
      { "from": "d8", "to": "h4" }
    ],
    "removals": []
  },
  "game_context": {
    "is_castling": false,
    "is_en_passant": false,
    "promoted_to": null,
    "is_check": true,
    "is_mate": true
  }
}
```

---

## 9. Recuperación opcional de secuencia (`chess/match/<match_id>/sync`)

Si un tablero detecta un salto de secuencia (por ejemplo recibe `seq = 3` esperando `seq = 2`), **no** ejecuta la jugada fuera de orden y emite una petición complementaria:

```json
{
  "event_type": "resync_request",
  "match_id": "mesa_01",
  "expected_seq": 2
}
```

El par responde con su estado confirmado:

```json
{
  "event_type": "resync_state",
  "match_id": "mesa_01",
  "seq": 2,
  "fen": "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
  "lastMove": "e7e5"
}
```

---

## 10. Reglas de interoperabilidad y filtrado

1. **Auto-filtrado obligatorio**: todo mensaje con `message.board_id === BOARD_ID` se ignora inmediatamente.
2. **Aislamiento de partidas**: cualquier mensaje cuyo `match_id` no coincida con la partida activa se ignora.
3. **Deduplicación**: todo `move` con `seq <= lastConfirmedSeq` o igual al `pendingRemoteMove.seq` se descarta sin re-ejecutarse.
4. **No re-publicación**: un tablero jamás republica mensajes recibidos del rival.
5. **Degradación elegante (PDF v2.0)**: si un cliente externo básico omite flags opcionales dentro de `game_context`, el receptor aplica valores seguros por defecto mientras valida la legalidad UCI y la coherencia de `atomic_actions`.

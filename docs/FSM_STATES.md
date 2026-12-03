# Máquina de Estados Finita (FSM) — 14 Estados

La FSM principal (`SmartChessboardController` en Node.js y `SmartChessboardFSM` en el firmware del Beetle ESP32-C6) garantiza la regla fundamental del sistema:

> **Ningún jugador puede ejecutar su turno local mientras exista una jugada remota pendiente de reproducir y verificar físicamente.**

---

## 1. Diagrama de estados

```mermaid
stateDiagram-v2
    [*] --> WAIT_GAME

    WAIT_GAME --> LOCAL_TURN: game_start (asignado white y turno white)
    WAIT_GAME --> WAIT_REMOTE_MOVE: game_start (asignado black y turno white)

    WAIT_REMOTE_MOVE --> VALIDATE_REMOTE_MESSAGE: llega mensaje MQTT /move

    VALIDATE_REMOTE_MESSAGE --> WAIT_REMOTE_MOVE: ignorado (propio, duplicado, otro match) o error/gap seq
    VALIDATE_REMOTE_MESSAGE --> PREPARE_REMOTE_REPLICATION: jugada remota válida y legal

    PREPARE_REMOTE_REPLICATION --> SHOW_REMOTE_MOVE: plan físico y ocupación esperada calculados
    SHOW_REMOTE_MOVE --> REPLICATE_REMOTE_MOVE: OLED 0x3C y 0x3D actualizadas

    REPLICATE_REMOTE_MOVE --> SHOW_REMOTE_MOVE: paso intermedio completado (ej. retirada en captura o rey en enroque)
    REPLICATE_REMOTE_MOVE --> ERROR_CORRECTION: casilla errónea o alteración no autorizada
    REPLICATE_REMOTE_MOVE --> VERIFY_REMOTE_MOVE: 64/64 LDR coinciden y todas las retiradas observadas

    ERROR_CORRECTION --> REPLICATE_REMOTE_MOVE: error retirado, falta completar jugada
    ERROR_CORRECTION --> VERIFY_REMOTE_MOVE: error corregido y 64/64 LDR coinciden

    VERIFY_REMOTE_MOVE --> LOCAL_TURN: confirmado, siguiente turno local
    VERIFY_REMOTE_MOVE --> GAME_OVER: confirmado y jaque mate o tablas

    LOCAL_TURN --> DETECT_LOCAL_MOVE: cambio detectado en sensores LDR
    DETECT_LOCAL_MOVE --> LOCAL_TURN: movimiento cancelado (pieza devuelta a origen)
    DETECT_LOCAL_MOVE --> DETECT_LOCAL_MOVE: movimiento incompleto (en el aire, falta torre o falta retirar víctima)
    DETECT_LOCAL_MOVE --> LOCAL_ERROR: manipulación ilegal
    DETECT_LOCAL_MOVE --> VALIDATE_LOCAL_MOVE: jugada candidata reconstruida

    VALIDATE_LOCAL_MOVE --> LOCAL_ERROR: jugada ilegal según ChessEngine
    VALIDATE_LOCAL_MOVE --> PUBLISH_LOCAL_MOVE: jugada legal confirmada

    LOCAL_ERROR --> LOCAL_TURN: tablero restaurado a ocupación física confirmada

    PUBLISH_LOCAL_MOVE --> WAIT_REMOTE_MOVE: JSON v2.0 publicado (QoS 1), partida continúa
    PUBLISH_LOCAL_MOVE --> GAME_OVER: JSON v2.0 publicado (QoS 1) y jaque mate o tablas

    GAME_OVER --> WAIT_GAME: nueva partida / game_start
```

---

## 2. Definición detallada de los 14 estados

| # | Estado | Descripción operativa | Pantallas OLED | Turno local |
|---|---|---|---|---|
| 1 | `WAIT_GAME` | Espera un mensaje `game_start` en `chess/match/<match_id>/state` que mencione su `BOARD_ID`. | Estado Wi-Fi / MQTT / espera de partida. | Bloqueado |
| 2 | `WAIT_REMOTE_MOVE` | Espera la jugada del adversario por MQTT. Si se manipulan piezas físicamente, se bloquea cualquier publicación. | Estado conexión, `match_id`, color y turno rival. | Bloqueado |
| 3 | `VALIDATE_REMOTE_MESSAGE` | Valida JSON, `match_id`, `board_id` (ignora propios y no autorizados), `player_color`, `seq` (ignora duplicados, detecta huecos y pide `resync_request`), legalidad UCI y coherencia de `atomic_actions`. | Sin cambios (estado transitorio rápido). | Bloqueado |
| 4 | `PREPARE_REMOTE_REPLICATION` | Simula la jugada en una copia de `ChessEngine` (sin mutar aún el estado confirmado), obtiene la ocupación esperada de 64 casillas y genera los pasos secuenciales (`removals` primero, luego `moves`). | Sin cambios (transitorio). | Bloqueado |
| 5 | `SHOW_REMOTE_MOVE` | Envía el paso activo a ambas pantallas OLED (`RETIRAR PIEZA d4 / ESPERAR` o `DESDE e2 / HASTA e4`). | Instrucción del paso actual. | Bloqueado |
| 6 | `REPLICATE_REMOTE_MOVE` | Observa los sensores LDR mientras el usuario reproduce físicamente el movimiento recibido. Avanza de paso automáticamente al completar retiradas o el primer desplazamiento del enroque. | Instrucción del paso actual. | Bloqueado |
| 7 | `VERIFY_REMOTE_MOVE` | Confirma que las 64 casillas coinciden con el estado esperado y que toda retirada obligatoria fue observada. Consolida el movimiento en `ChessEngine`, actualiza `seq` y `lastConfirmedMove`. | Transición inmediata. | En transición |
| 8 | `ERROR_CORRECTION` | Se activa si el usuario coloca una pieza en una casilla equivocada (ej. `e3` en lugar de `e4`) o altera casillas ajenas. Mantiene pendiente la jugada hasta su corrección sin reiniciar la partida. | OLED 1: `ERROR / CASILLA e3`<br>OLED 2: `ESPERADO / e4` | Bloqueado |
| 9 | `LOCAL_TURN` | Turno habilitado para el jugador local. Escucha cambios físicos de los 64 LDR. | OLED 1: `TU TURNO / <COLOR>`<br>OLED 2: `MOVER / PIEZA` | **Habilitado** |
| 10 | `DETECT_LOCAL_MOVE` | Acumula eventos transitorios de los LDR para distinguir jugada normal, captura (ambos órdenes), enroque, captura al paso, coronación, movimiento incompleto o cancelación. | Guía en pasos intermedios (ej. `MOVER TORRE`, `RETIRAR PIEZA`). | Activo |
| 11 | `VALIDATE_LOCAL_MOVE` | Verifica la jugada UCI reconstruida contra `ChessEngine`. | Transitorio. | Activo |
| 12 | `LOCAL_ERROR` | Indica jugada ilegal o manipulación inválida. **No** modifica el estado lógico ni publica por MQTT. Recupera automáticamente a `LOCAL_TURN` al restaurar las piezas a `confirmedPhysicalOccupancy`. | OLED 1: `ERROR / MOVIMIENTO ILEGAL / RESTAURAR`<br>OLED 2: casilla a restaurar | En recuperación |
| 13 | `PUBLISH_LOCAL_MOVE` | Aplica la jugada en `ChessEngine`, incrementa `seq`, actualiza `confirmedPhysicalOccupancy`, construye el JSON v2.0 completo y lo publica en `chess/match/<match_id>/move` con QoS 1. | Transitorio. | Cerrándose |
| 14 | `GAME_OVER` | Partida finalizada por jaque mate, ahogado o tablas. Bloquea nuevas jugadas hasta recibir otro `game_start`. | OLED 1: `PARTIDA FINALIZADA`<br>OLED 2: `FIN` | Bloqueado |

---

## 3. Flujos de jugadas especiales

### Captura normal (`e5xd4`)
1. **Replicación remota**:
   - Paso 1: OLED 1 muestra `RETIRAR / PIEZA d4`, OLED 2 muestra `ESPERAR`.
   - El sistema espera a que el LDR de `d4` pase físicamente a vacío (`false`).
   - Paso 2: OLED 1 cambia a `DESDE / e5`, OLED 2 cambia a `HASTA / d4`.
   - El jugador mueve la pieza de `e5` a `d4`. Solo cuando `d4` se vació previamente, `e5` está vacía, `d4` está ocupada y las otras 62 casillas coinciden, pasa a `VERIFY_REMOTE_MOVE`.
2. **Detección local**:
   - Soporta tanto el orden recomendado (*retirar `d4` → levantar `e5` → colocar en `d4`*) como el alternativo (*levantar `e5` → retirar `d4` → colocar en `d4`*).
   - Si existen varias capturas legales desde la misma casilla de origen, `MoveDetector` usa el historial de **eventos transitorios** para identificar de forma inequívoca cuál fue la casilla vaciada y reocupada.

### Enroque corto (`e1g1`) y largo (`e1c1`)
- **Replicación remota**: `atomic_actions.moves` contiene 2 desplazamientos (`e1→g1` y `h1→f1`). Primero muestra el movimiento del rey; al completarlo, pasa automáticamente a mostrar el movimiento de la torre. Solo confirma cuando los 4 sensores (`e1`, `h1` vacías; `g1`, `f1` ocupadas) coinciden.
- **Detección local**: si el jugador desplaza el rey `e1→g1`, el detector reconoce un prefijo válido de enroque, mantiene `DETECT_LOCAL_MOVE` indicando completar la torre (`h1→f1`) y solo publica `e1g1` cuando los 4 cambios son reales.

### Captura al paso (`e5d6`, víctima en `d5`)
- **Replicación remota**: primero `RETIRAR PIEZA d5`, después `DESDE e5 / HASTA d6`.
- **Detección local**: funciona tanto retirando `d5` primero como moviendo `e5→d6` primero (en este segundo caso indica `RETIRAR d5` y confirma al retirarla).

### Coronación (`a7a8q`, `a7a8r`, `a7a8b`, `a7a8n`)
- Como los LDR solo detectan ocupación, la pieza de coronación se configura explícitamente (`queen`, `rook`, `bishop`, `knight`) desde el simulador web, la API o el comando serie `promo q|r|b|n` en el Beetle ESP32-C6.
- Valor por defecto configurable: **`queen`**, claramente reflejado en `uci` (5º carácter) y `game_context.promoted_to`.

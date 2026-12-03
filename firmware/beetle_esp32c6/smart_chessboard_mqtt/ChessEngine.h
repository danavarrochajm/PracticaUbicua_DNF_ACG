#pragma once
#include "hardware_config.h"
#include <ArduinoJson.h>
#include <algorithm>
#include <vector>
struct ChessMove {
  int from = -1, to = -1;
  char promotion = 0;
  bool capture = false, ep = false, castle = false;
  String uci() const {
    return hw::squareName(from) + hw::squareName(to) +
           (promotion ? String(promotion) : "");
  }
};
class ChessEngine {
public:
  char b[64];
  bool white = true, wk = true, wq = true, bk = true, bq = true;
  int ep = -1, half = 0, full = 1;
  ChessEngine(const String &fen = "") {
    if (fen.length())
      loadFen(fen);
    else
      loadFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
  }
  static bool isWhite(char p) {
    return p >= 'A' && p <= 'Z';
  }
  static char lower(char p) {
    return p >= 'A' && p <= 'Z' ? p + 32 : p;
  }
  bool loadFen(const String &fen) {
    memset(b, 0, 64);
    int rank = 7, file = 0, pos = 0;
    while (pos < fen.length() && fen[pos] != ' ') {
      char c = fen[pos++];
      if (c == '/') {
        rank--;
        file = 0;
      } else if (c >= '1' && c <= '8')
        file += c - '0';
      else if (file < 8 && rank >= 0)
        b[rank * 8 + file++] = c;
    }
    if (rank != 0 || file != 8)
      return false;
    while (pos < fen.length() && fen[pos] == ' ')
      pos++;
    white = pos < fen.length() && fen[pos++] == 'w';
    wk = wq = bk = bq = false;
    while (pos < fen.length() && fen[pos] != ' ') {
      char c = fen[pos++];
      if (c == 'K')
        wk = true;
      if (c == 'Q')
        wq = true;
      if (c == 'k')
        bk = true;
      if (c == 'q')
        bq = true;
    }
    while (pos < fen.length() && fen[pos] == ' ')
      pos++;
    ep = -1;
    if (pos < fen.length() && fen[pos] != '-') {
      String s = fen.substring(pos, pos + 2);
      ep = hw::squareIndex(s);
      pos += 2;
    }
    while (pos < fen.length() && fen[pos] == ' ')
      pos++;
    half = fen.substring(pos).toInt();
    int sp = fen.indexOf(' ', pos);
    full = sp >= 0 ? fen.substring(sp + 1).toInt() : 1;
    if (full < 1)
      full = 1;
    return true;
  }
  String fen() const {
    String s;
    for (int r = 7; r >= 0; r--) {
      int n = 0;
      for (int f = 0; f < 8; f++) {
        char p = b[r * 8 + f];
        if (!p)
          n++;
        else {
          if (n) {
            s += String(n);
            n = 0;
          }
          s += p;
        }
      }
      if (n)
        s += String(n);
      if (r)
        s += '/';
    }
    s += white ? " w " : " b ";
    String c;
    if (wk)
      c += 'K';
    if (wq)
      c += 'Q';
    if (bk)
      c += 'k';
    if (bq)
      c += 'q';
    s += c.length() ? c : "-";
    s += ' ';
    s += ep < 0 ? "-" : hw::squareName(ep);
    s += ' ';
    s += String(half);
    s += ' ';
    s += String(full);
    return s;
  }
  int king(bool side) const {
    char k = side ? 'K' : 'k';
    for (int i = 0; i < 64; i++)
      if (b[i] == k)
        return i;
    return -1;
  }
  bool attacked(int sq, bool byWhite) const {
    int f = sq % 8, r = sq / 8;
    int pr = r + (byWhite ? -1 : 1);
    for (int df : {-1, 1})
      if (f + df >= 0 && f + df < 8 && pr >= 0 && pr < 8 &&
          b[pr * 8 + f + df] == (byWhite ? 'P' : 'p'))
        return true;
    const int kf[] = {1, 2, 2, 1, -1, -2, -2, -1},
              kr[] = {2, 1, -1, -2, -2, -1, 1, 2};
    for (int i = 0; i < 8; i++) {
      int x = f + kf[i], y = r + kr[i];
      if (x >= 0 && x < 8 && y >= 0 && y < 8 &&
          b[y * 8 + x] == (byWhite ? 'N' : 'n'))
        return true;
    }
    for (int df = -1; df <= 1; df++)
      for (int dr = -1; dr <= 1; dr++)
        if (df || dr) {
          int x = f + df, y = r + dr;
          if (x >= 0 && x < 8 && y >= 0 && y < 8 &&
              b[y * 8 + x] == (byWhite ? 'K' : 'k'))
            return true;
        }
    for (int d = 0; d < 8; d++) {
      int df = (d < 4 ? (d == 0   ? 1
                         : d == 1 ? -1
                                  : 0)
                      : (d == 4   ? 1
                         : d == 5 ? 1
                         : d == 6 ? -1
                                  : -1));
      int dr = (d < 4 ? (d == 2   ? 1
                         : d == 3 ? -1
                                  : 0)
                      : (d == 4   ? 1
                         : d == 5 ? -1
                         : d == 6 ? 1
                                  : -1));
      int x = f + df, y = r + dr, step = 1;
      while (x >= 0 && x < 8 && y >= 0 && y < 8) {
        char p = b[y * 8 + x];
        if (p) {
          if (isWhite(p) == byWhite) {
            char t = lower(p);
            if (t == 'q' || (d < 4 && t == 'r') || (d >= 4 && t == 'b') ||
                (step == 1 && t == 'k'))
              return true;
          }
          break;
        }
        x += df;
        y += dr;
        step++;
      }
    }
    return false;
  }
  bool inCheck(bool side) const {
    int k = king(side);
    return k < 0 || attacked(k, !side);
  }
  void pseudo(std::vector<ChessMove> &v) const {
    for (int s = 0; s < 64; s++) {
      char p = b[s];
      if (!p || isWhite(p) != white)
        continue;
      int f = s % 8, r = s / 8;
      char t = lower(p);
      auto add = [&](int to, bool epMove = false) {
        if (to < 0 || to >= 64)
          return;
        char q = b[to];
        if (q && isWhite(q) == white)
          return;
        ChessMove m{s, to, 0, bool(q || epMove), epMove, false};
        if (t == 'p' && (to / 8 == 0 || to / 8 == 7))
          for (char promo : std::string("qrbn")) {
            m.promotion = promo;
            v.push_back(m);
          }
        else
          v.push_back(m);
      };
      if (t == 'p') {
        int d = white ? 1 : -1, nr = r + d;
        if (nr >= 0 && nr < 8 && !b[nr * 8 + f]) {
          add(nr * 8 + f);
          if (r == (white ? 1 : 6) && !b[(r + 2 * d) * 8 + f])
            add((r + 2 * d) * 8 + f);
        }
        for (int df : {-1, 1})
          if (f + df >= 0 && f + df < 8) {
            int to = nr * 8 + f + df;
            if ((b[to] && isWhite(b[to]) != white) || to == ep)
              add(to, to == ep && !b[to]);
          }
      } else if (t == 'n') {
        for (int df : {-2, -1, 1, 2})
          for (int dr : {-2, -1, 1, 2})
            if (abs(df) != abs(dr) && f + df >= 0 && f + df < 8 &&
                r + dr >= 0 && r + dr < 8)
              add((r + dr) * 8 + f + df);
      } else if (t == 'k') {
        for (int df = -1; df <= 1; df++)
          for (int dr = -1; dr <= 1; dr++)
            if ((df || dr) && f + df >= 0 && f + df < 8 && r + dr >= 0 &&
                r + dr < 8)
              add((r + dr) * 8 + f + df);
        int base = white ? 0 : 56;
        if (s == base + 4 && !inCheck(white)) {
          bool ks = white ? wk : bk, qs = white ? wq : bq;
          if (ks && !b[base + 5] && !b[base + 6] &&
              !attacked(base + 5, !white) && !attacked(base + 6, !white)) {
            v.push_back({s, base + 6, 0, false, false, true});
          }
          if (qs && !b[base + 1] && !b[base + 2] && !b[base + 3] &&
              !attacked(base + 3, !white) && !attacked(base + 2, !white)) {
            v.push_back({s, base + 2, 0, false, false, true});
          }
        }
      } else {
        for (int df = -1; df <= 1; df++)
          for (int dr = -1; dr <= 1; dr++) {
            if ((t == 'r' && df && dr) || (t == 'b' && (!df || !dr)))
              continue;
            if (t == 'q' || t == 'r' || t == 'b') {
              int x = f + df, y = r + dr;
              while (x >= 0 && x < 8 && y >= 0 && y < 8) {
                int to = y * 8 + x;
                if (b[to]) {
                  if (isWhite(b[to]) != white)
                    add(to);
                  break;
                }
                add(to);
                x += df;
                y += dr;
              }
            }
          }
      }
    }
  }
  void applyUnchecked(const ChessMove &m) {
    char p = b[m.from], victim = b[m.to];
    int from = m.from, to = m.to;
    ep = -1;
    if (lower(p) == 'p' && m.ep)
      b[to + (white ? -8 : 8)] = 0;
    if (lower(p) == 'k') {
      if (white)
        wk = wq = false;
      else
        bk = bq = false;
      if (m.castle) {
        int base = white ? 0 : 56;
        if (to == base + 6) {
          b[base + 5] = b[base + 7];
          b[base + 7] = 0;
        } else {
          b[base + 3] = b[base];
          b[base] = 0;
        }
      }
    }
    if (p == 'R' && from == 0)
      wq = false;
    if (p == 'R' && from == 7)
      wk = false;
    if (p == 'r' && from == 56)
      bq = false;
    if (p == 'r' && from == 63)
      bk = false;
    if (victim == 'R' && to == 0)
      wq = false;
    if (victim == 'R' && to == 7)
      wk = false;
    if (victim == 'r' && to == 56)
      bq = false;
    if (victim == 'r' && to == 63)
      bk = false;
    b[to] = m.promotion ? (white ? m.promotion - 32 : m.promotion) : p;
    b[from] = 0;
    if (lower(p) == 'p' && abs(to - from) == 16)
      ep = (from + to) / 2;
    if (lower(p) == 'p' || victim)
      half = 0;
    else
      half++;
    if (!white)
      full++;
    white = !white;
  }
  std::vector<ChessMove> legalMoves() const {
    std::vector<ChessMove> p, v;
    pseudo(p);
    for (auto m : p) {
      ChessEngine c = *this;
      c.applyUnchecked(m);
      if (!c.inCheck(white))
        v.push_back(m);
    }
    return v;
  }
  bool validate(const String &u) const {
    for (auto m : legalMoves())
      if (m.uci() == u)
        return true;
    return false;
  }
  bool buildMove(const String &u, JsonDocument *doc = nullptr) {
    auto v = legalMoves();
    for (auto m : v)
      if (m.uci() == u) {
        ChessEngine c = *this;
        char moving = b[m.from];
        int victim = m.ep ? m.to + (white ? -8 : 8) : m.to;
        bool castle = m.castle;
        c.applyUnchecked(m);
        if (doc) {
          doc->clear();
          (*doc)["uci"] = u;
          auto acts = (*doc)["atomic_actions"].to<JsonObject>();
          auto moves = acts["moves"].to<JsonArray>();
          auto a = moves.add<JsonObject>();
          a["from"] = hw::squareName(m.from);
          a["to"] = hw::squareName(m.to);
          if (castle) {
            auto z = moves.add<JsonObject>();
            int base = white ? 0 : 56;
            z["from"] = hw::squareName(m.to > m.from ? base + 7 : base);
            z["to"] = hw::squareName(m.to > m.from ? base + 5 : base + 3);
          }
          auto rem = acts["removals"].to<JsonArray>();
          if (m.capture) {
            auto z = rem.add<JsonObject>();
            z["at"] = hw::squareName(victim);
          }
          auto ctx = (*doc)["game_context"].to<JsonObject>();
          ctx["is_castling"] = castle;
          ctx["is_en_passant"] = m.ep;
          ctx["promoted_to"] = m.promotion
                                   ? String(m.promotion == 'q'   ? "queen"
                                            : m.promotion == 'r' ? "rook"
                                            : m.promotion == 'b' ? "bishop"
                                                                 : "knight")
                                   : String();
          if (!m.promotion)
            ctx["promoted_to"] = nullptr;
          ctx["is_check"] = c.inCheck(c.white);
          ctx["is_mate"] = c.inCheck(c.white) && c.legalMoves().empty();
        }
        *this = c;
        return true;
      }
    return false;
  }
  bool isCheckmate() const {
    return inCheck(white) && legalMoves().empty();
  }
  bool isStalemate() const {
    return !inCheck(white) && legalMoves().empty();
  }
  bool isGameOver() const {
    return isCheckmate() || isStalemate() || half >= 100;
  }
  bool verifyMove(JsonVariantConst msg) const {
    String u = msg["uci"] | "";
    ChessEngine c = *this;
    JsonDocument expected;
    if (!c.buildMove(u, &expected))
      return false;
    JsonVariantConst a = msg["atomic_actions"], e = expected["atomic_actions"];
    if (a.isNull() || !a["moves"].is<JsonArrayConst>() ||
        !a["removals"].is<JsonArrayConst>())
      return false;
    JsonArrayConst am = a["moves"].as<JsonArrayConst>(),
                   em = e["moves"].as<JsonArrayConst>(),
                   ar = a["removals"].as<JsonArrayConst>(),
                   er = e["removals"].as<JsonArrayConst>();
    if (am.size() != em.size() || ar.size() != er.size())
      return false;
    for (size_t i = 0; i < am.size(); i++)
      if (am[i]["from"] != em[i]["from"] || am[i]["to"] != em[i]["to"])
        return false;
    for (size_t i = 0; i < ar.size(); i++)
      if (ar[i]["at"] != er[i]["at"])
        return false;
    JsonVariantConst gc = msg["game_context"];
    if (!gc.isNull()) {
      JsonObjectConst ec = expected["game_context"].as<JsonObjectConst>();
      for (JsonPairConst kv : ec) {
        if (!gc.containsKey(kv.key().c_str()) ||
            gc[kv.key().c_str()] != kv.value())
          return false;
      }
    }
    return true;
  }
  void occupancy(bool out[64]) const {
    for (int i = 0; i < 64; i++)
      out[i] = b[i] != 0;
  }
};

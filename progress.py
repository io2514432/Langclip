"""Langclip — 학습 기록 / 북마크 / 게이미피케이션 (사용자별 분리)

저장 위치
  관리자(나)      data/progress.db(채점이력) · notes.json · verify.json
  방문자(친구)    data/users/<uid>/attempts.json · notes.json · verify.json

왜 이렇게 나누는가
  공개 링크로 들어온 사람이 내 오답노트·완료 기록을 보면 안 된다.
  로그인 없이 기기마다 다른 프로필을 주기 위해, 공개 서버가 쿠키로 발급한
  uid 를 요청마다 contextvar 에 심고 모든 기록 함수가 그 uid 폴더를 쓴다.

  uid 는 요청 컨텍스트(contextvar)로 전달되므로, 기록 함수의 호출부는
  전혀 바꾸지 않아도 된다.
"""
from __future__ import annotations

import langs

import contextvars
import hashlib
import html
import json
import random
import sqlite3
from contextlib import closing
import os
import re
import time
import unicodedata
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo
import logs

DATA = Path(os.getenv("LANGCLIP_DATA") or (Path(__file__).resolve().parent / "data"))
USERS = DATA / "users"

MAX_ATTEMPTS = 8000
PASS_SCORE = 70.0
VERIFY = "verify.json"

_UID = contextvars.ContextVar("langclip_uid", default="")
_UID_RE = re.compile(r"^[A-Za-z0-9]{6,40}$")
# 서버가 UTC(GCP 등)에서 돌아도 학습일·연속일·복습 예정일을 한국 시간으로 센다.
try:
    TZ = ZoneInfo(os.getenv("LANGCLIP_TZ", "Asia/Seoul"))
except Exception:
    # Windows 처럼 tzdata 가 없는 환경 → 고정 +09:00 으로 폴백
    TZ = timezone(timedelta(hours=9), "KST")


def _nowdt() -> datetime:
    """항상 같은 시간대(기본 Asia/Seoul)의 지금."""
    return datetime.now(TZ)



def set_uid(uid: str | None) -> None:
    """요청 단위 사용자 지정. 빈 값이면 관리자(내 기록)."""
    u = (uid or "").strip()
    _UID.set(u if _UID_RE.match(u) else "")


def current_uid() -> str:
    return _UID.get()


def _dir() -> Path:
    u = _UID.get()
    d = DATA if not u else (USERS / u)
    d.mkdir(parents=True, exist_ok=True)
    return d


def _p(name: str) -> Path:
    return _dir() / name


# ---------------------------------------------------------------- IO
def _load(path: Path, default):
    try:
        return json.loads(path.read_text("utf-8"))
    except Exception:
        return default


def _save(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=1), "utf-8")
    os.replace(tmp, path)


def _today() -> date:
    return _nowdt().date()


def _now() -> str:
    return _nowdt().isoformat(timespec="seconds")


# ---------------------------------------------------------------- attempts
ATTEMPTS_DB = "progress.db"


def _db_path() -> Path:
    return _p(ATTEMPTS_DB)


def _conn_at(path: Path) -> sqlite3.Connection:
    """attempts 테이블 하나만 쓰는 가벼운 SQLite 연결."""
    path.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(str(path), timeout=5.0)
    c.execute("PRAGMA busy_timeout=5000")
    c.execute("""CREATE TABLE IF NOT EXISTS attempts(
                   id    INTEGER PRIMARY KEY AUTOINCREMENT,
                   ts    TEXT    NOT NULL,
                   vid   TEXT    NOT NULL,
                   idx   INTEGER NOT NULL,
                   total REAL    NOT NULL,
                   mode  TEXT    NOT NULL)""")
    c.execute("CREATE INDEX IF NOT EXISTS ix_attempts_vid ON attempts(vid, idx)")
    c.execute("CREATE INDEX IF NOT EXISTS ix_attempts_ts  ON attempts(ts)")
    return c


def _migrate_attempts(c: sqlite3.Connection) -> int:
    """예전 attempts.json 이 남아 있으면 한 번만 옮기고 .migrated 로 보존한다."""
    src = _p("attempts.json")
    if not src.exists():
        return 0
    try:
        rows = json.loads(src.read_text("utf-8"))
    except Exception:
        rows = []
    moved = 0
    if isinstance(rows, list) and rows and \
            c.execute("SELECT COUNT(*) FROM attempts").fetchone()[0] == 0:
        def gen():
            for r in rows:
                if not isinstance(r, dict):
                    continue
                yield (str(r.get("ts", "")), str(r.get("vid", "")),
                       int(r.get("idx", 0) or 0), float(r.get("total", 0) or 0),
                       str(r.get("mode", "")))
        c.executemany(
            "INSERT INTO attempts(ts, vid, idx, total, mode) VALUES(?,?,?,?,?)", gen())
        c.commit()
        moved = int(c.total_changes)
    try:
        src.replace(src.with_suffix(".json.migrated"))
    except OSError:
        pass
    return moved


def record_attempt(vid: str, idx: int, total: float, mode: str) -> None:
    with closing(_conn_at(_db_path())) as c:
        _migrate_attempts(c)
        cur = c.execute(
            "INSERT INTO attempts(ts, vid, idx, total, mode) VALUES(?,?,?,?,?)",
            (_now(), str(vid), int(idx), round(float(total), 1), str(mode)))
        # 오래된 기록은 MAX_ATTEMPTS 개까지만 남긴다 (id 기준)
        c.execute("DELETE FROM attempts WHERE id <= ?",
                  (int(cur.lastrowid) - MAX_ATTEMPTS,))
        c.commit()


def attempts(day: str | None = None) -> list[dict]:
    p = _db_path()
    if not p.exists() and not _p("attempts.json").exists():
        return []
    with closing(_conn_at(p)) as c:
        _migrate_attempts(c)
        q = "SELECT ts, vid, idx, total, mode FROM attempts"
        args: tuple = ()
        if day:
            q += " WHERE ts >= ?"
            args = (day,)
        q += " ORDER BY id"
        return [{"ts": r[0], "vid": r[1], "idx": r[2], "total": r[3], "mode": r[4]}
                for r in c.execute(q, args)]


def count_attempts() -> int:
    p = _db_path()
    if not p.exists() and not _p("attempts.json").exists():
        return 0
    with closing(_conn_at(p)) as c:
        _migrate_attempts(c)
        return int(c.execute("SELECT COUNT(*) FROM attempts").fetchone()[0])


def best_scores(vid: str | None = None) -> dict[int, float]:
    best: dict[int, float] = {}
    for r in attempts():
        if vid and r.get("vid") != vid:
            continue
        k = int(r.get("idx", 0))
        best[k] = max(best.get(k, 0.0), float(r.get("total", 0)))
    return best


def _day_of(ts: str) -> str:
    try:
        return datetime.fromisoformat(ts).date().isoformat()
    except Exception:
        return ""


# ---------------------------------------------------------------- 검증 기록
def _verifies() -> dict:
    d = _load(_p(VERIFY), {})
    if not isinstance(d, dict):
        return {}
    for rec in d.values():
        if isinstance(rec, dict) and rec.get("stages"):
            rec["stages"] = _norm_stages(rec["stages"])
    return d


_STAGE_ALIAS = {"inter": "intermediate", "intermediate": "intermediate",
                "recall": "advanced", "advanced": "advanced", "beginner": "beginner"}


def _norm_stages(st: dict) -> dict:
    """예전 키(inter/recall)를 지금 키(intermediate/advanced)로 옮긴다."""
    out: dict = {}
    for k, v in (st or {}).items():
        if not isinstance(v, dict):
            continue
        nk = _STAGE_ALIAS.get(k, k)
        cur = out.get(nk)
        if cur is None:
            nv = dict(v)
            nv["passed"] = bool(v.get("passed"))
            out[nk] = nv
            continue
        cur["passed"] = bool(cur.get("passed")) or bool(v.get("passed"))
        try:
            if float(v.get("score") or 0) > float(cur.get("score") or 0):
                keep_pass = cur["passed"]
                cur.update(v)
                cur["passed"] = keep_pass
        except (TypeError, ValueError):
            pass
    return out


def record_verify(vid: str, result: dict) -> dict:
    """3단계 검증 결과 저장. 난이도별 최고 점수는 지우지 않고 누적한다."""
    prev = _verifies().get(vid) or {}
    passed = bool(result.get("passed"))
    now_ok = passed or bool(prev.get("ok"))
    stages: dict = {}
    for k, v in (prev.get("stages") or {}).items():
        if isinstance(v, dict):
            stages[k] = dict(v)
    for k, v in (result.get("stages") or {}).items():
        if not isinstance(v, dict):
            continue
        old = stages.get(k) or {}
        try:
            nsc = float(v.get("score") or 0)
        except (TypeError, ValueError):
            nsc = 0.0
        try:
            osc = float(old.get("score") or 0)
        except (TypeError, ValueError):
            osc = 0.0
        if osc > nsc:
            best = dict(old)
            best["passed"] = bool(old.get("passed")) or bool(v.get("passed"))
            if best.get("at") is None:
                best["at"] = old.get("at") or ""
        else:
            best = dict(v)
            best["score"] = round(nsc, 1)
            for f in ("hit", "total", "avg"):
                if best.get(f) is None:
                    best[f] = old.get(f)
            best["passed"] = bool(old.get("passed")) or bool(v.get("passed"))
            if v.get("passed") and not old.get("passed"):
                best["at"] = _now()
            else:
                best["at"] = old.get("at") or (best.get("at") or "")
        stages[k] = best
    rec = {
        "ok": now_ok,
        "done_at": (prev.get("done_at") or _now()) if now_ok else "",
        "score": round(max(float(result.get("score", 0)), float(prev.get("score", 0))), 1),
        "at": _now(),
        "tries": int(prev.get("tries", 0)) + 1,
        "headline": result.get("headline", "") or prev.get("headline", ""),
        "stages": stages,
    }
    d = _verifies()
    d[vid] = rec
    _save(_p(VERIFY), d)
    stars_earned = _award_verify_stars(vid, rec)
    return {"record": rec, "first_clear": passed and not prev.get("ok"),
            "medals": medals(vid), "stars_earned": stars_earned}


def reset_verify(vid: str) -> None:
    """검증(백지테스트) 기록을 지운다. 관리자 전용."""
    d = _verifies()
    if vid in d:
        d.pop(vid, None)
        _save(_p(VERIFY), d)


def verify_of(vid: str) -> dict:
    return _verifies().get(vid, {})


MEDAL_OF = {"beginner": "bronze", "intermediate": "silver", "advanced": "gold"}


def medals(vid: str) -> list:
    """통과한 난이도의 메달 목록 (bronze/silver/gold)."""
    st = (_verifies().get(vid) or {}).get("stages") or {}
    out = []
    for k, m in MEDAL_OF.items():
        if (st.get(k) or {}).get("passed"):
            out.append(m)
    return out


def is_complete(vid: str) -> bool:
    return bool((_verifies().get(vid) or {}).get("ok"))


def completed_count() -> int:
    return len([1 for r in _verifies().values() if r.get("ok")])


def _done_days() -> set[str]:
    """학습 완료한 날짜 = 오늘 학습(Stage 1: 학습시간·대본청취·섀도잉) 달성일. (테스트 통과 제외)"""
    try:
        return stage_days()
    except NameError:
        return set()


def _best_streak_of(done: set[str]) -> int:
    """역대 최고 연속 학습 일수를 계산한다."""
    parsed = []
    for ds in done:
        try:
            parsed.append(date.fromisoformat(ds))
        except Exception:
            continue
    if not parsed:
        return 0
    parsed.sort()
    best = cur = 1
    for i in range(1, len(parsed)):
        if (parsed[i] - parsed[i - 1]).days == 1:
            cur += 1
            if cur > best:
                best = cur
        elif parsed[i] != parsed[i - 1]:
            cur = 1
    return best


def streak() -> dict:
    done = _done_days()
    today = _today()
    cur = today if today.isoformat() in done else today - timedelta(days=1)
    n = 0
    while cur.isoformat() in done:
        n += 1
        cur -= timedelta(days=1)

    sunday = today - timedelta(days=(today.weekday() + 1) % 7)
    labels = ["일", "월", "화", "수", "목", "금", "토"]
    week = []
    for i in range(7):
        d = sunday + timedelta(days=i)
        week.append({"label": labels[i], "date": d.isoformat(),
                     "done": d.isoformat() in done, "is_today": d == today,
                     "is_future": d > today})
    return {"days": n, "best": _best_streak_of(done),
            "today_done": today.isoformat() in done,
            "week": week, "total_days": len(done)}


def ranking_stats_for(uid: str) -> tuple[int, int]:
    """지정 계정의 (누적 획득 별 수, 역대 최고 연속 학습 일수)를 반환한다."""
    tok = _UID.set(uid if _UID_RE.match((uid or "").strip()) else "")
    try:
        w = _world_load()
        stars_n = _world_earned(w)
        best_n = int((streak() or {}).get("best") or 0)
        return stars_n, best_n
    finally:
        _UID.reset(tok)


def memorized(vid: str, n_segs: int) -> dict:
    """진행률 표시용."""
    if n_segs <= 0:
        return {"pct": 0.0, "done": 0, "total": 0, "tried": 0}
    best = best_scores(vid)
    tried = len([k for k in best if 0 <= k < n_segs])
    s = sum(best.get(i, 0.0) for i in range(n_segs))
    return {"pct": round(s / n_segs, 1), "done": 0, "total": n_segs, "tried": tried}


def _has_any_medal(vid: str) -> bool:
    return bool(medals(vid)) or is_complete(vid)


# ---------------------------------------------------------------- 현황
DAILY_PICKS = "daily_picks.json"


def _pick_daily_video(videos: dict, lang: str, today_d: date) -> dict:
    """전원 동일 + 기아 방지 일일 추천 영상 선택 (data/daily_picks.json 저장)."""
    lang_key = (lang or "all").strip().lower() or "all"
    today = today_d.isoformat()
    path = DATA / DAILY_PICKS
    all_state = _load(path, {})
    if not isinstance(all_state, dict):
        all_state = {}
    st = all_state.get(lang_key)
    if not isinstance(st, dict):
        st = {}
    if st.get("today") == today and st.get("today_vid") in videos:
        return videos[st["today_vid"]]

    vids = sorted(videos.keys())
    vid_set = set(vids)
    round_shown = [x for x in (st.get("round_shown") or []) if x in vid_set]
    last_shown = {k: v for k, v in (st.get("last_shown") or {}).items() if k in vid_set}
    first_seen = {k: v for k, v in (st.get("first_seen") or {}).items() if k in vid_set}
    for v in vids:
        first_seen.setdefault(v, today)

    shown_set = set(round_shown)
    remaining = [v for v in vids if v not in shown_set]
    if not remaining:
        round_shown = []
        remaining = list(vids)

    last_vid = str(st.get("last_vid") or "")
    if len(remaining) > 1 and last_vid in remaining:
        candidates = [v for v in remaining if v != last_vid]
    else:
        candidates = list(remaining)

    def _age_days(vid: str) -> int:
        ref = last_shown.get(vid) or first_seen.get(vid) or today
        try:
            return max(0, (today_d - date.fromisoformat(str(ref))).days)
        except Exception:
            return 0

    def _tie_key(vid: str) -> int:
        h = hashlib.sha256(f"langclip-daily-v2:{lang_key}:{today}:{len(round_shown)}:{vid}".encode("utf-8")).digest()
        return int.from_bytes(h[:8], "big")

    n_v = len(vids)
    overdue = [v for v in candidates if _age_days(v) >= n_v]
    if overdue:
        chosen = max(overdue, key=lambda v: (_age_days(v), -_tie_key(v)))
    else:
        chosen = min(candidates, key=_tie_key)

    if chosen not in round_shown:
        round_shown.append(chosen)
    last_shown[chosen] = today
    all_state[lang_key] = {
        "today": today,
        "today_vid": chosen,
        "last_vid": chosen,
        "round_shown": round_shown,
        "last_shown": last_shown,
        "first_seen": first_seen,
    }
    try:
        _save(path, all_state)
    except Exception as _e:
        logs.log_err("srv:daily_picks", _e)
    return videos[chosen]


def today_focus(videos: dict, lang: str = "") -> dict | None:
    if not videos:
        return None
    today_d = _today()
    today = today_d.isoformat()
    last_today = attempts(today)
    picked = _pick_daily_video(videos, lang, today_d)
    n = len(picked.get("segs", []))
    n_today = len({r.get("idx") for r in last_today if r.get("vid") == picked["id"]})
    return {"id": picked["id"], "title": picked.get("title", ""),
            "title_ko": picked.get("title_ko") or "",
            "yt": picked.get("yt", ""), "segs": n,
            "memorized": memorized(picked["id"], n),
            "tried_today": n_today, "complete": is_complete(picked["id"]),
            "stage": stage_of(picked["id"], n),
            "stage1": stage_of(picked["id"], n)["stage1"],
            "verify": verify_of(picked["id"])}


def progress(videos: dict, lang: str = "") -> dict:
    return {"focus": today_focus(videos, lang=lang), "streak": streak(),
            "completed": completed_count(),
            "total_attempts": count_attempts()}


# ---------------------------------------------------------------- notes
def _notes() -> dict:
    n = _load(_p("notes.json"), {})
    if n.get("sentences"):
        n["sentences"] = {}
        n.setdefault("words", {})
        _save_notes(n)
        r = _load(_p("review.json"), {})
        if isinstance(r, dict):
            skeys = [k for k in r if str(k).startswith("s:")]
            if skeys:
                for k in skeys:
                    r.pop(k, None)
                _save(_p("review.json"), r)
    n["sentences"] = {}
    n.setdefault("words", {})
    return n


def _save_notes(n: dict) -> None:
    _save(_p("notes.json"), n)


def sync_sentence_notes(vid: str, segs: list[dict], video: dict | None = None) -> int:
    """자막을 수정하면 그 영상에서 북마크한 문장도 같은 내용으로 따라가게 한다.
    문장 수가 줄어 범위를 벗어난 북마크는 지운다."""
    n = _notes()
    hit = 0
    for key in [k for k, v in n["sentences"].items() if v.get("vid") == vid]:
        item = n["sentences"][key]
        i = int(item.get("idx", -1))
        if i < 0 or i >= len(segs):
            n["sentences"].pop(key)
            continue
        s = segs[i]
        item["en"] = s.get("en") or s.get("text", "")
        item["ko"] = s.get("ko", "")
        item["start"] = s.get("start")
        item["end"] = s.get("end")
        if video:
            item["title"] = video.get("title", item.get("title", ""))
            item["yt"] = video.get("yt", item.get("yt", ""))
        n["sentences"][key] = item
        hit += 1
    _save_notes(n)
    return hit


def _word_key(word: str) -> str:
    s = (word or "").lower().strip()
    return "".join(ch for ch in s if ch.isalnum() or ch in "'- ").strip()


def _norm_cmp(word: str) -> str:
    nfd = unicodedata.normalize("NFD", (word or "").lower().strip())
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn" and ch.isalnum())


def _item_lang(entry: dict, videos: dict | None = None) -> str:
    vid = (entry or {}).get("vid") or ""
    if videos and vid in videos:
        return langs.ok(videos[vid].get("lang"))
    return langs.ok((entry or {}).get("lang"))


def notes(videos: dict | None = None, filter_lang: str = "") -> dict:
    n = _notes()
    target = langs.ok(filter_lang) if (filter_lang or "").strip() else ""
    w_vals = n["words"].values()
    if target:
        w_vals = [x for x in w_vals if _item_lang(x, videos) == target]
    w = sorted(w_vals, key=lambda x: x.get("created", ""), reverse=True)
    return {"sentences": [], "words": w,
            "counts": {"sentences": 0, "words": len(w)}}


def toggle_sentence(vid: str, idx: int, seg: dict, video: dict | None = None,
                    note: str = "") -> dict:
    n = _notes()
    key = f"{vid}:{int(idx)}"
    if key in n["sentences"]:
        n["sentences"].pop(key)
        _save_notes(n)
        return {"ok": True, "bookmarked": False, "key": key}
    n["sentences"][key] = {
        "key": key, "vid": vid, "idx": int(idx),
        "lang": langs.ok((video or {}).get("lang")),
        "en": seg.get("en") or seg.get("text", ""), "ko": seg.get("ko", ""),
        "start": seg.get("start"), "end": seg.get("end"),
        "title": (video or {}).get("title", ""), "yt": (video or {}).get("yt", ""),
        "note": (note or "")[:300], "created": _now(),
    }
    _save_notes(n)
    return {"ok": True, "bookmarked": True, "key": key}


def toggle_word(word: str, meaning: str = "", ctx: str = "", vid: str = "",
                idx: int = -1, toggle_only: bool = False, lang: str = "en") -> dict:
    n = _notes()
    lang = langs.ok(lang)
    base = _word_key(word)
    if not base:
        return {"ok": False, "error": "empty"}
    key = base if lang == "en" else f"{lang}:{base}"
    if key not in n["words"] and lang != "en" and base in n["words"]:
        if langs.ok(n["words"][base].get("lang")) == lang:
            key = base
    if key in n["words"]:
        if meaning.strip() and not toggle_only:
            n["words"][key]["meaning"] = meaning.strip()[:200]
            n["words"][key].setdefault("lang", lang)
            _save_notes(n)
            return {"ok": True, "bookmarked": True, "key": key, "updated": True}
        n["words"].pop(key)
        _save_notes(n)
        return {"ok": True, "bookmarked": False, "key": key}
    n["words"][key] = {
        "word": base, "lang": lang,
        "meaning": (meaning.strip() or _ko_cached(base, lang))[:200],
        "ctx": (ctx or "")[:200], "vid": vid, "idx": int(idx),
        "count": 1, "created": _now(),
    }
    _save_notes(n)
    return {"ok": True, "bookmarked": True, "key": key}


def word_note(word: str, lang: str = "en") -> dict | None:
    lang = langs.ok(lang)
    base = _word_key(word)
    if not base:
        return None
    words = _notes()["words"]
    if lang != "en":
        item = words.get(f"{lang}:{base}")
        if item:
            return item
    item = words.get(base)
    if item and langs.ok(item.get("lang")) == lang:
        return item
    return None


# ---------------------------------------------------------------- 사전 (공용 캐시)
_CACHE_TTL = 60 * 60 * 24 * 30
_DICT_MEM: dict[str, dict] = {}
_DICT_LOADED_FOR = ""


def _dict_mem_load() -> dict[str, dict]:
    global _DICT_LOADED_FOR
    cur_dir = str(DATA)
    if _DICT_LOADED_FOR != cur_dir:
        _DICT_MEM.clear()
        raw = _load(DATA / "wordcache_v2.json", {})
        if isinstance(raw, dict):
            _DICT_MEM.update(raw)
        _DICT_LOADED_FOR = cur_dir
    return _DICT_MEM


def _dict_mem_save() -> None:
    if len(_DICT_MEM) > 4000:
        keep = dict(list(_DICT_MEM.items())[-4000:])
        _DICT_MEM.clear()
        _DICT_MEM.update(keep)
    _save(DATA / "wordcache_v2.json", _DICT_MEM)


def _strip_html(s: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", s or ""))).strip()


def _clean_naver_ko(s: str) -> str:
    txt = _strip_html(s)
    # 괄호 안 원어 참조나 사전 기호 간소화
    txt = re.sub(r"\(\s*[=↔][^)]*\)", "", txt)
    txt = re.sub(r"\s+", " ", txt).strip(" ,;.")
    return txt


def _naver_dict(word: str, lang: str = "en", depth: int = 0) -> dict | None:
    """네이버 어학사전(영한 enko / 스한 esko) 검색."""
    base = _word_key(word)
    if not base:
        return None
    dict_code = "esko" if lang == "es" else "enko"
    try:
        q = urllib.parse.quote(base, safe="")
        url = f"https://dict.naver.com/api3/{dict_code}/search?query={q}&range=word&shouldSearchVlive=false"
        req = urllib.request.Request(url, headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "Referer": "https://dict.naver.com/",
            "Accept": "application/json",
        })
        with urllib.request.urlopen(req, timeout=3.0) as r:
            raw = json.loads(r.read().decode("utf-8", "replace"))
        items = (((raw.get("searchResultMap") or {}).get("searchResultListMap") or {})
                 .get("WORD", {}).get("items") or [])
        target_cmp = _norm_cmp(base)
        best_item = None
        fallback_item = None
        lemma_cand = ""
        for it in items[:5]:
            entry = _strip_html(it.get("expEntry") or it.get("handleEntry") or "")
            has_ko = False
            ko_list = []
            for mc in (it.get("meansCollector") or [])[:3]:
                pos = _strip_html(mc.get("partOfSpeech") or "")
                for m in (mc.get("means") or [])[:3]:
                    raw_val = m.get("value") or ""
                    clean_val = _clean_naver_ko(raw_val)
                    if re.search(r"[가-힣]", clean_val):
                        has_ko = True
                        ko_list.append({"pos": pos, "ko": clean_val, "en": ""})
                    elif not lemma_cand and depth == 0:
                        lm = re.search(
                            r'(?:form of|plural of|of|de)\s+<strong[^>]*>(?:<autoLink[^>]*>)?([^<]+)',
                            raw_val, re.I,
                        )
                        if lm:
                            lemma_cand = lm.group(1).strip()
            if not has_ko:
                continue
            phon = ""
            ph_list = it.get("searchPhoneticSymbolList") or []
            if ph_list and isinstance(ph_list[0], dict):
                phon = _strip_html(ph_list[0].get("symbolValue") or "")
            parsed = {"entry": entry or base, "phonetic": phon, "ko_defs": ko_list}
            if _norm_cmp(entry) == target_cmp:
                best_item = parsed
                break
            if fallback_item is None and (lang == "en" or len(entry.split()) == 1):
                fallback_item = parsed

        pick = best_item or fallback_item
        if pick and pick["ko_defs"]:
            first_vals = []
            for d in pick["ko_defs"][:2]:
                v = re.split(r"[,;]", d["ko"])[0].strip()
                if v and v not in first_vals:
                    first_vals.append(v)
            summary = " · ".join(first_vals)
            if len(summary) > 55:
                summary = summary[:54].rstrip() + "…"
            return {
                "found": True,
                "word": pick["entry"],
                "phonetic": pick["phonetic"],
                "ko": summary,
                "ko_defs": pick["ko_defs"][:4],
                "definitions": [],
                "source": f"dict.naver.com/{dict_code}",
            }
        if lemma_cand and depth == 0 and _norm_cmp(lemma_cand) != target_cmp:
            sub = _naver_dict(lemma_cand, lang, depth=1)
            if sub and sub.get("ko"):
                sub["ko"] = f"{sub['ko']} ({lemma_cand})"
                return sub
    except Exception as _e:
        logs.log_err("srv:_naver_dict", _e)
    return None


def _google_dict_ko(word: str, lang: str = "en") -> dict | None:
    """구글 번역/사전(dt=t&dt=bd)으로 간결한 한글 뜻 조회."""
    t = (word or "").strip()
    if not t:
        return None
    q = urllib.parse.quote(t[:60], safe="")
    try:
        d = _http_json(
            "https://translate.googleapis.com/translate_a/single"
            f"?client=gtx&sl={lang}&tl=ko&dt=t&dt=bd&q={q}",
            timeout=2.5,
        )
        t_main = "".join(x[0] for x in (d[0] or []) if x and x[0]).strip()
        if t_main.lower() == t.lower():
            t_main = ""
        ko_defs = []
        terms = []
        for block in (d[1] or [])[:3]:
            pos = (block[0] or "").strip() if len(block) > 0 else ""
            cand = [str(x).strip() for x in (block[1] or [])[:4] if x] if len(block) > 1 else []
            if cand:
                ko_defs.append({"pos": pos, "ko": ", ".join(cand[:3]), "en": ""})
                for x in cand[:2]:
                    if x not in terms:
                        terms.append(x)
        if t_main and t_main not in terms:
            terms.insert(0, t_main)
        summary = " · ".join(terms[:2]) if terms else t_main
        if not summary:
            return None
        return {
            "found": True,
            "word": word,
            "phonetic": "",
            "ko": summary,
            "ko_defs": ko_defs[:4],
            "definitions": [],
            "source": "google",
        }
    except Exception as _e:
        logs.log_err("srv:_google_dict_ko", _e)
    return None


def _dict_lookup(word: str, lang: str = "en"):
    """dictionaryapi.dev (영영 정의). 실패하면 None — 뜻을 지어내지 않는다."""
    cache = _load(DATA / "wordcache.json", {})
    c = cache.get(word.lower())
    if c and time.time() - c.get("at", 0) < _CACHE_TTL:
        return c.get("data")
    try:
        url = "https://api.dictionaryapi.dev/api/v2/entries/en/" + urllib.parse.quote(word)
        req = urllib.request.Request(url, headers={"User-Agent": "Langclip/4.2"})
        with urllib.request.urlopen(req, timeout=5) as r:
            raw = json.loads(r.read().decode("utf-8"))
        entry = raw[0] if isinstance(raw, list) and raw else {}
        defs, phon = [], entry.get("phonetic", "")
        for meaning in entry.get("meanings", [])[:3]:
            p = meaning.get("partOfSpeech", "")
            for d in meaning.get("definitions", [])[:2]:
                defs.append({"pos": p, "def": d.get("definition", ""),
                             "example": d.get("example", "")})
        for ph in entry.get("phonetics", []):
            if ph.get("text"):
                phon = phon or ph["text"]
                break
        data = {"found": bool(defs), "word": entry.get("word", word),
                "phonetic": phon, "definitions": defs[:4]}
    except Exception:
        data = {"found": False, "word": word, "phonetic": "", "definitions": []}

    cache[word.lower()] = {"at": time.time(), "data": data}
    if len(cache) > 3000:
        cache = dict(list(cache.items())[-3000:])
    _save(DATA / "wordcache.json", cache)
    return data



def _wiktionary(word: str, lang: str) -> dict | None:
    """영어 외 언어: 해당 언어 위키낱말사전 정의. 실패하면 None."""
    try:
        code = langs.ok(lang)
        url = ("https://" + code + ".wiktionary.org/api/rest_v1/page/definition/"
               + urllib.parse.quote(word.replace(" ", "_")))
        raw = _http_json(url, timeout=4.0) or {}
        blocks = raw.get(code) or []
        defs = []
        for b in blocks[:2]:
            for d in (b.get("definitions") or [])[:3]:
                txt = re.sub(r"<[^>]+>", "", d.get("definition") or "").strip()
                if txt:
                    defs.append({"pos": b.get("partOfSpeech", ""), "def": txt})
        if not defs:
            return None
        return {"found": True, "phonetic": "", "definitions": defs[:3]}
    except Exception:
        return None

def lookup(word: str, lang: str = "en", quick: bool = False) -> dict:
    lang = langs.ok(lang)
    mine = word_note(word, lang)
    base = _word_key(word) or (word or "").strip().lower()
    ck = f"{lang}:{base}"
    cache = _dict_mem_load()
    c = cache.get(ck)
    if c and time.time() - c.get("at", 0) < _CACHE_TTL:
        data = c.get("data") or {}
        if data.get("ko") or quick:
            return {**data, "word": word, "saved": mine}

    res = _naver_dict(word, lang) or _google_dict_ko(word, lang)
    if res:
        out = {
            "word": word,
            "phonetic": res.get("phonetic", ""),
            "definitions": res.get("definitions", []),
            "ko": res.get("ko", ""),
            "ko_defs": res.get("ko_defs", []),
            "ko_source": res.get("source"),
            "online": True,
            "source": res.get("source"),
        }
        if out["ko"]:
            _ko_load()
            _KO[ck] = out["ko"]
            _ko_store()
        cache[ck] = {"at": time.time(), "data": out}
        _dict_mem_save()
        return {**out, "saved": mine}

    if quick:
        return {
            "word": word, "saved": mine, "phonetic": "", "definitions": [],
            "ko": "", "ko_defs": [], "ko_source": None, "online": False, "source": None,
        }

    d = _dict_lookup(word, lang) if lang == "en" else (_wiktionary(word, lang)
                                                      or _dict_lookup(word, lang))
    defs = (d or {}).get("definitions", [])
    ko, ko_src = _ko_of(word, lang)
    ko_defs = []
    for item in defs[:2]:
        t = _translate(item.get("def", ""), maxlen=120, sl=lang)
        if t:
            ko_defs.append({"pos": item.get("pos", ""), "ko": t, "en": item.get("def", "")})
    out = {"word": word,
           "phonetic": (d or {}).get("phonetic", ""),
           "definitions": defs,
           "ko": ko, "ko_defs": ko_defs, "ko_source": ko_src,
           "online": bool(d and d.get("found")),
           "source": ("dictionaryapi.dev" if lang == "en" else lang + ".wiktionary.org")
                     if (d and d.get("found")) else None}
    cache[ck] = {"at": time.time(), "data": out}
    _dict_mem_save()
    return {**out, "saved": mine}


# ---------------------------------------------------------------- 한글 뜻
KO_PATH = DATA / "ko_cache.json"
_KO: dict[str, str] = {}


def _ko_load() -> None:
    if _KO:
        return
    try:
        _KO.update(json.loads(KO_PATH.read_text(encoding="utf-8")))
    except Exception as _e:
        logs.log_err("srv:_ko_load", _e)


def _ko_store() -> None:
    try:
        KO_PATH.parent.mkdir(parents=True, exist_ok=True)
        keep = dict(list(_KO.items())[-4000:])
        KO_PATH.write_text(json.dumps(keep, ensure_ascii=False), encoding="utf-8")
    except Exception as _e:
        logs.log_err("srv:_ko_store", _e)


def _http_json(url: str, timeout: float = 4.0):
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (Langclip/4.3)", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def _translate(text: str, maxlen: int = 80, sl: str = "en", tl: str = "ko") -> str:
    """영어 -> 한국어 (구글 무료 엔드포인트 우선, 실패 시 MyMemory)."""
    t = (text or "").strip()
    if not t:
        return ""
    t = t[:maxlen]
    q = urllib.parse.quote(t, safe="")
    try:
        d = _http_json("https://translate.googleapis.com/translate_a/single"
                       "?client=gtx&sl=" + sl + "&tl=" + tl + "&dt=t&q=" + q)
        out = "".join(x[0] for x in d[0] if x and x[0]).strip()
        if out and out.lower() != t.lower():
            return out
    except Exception as _e:
        logs.log_err("srv:_translate", _e)
    try:
        d = _http_json("https://api.mymemory.translated.net/get?q=" + q + "&langpair=" + sl + "|" + tl)
        out = ((d or {}).get("responseData") or {}).get("translatedText") or ""
        out = out.strip()
        if out and out.lower() != t.lower() and "MYMEMORY" not in out.upper():
            return out
    except Exception as _e:
        logs.log_err("srv:_translate", _e)
    return ""


def _ko_cached(word: str, lang: str = "en") -> str:
    """이미 번역해 둔 한글 뜻만 꺼낸다(네트워크 없음)."""
    lang = langs.ok(lang)
    w = _word_key(word) or (word or "").strip().lower()
    if not w:
        return ""
    try:
        _ko_load()
        ck = f"{lang}:{w}"
        if ck in _KO:
            return _KO.get(ck, "") or ""
        if lang == "en":
            return _KO.get(w, "") or ""
        return ""
    except Exception:
        return ""


def _ko_of(word: str, lang: str = "en") -> tuple[str, str | None]:
    """단어의 한글 뜻. 캐시 우선, 없으면 번역 후 저장."""
    lang = langs.ok(lang)
    w = _word_key(word) or (word or "").strip().lower()
    if not w:
        return "", None
    _ko_load()
    ck = f"{lang}:{w}"
    if ck in _KO:
        return _KO[ck], "cache"
    if lang == "en" and w in _KO:
        return _KO[w], "cache"
    ko = _translate(w, maxlen=40, sl=lang)
    if ko:
        _KO[ck] = ko
        _ko_store()
        return ko, "translate"
    return "", None

# ---------------------------------------------------------------- 삭제 정리
def _dirs() -> list:
    """관리자 본인 폴더 + 방문자별 폴더 전부."""
    out = [DATA]
    u = DATA / "users"
    if u.is_dir():
        for d in sorted(u.iterdir()):
            if d.is_dir():
                out.append(d)
    return out


def purge_video(vid: str) -> dict:
    """영상을 지울 때 그 영상에 묶인 학습기록을 모든 사용자 폴더에서 지운다. (정크 방지)"""
    stat = {"attempts": 0, "sentences": 0, "words": 0, "verify": 0}
    for d in _dirs():
        f = d / ATTEMPTS_DB
        if f.exists():
            try:
                with closing(_conn_at(f)) as c:
                    stat["attempts"] += max(0, int(c.execute(
                        "DELETE FROM attempts WHERE vid = ?", (vid,)).rowcount))
                    c.commit()
            except Exception as _e:
                logs.log_err("srv:purge_video", _e)
        f = d / "notes.json"
        if f.exists():
            n = _load(f, {})
            if isinstance(n, dict):
                hit = 0
                for k in [k for k, v in (n.get("sentences") or {}).items() if isinstance(v, dict) and v.get("vid") == vid]:
                    n["sentences"].pop(k, None); hit += 1
                stat["sentences"] += hit
                wh = 0
                for k in [k for k, v in (n.get("words") or {}).items() if isinstance(v, dict) and v.get("vid") == vid]:
                    n["words"].pop(k, None); wh += 1
                stat["words"] += wh
                if hit or wh:
                    _save(f, n)
        f = d / "verify.json"
        if f.exists():
            vv = _load(f, {})
            if isinstance(vv, dict) and vid in vv:
                vv.pop(vid, None); stat["verify"] += 1; _save(f, vv)
    dp_path = DATA / DAILY_PICKS
    if dp_path.exists():
        dp = _load(dp_path, {})
        if isinstance(dp, dict):
            changed = False
            for st in dp.values():
                if not isinstance(st, dict):
                    continue
                if isinstance(st.get("round_shown"), list) and vid in st["round_shown"]:
                    st["round_shown"] = [x for x in st["round_shown"] if x != vid]
                    changed = True
                for mp_k in ("last_shown", "first_seen"):
                    mp = st.get(mp_k)
                    if isinstance(mp, dict) and vid in mp:
                        mp.pop(vid, None)
                        changed = True
                if st.get("today_vid") == vid:
                    st["today_vid"] = ""
                    changed = True
                if st.get("last_vid") == vid:
                    st["last_vid"] = ""
                    changed = True
            if changed:
                try:
                    _save(dp_path, dp)
                except Exception as _e:
                    logs.log_err("srv:purge_daily_picks", _e)
    return stat

# ---------------------------------------------------------------- 2단계 완료
STAGE = "stage.json"


def _stage() -> dict:
    d = _load(_p(STAGE), {})
    return d if isinstance(d, dict) else {}


GOAL_SECS = 180
LISTEN_GOAL = 10
SHADOW_GOAL = 3
DAILY_KEY = "_daily"


def stage_of(vid: str = "", n_segs: int = 0) -> dict:
    rec = (_stage().get(_today().isoformat()) or {}).get(DAILY_KEY) or {}
    hear = len(rec.get("listen") or [])
    sh = len(rec.get("shadow") or [])
    secs = int(rec.get("secs", 0))
    time_ok = secs >= GOAL_SECS
    listen_ok = hear >= LISTEN_GOAL
    shadow_ok = sh >= SHADOW_GOAL
    return {"listen": hear, "listen_goal": LISTEN_GOAL, "n": LISTEN_GOAL,
            "shadow": sh, "shadow_goal": SHADOW_GOAL,
            "secs": min(secs, GOAL_SECS), "goal": GOAL_SECS, "time_ok": time_ok,
            "listen_ok": listen_ok, "shadow_ok": shadow_ok,
            "stage1": bool(rec.get("ok")) or (time_ok and listen_ok and shadow_ok)}


def stage_event(vid: str, kind: str, idx: int = -1, n_segs: int = 0, items: list | None = None) -> dict:
    """Stage 1(오늘 학습) 전체 영상 통합 진행 기록.
    조건 = 학습시간 3분 + 10문장 이상 청취 + 섀도잉 3문장 이상."""
    d = _stage()
    day = _today().isoformat()
    d.setdefault(day, {})
    rec = d[day].setdefault(DAILY_KEY, {"listen": [], "shadow": [], "secs": 0, "ok": False})
    rec.setdefault("secs", 0)
    rec.setdefault("listen", [])
    rec.setdefault("shadow", [])
    if kind == "time":
        try:
            add = max(0, min(GOAL_SECS, int(idx)))
        except (TypeError, ValueError):
            add = 0
        rec["secs"] = min(GOAL_SECS, int(rec.get("secs", 0)) + add)
    else:
        key = "listen" if kind == "listen" else "shadow"
        if isinstance(items, (list, tuple)) and len(items) > 0:
            for raw in items[:200]:
                token = str(raw).strip()
                if token and token not in rec[key]:
                    rec[key].append(token)
        else:
            i = int(idx)
            token = f"{vid}:{i}"
            if i >= 0 and token not in rec[key]:
                rec[key].append(token)
    if len(rec["listen"]) >= LISTEN_GOAL and len(rec["shadow"]) >= SHADOW_GOAL and int(rec.get("secs", 0)) >= GOAL_SECS:
        rec["ok"] = True
    d[day][DAILY_KEY] = rec
    while len(d) > 3650:
        d.pop(sorted(d)[0], None)
    _save(_p(STAGE), d)
    st = stage_of(vid, n_segs)
    st["stars_earned"] = _award_stage_stars(vid, day, st)
    return st


def stage_days() -> set[str]:
    out = set()
    for day, vids in (_stage() or {}).items():
        if any((v or {}).get("ok") for v in (vids or {}).values()):
            out.add(day)
    return out


# ---------------------------------------------------------------- 복습(SRS)
REVIEW = "review.json"
REVIEW_STEPS = (1, 3, 7, 21, 60)


def _review() -> dict:
    d = _load(_p(REVIEW), {})
    return d if isinstance(d, dict) else {}


def _cloze(text: str, word: str) -> str:
    if not text or not word:
        return text or ""
    pat = re.compile(r"(?<!\w)" + re.escape(word) + r"(\w{0,3})(?!\w)", re.I)
    return pat.sub("____", text, count=1)


def _due_ok(due: str) -> bool:
    """복습 예정 도달 여부. 날짜(YYYY-MM-DD) 또는 분 단위(YYYY-MM-DDTHH:MM)."""
    if not due:
        return True
    try:
        if "T" in due:
            return due <= _nowdt().isoformat(timespec="minutes")
        return due <= _today().isoformat()
    except Exception:
        return True


def review_deck(videos: dict, filter_lang: str = "") -> dict:
    """단어·문장을 하나의 복습 덱으로 합친다 (문맥 Cloze 카드)."""
    n = _notes()
    r = _review()
    today = _today().isoformat()
    target = langs.ok(filter_lang) if (filter_lang or "").strip() else ""
    cards = []

    for key, w in (n.get("words") or {}).items():
        w_lang = _item_lang(w, videos)
        if target and w_lang != target:
            continue
        cid = "w:" + key
        st = r.get(cid) or {}
        v = videos.get(w.get("vid") or "") or {}
        seg = None
        try:
            seg = (v.get("segs") or [])[int(w.get("idx", -1))]
        except Exception:
            seg = None
        word_str = w.get("word") or (key.split(":", 1)[-1] if ":" in key else key)
        ctx = w.get("ctx", "") or ((seg or {}).get("en") or "")
        cards.append({
            "id": cid, "kind": "word", "key": key, "lang": w_lang,
            "answer": word_str,
            "meaning": (w.get("meaning") or _ko_cached(word_str, w_lang)),
            "cloze": _cloze(ctx, word_str),
            "ko": (seg or {}).get("ko", "") or "",
            "vid": w.get("vid", ""), "idx": int(w.get("idx", -1)),
            "due": st.get("due") or today, "step": int(st.get("step", 0)),
            "seen": int(st.get("seen", 0)), "lapses": int(st.get("lapses", 0)),
            "is_due": _due_ok(st.get("due") or ""),
        })

    cards.sort(key=lambda c: (c["due"], c["kind"]))
    due = [c for c in cards if c["is_due"]]
    return {"cards": cards, "due": len(due), "today": today,
            "n_word": len(cards),
            "n_sent": 0}


def review_grade(cid: str, grade: int) -> dict:
    """0=모름(10분 뒤) 1=어려움(1일) 2=괜찮음(3일) 3=쉬움(7일)"""
    r = _review()
    st = r.get(cid) or {"step": 0, "seen": 0, "lapses": 0, "due": ""}
    g = int(grade)
    step = int(st.get("step", 0))
    now = _nowdt()
    if g <= 0:
        st["step"] = 0
        st["lapses"] = int(st.get("lapses", 0)) + 1
        due = (now + timedelta(minutes=10)).isoformat(timespec="minutes")
        days, mins = 0, 10
    elif g == 1:
        st["step"] = max(step, 1)
        due = (_today() + timedelta(days=1)).isoformat()
        days, mins = 1, 0
    elif g == 2:
        st["step"] = min(step + 1, len(REVIEW_STEPS) - 1)
        due = (_today() + timedelta(days=3)).isoformat()
        days, mins = 3, 0
    else:
        st["step"] = min(step + 2, len(REVIEW_STEPS) - 1)
        due = (_today() + timedelta(days=7)).isoformat()
        days, mins = 7, 0
    st["seen"] = int(st.get("seen", 0)) + 1
    st["due"] = due
    st["last"] = _now()
    r[cid] = st
    _save(_p(REVIEW), r)
    return {"id": cid, "due": due, "step": st["step"], "days": days, "minutes": mins}


def prefetch_words(words, lang: str = "en") -> int:
    """등록 시점에 단어 뜻을 미리 받아 캐시에 채운다(사전 오프라인 대비)."""
    seen, hit = set(), 0
    for w in (words or []):
        k = re.sub(r"[^a-z0-9'\- ]", "", (w or "").lower()).strip()
        if not k or k in seen:
            continue
        seen.add(k)
        if not re.fullmatch(r"[a-z][a-z'\-]*", k):
            continue
        if len(seen) > 400:
            break
        try:
            d = _dict_lookup(k)
        except Exception:
            continue
        if (d or {}).get("found"):
            hit += 1
    return hit


# ---------------------------------------------------------------- 별 원장 & 세계지도
WORLD = "world.json"
WORLD_MAP_FILE = Path(__file__).resolve().parent / "static" / "world_map.json"
STAR_OF = {"beginner": 1, "intermediate": 3, "advanced": 5}
CONTINENT_IDS = ("asia", "europe", "africa", "namerica", "samerica", "oceania")
_WORLD_CAT: dict | None = None


def _world_catalog() -> dict:
    """정적 세계지도 JSON(175개국)을 한 번만 읽어 캐시한다."""
    global _WORLD_CAT
    if _WORLD_CAT is None:
        raw = json.loads(WORLD_MAP_FILE.read_text(encoding="utf-8"))
        countries = raw.get("countries") or []
        by_id: dict[str, dict] = {}
        by_cont: dict[str, list[dict]] = {c: [] for c in CONTINENT_IDS}
        for c in countries:
            cid = str(c.get("id") or "").upper()
            cont = str(c.get("c") or "")
            if cid:
                by_id[cid] = c
            if cont in by_cont:
                by_cont[cont].append(c)
        _WORLD_CAT = {"countries": countries, "by_id": by_id, "by_cont": by_cont}
    return _WORLD_CAT


def _earn_once(w: dict, key: str, n: int) -> int:
    """동일 키 중복 적립을 막으며 별을 원장에 적립한다."""
    if n <= 0 or not key:
        return 0
    ledger = w.setdefault("ledger", [])
    if any(isinstance(e, dict) and e.get("k") == key for e in ledger):
        return 0
    ledger.append({"k": key, "n": int(n), "at": _now()})
    return int(n)


def _world_earned(w: dict) -> int:
    return sum(int(e.get("n") or 0) for e in (w.get("ledger") or []) if isinstance(e, dict))


def _world_balance(w: dict) -> int:
    return max(0, _world_earned(w) - int(w.get("spent") or 0))


def _world_load() -> dict:
    """world.json 로드 및 기존 테스트 메달 기록 최초 1회 소급 적립."""
    p = _p(WORLD)
    raw = _load(p, {})
    w = raw if isinstance(raw, dict) else {}
    changed = not p.exists()
    if int(w.get("round") or 0) < 1:
        w["round"] = 1
        changed = True
    for k, dv in (("ledger", []), ("inv", {}), ("lit", {}), ("cont", {}), ("badges", [])):
        if not isinstance(w.get(k), type(dv)):
            w[k] = dv
            changed = True
    if not isinstance(w.get("spent"), int):
        w["spent"] = int(w.get("spent") or 0)
        changed = True
    if not w.get("migrated"):
        vers = _verifies()
        for vid, rec in vers.items():
            if not isinstance(rec, dict):
                continue
            st = _norm_stages(rec.get("stages") or {})
            got_stage = False
            for sk, pts in STAR_OF.items():
                if isinstance(st.get(sk), dict) and st[sk].get("passed"):
                    _earn_once(w, f"test:{vid}:{sk}", pts)
                    got_stage = True
            if not got_stage and rec.get("ok"):
                _earn_once(w, f"test:{vid}:advanced", STAR_OF["advanced"])
        w["migrated"] = True
        changed = True
    if changed:
        _save(p, w)
    return w


def _world_save(w: dict) -> None:
    _save(_p(WORLD), w)


def _award_verify_stars(vid: str, rec: dict) -> int:
    w = _world_load()
    st = _norm_stages((rec or {}).get("stages") or {})
    added = 0
    for sk, pts in STAR_OF.items():
        if isinstance(st.get(sk), dict) and st[sk].get("passed"):
            added += _earn_once(w, f"test:{vid}:{sk}", pts)
    if added > 0:
        _world_save(w)
    return added


def _award_stage_stars(vid: str, day: str, st: dict) -> int:
    w = _world_load()
    added = 0
    if st.get("time_ok"):
        added += _earn_once(w, f"ring:{day}:time", 1)
    if st.get("listen_ok"):
        added += _earn_once(w, f"ring:{day}:listen", 1)
    if st.get("shadow_ok"):
        added += _earn_once(w, f"ring:{day}:shadow", 1)
    if st.get("stage1"):
        added += _earn_once(w, f"ring:{day}:all", 2)
    if added > 0:
        _world_save(w)
    return added


def award_review_daily() -> dict:
    """단어장 일일복습 완료 시 하루 1회 별 3개를 지급한다."""
    w = _world_load()
    day = _today().isoformat()
    added = _earn_once(w, f"review:{day}", 3)
    if added > 0:
        _world_save(w)
    return {"stars_earned": added, "balance": _world_balance(w)}


def world_state() -> dict:
    w = _world_load()
    cat = _world_catalog()
    total = len(cat["countries"])
    lit_count = len([cid for cid in (w.get("lit") or {}) if cid in cat["by_id"]])
    return {
        "round": int(w.get("round") or 1),
        "balance": _world_balance(w),
        "earned": _world_earned(w),
        "spent": int(w.get("spent") or 0),
        "lit": dict(w.get("lit") or {}),
        "inv": dict(w.get("inv") or {}),
        "cont": dict(w.get("cont") or {}),
        "badges": list(w.get("badges") or []),
        "total_countries": total,
        "lit_count": lit_count,
        "world_done": total > 0 and lit_count >= total,
    }


def world_light(code: str, amount: int | None = None) -> dict:
    cat = _world_catalog()
    cid = str(code or "").strip().upper()
    c = cat["by_id"].get(cid)
    if not c:
        raise KeyError("존재하지 않는 국가입니다")
    w = _world_load()
    rnd = int(w.get("round") or 1)
    if cid in w["lit"]:
        raise ValueError("이미 빛이 밝혀진 나라입니다")
    cost = int(c["cost"]) * rnd
    cur = min(int(w["inv"].get(cid, 0)), cost)
    rem = max(0, cost - cur)
    bal = _world_balance(w)
    req = rem if amount is None else int(amount)
    take = min(rem, bal, max(0, req))
    if take <= 0:
        raise ValueError("별이 부족합니다")
    new_inv = cur + take
    w["inv"][cid] = new_inv
    w["spent"] = int(w.get("spent") or 0) + take
    now_lit = new_inv >= cost
    cont_done = ""
    cont_bonus = 0
    if now_lit:
        w["lit"][cid] = _today().isoformat()
        cont_id = str(c.get("c") or "")
        cont_list = cat["by_cont"].get(cont_id) or []
        if cont_id and cont_id not in w["cont"] and all(x["id"] in w["lit"] for x in cont_list):
            w["cont"][cont_id] = True
            if len(w["cont"]) < len(CONTINENT_IDS):
                cont_bonus = _earn_once(w, f"cont:{rnd}:{cont_id}", 10)
            cont_done = cont_id
    _world_save(w)
    return {
        "ok": True,
        "code": cid,
        "spent_now": take,
        "now_lit": now_lit,
        "continent_done": cont_done,
        "continent_bonus": cont_bonus,
        "state": world_state(),
    }


def world_next_round(badge_code: str = "") -> dict:
    cat = _world_catalog()
    w = _world_load()
    total = len(cat["countries"])
    lit_count = len([cid for cid in (w.get("lit") or {}) if cid in cat["by_id"]])
    if lit_count < total:
        raise ValueError("세계지도의 모든 나라를 먼저 밝혀주세요")
    cid = str(badge_code or "").strip().upper()
    if cid:
        if cid not in cat["by_id"]:
            raise ValueError("존재하지 않는 국가입니다")
    else:
        cid = "KOR" if "KOR" in cat["by_id"] else str(cat["countries"][0]["id"])
    rnd = int(w.get("round") or 1)
    badge = {"r": rnd, "d": _nowdt().strftime("%Y.%m.%d"), "c": cid}
    w["badges"].append(badge)
    w["round"] = rnd + 1
    w["inv"] = {}
    w["lit"] = {}
    w["cont"] = {}
    _world_save(w)
    return {"ok": True, "badge": badge, "state": world_state()}


def world_dev(action: str, code: str = "") -> dict:
    """관리자(마스터) 테스트 모드: 별/배지 추가, 거의 완성, 초기화."""
    act = str(action or "").strip().lower()
    cat = _world_catalog()
    w = _world_load()
    rnd = int(w.get("round") or 1)
    focus = ""
    if act == "stars10":
        _earn_once(w, f"dev:10:{time.time_ns()}", 10)
    elif act == "stars100":
        _earn_once(w, f"dev:100:{time.time_ns()}", 100)
    elif act == "badge":
        picks = ["KOR", "USA", "ESP", "FRA", "BRA", "JPN", "GBR", "AUS"]
        cid = str(code or "").strip().upper()
        if not cid or cid not in cat["by_id"]:
            cid = picks[len(w["badges"]) % len(picks)]
            if cid not in cat["by_id"]:
                cid = str(cat["countries"][0]["id"])
        w["badges"].append({"r": len(w["badges"]) + 1, "d": _nowdt().strftime("%Y.%m.%d"), "c": cid})
    elif act == "almost":
        target = "KOR" if "KOR" in cat["by_id"] else str(cat["countries"][0]["id"])
        today_s = _today().isoformat()
        w["lit"] = {}
        w["inv"] = {}
        w["cont"] = {}
        for c in cat["countries"]:
            cid = c["id"]
            if cid == target:
                continue
            w["lit"][cid] = today_s
            w["inv"][cid] = int(c["cost"]) * rnd
        for ct in CONTINENT_IDS:
            cl = cat["by_cont"].get(ct) or []
            if cl and all(x["id"] in w["lit"] for x in cl):
                w["cont"][ct] = True
        need = int(cat["by_id"][target]["cost"]) * rnd - _world_balance(w)
        if need > 0:
            _earn_once(w, f"dev:almost:{time.time_ns()}", need)
        focus = target
    elif act == "reset":
        w = {"round": 1, "ledger": [], "spent": 0, "inv": {}, "lit": {},
             "cont": {}, "badges": [], "migrated": True}
    else:
        raise ValueError("지원하지 않는 테스트 작업입니다")
    _world_save(w)
    return {"ok": True, "action": act, "focus": focus, "state": world_state()}

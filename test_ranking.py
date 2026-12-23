"""랭킹 집계 (메달 최대 1개 · 역대 최고 연속 학습 · 테스트 제외 · 섀도잉 3문장) 검증."""
from __future__ import annotations

import os
import sys
import tempfile
from datetime import timedelta
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
os.environ["LANGCLIP_DATA"] = tempfile.mkdtemp(prefix="langclip-rank-test-")

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402
import progress as prog  # noqa: E402


def main_test() -> None:
    print("=== 랭킹 · 일일학습 규칙 검증 ===")
    main.save_db({"videos": {}, "audios": {}})
    today = prog._today()

    c1 = TestClient(main.app)
    r1 = c1.post("/api/auth/login", json={"id": "Grace"})
    assert r1.status_code == 200
    uid1 = r1.json()["account"]["uid"]

    c2 = TestClient(main.app)
    r2 = c2.post("/api/auth/login", json={"id": "민수"})
    assert r2.status_code == 200
    uid2 = r2.json()["account"]["uid"]

    c3 = TestClient(main.app)
    r3 = c3.post("/api/auth/login", json={"id": "Paul"})
    assert r3.status_code == 200
    uid3 = r3.json()["account"]["uid"]

    # Grace: 테스트 통과로 메달 2개 획득했지만 일일학습(Stage 1)은 안 함 -> 연속학습 0일 유지!
    tok = prog._UID.set(uid1)
    try:
        prog.record_verify("v_en1", {
            "passed": True,
            "score": 92,
            "stages": {
                "beginner": {"passed": True, "score": 90},
                "intermediate": {"passed": True, "score": 88},
                "advanced": {"passed": True, "score": 92},
            },
        })
        prog.record_verify("v_es1", {
            "passed": False,
            "score": 85,
            "stages": {"beginner": {"passed": True, "score": 85}},
        })
        assert prog.streak()["days"] == 0 and prog.streak()["best"] == 0, prog.streak()

        # 통합 일일학습 조건 확인 (시간 180초 + 10문장 청취 + 섀도잉 3문장)
        prog.stage_event("v_en1", "time", 100, 4)
        prog.stage_event("v_es1", "time", 80, 4)
        for i in range(6):
            st = prog.stage_event("v_en1", "listen", i, 4)
        for i in range(4):
            st = prog.stage_event("v_es1", "listen", i, 4)
        assert st["listen_ok"] and st["listen"] == 10, st
        st1 = prog.stage_event("v_en1", "shadow", 0, 4)
        assert not st1["stage1"] and st1["shadow_goal"] == 3, st1
        st2 = prog.stage_event("v_es1", "shadow", 0, 4)
        assert not st2["stage1"], st2
        st3 = prog.stage_event("v_en1", "shadow", 1, 4)
        assert st3["stage1"] and prog.streak()["days"] == 1 and prog.streak()["best"] == 1, st3
    finally:
        prog._UID.reset(tok)

    # 민수: 메달 1개, 현재 연속 0일(오늘·어제 공백)이지만 과거 4일 연속 학습 기록 보유 -> best=4일
    tok = prog._UID.set(uid2)
    try:
        prog.record_verify("v_en1", {
            "passed": True,
            "score": 84,
            "stages": {"beginner": {"passed": True, "score": 84}},
        })
        st_path = prog._p(prog.STAGE)
        prog._save(st_path, {
            (today - timedelta(days=5)).isoformat(): {"v_en1": {"ok": True}},
            (today - timedelta(days=6)).isoformat(): {"v_en1": {"ok": True}},
            (today - timedelta(days=7)).isoformat(): {"v_en1": {"ok": True}},
            (today - timedelta(days=8)).isoformat(): {"v_en1": {"ok": True}},
        })
        st_m = prog.streak()
        assert st_m["days"] == 0 and st_m["best"] == 4, st_m
    finally:
        prog._UID.reset(tok)

    # Paul: 메달 0개, 연속 0일
    res = c1.get("/api/ranking")
    assert res.status_code == 200, res.text
    j = res.json()
    assert j["total"] == 3 and j["ok"] is True, j

    # Grace: v_en1 초중고(1+3+5=9) + v_es1 초급(1) + v_en1 일일학습 링 3개+완료(5) = 누적 15★
    # 민수: v_en1 초급(1) = 누적 1★
    # Paul: 0★
    assert [(x["rank"], x["id"], x["value"], x["me"]) for x in j["stars"]] == [
        (1, "Grace", 15, True),
        (2, "민수", 1, False),
        (3, "Paul", 0, False),
    ], j["stars"]
    assert j["medals"] == j["stars"], j["medals"]

    # 연속 학습 순위는 역대 최고(best) 기준: 민수(4일) > Grace(1일) > Paul(0일)
    assert [(x["rank"], x["id"], x["value"], x["me"]) for x in j["streak"]] == [
        (1, "민수", 4, False),
        (2, "Grace", 1, True),
        (3, "Paul", 0, False),
    ], j["streak"]

    assert j["me"] == {
        "id": "Grace",
        "stars": {"rank": 1, "value": 15},
        "medals": {"rank": 1, "value": 15},
        "streak": {"rank": 2, "value": 1},
    }, j["me"]
    assert j["updated_at"].endswith(" 00:00"), j["updated_at"]

    # 같은 날 랭킹은 자정 스냅샷 캐시를 유지해야 한다 (Paul이 별을 얻어도 당일 재조회 시 반영 안 됨)
    tok = prog._UID.set(uid3)
    try:
        prog.record_verify("v_en1", {"passed": True, "score": 95, "stages": {"beginner": {"passed": True, "score": 95}}})
    finally:
        prog._UID.reset(tok)
    j_cached = c1.get("/api/ranking").json()
    paul_cached = next(x for x in j_cached["stars"] if x["id"] == "Paul")
    assert paul_cached["value"] == 0, paul_cached

    # 일일 자동 오늘의 영상 순환: 같은 날 동일 추천, 메달 획득 영상은 건너뜀, 관리자 pick 우선
    vids_en = {
        "va": {"id": "va", "yt": "y1", "title": "A", "title_ko": "가", "lang": "en", "segs": [{"i": 0, "en": "Hi", "ko": "안녕"}]},
        "vb": {"id": "vb", "yt": "y2", "title": "B", "title_ko": "나", "lang": "en", "segs": [{"i": 0, "en": "Go", "ko": "가자"}]},
    }
    tok = prog._UID.set(uid3)  # Paul: 메달 없음
    try:
        f_paul_1 = prog.today_focus(vids_en, lang="en")
    finally:
        prog._UID.reset(tok)
    c4 = TestClient(main.app)
    uid4 = c4.post("/api/auth/login", json={"id": "John"}).json()["account"]["uid"]
    tok = prog._UID.set(uid4)  # John: 메달 없음 -> Paul과 같은 영상 추천
    try:
        f_john = prog.today_focus(vids_en, lang="en")
        assert f_john["id"] == f_paul_1["id"] and f_john["title_ko"] == vids_en[f_john["id"]]["title_ko"], (f_john, f_paul_1)
        # John이 오늘 추천된 영상의 동메달을 따면 다른 영상으로 자동 전환
        prog.record_verify(f_john["id"], {"passed": True, "score": 90, "stages": {"beginner": {"passed": True, "score": 90}}})
        f_john_after = prog.today_focus(vids_en, lang="en")
        assert f_john_after["id"] != f_john["id"], (f_john, f_john_after)
        # 관리자 pick 지정 시: 아직 메달 없는 사용자에게는 pick 영상 우선
        other_id = f_john_after["id"]
        vids_en[other_id]["pick"] = True
    finally:
        prog._UID.reset(tok)
    tok = prog._UID.set(uid3)
    try:
        f_paul_pick = prog.today_focus(vids_en, lang="en")
        assert f_paul_pick["id"] == other_id, (f_paul_pick, other_id)
    finally:
        prog._UID.reset(tok)

    print("  ✓ 테스트 통과 시 일일연속 미인정 · 섀도잉 3문장 목표 · 역대 최고 연속학습 랭킹 · 일일 추천 검증 통과")
    print("\n모든 랭킹 검증 통과")


if __name__ == "__main__":
    main_test()

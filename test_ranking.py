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

        # 섀도잉 3문장 이상 조건 확인 (4문장 영상 기준)
        prog.stage_event("v_en1", "time", 100, 4)
        prog.stage_event("v_en1", "time", 80, 4)
        for i in range(4):
            st = prog.stage_event("v_en1", "listen", i, 4)
        st1 = prog.stage_event("v_en1", "shadow", 0, 4)
        assert not st1["stage1"] and st1["shadow_goal"] == 3, st1
        st2 = prog.stage_event("v_en1", "shadow", 1, 4)
        assert not st2["stage1"], st2
        st3 = prog.stage_event("v_en1", "shadow", 2, 4)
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

    assert [(x["rank"], x["id"], x["value"], x["me"]) for x in j["medals"]] == [
        (1, "Grace", 2, True),
        (2, "민수", 1, False),
        (3, "Paul", 0, False),
    ], j["medals"]

    # 연속 학습 순위는 역대 최고(best) 기준: 민수(4일) > Grace(1일) > Paul(0일)
    assert [(x["rank"], x["id"], x["value"], x["me"]) for x in j["streak"]] == [
        (1, "민수", 4, False),
        (2, "Grace", 1, True),
        (3, "Paul", 0, False),
    ], j["streak"]

    assert j["me"] == {
        "id": "Grace",
        "medals": {"rank": 1, "value": 2},
        "streak": {"rank": 2, "value": 1},
    }, j["me"]
    print("  ✓ 테스트 통과 시 일일연속 미인정 · 섀도잉 3문장 목표 · 역대 최고 연속학습 랭킹 검증 통과")
    print("\n모든 랭킹 검증 통과")


if __name__ == "__main__":
    main_test()

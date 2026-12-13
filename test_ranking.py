"""랭킹 집계 (영상당 최대 메달 1개 · 연속 학습 일수 · 내 순위 하이라이트) 검증."""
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
    print("=== 랭킹 API 검증 ===")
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

    # Grace: 영상 2개 (en 1개는 초급+중급+고급 모두 통과해도 메달 1개, es 1개는 초급만 통과 -> 총 2개), 연속 1일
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
    finally:
        prog._UID.reset(tok)

    # 민수: 영상 1개 메달 1개, 연속 3일 (오늘 + 어제 + 그제)
    tok = prog._UID.set(uid2)
    try:
        prog.record_verify("v_en1", {
            "passed": True,
            "score": 84,
            "stages": {"beginner": {"passed": True, "score": 84}},
        })
        st_path = prog._p(prog.STAGE)
        prog._save(st_path, {
            today.isoformat(): {"v_en1": {"ok": True}},
            (today - timedelta(days=1)).isoformat(): {"v_en1": {"ok": True}},
            (today - timedelta(days=2)).isoformat(): {"v_en1": {"ok": True}},
        })
    finally:
        prog._UID.reset(tok)

    # Paul: 메달 0개, 연속 0일
    # Grace 입장에서 /api/ranking 조회
    res = c1.get("/api/ranking")
    assert res.status_code == 200, res.text
    j = res.json()
    assert j["total"] == 3 and j["ok"] is True, j

    # 메달 순위: Grace(2) > 민수(1) > Paul(0)
    assert [(x["rank"], x["id"], x["value"], x["me"]) for x in j["medals"]] == [
        (1, "Grace", 2, True),
        (2, "민수", 1, False),
        (3, "Paul", 0, False),
    ], j["medals"]

    # 연속 학습 순위: 민수(3일) > Grace(1일) > Paul(0일)
    assert [(x["rank"], x["id"], x["value"], x["me"]) for x in j["streak"]] == [
        (1, "민수", 3, False),
        (2, "Grace", 1, True),
        (3, "Paul", 0, False),
    ], j["streak"]

    assert j["me"] == {
        "id": "Grace",
        "medals": {"rank": 1, "value": 2},
        "streak": {"rank": 2, "value": 1},
    }, j["me"]
    print("  ✓ 영상당 최대 메달 1개 집계 · 연속 학습 순위 · 내 순위 강조 검증 통과")
    print("\n모든 랭킹 검증 통과")


if __name__ == "__main__":
    main_test()

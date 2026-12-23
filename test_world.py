"""별 원장 · 세계지도 점등 · 대륙 보너스 · N회차 완성 배지 · 공개 모드 라우트 검증."""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
os.environ["LANGCLIP_DATA"] = tempfile.mkdtemp(prefix="langclip-world-test-")

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402
import progress as prog  # noqa: E402


def main_test() -> None:
    print("=== 별 & 세계지도 시스템 검증 ===")
    main.save_db({
        "videos": {
            "v1": {
                "id": "v1", "yt": "dQw4w9WgXcQ", "title": "Test Video", "lang": "en",
                "segs": [
                    {"i": 0, "start": 0.0, "end": 1.0, "en": "Hello world.", "ko": "안녕"},
                    {"i": 1, "start": 1.0, "end": 2.0, "en": "Praise God.", "ko": "찬양"},
                    {"i": 2, "start": 2.0, "end": 3.0, "en": "Amen.", "ko": "아멘"},
                ],
            }
        },
        "audios": {},
    })

    c = TestClient(main.app)
    r = c.post("/api/auth/login", json={"id": "WorldTester"})
    assert r.status_code == 200
    uid = r.json()["account"]["uid"]

    # 1. 기존 메달 소급 적립 검증 (초급 1 + 중급 3 = 4)
    tok = prog._UID.set(uid)
    try:
        prog._save(prog._p(prog.VERIFY), {
            "legacy_v": {
                "ok": False,
                "stages": {
                    "beginner": {"passed": True, "score": 90},
                    "intermediate": {"passed": True, "score": 85},
                },
            }
        })
        st = prog.world_state()
        assert st["balance"] == 4 and st["earned"] == 4, st
        assert prog.world_state()["earned"] == 4  # 중복 소급 없음

        # 2. 테스트 통과 시 별 중복 지급 방지
        rv1 = prog.record_verify("v1", {"passed": True, "stages": {"beginner": {"passed": True, "score": 90}}})
        assert rv1["stars_earned"] == 1, rv1
        rv2 = prog.record_verify("v1", {"passed": True, "stages": {"beginner": {"passed": True, "score": 95}}})
        assert rv2["stars_earned"] == 0, rv2
        rv3 = prog.record_verify("v1", {"passed": True, "stages": {"advanced": {"passed": True, "score": 90}}})
        assert rv3["stars_earned"] == 5, rv3

        # 3. 일일학습 통합 링 (영상 통합: 시간 180초 + 10문장 청취 + 섀도잉 3문장 = +1x3 + 보너스 +2 = +5)
        prog.stage_event("v1", "time", 100, 3)
        e1 = prog.stage_event("v2", "time", 80, 3)
        assert e1["time_ok"] and e1["stars_earned"] == 1, e1
        for i in range(5):
            e2 = prog.stage_event("v1", "listen", i, 3)
            assert e2["stars_earned"] == 0, e2
        for i in range(4):
            e2 = prog.stage_event("v2", "listen", i, 3)
            assert e2["stars_earned"] == 0, e2
        e2b = prog.stage_event("v2", "listen", 4, 3)
        assert e2b["listen_ok"] and e2b["listen"] == 10 and e2b["stars_earned"] == 1, e2b
        prog.stage_event("v1", "shadow", 0, 3)
        prog.stage_event("v2", "shadow", 0, 3)
        e_fin = prog.stage_event("v1", "shadow", 1, 3)
        assert e_fin["stage1"] and e_fin["stars_earned"] == 3, e_fin  # shadow(+1) + all(+2)
        e_dup = prog.stage_event("v2", "shadow", 1, 3)
        assert e_dup["stars_earned"] == 0, e_dup

        # 4. 단어장 일일복습 하루 1회 +3
        rev1 = prog.award_review_daily()
        rev2 = prog.award_review_daily()
        assert rev1["stars_earned"] == 3 and rev2["stars_earned"] == 0, (rev1, rev2)

        # 누적 총 별 = 소급 4 + 테스트(1+5=6) + 일일학습 5 + 복습 3 = 18
        assert prog.world_state()["balance"] == 18, prog.world_state()

        # 5. 영상 삭제 시 기존 획득 별 유지
        prog.purge_video("v1")
        assert prog.world_state()["earned"] == 18, prog.world_state()
    finally:
        prog._UID.reset(tok)

    # 6. API 부분 충전 · 점등 · 대륙 보너스(1~5대륙 +10, 마지막 6대륙 0) · 다음 회차 배지
    res_p = c.post("/api/world/light", json={"code": "KOR", "amount": 2})  # 한국 1회차 비용 4 -> 2 부분충전
    assert res_p.status_code == 200 and not res_p.json()["now_lit"]
    assert res_p.json()["state"]["balance"] == 16 and res_p.json()["state"]["inv"]["KOR"] == 2

    res_f = c.post("/api/world/light", json={"code": "KOR"})  # 나머지 2 투입 -> 점등
    assert res_f.status_code == 200 and res_f.json()["now_lit"]
    assert "KOR" in res_f.json()["state"]["lit"] and res_f.json()["state"]["balance"] == 14

    # 175개국 미완성 상태에서 next-round 거부
    bad_nr = c.post("/api/world/next-round", json={})
    assert bad_nr.status_code == 400

    # 오세아니아 7개국 완성 보너스 +10, 마지막 6대륙 완성 시 보너스 0 검증
    tok = prog._UID.set(uid)
    try:
        cat = prog._world_catalog()
        w = prog._world_load()
        prog._earn_once(w, "test:big_seed", 600)
        prog._world_save(w)
        # 오세아니아 6개국 먼저 점등, 마지막 1개국 API로 점등 -> +10 보너스
        oc = cat["by_cont"]["oceania"]
        for x in oc[:-1]:
            prog.world_light(x["id"])
        oc_last = prog.world_light(oc[-1]["id"])
        assert oc_last["continent_done"] == "oceania" and oc_last["continent_bonus"] == 10, oc_last

        # 나머지 4개 대륙 완성(각 +10) 후 마지막 6번째 대륙의 마지막 나라는 보너스 0이어야 함
        other_conts = [ct for ct in prog.CONTINENT_IDS if ct != "oceania"]
        for ct in other_conts[:-1]:
            for x in cat["by_cont"][ct]:
                if x["id"] not in prog.world_state()["lit"]:
                    prog.world_light(x["id"])
        last_ct = other_conts[-1]
        last_list = cat["by_cont"][last_ct]
        for x in last_list[:-1]:
            if x["id"] not in prog.world_state()["lit"]:
                prog.world_light(x["id"])
        r_final_cont = prog.world_light(last_list[-1]["id"])
        assert r_final_cont["continent_done"] == last_ct
        assert r_final_cont["continent_bonus"] == 0, r_final_cont
        assert r_final_cont["state"]["world_done"] is True
    finally:
        prog._UID.reset(tok)

    # 7. next-round 호출 -> 잘못된 국가 코드 400, 유효 국가 코드 배지 추가, 2회차(한국 비용 8로 증가)
    bad_code = c.post("/api/world/next-round", json={"code": "ZZZ"})
    assert bad_code.status_code == 400
    nr = c.post("/api/world/next-round", json={"code": "JPN"})
    assert nr.status_code == 200, nr.text
    nj = nr.json()
    assert nj["badge"]["r"] == 1 and nj["badge"]["c"] == "JPN" and len(nj["state"]["badges"]) == 1
    assert nj["state"]["round"] == 2 and nj["state"]["lit_count"] == 0
    r2_kor = c.post("/api/world/light", json={"code": "KOR"})
    assert r2_kor.status_code == 200 and r2_kor.json()["spent_now"] == 8

    # 8. 관리자 마스터 테스트 모드 검증
    dv1 = c.post("/api/world/dev", json={"action": "stars10"})
    assert dv1.status_code == 200 and dv1.json()["state"]["balance"] >= 10
    dv2 = c.post("/api/world/dev", json={"action": "badge"})
    assert dv2.status_code == 200 and len(dv2.json()["state"]["badges"]) == 2
    dv3 = c.post("/api/world/dev", json={"action": "almost"})
    assert dv3.status_code == 200 and dv3.json()["focus"] == "KOR" and dv3.json()["state"]["lit_count"] == 174
    dv4 = c.post("/api/world/dev", json={"action": "reset"})
    assert dv4.status_code == 200 and dv4.json()["state"]["round"] == 1 and dv4.json()["state"]["earned"] == 0

    # 9. PUBLIC_ALLOW 확인
    for route in (("GET", "/api/world"), ("POST", "/api/world/light"),
                  ("POST", "/api/world/next-round"), ("POST", "/api/world/dev"),
                  ("POST", "/api/review/complete")):
        assert route in main.PUBLIC_ALLOW, route

    print("ALL WORLD TESTS PASSED")


if __name__ == "__main__":
    main_test()

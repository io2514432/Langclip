"""구문 일괄 파싱 · 자동 매칭 · 영상 등록/수정/삭제 검증."""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
os.environ["LANGCLIP_DATA"] = tempfile.mkdtemp(prefix="langclip-phr-test-")

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402


def main_test() -> None:
    print("=== 구문 자동 매칭 검증 ===")

    # 1) 파서 · 대소문자/문장부호 무시 · 최장일치 · 불연속(...) · 미일치 검증
    raw = """```
1. in the midst of | 한가운데에서
- midst of | 가운데
* walk by faith | 믿음으로 행하다
take ... for granted | 당연하게 여기다
missing phrase | 없는 표현
```"""
    parsed = main.parse_phrases_text(raw)
    assert len(parsed) == 5, parsed

    segs = [
        {"i": 0, "start": 0.0, "end": 3.0, "en": "We walk by faith, not by sight.", "ko": "믿음으로 행하고"},
        {"i": 1, "start": 3.0, "end": 6.0, "en": "Even in the midst of trouble, walk by faith!", "ko": "어려움 한가운데에서도"},
        {"i": 2, "start": 6.0, "end": 9.0, "en": "Never take His grace for granted.", "ko": "은혜를 당연시하지 마라"},
    ]
    st = main.apply_phrases_to_segs(segs, raw, "en")
    assert st["unmatched"] == ["midst of", "missing phrase"], st
    assert st["matched_total"] == 4, st
    assert segs[0]["phr"][0]["toks"] == [1, 2, 3] and segs[0]["phr"][0]["meaning"] == "믿음으로 행하다"
    # 최장일치: "in the midst of"가 먼저 매칭되어 "midst of"와 중복되지 않음
    assert [p["text"].lower() for p in segs[1]["phr"]] == ["in the midst of", "walk by faith"], segs[1]["phr"]
    # 불연속 구문: take(1) ... for granted(4, 5)
    assert segs[2]["phr"][0]["toks"] == [1, 4, 5] and segs[2]["phr"][0]["text"] == "take ... for granted", segs[2]["phr"]
    print("  ✓ 영어 대소문자·문장부호·최장일치·불연속·미일치 매칭 통과")

    # 2) 스페인어 악센트·역문장부호 매칭
    es_segs = [{"i": 0, "start": 0.0, "end": 3.0, "en": "¡Camina por fe, todo el tiempo con corazón!", "ko": "믿음으로 걸어라"}]
    es_st = main.apply_phrases_to_segs(es_segs, "camina por fe | 믿음으로 걷다\ntodo el tiempo | 항상", "es")
    assert es_st["matched_total"] == 2 and not es_st["unmatched"], es_st
    print("  ✓ 스페인어 구문 매칭 통과")

    # 3) API 통합: POST /api/videos (script + blocks), PUT /phrases, PATCH /segs, POST /sync/apply
    main.save_db({"videos": {}, "audios": {}})
    c = TestClient(main.app)

    r1 = c.post("/api/videos", json={
        "url": "https://www.youtube.com/shorts/aqz-KE-bpKQ",
        "title": "Walk by Faith",
        "lang": "en",
        "script": "0:00-0:03 | We walk by faith every day. | 우리는 매일 믿음으로 행합니다.\n0:03-0:06 | Do not turn away from truth. | 진리에서 돌아서지 마세요.",
        "phrases_text": "walk by faith | 믿음으로 행하다\nturn away from | ~에서 돌아서다",
    })
    assert r1.status_code == 200, r1.text
    j1 = r1.json()
    vid = j1["video"]["id"]
    assert j1["phrases_matched"] == 2 and j1["phrases_unmatched"] == [], j1
    assert j1["segs"][0]["phr"][0]["meaning"] == "믿음으로 행하다"

    g1 = c.get(f"/api/videos/{vid}").json()
    assert g1["phrases_text"] == "walk by faith | 믿음으로 행하다\nturn away from | ~에서 돌아서다", g1

    # blocks 방식 등록
    r2 = c.post("/api/videos", json={
        "url": "https://www.youtube.com/shorts/aqz-KE-bpKQ",
        "title": "Blocks Test",
        "lang": "en",
        "native": "하나님을 신뢰하라",
        "blocks": [{"lang": "en", "text": "Trust in the Lord always."}],
        "phrases_text": "trust in | ~을 신뢰하다",
    })
    assert r2.status_code == 200 and r2.json()["phrases_matched"] == 1, r2.text

    # 플레이어 구문 버튼으로 일괄 수정 & 삭제
    u1 = c.put(f"/api/videos/{vid}/phrases", json={"text": "every day | 매일\nnot found | 없음"})
    assert u1.status_code == 200, u1.text
    uj = u1.json()
    assert uj["matched"] == 1 and uj["unmatched"] == ["not found"], uj
    assert uj["segs"][0]["phr"][0]["text"] == "every day"
    assert "phr" not in uj["segs"][1]

    # 대본 편집(PATCH /segs) 시 기존 phrases_text 자동 재적용
    pr = c.patch(f"/api/videos/{vid}/segs", json={"segs": [
        {"orig_i": 0, "en": "We walk every day.", "ko": "매일 걷는다", "start": 0.0, "end": 3.0},
        {"orig_i": 1, "en": "Every day we pray.", "ko": "매일 기도한다", "start": 3.0, "end": 6.0},
    ]})
    assert pr.status_code == 200, pr.text
    pj = pr.json()
    assert len(pj["segs"][0].get("phr") or []) == 1 and len(pj["segs"][1].get("phr") or []) == 1, pj

    # 빈 문자열 저장 시 전체 구문 해제
    u2 = c.put(f"/api/videos/{vid}/phrases", json={"text": ""})
    assert u2.status_code == 200 and "phr" not in u2.json()["segs"][0], u2.text

    # 싱크 저장(POST /api/sync/apply) 시 구문 적용
    sr = c.post("/api/sync/apply", json={
        "url": "https://www.youtube.com/shorts/aqz-KE-bpKQ",
        "title": "Sync Phrase",
        "lang": "en",
        "sentences": [{"start": 0.0, "end": 3.0, "en": "Stand firm in grace.", "ko": "은혜 안에 굳게 서라"}],
        "duration": 3.0,
        "phrases_text": "stand firm | 굳게 서다",
    })
    assert sr.status_code == 200 and sr.json()["phrases_matched"] == 1, sr.text
    assert sr.json()["segs"][0]["phr"][0]["meaning"] == "굳게 서다"
    print("  ✓ POST /videos · PUT /phrases · PATCH /segs · POST /sync/apply API 검증 통과")
    print("\n모든 구문 기능 검증 통과")


if __name__ == "__main__":
    main_test()

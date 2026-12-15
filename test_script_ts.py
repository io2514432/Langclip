"""타임스탬프 일괄 입력 파서 · POST /api/videos(script) · 대본 문장 추가/삭제 검증."""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
os.environ["LANGCLIP_DATA"] = tempfile.mkdtemp(prefix="langclip-ts-test-")

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402
import script_md  # noqa: E402


def main_test() -> None:
    # 1) Gemini 한 줄 형식 파싱 (코드블록/번호/대괄호/0.1초 소수점/스페인어)
    sample = """```text
1. 0:01.2-0:04.5 | Dios es bueno todo el tiempo. | 하나님은 언제나 선하십니다.
[0:04.8-0:08.1] | Camina por fe, no por vista. | 보는 것이 아니라 믿음으로 걸으세요.
- 8.3-11.9 | Su gracia te basta hoy. | 그분의 은혜가 오늘 네게 족하다.
```"""
    sc = script_md.parse(sample)
    assert len(sc.segs) == 3, sc.segs
    assert abs(sc.segs[0].start - 1.2) < 1e-6 and abs(sc.segs[0].end - 4.5) < 1e-6, sc.segs[0]
    assert sc.segs[1].en == "Camina por fe, no por vista." and "믿음으로" in sc.segs[1].ko, sc.segs[1]
    assert abs(sc.segs[2].start - 8.3) < 1e-6 and abs(sc.segs[2].end - 11.9) < 1e-6, sc.segs[2]
    print("  ✓ Gemini 타임스탬프 한 줄 파싱 (코드블록/번호/대괄호/0.1초) 통과")

    main.save_db({"videos": {}, "audios": {}})
    c = TestClient(main.app)

    # 2) POST /api/videos { url, title, lang: "es", script } 로 바로 등록
    r = c.post("/api/videos", json={
        "url": "https://www.youtube.com/shorts/aqz-KE-bpKQ",
        "title": "Fe y Gracia",
        "title_ko": "믿음과 은혜",
        "published": "2025-11-20",
        "lang": "es",
        "script": sample,
    })
    assert r.status_code == 200, r.text
    j = r.json()
    vid = j["video"]["id"]
    assert j["video"]["lang"] == "es" and len(j["segs"]) == 3, j
    assert j["video"]["title_ko"] == "믿음과 은혜" and j["video"]["published"] == "2025-11-20", j["video"]
    assert abs(j["segs"][0]["start"] - 1.2) < 1e-6 and abs(j["segs"][0]["end"] - 4.5) < 1e-6
    gv = c.get(f"/api/videos/{vid}").json()
    assert gv["title_ko"] == "믿음과 은혜" and gv["published"] == "2025-11-20", gv
    print("  ✓ POST /api/videos 타임스탬프+언어+한글제목+등록일 일괄 저장 통과")

    # 3) 대본 편집: 중간 문장(1번 인덱스) 삭제 + 새 문장(orig_i: None) 추가
    #    기존 0번 문장에 phrases 메타데이터를 넣어 보존 여부도 함께 검증
    db = main.db()
    db["videos"][vid]["segs"][0]["phrases"] = [{"start": 0, "end": 1, "meaning": "테스트"}]
    main.save_db(db)

    patched = [
        {"orig_i": 0, "en": "Dios es bueno todo el tiempo.", "ko": "하나님은 언제나 선하십니다.", "start": 1.2, "end": 4.5},
        {"orig_i": 2, "en": "Su gracia te basta hoy.", "ko": "그분의 은혜가 오늘 네게 족하다.", "start": 8.3, "end": 11.9},
        {"orig_i": None, "en": "Amen.", "ko": "아멘.", "start": 12.1, "end": 13.4},
    ]
    pr = c.patch(f"/api/videos/{vid}/segs", json={
        "title": "제목 수정 테스트",
        "title_ko": "한국어 제목 수정",
        "published": "2026-01-05",
        "lang": "en",
        "segs": patched,
    })
    assert pr.status_code == 200, pr.text
    pj = pr.json()
    assert pj["n"] == 3 and len(pj["segs"]) == 3, pj
    assert pj["title"] == "제목 수정 테스트" and pj["title_ko"] == "한국어 제목 수정" and pj["published"] == "2026-01-05" and pj["lang"] == "en", pj
    assert [s["i"] for s in pj["segs"]] == [0, 1, 2], pj["segs"]
    assert pj["segs"][0].get("phrases") == [{"start": 0, "end": 1, "meaning": "테스트"}]
    assert pj["segs"][2]["en"] == "Amen." and pj["segs"][2]["text"] == "Amen."
    assert pj["segs"][2]["start"] == 12.1 and pj["segs"][2]["end"] == 13.4
    print("  ✓ 대본 문장 삭제·추가·제목·언어 수정 및 메타데이터 보존 통과")


if __name__ == "__main__":
    print("=== 타임스탬프 일괄 입력 · 대본 편집 검증 ===")
    main_test()
    print("\n모든 타임스탬프/편집 검증 통과")

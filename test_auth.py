"""아이디 기반 계정 분리 · 북마크/학습기록 격리 검증."""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
os.environ["LANGCLIP_DATA"] = tempfile.mkdtemp(prefix="langclip-auth-test-")

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402


def main_test() -> None:
    db = {
        "videos": {
            "v1": {
                "id": "v1",
                "yt": "aqz-KE-bpKQ",
                "title": "Grace Sermon",
                "lang": "en",
                "segs": [
                    {"start": 1.0, "end": 4.0, "en": "Walk by faith, not by sight.", "ko": "믿음으로 걸어요."},
                    {"start": 5.0, "end": 8.0, "en": "Grace is enough for today.", "ko": "오늘 은혜가 충분합니다."},
                ],
            },
            "v2": {
                "id": "v2",
                "yt": "M7lc1UVf-VE",
                "title": "Sermón de Fe",
                "lang": "es",
                "segs": [
                    {"start": 1.0, "end": 4.0, "en": "Dios es bueno todo el tiempo.", "ko": "하나님은 언제나 선하십니다."},
                ],
            },
        },
        "audios": {},
    }
    main.save_db(db)

    # 1) PUBLIC_ALLOW 에 인증 라우트가 포함돼야 공개 서버에서도 제거되지 않는다
    for route in [
        ("POST", "/api/auth/passcode"),
        ("GET", "/api/auth/me"),
        ("POST", "/api/auth/login"),
        ("POST", "/api/auth/lang"),
        ("POST", "/api/auth/logout"),
    ]:
        assert route in main.PUBLIC_ALLOW, f"Missing from PUBLIC_ALLOW: {route}"
    print("  ✓ PUBLIC_ALLOW 에 /api/auth/* 포함 확인")

    c1 = TestClient(main.app)
    c2 = TestClient(main.app)

    # 2) 잘못된 아이디 거부 (1글자, 공백/특수문자)
    assert c1.post("/api/auth/login", json={"id": "a"}).status_code == 422
    assert c1.post("/api/auth/login", json={"id": "bad user!"}).status_code == 422
    print("  ✓ 잘못된 아이디 422 검증")

    # 3) 계정 A 로그인 (대소문자 무관 동일 계정 매칭) + 한글 아이디 B 로그인
    r1 = c1.post("/api/auth/login", json={"id": "Grace"}).json()
    assert r1["ok"] and r1["is_new"] and r1["account"]["id"] == "Grace", r1
    uid_grace = r1["account"]["uid"]

    r2 = c2.post("/api/auth/login", json={"id": "민수"}).json()
    assert r2["ok"] and r2["is_new"] and r2["account"]["id"] == "민수", r2
    assert r2["account"]["uid"] != uid_grace
    print(f"  ✓ 계정 로그인 성공 (Grace={uid_grace[:8]}..., 민수={r2['account']['uid'][:8]}...)")

    # 4) 각자 단어 북마크 + 학습 이벤트 저장 -> 서로 완전히 분리
    c1.post("/api/notes/word", json={"word": "faith", "meaning": "믿음", "ctx": "Walk by faith", "vid": "v1", "idx": 0}).raise_for_status()
    c1.post("/api/progress/event", json={"vid": "v1", "kind": "listen", "idx": 0}).raise_for_status()
    c1.post("/api/videos/v1/segments/0/score", data={"local_total": "85"}).raise_for_status()

    c2.post("/api/notes/word", json={"word": "grace", "meaning": "은혜", "ctx": "Amazing grace", "vid": "v1", "idx": 0}).raise_for_status()

    n1 = c1.get("/api/notes").json()
    n2 = c2.get("/api/notes").json()
    assert n1["sentences"] == [] and n2["sentences"] == [], (n1, n2)
    assert len(n1["words"]) == 1 and n1["words"][0]["word"] == "faith", n1
    assert len(n2["words"]) == 1 and n2["words"][0]["word"] == "grace", n2

    p1 = c1.get("/api/progress?lang=en").json()
    p2 = c2.get("/api/progress?lang=en").json()
    assert p1["focus"]["stage"]["listen"] == 1 and p1["total_attempts"] == 1, p1
    assert p2["focus"]["stage"]["listen"] == 0 and p2["total_attempts"] == 0, p2
    print("  ✓ 단어 북마크·학습진도 계정별 완전 분리 확인")

    # 5) 로그아웃 후 소문자("grace")로 다시 로그인해도 기존 기록 유지 (레거시 문장 북마크 미노출)
    c1.post("/api/auth/logout").raise_for_status()
    me_out = c1.get("/api/auth/me").json()
    assert me_out["logged_in"] is False and me_out["account"] is None, me_out

    r_re = c1.post("/api/auth/login", json={"id": "grace"}).json()
    assert r_re["ok"] and r_re["is_new"] is False and r_re["account"]["uid"] == uid_grace, r_re
    n_re = c1.get("/api/notes").json()
    assert len(n_re["words"]) == 1 and n_re["words"][0]["word"] == "faith", n_re
    rev_all = c1.get("/api/review").json()
    assert rev_all["n_sent"] == 0 and all(c["kind"] == "word" for c in rev_all["cards"]), rev_all
    print("  ✓ 로그아웃 및 대소문자 무시 재로그인 후 단어 기록 복원 확인")

    # 6) 계정별 학습 언어 저장 및 언어별 홈/복습 필터링 확인
    c1.post("/api/auth/lang", json={"lang": "es"}).raise_for_status()
    me_es = c1.get("/api/auth/me").json()
    assert me_es["account"]["lang"] == "es", me_es

    p_es = c1.get("/api/progress?lang=es").json()
    assert p_es["focus"] and p_es["focus"]["id"] == "v2", p_es
    p_en = c1.get("/api/progress?lang=en").json()
    assert p_en["focus"] and p_en["focus"]["id"] == "v1", p_en

    # 7) 스페인어 악센트 단어 북마크 보존 + 언어별 북마크 덱/노트 완전 분리 확인
    c1.post("/api/notes/word", json={
        "word": "corazón", "meaning": "마음", "ctx": "Dios mira tu corazón",
        "vid": "v2", "idx": 0, "lang": "es",
    }).raise_for_status()
    n_es = c1.get("/api/notes?lang=es").json()
    n_en = c1.get("/api/notes?lang=en").json()
    assert len(n_es["words"]) == 1 and n_es["words"][0]["word"] == "corazón", n_es
    assert len(n_en["words"]) == 1 and n_en["words"][0]["word"] == "faith", n_en

    rev_es = c1.get("/api/review?lang=es").json()
    rev_en = c1.get("/api/review?lang=en").json()
    es_answers = [c["answer"] for c in rev_es["cards"]]
    en_answers = [c["answer"] for c in rev_en["cards"]]
    assert "corazón" in es_answers and "faith" not in es_answers, rev_es
    assert "faith" in en_answers and "corazón" not in en_answers, rev_en
    assert rev_es["cards"][0]["cloze"] == "Dios mira tu ____", rev_es["cards"][0]
    print("  ✓ 계정별 학습 언어 저장 · 악센트 단어 북마크 · 언어별 필터링 확인")

    # 8) 공개 모드 전체 비밀번호(mt2819) 게이트 · 재접속 초기화 · 기존 아이디 유지 검증
    prev_pub = main.PUBLIC
    main.PUBLIC = True
    try:
        cp = TestClient(main.app)
        h0 = cp.get("/api/health?boot=1")
        assert h0.status_code == 200 and h0.json()["passcode_required"] is True, h0.json()
        assert cp.get("/api/videos").status_code == 401
        assert cp.get("/api/auth/me").status_code == 401

        bad = cp.post("/api/auth/passcode", json={"passcode": "wrong"})
        assert bad.status_code == 401

        ok = cp.post("/api/auth/passcode", json={"passcode": main.SITE_PASSCODE})
        assert ok.status_code == 200 and ok.json()["ok"] is True
        assert cp.get("/api/videos").status_code == 200
        me_new = cp.get("/api/auth/me").json()
        assert me_new["logged_in"] is False and me_new["required"] is True

        # 신규 아이디 로그인 후 재접속(/api/health?boot=1) 시 비밀번호는 다시 요구하되 아이디는 유지
        cp.post("/api/auth/login", json={"id": "Grace"}).raise_for_status()
        h1 = cp.get("/api/health?boot=1")
        assert h1.status_code == 200 and h1.json()["passcode_required"] is True
        assert cp.get("/api/auth/me").status_code == 401

        ok2 = cp.post("/api/auth/passcode", json={"passcode": main.SITE_PASSCODE})
        assert ok2.status_code == 200
        me_back = cp.get("/api/auth/me").json()
        assert me_back["logged_in"] is True and me_back["account"]["id"] == "Grace", me_back
        print("  ✓ 전체 비밀번호(mt2819) 게이트 · 재실행 재인증 · 기존 아이디 유지 확인")
    finally:
        main.PUBLIC = prev_pub


if __name__ == "__main__":
    print("=== 계정 분리 검증 ===")
    main_test()
    print("\n모든 계정 검증 통과")

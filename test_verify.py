"""백지 테스트(영어 & 스페인어 악센트/부호 무시) 검증."""
from __future__ import annotations

import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))

import verify  # noqa: E402


def main_test() -> None:
    # 1) 영어 기본 채점: 정답(100), 단어 오답(-5), 문장부호/대소문자(-2)
    en_segs = [{"en": "Walk by faith, not by sight."}]
    assert verify.check_recall(en_segs, {0: "Walk by faith, not by sight."}, "en")["score"] == 100
    assert verify.check_recall(en_segs, {0: "Walk by hope, not by sight."}, "en")["score"] == 95
    assert verify.check_recall(en_segs, {0: "walk by faith not by sight"}, "en")["score"] == 94
    print("  ✓ 영어 채점 (정답/오답/문장부호) 통과")

    # 2) 스페인어 악센트 + 역물음표(¿) 생략해도 100점 + 원문 정답엔 악센트 유지
    es_segs = [{"en": "¿Cómo estás? Jesús sana tu corazón."}]
    r1 = verify.check_recall(es_segs, {0: "Como estas? Jesus sana tu corazon."}, "es")
    assert r1["score"] == 100 and r1["passed"] is True and r1["lost"] == 0, r1
    ans_tokens = [tok for _, tok in r1["rows"][0]["ans"]]
    assert ans_tokens == ["Cómo", "estás?", "Jesús", "sana", "tu", "corazón."], ans_tokens
    print("  ✓ 스페인어 악센트·¿ 생략 시 100점 및 원문 표기 유지 통과")

    # 3) 스페인어 문장에 다른 단어가 1개 틀려도 악센트 단어들은 감점되지 않는다
    es_segs2 = [{"en": "Jesús sana tu corazón."}]
    r2 = verify.check_recall(es_segs2, {0: "Jesus cuida tu corazon."}, "es")
    assert r2["score"] == 95 and r2["lost"] == 5, r2
    assert r2["detail"]["wrong"] == 1 and r2["detail"]["punct"] == 0, r2
    print("  ✓ 오답이 섞여도 악센트 단어(Jesús, corazón) 추가 감점 없음 통과")

    # 4) 스페인어 ñ -> n 인정
    es_segs3 = [{"en": "Dios te bendiga, señor."}]
    r3 = verify.check_recall(es_segs3, {0: "Dios te bendiga, senor."}, "es")
    assert r3["score"] == 100 and r3["lost"] == 0, r3
    print("  ✓ 스페인어 ñ -> n 입력 100점 통과")


if __name__ == "__main__":
    print("=== 백지 테스트 검증 ===")
    main_test()
    print("\n모든 백지 테스트 검증 통과")

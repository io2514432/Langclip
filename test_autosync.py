"""autosync 정렬 검증: espeak-ng 합성 오디오에서 문장 경계를 되찾는다.

실행: python test_autosync.py   (espeak-ng 필요)
문장 5개를 0.6초 간격으로 이어붙인 오디오를 만들고, 자동 정렬이
각 문장의 시작점을 0.35초 안에 되찾는지 확인한다.
"""
import io

import librosa
import numpy as np

import autosync

SENTS = [
    "The first word that a baby learns is mother.",
    "She holds you close and keeps you warm.",
    "A mother's love never runs out.",
    "Even when you grow tall, she still calls your name.",
    "Thank you, mother, for everything.",
]
GAP = 0.6
TOL = 0.35


def main() -> None:
    assert autosync.espeak_bin(), "espeak-ng 실행 파일이 없습니다"
    y = np.zeros(0, dtype=np.float32)
    truth = []
    for t in SENTS:
        rw, _ = librosa.load(io.BytesIO(autosync.synthesize(t, "en")),
                             sr=autosync.SR, mono=True)
        truth.append(round(len(y) / autosync.SR, 2))
        y = np.concatenate([y, rw, np.zeros(int(GAP * autosync.SR), dtype=np.float32)])

    items = [{"en": t, "ko": ""} for t in SENTS]
    res = autosync.align(items, y, 0.0, "en")
    assert res["ok"], res
    print("warnings:", res["warnings"])
    bad = []
    for k, (s, t0) in enumerate(zip(res["sentences"], truth)):
        err = abs(s["start"] - t0)
        flag = "OK " if err <= TOL else "MISS"
        print(f"{flag} {k + 1}: truth {t0:6.2f}s  found {s['start']:6.2f}s  err {err:.2f}s"
              f"  cost {(res['costs'][k] if k < len(res['costs']) else -1):.3f}")
        if err > TOL:
            bad.append(k + 1)
    assert not bad, f"문장 {bad} 개의 오차가 {TOL}초를 넘었습니다"
    print(f"AUTOSYNC OK - {len(SENTS)}문장 모두 {TOL}초 이내 복원")


if __name__ == "__main__":
    main()
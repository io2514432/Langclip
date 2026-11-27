"""Langclip — 자동 싱크 엔진 (v8.14.35)

제8안: 에너지 기반 VAD 로 발화 구간을 찾아 경계를 실제 발화 시작·끝에 스냅한다.
제5안: espeak-ng 로 문장별 참조 음성을 합성한 뒤 MFCC + DTW 로
       실제 오디오 안에서 각 문장의 시작·끝 위치를 찾는다.

전제: 음원이 대본(문장 목록)과 1:1 로 나란히 진행된다(같은 순서).
필요 것: librosa·numpy(requirements.txt 에 이미 있음)와 시스템의 espeak-ng.
  · Windows: https://github.com/espeak-ng/espeak-ng/releases 의 MSI 설치 후 새 터미널
  · Linux:   sudo apt-get install espeak-ng
espeak-ng 가 없으면 안내와 함께 실패하고, 앱은 기존의 균등 분배를 쓴다.
"""
from __future__ import annotations

import io
import os
import re
import shutil
import subprocess
import tempfile

import librosa
import numpy as np

from store import storage

SR = 16000            # feats.py 와 같은 샘플레이트
HOP = 160             # 10ms 프레임
N_MFCC = 20
SPEED = 150           # espeak-ng 발화 속도(wpm)
EXPAND = 2.2          # 실제 발화가 참조보다 느릴 때의 탐색 배율
MARGIN = 1.2          # 탐색 창 여유(초)
SNAP = 0.30           # VAD 경계 스냅 최대 거리(초)
MIN_SEG = 0.2
COST_WARN = 0.42      # 프레임당 평균 cosine 거리 경고선

VOICE = {"en": "en-us", "es": "es-es"}


def espeak_bin() -> str:
    p = shutil.which("espeak-ng") or shutil.which("espeak")
    if not p:
        # Windows MSI 설치 후 PATH에 못 넣은 경우를 위한 표준 설치 경로 폴백
        for cand in (r"C:\Program Files\eSpeak NG\espeak-ng.exe",
                     r"C:\Program Files (x86)\eSpeak NG\espeak-ng.exe"):
            if os.path.exists(cand):
                return cand
    return p or ""


def _voice(lang: str) -> str:
    code = (lang or "en").strip().lower() or "en"
    return VOICE.get(code, code)


def synthesize(text: str, lang: str = "en") -> bytes:
    """espeak-ng 로 문장 하나를 wav 바이트로 합성한다."""
    bin_ = espeak_bin()
    if not bin_:
        raise RuntimeError("espeak-ng 실행 파일이 없습니다")
    with tempfile.TemporaryDirectory() as t:
        out = os.path.join(t, "ref.wav")
        p = subprocess.run(
            [bin_, "-v", _voice(lang), "-s", str(SPEED), "-w", out, text],
            capture_output=True, timeout=30,
        )
        if p.returncode != 0 or not os.path.exists(out):
            raise RuntimeError("espeak-ng 합성 실패")
        with open(out, "rb") as f:
            return f.read()


def _mfcc(y: np.ndarray) -> np.ndarray:
    m = librosa.feature.mfcc(y=y, sr=SR, n_mfcc=N_MFCC, hop_length=HOP, n_fft=512)
    return m.T.astype(np.float32)          # (frames, N_MFCC)


def _rownorm(m: np.ndarray) -> np.ndarray:
    n = np.linalg.norm(m, axis=1, keepdims=True)
    return (m / np.maximum(n, 1e-6)).astype(np.float32)


# ---------------------------------------------------------------- VAD (제8안)
def _runs(on: np.ndarray):
    idx = np.flatnonzero(on)
    if not len(idx):
        return []
    cuts = np.flatnonzero(np.diff(idx) > 1)
    starts = np.r_[idx[0], idx[cuts + 1]]
    ends = np.r_[idx[cuts], idx[-1]]
    return list(zip(starts, ends))


def _vad_on(y: np.ndarray) -> np.ndarray:
    """프레임 에너지로 말하는/안 하는 구간을 가린다(10ms 프레임 bool)."""
    rms = librosa.feature.rms(y=y, frame_length=320, hop_length=HOP)[0]
    if not len(rms):
        return np.zeros(0, dtype=bool)
    peak = float(rms.max())
    if peak < 1e-4:
        return np.zeros(len(rms), dtype=bool)
    noise = float(np.percentile(rms, 20))
    on = rms > max(noise * 3.0, peak * 0.08, 1e-4)
    for a, b in _runs(~on):        # 80ms 미만 무음은 메운다
        if a > 0 and b < len(on) - 1 and (b - a + 1) <= 8:
            on[a:b + 1] = True
    for a, b in _runs(on):         # 50ms 미만 발화는 지운다
        if (b - a + 1) < 5:
            on[a:b + 1] = False
    return on


def _bounds(on: np.ndarray):
    if not len(on):
        return np.array([], dtype=np.int64), np.array([], dtype=np.int64)
    d = np.diff(on.astype(np.int8))
    starts = np.flatnonzero(d == 1) + 1
    ends = np.flatnonzero(d == -1) + 1
    if on[0]:
        starts = np.concatenate(([0], starts))
    if on[-1]:
        ends = np.concatenate((ends, [len(on)]))
    return starts, ends


def _snap(t: float, starts, ends, fps: float) -> float:
    """가장 가까운 VAD 경계(발화 시작/끝)로 당겨온다. 멀면 그대로."""
    cand = np.concatenate((starts, ends))
    if not len(cand):
        return t
    k = int(np.argmin(np.abs(cand - t * fps)))
    v = float(cand[k]) / fps
    return v if abs(v - t) <= SNAP else t


# ---------------------------------------------------------------- DTW
def _dtw_span(C: np.ndarray):
    """참조 전체(R행)를 소모하는 최소비용 DTW 경로. 시작·끝 칸은 자유.

    이동: ↑(참조만) · ↗(둘 다) · →(오디오만). 시작 칸과 끝 칸을 돌려준다.
    """
    R, W = C.shape
    dp = np.empty((R, W), dtype=np.float64)
    dp[0] = C[0].astype(np.float64)
    for i in range(1, R):
        prev = dp[i - 1]
        best = prev.copy()
        best[1:] = np.minimum(best[1:], prev[:-1])       # ↑ 또는 ↗ 진입
        P = np.cumsum(C[i], dtype=np.float64)
        Pm1 = np.concatenate(([0.0], P[:-1]))
        # → 이동 누적: nd[j] = P[j] + min_{k<=j}(best[k] - P[k-1])
        dp[i] = P + np.minimum.accumulate(best - Pm1)
    j_end = int(np.argmin(dp[R - 1]))
    i, j = R - 1, j_end
    while i > 0:                                          # 시작 칸 역추적
        up = dp[i - 1, j]
        dg = dp[i - 1, j - 1] if j >= 1 else 1e18
        lf = dp[i, j - 1] if j >= 1 else 1e18
        m = min(up, dg, lf)
        if m == lf and j >= 1:
            j -= 1
        elif m == dg and j >= 1:
            i -= 1
            j -= 1
        else:
            i -= 1
    return int(j), j_end, float(dp[R - 1, j_end]) / max(1, R)


# ---------------------------------------------------------------- 정렬
def align(items: list, y: np.ndarray, offset: float = 0.0, lang: str = "en") -> dict:
    """items([{'en','ko'}])을 파형 y(음원 시간)에 정렬한다.

    돌려주는 값의 start·end 는 영상 시간(= 음원 시간 + offset).
    """
    fps = SR / float(HOP)                  # 100 프레임/초
    dur = len(y) / float(SR)
    A = _mfcc(y)
    mu, sd = A.mean(axis=0), A.std(axis=0) + 1e-6
    F = _rownorm((A - mu) / sd)
    bs, be = _bounds(_vad_on(y))
    out: list[dict] = []
    warns: list[str] = []
    costs: list[float] = []
    cursor = 0                             # 오디오 프레임 커서(단조 전진)
    for i, it in enumerate(items):
        text = re.sub(r"\s+", " ", (it.get("en") or it.get("text") or "")).strip()
        ko = (it.get("ko") or "").strip()
        placed = False
        if text and cursor < F.shape[0] - 3:
            try:
                rw, _ = librosa.load(io.BytesIO(synthesize(text, lang)), sr=SR, mono=True)
                R = _mfcc(rw)
                if R.shape[0] >= 3:
                    RF = _rownorm((R - mu) / sd)
                    ref_dur = R.shape[0] / fps
                    win = min(F.shape[0] - cursor,
                              int((ref_dur * EXPAND + MARGIN) * fps))
                    if win >= max(8, int(0.3 * fps)):
                        C = 1.0 - np.clip(RF @ F[cursor:cursor + win].T, -1.0, 1.0)
                        j0, j1, cost = _dtw_span(np.ascontiguousarray(C, dtype=np.float32))
                        a0, a1 = cursor + int(j0), cursor + int(j1)
                        st, en = a0 / fps, a1 / fps
                        if en > st + MIN_SEG:
                            st = _snap(st, bs, be, fps)
                            en = _snap(en, bs, be, fps)
                            en = min(dur, max(st + MIN_SEG, en))
                            out.append({"start": round(max(0.0, st) + offset, 2),
                                        "end": round(en + offset, 2),
                                        "en": text, "ko": ko})
                            costs.append(round(float(cost), 3))
                            cursor = a1
                            if cost > COST_WARN:
                                warns.append(f"{i + 1}번 문장은 정렬 신뢰도가 낮습니다(다듬어 주세요)")
                            placed = True
            except Exception:
                pass
        if not placed:
            # 폴백: 커서 위치의 VAD 발화 시작점, 없으면 단어 수 기반 추정 배치
            st = cursor / fps
            hit = bs[bs >= cursor]
            if len(hit):
                st = float(hit[0]) / fps
            est = max(1.0, min(6.0, len(text.split()) * 0.38)) if text else 1.5
            en = min(dur, st + est)
            if en <= st + MIN_SEG:
                en = min(dur, st + MIN_SEG)
            out.append({"start": round(st + offset, 2), "end": round(en + offset, 2),
                        "en": text, "ko": ko})
            warns.append(f"{i + 1}번 문장은 자동 정렬에 실패해 추정 배치했습니다")
            cursor = int(en * fps)
    return {"ok": True, "sentences": out, "warnings": warns,
            "duration": round(dur, 2), "engine": "espeak+mfcc+dtw", "costs": costs}


def align_sentences(items: list, key: str, offset: float = 0.0, lang: str = "en") -> dict:
    """음원 key 를 읽어 align() 을 돌린다. 실패하면 ok=False + 안내."""
    if not espeak_bin():
        return {"ok": False,
                "error": "espeak-ng 실행 파일이 없습니다. 설치 후 다시 시도해주세요 "
                         "(Windows: espeak-ng MSI 설치 · Linux: sudo apt-get install espeak-ng)"}
    try:
        path = storage.path(key)
    except Exception as ex:
        return {"ok": False, "error": f"음원 경로를 찾을 수 없습니다: {ex}"}
    if not path or not os.path.exists(path):
        return {"ok": False, "error": "음원 파일이 없습니다"}
    try:
        y, _ = librosa.load(path, sr=SR, mono=True)
    except Exception as ex:
        return {"ok": False, "error": f"음원을 읽지 못했습니다: {ex}"}
    return align(items, np.asarray(y, dtype=np.float32), offset, lang)
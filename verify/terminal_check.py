#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Независимая проверка версии с абонентским терминалом (terminal/).

Орбита и покрытие в terminal/ те же, что в основной версии, и проверены verify/compare.py.
Здесь проверяется то, что в terminal/ новое:
  1. бюджет линии «терминал → спутник» — своими формулами, без чтения terminal/js/link-budget.js;
  2. эталон из стандарта: случай SC6 из 3GPP TR 38.821, табл. 6.1.3.3-1 (LEO-600, Ka, обратная
     линия, угол места 30°) — модель обязана воспроизвести опубликованное CNR = 18,4 дБ;
  3. связь в городах — своим прямым перебором «город × спутник» на рабочем угле места приложения.

  python3 verify/terminal_check.py
"""
import json
import math
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import independent as I  # noqa: E402  (орбита, схема Уокера, геометрия зоны)

K_DB = 10 * math.log10(I.K_B)          # −228,60 дБВт/(К·Гц)


def read_terminal_config():
    src = open(os.path.join(ROOT, "terminal", "js", "config.js"), encoding="utf-8").read()
    num = lambda key: float(re.search(key + r"\s*:\s*(-?[\d.]+)", src).group(1))
    return {"atm": num("ATM_ZENITH_DB"), "n": num("SCAN_LOSS_EXPONENT"), "rate": num("edgeRateMbps")}


def link(p, h, el, fixed):
    """Бюджет терминальной линии по учебным формулам спутниковой связи."""
    d = I.slant_range(h, el)
    s = math.sin(math.radians(el))
    fspl = 20 * math.log10(4 * math.pi * d * p["freqGHz"] * 1e9 / I.C_KM_S)   # d в км, c в км/с
    scan = -10 * fixed["n"] * math.log10(s) if p["termAntenna"] == "flat" else 0.0
    atm = (fixed["atm"] + p["rainZenithDb"]) / s
    eirp = p["termTxDbm"] + p["termGainDbi"] - scan
    cn0 = eirp - 30 - fspl - atm + p["satGOverTDbK"] - K_DB
    snr = cn0 - 10 * math.log10(p["bandwidthMHz"] * 1e6)
    req = 10 * math.log10(2 ** (fixed["rate"] / p["bandwidthMHz"]) - 1)
    rate = p["bandwidthMHz"] * math.log2(1 + 10 ** (snr / 10))
    return {"distanceKm": d, "pathLossDb": fspl, "scanLossDb": scan, "atmLossDb": atm, "eirpDbm": eirp,
            "cn0DbHz": cn0, "snrDb": snr, "requiredSnrDb": req, "marginDb": snr - req, "rateMbps": rate}


def working_elevation(p, h, fixed):
    if link(p, h, 90, fixed)["marginDb"] < 0:
        return None
    lo, hi = 1e-9, 90.0
    for _ in range(80):
        mid = 0.5 * (lo + hi)
        if link(p, h, mid, fixed)["marginDb"] >= 0:
            hi = mid
        else:
            lo = mid
    return hi


def city_stats(p, el, cities, duration_s=86400, step_s=60):
    """Связь в городах прямым перебором, своей орбитой и своей схемой Уокера."""
    o = I.orbit(p["altitudeKm"], p["inclinationDeg"])
    ci, si = math.cos(math.radians(p["inclinationDeg"])), math.sin(math.radians(p["inclinationDeg"]))
    cos_lam = math.cos(I.central_angle(p["altitudeKm"], el))
    sats = [(math.radians(r), math.radians(u)) for r, u in I.walker(p)]
    node_rate = (o["raanDot"] if p.get("useJ2", True) else 0.0) - I.OMEGA_E
    pts = []
    for c in cities:
        f, l = math.radians(c["lat"]), math.radians(c["lon"])
        pts.append((math.cos(f) * math.cos(l), math.cos(f) * math.sin(l), math.sin(f)))
    steps = int(round(duration_s / step_s))
    hits, run, worst = [0] * len(pts), [0] * len(pts), [0] * len(pts)
    for k in range(steps):
        t = k * step_s
        sv = []
        for raan0, u0 in sats:
            W, u = raan0 + node_rate * t, u0 + o["n"] * t
            sv.append((math.cos(W) * math.cos(u) - math.sin(W) * math.sin(u) * ci,
                       math.sin(W) * math.cos(u) + math.cos(W) * math.sin(u) * ci, math.sin(u) * si))
        for i, (px, py, pz) in enumerate(pts):
            if any(px * sx + py * sy + pz * sz >= cos_lam for sx, sy, sz in sv):
                hits[i] += 1
                run[i] = 0
            else:
                run[i] += 1
                worst[i] = max(worst[i], run[i])
    return [{"availability": hits[i] / steps, "maxGapMin": worst[i] * step_s / 60} for i in range(len(pts))]


def row(name, ref, got, tol, unit):
    diff = got - ref
    ok = abs(diff) <= tol
    print(f"  {name:<44} эталон {ref:>11.4f}  прил. {got:>11.4f}  Δ {diff:+.1e}  допуск {tol:g} {unit:<7} "
          f"{'совпало' if ok else 'РАСХОДИТСЯ'}")
    return ok


def main():
    fixed = read_terminal_config()
    all_ok = True

    print("1. Эталон из стандарта: 3GPP TR 38.821, табл. 6.1.3.3-1, случай SC6")
    print("   LEO-600, Ka, обратная линия, ε = 30°: ЭИИМ 76,2 дБм, G/T 13 дБ/К, полоса 400 МГц,")
    print("   атмосфера 0,5 + мерцания 0,3 дБ, следящая антенна. Опубликовано: Lсв 182,6 дБ, CNR 18,4 дБ.")
    sc6 = {"freqGHz": 30, "termTxDbm": 33, "termGainDbi": 43.2, "termAntenna": "dish",
           "satGOverTDbK": 13, "bandwidthMHz": 400, "rainZenithDb": 0}
    r = link(sc6, 600, 30, fixed)
    all_ok &= row("Потери в свободном пространстве, дБ", 182.6, r["pathLossDb"], 0.05, "дБ")
    all_ok &= row("Атмосфера, дБ (0,4 / sin 30°)", 0.8, r["atmLossDb"], 1e-9, "дБ")
    all_ok &= row("CNR, дБ", 18.4, r["snrDb"], 0.1, "дБ")

    print("\n2. Бюджет линии: свой расчёт против terminal/js/link-budget.js")
    out = subprocess.run(["node", os.path.join(HERE, "run-app.js"), "--root", os.path.join(ROOT, "terminal"),
                          "--cases-file", os.path.join(HERE, "cases-terminal.json")],
                         check=True, capture_output=True, text=True).stdout
    app = json.loads(out)
    cities = None
    src = open(os.path.join(ROOT, "terminal", "js", "config.js"), encoding="utf-8").read()
    cities = [{"name": m.group(1), "lat": float(m.group(2)), "lon": float(m.group(3))}
              for m in re.finditer(r'name:\s*"([^"]+)",\s*lat:\s*([\d.]+),\s*lon:\s*([\d.]+)', src)]
    for cid, case in app["cases"].items():
        p = case["state"]
        print(f"   сценарий {cid}: {p['altitudeKm']:.0f} км, ε {p['minElevationDeg']:.0f}°, "
              f"антенна {p['termAntenna']}, дождь {p['rainZenithDb']} дБ")
        for where, el, got in (("зенит", 90, case["zenith"]), ("край", p["minElevationDeg"], case["edge"])):
            ref = link(p, p["altitudeKm"], el, fixed)
            for key, unit, tol in (("eirpDbm", "дБм", 1e-9), ("pathLossDb", "дБ", 1e-6), ("atmLossDb", "дБ", 1e-9),
                                   ("cn0DbHz", "дБ·Гц", 1e-6), ("snrDb", "дБ", 1e-6), ("rateMbps", "Мбит/с", 1e-4)):
                all_ok &= row(f"{where}: {key}", ref[key], got[key], tol, unit)
        w = working_elevation(p, p["altitudeKm"], fixed)
        if w is not None and case["top"]["workingElevationDeg"] is not None:
            all_ok &= row("угол места, где скорость = требуемой, °", w, case["top"]["workingElevationDeg"], 1e-6, "°")

        if case["cities"]:
            eff = case["top"]["effectiveElevationDeg"]
            mine = city_stats(p, eff, cities)
            worst_a = max(abs(a["availability"] - b["availability"]) for a, b in zip(mine, case["cities"]))
            worst_g = max(abs(a["maxGapMin"] - b["maxGapMin"]) for a, b in zip(mine, case["cities"]))
            all_ok &= row("города: доля времени, наибольшее Δ", 0, worst_a, 1e-12, "доли")
            all_ok &= row("города: самый долгий перерыв, наибольшее Δ", 0, worst_g, 1e-12, "мин")

    print("\nИтог:", "всё совпало" if all_ok else "ЕСТЬ РАСХОЖДЕНИЯ")
    sys.exit(0 if all_ok else 1)


if __name__ == "__main__":
    main()

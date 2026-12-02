#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Независимая проверка версии с абонентским терминалом (terminal/).

Орбита и покрытие в terminal/ те же, что в основной версии, и проверены verify/compare.py.
Здесь проверяется то, что в terminal/ новое:
  1. бюджет линии «терминал → спутник» — своими формулами, без чтения terminal/js/link-budget.js;
  2. эталон из стандарта: случай SC6 из 3GPP TR 38.821, табл. 6.1.3.3-1 (LEO-600, Ka, обратная
     линия, угол места 30°) — модель обязана воспроизвести опубликованное CNR = 18,4 дБ;
  3. связь в городах — своим прямым перебором «город × спутник» на рабочем угле места приложения;
  4. (terminal-redesign) трассы спутников — своими формулами подспутниковой точки, плюс два
     эталона: наибольшая широта трассы равна наклонению, за виток трасса сдвигается на (Ω̇ − ω⊕)·T;
     если версия учитывает поправку J2 к движению по орбите (run-app.js сообщает j2AlongTrack),
     эталон берёт u̇ = n + ω̇ + ΔṀ из independent.py, а виток считает от узла до узла, T = 2π/u̇;
  5. (terminal-redesign) связь по времени (Access) — свои интервалы связи и перерывов по шагам
     против интервалов приложения, до шага.

  python3 verify/terminal_check.py                         версия terminal/
  python3 verify/terminal_check.py --root terminal-redesign версия с новым оформлением
"""
import json
import math
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ROOT_APP = os.path.join(ROOT, "terminal")
sys.path.insert(0, HERE)
import independent as I  # noqa: E402  (орбита, схема Уокера, геометрия зоны)

K_DB = 10 * math.log10(I.K_B)          # −228,60 дБВт/(К·Гц)


def read_terminal_config():
    src = open(os.path.join(ROOT_APP, "js", "config.js"), encoding="utf-8").read()
    num = lambda key: float(re.search(key + r"\s*:\s*(-?[\d.]+)", src).group(1))
    return {"atm": num("ATM_ZENITH_DB"), "n": num("SCAN_LOSS_EXPONENT"), "rate": num("edgeRateMbps")}


def link(p, h, el, fixed):
    """Бюджет терминальной линии по учебным формулам спутниковой связи."""
    d = I.slant_range(h, el)
    s = math.sin(math.radians(el))
    fspl = 20 * math.log10(4 * math.pi * d * p["freqGHz"] * 1e9 / I.C_KM_S)   # d в км, c в км/с
    scan = -10 * fixed["n"] * math.log10(s) if p["termAntenna"] == "flat" else 0.0
    atm = (fixed["atm"] + p["rainZenithDb"]) / s
    if "termEffectiveAreaM2" in p:
        wavelength_m = I.C_KM_S * 1000 / (p["freqGHz"] * 1e9)
        gain_dbi = 10 * math.log10(4 * math.pi * p["termEffectiveAreaM2"] / wavelength_m ** 2)
    else:
        gain_dbi = p["termGainDbi"]  # исходный контрольный сценарий SC6 и прежние версии
    eirp = p["termTxDbm"] + gain_dbi - scan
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


def u_rate(p, o, j2_along):
    """Скорость аргумента широты: n или, если версия учитывает J2 в движении по орбите, n + ω̇ + ΔṀ."""
    return o["uDotJ2"] if (j2_along and p.get("useJ2", True)) else o["n"]


def city_stats(p, el, cities, duration_s=86400, step_s=60, timeline=None, j2_along=False):
    """Связь в городах прямым перебором, своей орбитой и своей схемой Уокера."""
    o = I.orbit(p["altitudeKm"], p["inclinationDeg"])
    ud = u_rate(p, o, j2_along)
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
            W, u = raan0 + node_rate * t, u0 + ud * t
            sv.append((math.cos(W) * math.cos(u) - math.sin(W) * math.sin(u) * ci,
                       math.sin(W) * math.cos(u) + math.cos(W) * math.sin(u) * ci, math.sin(u) * si))
        for i, (px, py, pz) in enumerate(pts):
            seen = any(px * sx + py * sy + pz * sz >= cos_lam for sx, sy, sz in sv)
            if timeline is not None:
                timeline[i].append(1 if seen else 0)
            if seen:
                hits[i] += 1
                run[i] = 0
            else:
                run[i] += 1
                worst[i] = max(worst[i], run[i])
    return [{"availability": hits[i] / steps, "maxGapMin": worst[i] * step_s / 60} for i in range(len(pts))]


def intervals(series, value, step_s=60):
    """Интервалы шагов со значением value, в минутах: шаг k — это отрезок [k·Δt, (k+1)·Δt)."""
    out, start = [], None
    for k, v in enumerate(series + [None]):
        if v == value and start is None:
            start = k
        if v != value and start is not None:
            out.append([start * step_s / 60, k * step_s / 60])
            start = None
    return out


def subsatellite(p, raan0_rad, u0_rad, t, j2_along=False):
    """Подспутниковая точка своими формулами: узел в земной системе Ω0 + (Ω̇ − ω⊕)t, u = u0 + u̇ t."""
    o = I.orbit(p["altitudeKm"], p["inclinationDeg"])
    i = math.radians(p["inclinationDeg"])
    W = raan0_rad + ((o["raanDot"] if p.get("useJ2", True) else 0.0) - I.OMEGA_E) * t
    u = u0_rad + u_rate(p, o, j2_along) * t
    x = math.cos(W) * math.cos(u) - math.sin(W) * math.sin(u) * math.cos(i)
    y = math.sin(W) * math.cos(u) + math.cos(W) * math.sin(u) * math.cos(i)
    z = math.sin(u) * math.sin(i)
    return math.degrees(math.atan2(y, x)), math.degrees(math.asin(max(-1, min(1, z))))


def wrap180(d):
    return (d + 540) % 360 - 180


def row(name, ref, got, tol, unit):
    diff = got - ref
    ok = abs(diff) <= tol
    print(f"  {name:<44} эталон {ref:>11.4f}  прил. {got:>11.4f}  Δ {diff:+.1e}  допуск {tol:g} {unit:<7} "
          f"{'совпало' if ok else 'РАСХОДИТСЯ'}")
    return ok


def main():
    root = "terminal"
    if "--root" in sys.argv:
        root = sys.argv[sys.argv.index("--root") + 1]
    global ROOT_APP
    ROOT_APP = os.path.join(ROOT, root)
    fixed = read_terminal_config()
    all_ok = True
    print(f"Проверяется версия: {root}/\n")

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
    out = subprocess.run(["node", os.path.join(HERE, "run-app.js"), "--root", ROOT_APP,
                          "--cases-file", os.path.join(HERE, "cases-terminal.json"), "--tracks"],
                         check=True, capture_output=True, text=True).stdout
    app = json.loads(out)
    j2_along = any(c.get("j2AlongTrack") for c in app["cases"].values())
    print(f"   движение по орбите в этой версии: {'с поправкой J2 (u̇ = n + ω̇ + ΔṀ)' if j2_along else 'кеплеровское (u̇ = n)'}")
    cities = None
    src = open(os.path.join(ROOT_APP, "js", "config.js"), encoding="utf-8").read()
    cities = [{"name": m.group(1), "lat": float(m.group(2)), "lon": float(m.group(3))}
              for m in re.finditer(r'name:\s*"([^"]+)",(?:\s*short:\s*"[^"]*",)?\s*lat:\s*([\d.]+),\s*lon:\s*([\d.]+)', src)]
    assert len(cities) == 16, f"разобрано городов: {len(cities)} из 16"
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
            series = [[] for _ in cities]
            mine = city_stats(p, eff, cities, timeline=series, j2_along=j2_along)
            worst_a = max(abs(a["availability"] - b["availability"]) for a, b in zip(mine, case["cities"]))
            worst_g = max(abs(a["maxGapMin"] - b["maxGapMin"]) for a, b in zip(mine, case["cities"]))
            all_ok &= row("города: доля времени, наибольшее Δ", 0, worst_a, 1e-12, "доли")
            all_ok &= row("города: самый долгий перерыв, наибольшее Δ", 0, worst_g, 1e-12, "мин")
            if "access" in case["cities"][0]:
                mismatch = 0
                for ser, c in zip(series, case["cities"]):
                    if intervals(ser, 1) != c["access"] or intervals(ser, 0) != c["gaps"]:
                        mismatch += 1
                n_gaps = sum(len(c["gaps"]) for c in case["cities"])
                all_ok &= row(f"Access: городов с иными интервалами (перерывов {n_gaps})", 0, mismatch, 0, "шт.")

        if case.get("tracks"):
            worst = 0.0
            for tr in case["tracks"]:
                for k, (lon, lat) in enumerate(tr["points"]):
                    t = tr["t0"] + (tr["t1"] - tr["t0"]) * k / tr["steps"]
                    mlon, mlat = subsatellite(p, tr["raan0"], tr["u0"], t, j2_along)
                    worst = max(worst, abs(wrap180(lon - mlon)) * math.cos(math.radians(mlat)), abs(lat - mlat))
            # Допуск 1e-5° (около метра на поверхности): радиус Земли в эталоне на 3 см
            # отличается от радиуса в программе, за виток это даёт ~2e-6°.
            all_ok &= row("трассы: наибольшее расхождение точки", 0, worst, 1e-5, "°")
            if p["inclinationDeg"] <= 90:
                lat_max = max(abs(q[1]) for tr in case["tracks"] for q in tr["points"])
                all_ok &= row("трассы: наибольшая широта против наклонения", p["inclinationDeg"], lat_max,
                              360 / 120 / 2 + 1e-9, "°")
            o = I.orbit(p["altitudeKm"], p["inclinationDeg"])
            t_node = 2 * math.pi / u_rate(p, o, j2_along)     # виток от узла до узла
            shift_ref = wrap180(math.degrees(((o["raanDot"] if p.get("useJ2", True) else 0) - I.OMEGA_E) * t_node))
            tr0 = case["tracks"][0]
            # начало и конец витка: точки 0 и 120; спутник с u0 сдвигается так же, как узел
            shift_app = wrap180(tr0["points"][-1][0] - tr0["points"][0][0])
            all_ok &= row("трассы: сдвиг к западу за виток", shift_ref, shift_app, 1e-6, "°")

    print("\nИтог:", "всё совпало" if all_ok else "ЕСТЬ РАСХОЖДЕНИЯ")
    sys.exit(0 if all_ok else 1)


if __name__ == "__main__":
    main()

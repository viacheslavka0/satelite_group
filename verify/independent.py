#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Независимый эталон для «Собери группировку».

Написан по учебным формулам, без чтения js/orbit.js, js/coverage.js, js/link-budget.js
и js/model.js. Из проекта берутся только входные данные:
  * значения по умолчанию, пресеты и пороги ТЗ — разбором текста js/config.js;
  * контур России — из js/data/geo-data.js (те же данные Natural Earth, свой алгоритм).
Физические константы свои, с источниками (см. ниже), и отдельно сверяются с config.js.

Только стандартная библиотека Python 3, numpy не нужен.

Запуск из корня проекта:
  python3 verify/independent.py                   отчёт по сценариям из verify/cases.json
  python3 verify/independent.py --json            то же в JSON (его читает verify/compare.py)
  python3 verify/independent.py --case default --set satGainDbi=38
  python3 verify/independent.py --grid app        покрытие на сетке приложения 1,5° × 2,5°
  python3 verify/independent.py --no-coverage     только орбита и линия, мгновенно
  python3 verify/independent.py --fspl-const 32.44  потери по «инженерной» записи, как в приложении
"""
import argparse
import json
import math
import os
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# ---------------------------------------------------------------------------
# Константы. Свои, а не из config.js: так проверяются и формулы, и сами числа.
# ---------------------------------------------------------------------------
R_KM = 6371.0088          # средний радиус Земли R1 = (2a + b)/3, IUGG / GRS80
R_EQ_KM = 6378.137        # экваториальный радиус WGS84 / GRS80 (нужен только для J2)
MU = 398600.4418          # км³/с², WGS84 (EGM96); в IERS 2010 то же 3.986004418e14 м³/с²
J2 = 1.0826266835e-3      # EGM96: J2 = −√5 · C̄20, C̄20 = −4.84165371736e-4
OMEGA_E = 7.2921150e-5    # рад/с, угловая скорость вращения Земли (WGS84, IERS 2010)
C_KM_S = 299792.458       # км/с, точно по определению метра
K_B = 1.380649e-23        # Дж/К, точно в SI с 2019 г. (CODATA 2018)
T0_K = 290.0              # К, опорная температура для коэффициента шума (IEEE Std, МСЭ)

D2R = math.pi / 180.0
SIDEREAL_DAY_S = 86164.0905      # для эталона ГСО
SSO_RATE_DEG_DAY = 360.0 / 365.2422  # требуемая прецессия солнечно-синхронной орбиты


# ---------------------------------------------------------------------------
# Входные данные из проекта
# ---------------------------------------------------------------------------
def _block(src, start_re):
    """Текст объекта {...}, который начинается после совпадения start_re."""
    m = re.search(start_re, src)
    if not m:
        raise ValueError("не найден блок " + start_re)
    i = src.index("{", m.start())
    depth = 0
    for j in range(i, len(src)):
        if src[j] == "{":
            depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0:
                return src[i + 1:j]
    raise ValueError("незакрытый блок " + start_re)


_VALUE = r'("([^"]*)"|-?\d+(?:\.\d+)?(?:e-?\d+)?|true|false)'


def _pairs(text):
    out = {}
    for m in re.finditer(r'(\w+)\s*:\s*' + _VALUE, text):
        key, raw, s = m.group(1), m.group(2), m.group(3)
        if s is not None:
            out[key] = s
        elif raw in ("true", "false"):
            out[key] = raw == "true"
        else:
            out[key] = float(raw)
    return out


def read_config():
    src = open(os.path.join(ROOT, "js", "config.js"), encoding="utf-8").read()
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    src = re.sub(r"(?m)//.*$", "", src)
    state = _pairs(_block(src, r"App\.state\s*="))
    const = _pairs(_block(src, r"App\.CONST\s*="))
    presets = {}
    pres_src = src[src.index("App.PRESETS"):]
    for m in re.finditer(r'id:\s*"(\w+)"', pres_src):
        rest = pres_src[m.end():]
        presets[m.group(1)] = _pairs(_block(rest, r"values\s*:"))
    req = {}
    req_src = src[src.index("App.REQUIREMENTS"):src.index("App.SCORE")]
    for m in re.finditer(r'key:\s*"(\w+)"[^}]*?target:\s*(-?[\d.]+)[^}]*?cmp:\s*"(\w+)"', req_src):
        req[m.group(1)] = (float(m.group(2)), m.group(3))
    grid = {}
    for name in ("GRID_LAT", "GRID_LON"):
        grid[name] = _pairs(_block(src, name + r"\s*:"))
    return {"state": state, "const": const, "presets": presets, "req": req, "grid": grid}


def read_russia():
    """Многоугольники России, долготы развёрнуты в [0, 360): Чукотка за 180° идёт как 180…191°."""
    src = open(os.path.join(ROOT, "js", "data", "geo-data.js"), encoding="utf-8").read()
    i = src.index("window.GEO =") + len("window.GEO =")
    geo = json.loads(src[i:src.rindex("}") + 1])
    rings = []
    for poly in geo["rus"]["geometry"]["coordinates"]:
        for ring in poly:
            rings.append([((lon + 360.0) if lon < 0 else lon, lat) for lon, lat in ring])
    return rings


def point_in_rings(lon, lat, rings):
    """Чётно-нечётное правило по лучу на восток. Дыр в контуре России нет."""
    inside = False
    for ring in rings:
        n = len(ring)
        for k in range(n):
            x1, y1 = ring[k]
            x2, y2 = ring[(k + 1) % n]
            if (y1 > lat) != (y2 > lat):
                x = x1 + (lat - y1) * (x2 - x1) / (y2 - y1)
                if x > lon:
                    inside = not inside
    return inside


# ---------------------------------------------------------------------------
# Орбита и геометрия видимости
# ---------------------------------------------------------------------------
def orbit(h_km, incl_deg):
    a = R_KM + h_km
    n = math.sqrt(MU / a ** 3)                      # рад/с
    T = 2 * math.pi / n
    v = math.sqrt(MU / a)
    # прецессия узла от J2 для круговой орбиты: dΩ/dt = −3/2 · n · J2 · (Rэ/a)² · cos i
    raan_dot = -1.5 * n * J2 * (R_EQ_KM / a) ** 2 * math.cos(incl_deg * D2R)
    # вековые поправки J2 к аргументу перицентра и к средней аномалии, e = 0
    # (Vallado 2013, ур. 9-39 и 9-41); на круговой орбите обе идут в аргумент широты
    s2 = math.sin(incl_deg * D2R) ** 2
    k = 0.75 * n * J2 * (R_EQ_KM / a) ** 2
    argp_dot = k * (4.0 - 5.0 * s2)
    mean_anom_corr = k * (2.0 - 3.0 * s2)
    return {"a": a, "n": n, "T": T, "v": v, "raanDotDegDay": raan_dot / D2R * 86400.0,
            "raanDot": raan_dot, "uDotJ2": n + argp_dot + mean_anom_corr}


def central_angle(h_km, el_deg):
    """Угловой радиус зоны видимости λ (центральный угол Земли), рад."""
    a = R_KM + h_km
    e = el_deg * D2R
    return math.acos(R_KM * math.cos(e) / a) - e


def slant_range(h_km, el_deg):
    """Наклонная дальность из треугольника «центр Земли — абонент — спутник»."""
    a = R_KM + h_km
    e = el_deg * D2R
    return math.sqrt(a * a - (R_KM * math.cos(e)) ** 2) - R_KM * math.sin(e)


def slant_range_cos(h_km, el_deg):
    """Та же дальность по теореме косинусов через центральный угол — для самоконтроля."""
    a = R_KM + h_km
    lam = central_angle(h_km, el_deg)
    return math.sqrt(R_KM ** 2 + a * a - 2 * R_KM * a * math.cos(lam))


# ---------------------------------------------------------------------------
# Линия «телефон → спутник»
# ---------------------------------------------------------------------------
# None — точная формула; число — «инженерная» запись 20·lg d + 20·lg f + const (для разбора причин).
FSPL_CONST_OVERRIDE = None


def fspl_db(d_km, f_mhz):
    """Потери в свободном пространстве 20·lg(4π d f / c), без готовой константы 32,44."""
    if FSPL_CONST_OVERRIDE is not None:
        return 20 * math.log10(d_km) + 20 * math.log10(f_mhz) + FSPL_CONST_OVERRIDE
    return 20 * math.log10(4 * math.pi * d_km * f_mhz * 1e6 / C_KM_S)


def noise(p):
    t_rx = T0_K * (10 ** (p["satNoiseFigureDb"] / 10.0) - 1)   # шумовая температура приёмника
    t_sys = p["antennaTempK"] + t_rx
    n0_dbm_hz = 10 * math.log10(K_B * t_sys) + 30
    n_dbm = n0_dbm_hz + 10 * math.log10(p["bandwidthKHz"] * 1e3)
    return {"tRx": t_rx, "tSys": t_sys, "n0DbmHz": n0_dbm_hz, "nDbm": n_dbm,
            "gOverT": p["satGainDbi"] - 10 * math.log10(t_sys)}


def link_at(p, d_km):
    nz = noise(p)
    L = fspl_db(d_km, p["freqMHz"])
    prx = p["phoneTxDbm"] + p["phoneGainDbi"] + p["satGainDbi"] - L - p["extraLossDb"]
    snr = prx - nz["nDbm"]
    return {"d": d_km, "fspl": L, "prx": prx, "snr": snr, "margin": snr - p["requiredSnrDb"],
            "cn0": prx - nz["n0DbmHz"]}


def margin_at_el(p, el):
    return link_at(p, slant_range(p["altitudeKm"], el))["margin"]


def elevation_for_margin(p, target_db, lo=0.0):
    """Наименьший угол места не ниже lo, при котором запас ≥ target_db. None — не замыкается и в зените."""
    if margin_at_el(p, 90.0) < target_db:
        return None
    if margin_at_el(p, lo) >= target_db:
        return lo
    a, b = lo, 90.0
    for _ in range(80):
        m = 0.5 * (a + b)
        if margin_at_el(p, m) >= target_db:
            b = m
        else:
            a = m
    return b


def doppler_hz(p, el_deg):
    """Пролёт через зенит, без вращения Земли: ḋ = v·(R/a)·cos ε, Δf = f·ḋ/c."""
    o = orbit(p["altitudeKm"], p["inclinationDeg"])
    rdot = o["v"] * (R_KM / o["a"]) * math.cos(el_deg * D2R)
    return p["freqMHz"] * 1e6 * rdot / C_KM_S


def static_report(p):
    h, el = p["altitudeKm"], p["minElevationDeg"]
    o = orbit(h, p["inclinationDeg"])
    nz = noise(p)
    lam = central_angle(h, el)
    d_edge = slant_range(h, el)
    zen = link_at(p, h)
    edge = link_at(p, d_edge)
    el0_free = elevation_for_margin(p, 0.0, lo=0.0)  # где запас выходит в ноль, без учёта заявленного угла
    el0 = elevation_for_margin(p, 0.0, lo=el)        # рабочий угол: не ниже заявленного
    el3 = elevation_for_margin(p, 3.0, lo=0.0)       # угол, с которого запас ≥ 3 дБ
    out = {
        "a_km": o["a"], "period_min": o["T"] / 60, "velocity_km_s": o["v"],
        "raanDot_deg_day": o["raanDotDegDay"],
        "footprint_angle_deg": lam / D2R, "footprint_radius_km": R_KM * lam,
        "slant_edge_km": d_edge, "slant_edge_cos_km": slant_range_cos(h, el),
        "fspl_zenith_db": zen["fspl"], "fspl_edge_db": edge["fspl"],
        "tsys_K": nz["tSys"], "trx_K": nz["tRx"], "n0_dbm_hz": nz["n0DbmHz"],
        "noise_dbm": nz["nDbm"], "g_over_t_db_k": nz["gOverT"],
        "eirp_dbm": p["phoneTxDbm"] + p["phoneGainDbi"],
        "prx_zenith_dbm": zen["prx"], "prx_edge_dbm": edge["prx"],
        "snr_zenith_db": zen["snr"], "snr_edge_db": edge["snr"],
        "margin_zenith_db": zen["margin"], "margin_edge_db": edge["margin"],
        "cn0_zenith_dbhz": zen["cn0"],
        "delay_zenith_ms": h / C_KM_S * 1e3, "delay_edge_ms": d_edge / C_KM_S * 1e3,
        "doppler_edge_khz": doppler_hz(p, el) / 1e3,
        "doppler_horizon_khz": doppler_hz(p, 0.0) / 1e3,
        "el_margin0_deg": el0_free, "el_work_deg": el0, "el_margin3_deg": el3,
    }
    if el0 is not None:
        lam_w = central_angle(h, el0)
        d_w = slant_range(h, el0)
        out.update({"footprint_work_angle_deg": lam_w / D2R, "footprint_work_radius_km": R_KM * lam_w,
                    "slant_work_km": d_w, "delay_work_ms": d_w / C_KM_S * 1e3,
                    "doppler_work_khz": doppler_hz(p, el0) / 1e3,
                    "margin_work_db": link_at(p, d_w)["margin"]})
    return out


# ---------------------------------------------------------------------------
# Покрытие: своя простая реализация на грубой сетке
# ---------------------------------------------------------------------------
def grid_points(rings, dlat, dlon, lat_from=41.0, lat_to=82.0, lon_from=19.0, lon_to=191.0,
                centers=True):
    """Узлы сетки внутри контура России с весом, пропорциональным площади ячейки (cos φ)."""
    pts = []
    off_lat = dlat / 2 if centers else 0.0
    off_lon = dlon / 2 if centers else 0.0
    lat = lat_from + off_lat
    while lat <= lat_to + 1e-9:
        lon = lon_from + off_lon
        while lon <= lon_to + 1e-9:
            if point_in_rings(lon, lat, rings):
                f, l = lat * D2R, lon * D2R
                pts.append({"lat": lat, "lon": lon, "w": math.cos(f),
                            "u": (math.cos(f) * math.cos(l), math.cos(f) * math.sin(l), math.sin(f))})
            lon += dlon
        lat += dlat
    area = sum(q["w"] for q in pts) * (R_KM ** 2) * (dlat * D2R) * (dlon * D2R)
    return pts, area


def walker(p):
    """Схема Уокера i:T/P/F. Узлы через 360°/P («дельта») или 180°/P («звезда»),
    в плоскости через 360°/S, соседняя плоскость сдвинута на F·360°/T."""
    P, S, F = int(p["planes"]), int(p["satsPerPlane"]), int(p["phasing"])
    T = P * S
    span = 360.0 if p["pattern"] == "delta" else 180.0
    return [(k * span / P, j * 360.0 / S + k * F * 360.0 / T) for k in range(P) for j in range(S)]


def coverage(p, pts, el_deg, duration_s=86400, step_s=60, use_j2=True):
    if el_deg is None:   # линия не замыкается даже в зените
        n = len(pts)
        return {"continuousShare": 0.0, "meanAvailability": 0.0, "noCoverageShare": 100.0,
                "gapP99Min": duration_s / 60, "maxGapMin": duration_s / 60, "points": n}
    o = orbit(p["altitudeKm"], p["inclinationDeg"])
    ci = math.cos(p["inclinationDeg"] * D2R)
    si = math.sin(p["inclinationDeg"] * D2R)
    cos_lam = math.cos(central_angle(p["altitudeKm"], el_deg))
    sats = [(raan * D2R, u * D2R) for raan, u in walker(p)]
    node_rate = (o["raanDot"] if use_j2 else 0.0) - OMEGA_E   # узел в земной системе
    n_pts = len(pts)
    run = [0] * n_pts
    max_run = [0] * n_pts
    covered = [0] * n_pts
    units = [q["u"] for q in pts]
    steps = int(round(duration_s / step_s))
    for k in range(steps):
        t = k * step_s
        sv = []
        for raan0, u0 in sats:
            W = raan0 + node_rate * t
            u = u0 + o["n"] * t
            cw, sw, cu, su = math.cos(W), math.sin(W), math.cos(u), math.sin(u)
            sv.append((cw * cu - sw * su * ci, sw * cu + cw * su * ci, su * si))
        for idx in range(n_pts):
            px, py, pz = units[idx]
            vis = False
            for sx, sy, sz in sv:
                if px * sx + py * sy + pz * sz >= cos_lam:
                    vis = True
                    break
            if vis:
                covered[idx] += 1
                run[idx] = 0
            else:
                r = run[idx] + 1
                run[idx] = r
                if r > max_run[idx]:
                    max_run[idx] = r
    W = sum(q["w"] for q in pts)
    cont = sum(q["w"] for q, m in zip(pts, max_run) if m == 0) / W
    none = sum(q["w"] for q, c in zip(pts, covered) if c == 0) / W
    avail = sum(q["w"] * c / steps for q, c in zip(pts, covered)) / W
    gaps = sorted((m * step_s / 60.0, q["w"]) for q, m in zip(pts, max_run))
    acc, p99 = 0.0, gaps[-1][0]
    for g, w in gaps:
        acc += w
        if acc >= 0.99 * W - 1e-12:
            p99 = g
            break
    return {"continuousShare": 100 * cont, "meanAvailability": 100 * avail,
            "noCoverageShare": 100 * none, "gapP99Min": p99,
            "maxGapMin": gaps[-1][0], "points": n_pts}


# ---------------------------------------------------------------------------
# Самоконтроль эталона: числа, известные без этой программы
# ---------------------------------------------------------------------------
def self_checks():
    rows = []
    a_geo = (MU * (SIDEREAL_DAY_S / (2 * math.pi)) ** 2) ** (1 / 3)
    rows.append(("Радиус ГСО, км", a_geo, 42164.17, 0.05))
    rows.append(("Первая космическая скорость у поверхности, км/с",
                 math.sqrt(MU / R_KM), 7.909, 0.002))
    # солнечно-синхронная орбита: 700 км над экватором при наклонении 98,19° даёт +0,9856 °/сут
    o = orbit(R_EQ_KM + 700 - R_KM, 98.19)
    rows.append(("Прецессия ССО 700 км / 98,19°, °/сут", o["raanDotDegDay"], SSO_RATE_DEG_DAY, 0.002))
    rows.append(("Константа в формуле потерь, дБ (км, МГц)",
                 20 * math.log10(4 * math.pi * 1e6 / C_KM_S), 32.45, 0.005))
    rows.append(("Плотность шума при 290 К, дБм/Гц", 10 * math.log10(K_B * 290) + 30, -173.98, 0.005))
    rows.append(("Дальность в зените = высоте, км", slant_range(550, 90), 550.0, 1e-9))
    rows.append(("Дальность двумя способами, ε = 10°, h = 780 км",
                 slant_range(780, 10) - slant_range_cos(780, 10), 0.0, 1e-6))
    return rows


# ---------------------------------------------------------------------------
def build_cases(cfg, sets):
    """Сценарии общие с verify/run-app.js: verify/cases.json."""
    spec = json.load(open(os.path.join(HERE, "cases.json"), encoding="utf-8"))
    cases = {}
    for c in spec:
        p = dict(cfg["state"])
        if c.get("preset"):
            p.update(cfg["presets"][c["preset"]])
        p.update(c.get("set", {}))
        cases[c["id"]] = p
    for c in cases.values():
        for kv in sets:
            k, v = kv.split("=", 1)
            c[k] = v if k == "pattern" else float(v)
    return cases


def run(args):
    global FSPL_CONST_OVERRIDE
    FSPL_CONST_OVERRIDE = args.fspl_const
    cfg = read_config()
    cases = build_cases(cfg, args.set or [])
    if args.case:
        cases = {k: v for k, v in cases.items() if k in args.case}
    rings = read_russia()
    if args.grid == "app":
        g_lat, g_lon = cfg["grid"]["GRID_LAT"], cfg["grid"]["GRID_LON"]
        pts, area = grid_points(rings, g_lat["step"], g_lon["step"], g_lat["from"], g_lat["to"],
                                g_lon["from"], g_lon["to"], centers=False)
    else:
        dlat, dlon = (float(x) for x in args.grid.lower().split("x"))
        pts, area = grid_points(rings, dlat, dlon)
    result = {"constants": {"R_KM": R_KM, "R_EQ_KM": R_EQ_KM, "MU": MU, "J2": J2,
                            "OMEGA_E": OMEGA_E, "C_KM_S": C_KM_S, "K_B": K_B, "T0_K": T0_K},
              "config_constants": cfg["const"], "requirements": cfg["req"],
              "grid": {"spec": args.grid, "points": len(pts), "area_mkm2": area / 1e6},
              "self_checks": [list(r) for r in self_checks()], "cases": {}}
    for name, p in cases.items():
        st = static_report(p)
        entry = {"params": p, "static": st}
        if not args.no_coverage:
            t0 = time.time()
            cov = coverage(p, pts, st["el_work_deg"], step_s=args.step, use_j2=bool(p.get("useJ2", True)))
            cov["seconds"] = time.time() - t0
            entry["coverage"] = cov
            # то же покрытие по заявленному углу места, без связи с линией
            if st["el_work_deg"] != p["minElevationDeg"]:
                entry["coverage_geom_only"] = coverage(p, pts, p["minElevationDeg"], step_s=args.step,
                                                       use_j2=bool(p.get("useJ2", True)))
        result["cases"][name] = entry
    return result


def fmt(v, nd=3):
    if v is None:
        return "—"
    if isinstance(v, float):
        return ("{:." + str(nd) + "f}").format(v)
    return str(v)


def print_human(res):
    print("Независимый эталон «Собери группировку»")
    print("Сетка покрытия: {spec}, точек {points}, площадь России по сетке {area_mkm2:.2f} млн км²"
          .format(**res["grid"]))
    print("\nСамоконтроль эталона:")
    for name, got, ref, tol in res["self_checks"]:
        ok = abs(got - ref) <= tol
        print("  {:<55} {:>12.5f}  эталон {:>12.5f}  {}".format(name, got, ref, "ок" if ok else "НЕ СОШЛОСЬ"))
    for name, e in res["cases"].items():
        print("\n=== " + name + " ===")
        for k, v in e["static"].items():
            print("  {:<28} {}".format(k, fmt(v, 4)))
        if "coverage" in e:
            print("  покрытие (рабочий угол):", {k: round(v, 3) if isinstance(v, float) else v
                                               for k, v in e["coverage"].items()})
        if "coverage_geom_only" in e:
            print("  покрытие (заявленный угол):", {k: round(v, 3) if isinstance(v, float) else v
                                                  for k, v in e["coverage_geom_only"].items()})


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--json", action="store_true", help="вывести JSON")
    ap.add_argument("--case", action="append", help="id сценария из verify/cases.json (можно несколько)")
    ap.add_argument("--set", action="append", help="переопределить параметр: key=value")
    ap.add_argument("--grid", default="3x5", help="шаг сетки «широта x долгота», градусы, или app")
    ap.add_argument("--step", type=float, default=60.0, help="шаг по времени, с")
    ap.add_argument("--no-coverage", action="store_true", help="не считать покрытие")
    ap.add_argument("--fspl-const", type=float, default=None,
                    help="считать потери как 20·lg d + 20·lg f + const (например 32.44, как в приложении)")
    args = ap.parse_args(argv)
    res = run(args)
    if args.json:
        json.dump(res, sys.stdout, ensure_ascii=False, indent=1)
        print()
    else:
        print_human(res)


if __name__ == "__main__":
    main()

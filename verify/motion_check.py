#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Сверка движения спутников приложения с аналитическим пропагатором J2 (verify/j2_reference.py).

  python3 verify/motion_check.py                            версия terminal-redesign/
  python3 verify/motion_check.py --root terminal            другая версия (там поправки J2 к
                                                            движению по орбите нет, проверка не пройдёт)

Сравниваются положения одного спутника за 7 суток на четырёх орбитах. Чтобы сравнивать одно
и то же, у приложения берётся та же большая полуось, что у эталона: высота в приложении
отсчитывается от среднего радиуса Земли, h = a − 6371,0 км. Сравнение идёт в инерциальной
системе; угол поворота Земли в начальный момент на него не влияет.
Допуск 0,1 км за 7 суток: остаток дают немного разные μ и J2 у приложения и у эталона.

Отдельно печатается справка о соглашениях, которые проверкой не считаются: что будет, если
ввести в приложение ту же «высоту», что в STK, и где окажется Гринвич в реальную дату.
"""
import json
import math
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import j2_reference as J  # noqa: E402

OMEGA_E = 7.292115e-5
D = math.pi / 180
R_EQ_KM = J.EARTH_RADIUS_M / 1000
TIMES = [0, 900, 3600, 6 * 3600, 86400, 3 * 86400, 7 * 86400]
ORBITS = [  # a, км; i, °; Ω0, °; u0, °
    ("КА W_00_00 из примера хакатона", R_EQ_KM + 600, 85.0, 0.0, 0.0),
    ("550 км над экватором, 53°", R_EQ_KM + 550, 53.0, 0.0, 0.0),
    ("1200 км над экватором, 87,9°", R_EQ_KM + 1200, 87.9, 40.0, 123.0),
    ("780 км над экватором, 60°", R_EQ_KM + 780, 60.0, 200.0, 10.0),
]
TOL_KM = 0.1


def app_positions(root, orbits):
    out = subprocess.run(["node", os.path.join(HERE, "positions.js"), root, json.dumps(orbits)],
                         check=True, capture_output=True, text=True).stdout
    return json.loads(out)


def to_inertial(v, t):
    th = OMEGA_E * t
    c, s = math.cos(th), math.sin(th)
    return [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]]


def main():
    root = os.path.join(ROOT, "terminal-redesign")
    if "--root" in sys.argv:
        root = os.path.join(ROOT, sys.argv[sys.argv.index("--root") + 1])
    print(f"Проверяется версия: {os.path.relpath(root, ROOT)}/")
    probe = app_positions(root, [])
    re_app = probe["_RE"]
    req = [dict(id=str(k), h=a - re_app, i=i, raan0=W * D, u0=u * D, useJ2=True, times=TIMES)
           for k, (_, a, i, W, u) in enumerate(ORBITS)]
    same_h = [dict(id=str(k), h=a - R_EQ_KM, i=i, raan0=W * D, u0=u * D, useJ2=True, times=TIMES)
              for k, (_, a, i, W, u) in enumerate(ORBITS)]
    app = app_positions(root, req)
    app_h = app_positions(root, same_h)

    ok = True
    print("\nРасхождение положения при одинаковой большой полуоси, км")
    print(f"  {'орбита':<34}" + "".join(f"{lbl:>10}" for lbl in ("15 мин", "1 ч", "6 ч", "1 сут", "3 сут", "7 сут")))
    worst_h = {}
    for k, (name, a, i, W, u) in enumerate(ORBITS):
        row, row_h = [], []
        for n, t in enumerate(TIMES):
            ref = J.to_eci(J.propagate([a * 1000, 0.0, 0.0, W * D, i * D, u * D], t))
            ref = [x / 1000 for x in ref]
            row.append(math.dist(ref, to_inertial(app[str(k)][n], t)))
            row_h.append(math.dist(ref, to_inertial(app_h[str(k)][n], t)))
        worst_h[name] = row_h
        good = max(row) <= TOL_KM
        ok &= good
        print(f"  {name:<34}" + "".join(f"{x:10.3f}" for x in row[1:]) + ("   совпало" if good else "   РАСХОДИТСЯ"))

    print(f"\nСправка: если ввести в программу ту же высоту, что в STK (от экватора), полуось будет на "
          f"{R_EQ_KM - re_app:.2f} км меньше, и расхождение, км, станет таким:")
    for name, row in worst_h.items():
        print(f"  {name:<34}" + "".join(f"{x:10.1f}" for x in row[1:]))
    jd = 2461222.5   # 2026-07-01 00:00 UTC, эпоха примеров хакатона
    era = (0.7790572732640 + 1.00273781191135448 * (jd - 2451545.0)) % 1.0 * 360
    print(f"Справка: в программе в момент t = 0 гринвичский меридиан смотрит на ось X. В реальную дату "
          f"2026-07-01 00:00 UTC угол поворота Земли {era:.1f}°, поэтому картинку на конкретный момент "
          f"с STK сравнивать нельзя без общей эпохи.")
    print("\nИтог:", "движение совпадает с пропагатором J2" if ok else "ЕСТЬ РАСХОЖДЕНИЯ")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()

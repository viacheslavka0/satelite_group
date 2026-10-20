#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Сравнение приложения с независимым эталоном.

  python3 verify/compare.py            таблица в консоль и в verify/out/compare.md

Три прогона эталона:
  A — точные формулы, своя грубая сетка 3° × 5° (центры ячеек, плоская проверка контура);
  B — точные формулы, сетка приложения 1,5° × 2,5° (узлы): отделяет алгоритм от сетки;
  C — как B, но потери на трассе по записи приложения «+ 32,44»: если расхождение
      исчезает, его причина — константа, а не алгоритм.
Приложение запускается через node verify/run-app.js.
"""
import argparse
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import independent as I  # noqa: E402


def run_ref(grid, fspl_const=None):
    ns = argparse.Namespace(set=None, case=None, grid=grid, step=60.0, no_coverage=False,
                            fspl_const=fspl_const)
    return I.run(ns)


def run_app():
    out = subprocess.run(["node", os.path.join(HERE, "run-app.js")], check=True,
                         capture_output=True, text=True).stdout
    return json.loads(out)


# (величина, единица, эталон, приложение, допуск, знаков)
def static_rows(st, app):
    t, z, e, m = app["top"], app["zenith"], app["edge"], app["metrics"]
    R_app = 6371.0087714
    return [
        ("Период обращения", "мин", st["period_min"], t["periodMin"], 1e-4, 4),
        ("Орбитальная скорость", "км/с", st["velocity_km_s"], t["speedKmS"], 1e-5, 5),
        ("Прецессия узла от J2", "°/сут", st["raanDot_deg_day"], t["nodalDegPerDay"], 1e-3, 4),
        ("Угловой радиус зоны, по заявленному ε", "°", st["footprint_angle_deg"], t["declaredLambdaDeg"], 1e-4, 4),
        ("Линейный радиус зоны, по заявленному ε", "км", st["footprint_radius_km"],
         t["declaredLambdaDeg"] * 3.141592653589793 / 180 * R_app, 0.05, 2),
        ("Угол места, где запас = 0", "°", st["el_margin0_deg"], t["workingElevationDeg"], 1e-3, 3),
        ("Рабочий угол места", "°", st["el_work_deg"], t["effectiveElevationDeg"], 1e-3, 3),
        ("Угловой радиус зоны, по рабочему ε", "°", st.get("footprint_work_angle_deg"), t["lambdaDeg"], 1e-4, 4),
        ("Линейный радиус зоны, по рабочему ε", "км", st.get("footprint_work_radius_km"), m["footprintRadiusKm"], 0.05, 2),
        ("Наклонная дальность на краю", "км", st["slant_edge_km"], e["distanceKm"], 1e-3, 3),
        ("Потери на трассе в зените", "дБ", st["fspl_zenith_db"], z["pathLossDb"], 1e-3, 4),
        ("Потери на трассе на краю", "дБ", st["fspl_edge_db"], e["pathLossDb"], 1e-3, 4),
        ("Системная шумовая температура", "К", st["tsys_K"], e["noiseTempK"], 1e-6, 3),
        ("Плотность шума N₀", "дБм/Гц", st["n0_dbm_hz"], e["n0DbmHz"], 1e-6, 4),
        ("Мощность шума в полосе", "дБм", st["noise_dbm"], e["noiseDbm"], 1e-6, 4),
        ("Мощность на входе, зенит", "дБм", st["prx_zenith_dbm"], z["rxPowerDbm"], 1e-3, 4),
        ("Мощность на входе, край", "дБм", st["prx_edge_dbm"], e["rxPowerDbm"], 1e-3, 4),
        ("ОСШ в зените", "дБ", st["snr_zenith_db"], z["snrDb"], 1e-3, 4),
        ("ОСШ на краю", "дБ", st["snr_edge_db"], e["snrDb"], 1e-3, 4),
        ("Запас в зените", "дБ", st["margin_zenith_db"], m["zenithMarginDb"], 1e-3, 4),
        ("Запас на краю", "дБ", st["margin_edge_db"], m["edgeMarginDb"], 1e-3, 4),
        ("G/T", "дБ/К", st["g_over_t_db_k"], t["gOverTDbK"], 1e-6, 4),
        ("Задержка в одну сторону, край", "мс", st["delay_edge_ms"], t["delayMsOneWay"], 1e-5, 5),
        ("Доплер на краю (по заявленному ε)", "кГц", st["doppler_edge_khz"], t["dopplerKHzEdge"], 1e-4, 4),
    ]


COV_KEYS = [("continuousShare", "Непрерывная связь", "% площади", 2),
            ("meanAvailability", "Средняя доступность", "% времени", 2),
            ("noCoverageShare", "Площадь без связи", "%", 2),
            ("gapP99Min", "Перерыв на 99 % площади", "мин", 1),
            ("maxGapMin", "Наибольший перерыв", "мин", 1)]

# Допуски для покрытия заданы до сравнения, из природы прогона:
#   на той же сетке алгоритм обязан совпасть до округления (0,01 п.п., 0 мин);
#   на вдвое более грубой сетке ждём согласия порядка веса нескольких граничных точек.
COV_TOL_SAME = {"continuousShare": 0.01, "meanAvailability": 0.01, "noCoverageShare": 0.01,
                "gapP99Min": 0.0, "maxGapMin": 0.0}
COV_TOL_COARSE = {"continuousShare": 3.0, "meanAvailability": 1.0, "noCoverageShare": 3.0,
                  "gapP99Min": 2.0, "maxGapMin": 1e9}


def fmt(v, nd):
    if v is None:
        return "—"
    return ("{:." + str(nd) + "f}").format(v).replace("-", "−")


def verdict(diff, tol, diff_c=None):
    if diff is None:
        return "—"
    if abs(diff) <= tol:
        return "совпало"
    if diff_c is not None and abs(diff_c) <= tol:
        return "расходится: причина — константа 32,44"
    return "**РАСХОДИТСЯ**"


def main():
    A = run_ref("3x5")
    B = run_ref("app")
    C = run_ref("app", fspl_const=32.44)
    app = run_app()
    titles = {c["id"]: c["title"] for c in json.load(open(os.path.join(HERE, "cases.json"), encoding="utf-8"))}

    out = []
    w = out.append
    w("# Сравнение приложения с независимым эталоном\n")
    w("Создано `python3 verify/compare.py`. Эталон: `verify/independent.py`, приложение: "
      "`node verify/run-app.js`. Прогоны эталона: A — своя сетка 3° × 5° "
      f"({A['grid']['points']} точек), B — сетка приложения ({B['grid']['points']} точек), "
      "C — сетка приложения и константа 32,44 в потерях, как в приложении.\n")
    w("Самоконтроль эталона: " + ", ".join(
        "{} — {}".format(r[0], "ок" if abs(r[1] - r[2]) <= r[3] else "НЕТ") for r in A["self_checks"]) + ".\n")

    for cid, a_case in A["cases"].items():
        ap = app["cases"][cid]
        st, st_c = a_case["static"], C["cases"][cid]["static"]
        w(f"\n## {titles.get(cid, cid)}\n")
        w("| Величина | Эталон | Приложение | Расхождение | Допуск | Вердикт |")
        w("|---|---:|---:|---:|---:|---|")
        rows_c = {r[0]: r for r in static_rows(st_c, ap)}
        for name, unit, ref, got, tol, nd in static_rows(st, ap):
            diff = None if ref is None or got is None else got - ref
            rc = rows_c[name]
            diff_c = None if rc[2] is None or rc[3] is None else rc[3] - rc[2]
            w(f"| {name}, {unit} | {fmt(ref, nd)} | {fmt(got, nd)} | {fmt(diff, max(nd, 4)) if diff is not None else '—'} "
              f"| {tol:g} | {verdict(diff, tol, diff_c)} |")

        w("")
        w("| Покрытие | Эталон A (3°×5°) | Эталон B (сетка прил.) | Эталон C (B + 32,44) | Приложение "
          "| Вердикт A | Вердикт B | Вердикт C |")
        w("|---|---:|---:|---:|---:|---|---|---|")
        for key, label, unit, nd in COV_KEYS:
            va = a_case["coverage"][key]
            vb = B["cases"][cid]["coverage"][key]
            vc = C["cases"][cid]["coverage"][key]
            got = ap["metrics"][key]
            va_v = "диагностика" if key == "maxGapMin" else verdict(got - va, COV_TOL_COARSE[key])
            w(f"| {label}, {unit} | {fmt(va, nd)} | {fmt(vb, nd)} | {fmt(vc, nd)} | {fmt(got, nd)} "
              f"| {va_v} | {verdict(got - vb, COV_TOL_SAME[key], got - vc)} | "
              f"{verdict(got - vc, COV_TOL_SAME[key])} |")
        req = ", ".join("{} {}".format(r["key"], "да" if r["pass"] else "нет") for r in ap["requirements"])
        w(f"\nТЗ по приложению: {req}.")

    text = "\n".join(out) + "\n"
    os.makedirs(os.path.join(HERE, "out"), exist_ok=True)
    open(os.path.join(HERE, "out", "compare.md"), "w", encoding="utf-8").write(text)
    sys.stdout.write(text)


if __name__ == "__main__":
    main()

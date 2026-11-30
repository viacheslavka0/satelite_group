# -*- coding: utf-8 -*-
"""
Аналитический пропагатор J2 — эталон движения спутника для verify/motion_check.py.

Повторяет логику пропагатора из учебных материалов хакатона «Сигнал» (propagateJ2 и
elements2eci, автор А. Харлан, 2023), на чистом Python без numpy:
  - вековые поправки от J2 к долготе узла, аргументу перицентра и средней аномалии
    (Vallado, Fundamentals of Astrodynamics and Applications, 2013, ур. 9-37, 9-39, 9-41);
  - уравнение Кеплера, переход к истинной аномалии;
  - перевод элементов в инерциальную систему поворотом Z-X-Z.
Константы — как в тех материалах (метры): экваториальный радиус WGS84, μ = 3,986004415e14,
J2 = 1,75553e25 / μ / R² (≈ 1,0826e-3).
Шестой элемент — аргумент широты u (а не средняя аномалия), как в тех материалах.
Два отличия от оригинала, на результат не влияющие: уравнение Кеплера решается до 1e-12 рад
(там до 1e-5, для круговых орбит это одно и то же), а поворот Z-X-Z записан готовой формулой
через u = ν + ω; с матрицей angle2dcmFast из материалов она совпадает до 1e-16.
"""
import math

EARTH_RADIUS_M = 6378137.0
EARTH_GM = 3.986004415e+14
J2 = 1.75553e25 / EARTH_GM / EARTH_RADIUS_M ** 2


def rates(sma, ecc, inc):
    """Среднее движение и вековые скорости ω̇, Ω̇, Ṁ, рад/с."""
    p = sma * (1 - ecc ** 2)
    n = math.sqrt(EARTH_GM / sma ** 3)
    k = n * EARTH_RADIUS_M ** 2 * J2 / p ** 2
    return {"n": n,
            "argp": 0.75 * k * (4 - 5 * math.sin(inc) ** 2),
            "raan": -1.5 * k * math.cos(inc),
            "mean": n - 0.75 * k * math.sqrt(1 - ecc ** 2) * (3 * math.sin(inc) ** 2 - 2)}


def propagate(el, dt):
    """el = [a (м), e, ω, Ω, i, u] (рад) на момент 0 -> те же элементы через dt секунд."""
    sma, ecc, argp0, raan0, inc, u0 = el
    r = rates(sma, ecc, inc)
    nu0 = u0 - argp0
    den = 1 + ecc * math.cos(nu0)
    E0 = math.atan2(math.sqrt(1 - ecc ** 2) * math.sin(nu0) / den, (ecc + math.cos(nu0)) / den)
    M = E0 - ecc * math.sin(E0) + r["mean"] * dt
    E = M
    for _ in range(1000):
        E1 = M + ecc * math.sin(E)
        if abs(E1 - E) <= 1e-12:
            E = E1
            break
        E = E1
    nu = math.atan2(math.sqrt(1 - ecc ** 2) * math.sin(E), math.cos(E) - ecc)
    argp = argp0 + r["argp"] * dt
    tau = 2 * math.pi
    return [sma, ecc, argp % tau, (raan0 + r["raan"] * dt) % tau, inc, (nu + argp) % tau]


def to_eci(el):
    """Элементы -> положение в инерциальной системе, м."""
    a, ecc, w, Om, inc, u = el
    nu = u - w
    p = a * (1 - ecc ** 2)
    r = p / (1 + ecc * math.cos(nu))
    # поворот из плоскости орбиты: R3(−Ω) · R1(−i) · R3(−ω)
    cO, sO, ci, si = math.cos(Om), math.sin(Om), math.cos(inc), math.sin(inc)
    cu, su = math.cos(u), math.sin(u)
    return [r * (cO * cu - sO * su * ci), r * (sO * cu + cO * su * ci), r * su * si]

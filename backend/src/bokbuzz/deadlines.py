"""Ordinære frister. Rapportering og betaling følger utbetalingsdatoen."""

from datetime import date, timedelta


def next_workday(due: date) -> date:
    """Første norske arbeidsdag fra og med datoen. Særskilte utsettelser må håndteres separat."""
    y = due.year
    a = y % 19
    b, c = divmod(y, 100)
    d, e = divmod(b, 4)
    g = (b - (b + 8) // 25 + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    delta = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * delta) // 451
    month, day = divmod(h + delta - 7 * m + 114, 31)
    easter = date(y, month, day + 1)
    holidays = {(1, 1), (5, 1), (5, 17), (12, 25), (12, 26)}
    while due.weekday() >= 5 or (due.month, due.day) in holidays or (due - easter).days in (-3, -2, 1, 39, 50):
        due += timedelta(days=1)
    return due


def a_melding_due(paid: date) -> date:
    return next_workday(date(paid.year + (paid.month == 12), paid.month % 12 + 1, 5))


def withholding_due(paid: date) -> date | None:
    return next_workday(paid + timedelta(days=1)) if paid.year >= 2026 else None


def aga_due(year: int, term: int) -> date:
    return next_workday(date(year + (term == 6), (2 * term) % 12 + 1, 15))

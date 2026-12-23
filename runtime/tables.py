# Works out the numbers in runtime/tables.h with 60 digits:   python3 runtime/tables.py > runtime/tables.h     (needs mpmath)
from mpmath import mp, mpf, ln, exp, pi, atan, sin, cos, sqrt, floor, nint, chebyfit, frexp, ldexp
mp.dps = 60
F = lambda x: float(x).hex() if x else '0.0'
def bits(x, n): m, e = frexp(mpf(x)); return ldexp(nint(ldexp(m, n)), e - n)          # x with only n binary digits
def pair(x): h = mpf(float(x)); return h, mpf(float(x - h))
def two(x): return '{ %s, %s }' % tuple(F(v) for v in pair(x))
def table(name, kind, rows, n): return 'static const %s %s[%d] = {\n%s\n};' % (kind, name, len(rows), '\n'.join('  ' + ' '.join(r + ',' for r in rows[i:i + n]) for i in range(0, len(rows), n)))
out = ['// Made by tables.py. A pair { h, l } stands for the sum of both, which has twice the digits of a float.']
c = lambda name, x: out.append('#define %s %s' % (name, F(x)))

# e^x = 2^(k/32) * e^r
c('EXP_INV', 32 / ln(2)); h = bits(ln(2) / 32, 34); c('EXP_H', h); c('EXP_L', ln(2) / 32 - h); out.append(table('EXP_T', 'rt_two', [two(mpf(2) ** (mpf(j) / 32)) for j in range(32)], 2))

# ln(2^k * m) = k * ln 2 - ln(inv) + ln(m * inv). The table is about m from 0.7057 to 1.4114 in 64 steps, and the step around 1 has inv = 1
OFF = 0x3FE6955500000000; out.append('#define LN_OFF 0x%Xull' % OFF); h = floor(ln(2) * 2 ** 42) / mpf(2) ** 42; c('LN2_H', h); c('LN2_L', ln(2) - h); rows = []; worst = mpf(0)
import struct
real = lambda u: mpf(struct.unpack('<d', struct.pack('<Q', u))[0])
for i in range(64):
    lo, hi = real(OFF + (i << 46)), real(OFF + (i + 1 << 46))
    inv = mpf(1) if lo <= 1 < hi else nint(2048 / (lo + hi)) / 1024; worst = max(worst, abs(lo * inv - 1), abs(hi * inv - 1)); v = -ln(inv); h = nint(v * 2 ** 42) / mpf(2) ** 42; rows.append('{ %s, %s, %s }' % (F(inv), F(h), F(v - h)))
out.append(table('LN_T', 'rt_ln_row', rows, 1)); assert worst < 0.0105, worst

# x = n * pi/2 + r: four pieces of pi/2, the first three with 33 digits, so that n times a piece is exact for n up to 2^20; and the digits of 2/pi for larger x
c('TWO_PI', 2 / pi); rest = pi / 2
for k in range(4): p = bits(rest, 33) if k < 3 else rest; c('PIO2_%d' % (k + 1), p); rest -= p
out.append('static const rt_two PIO2 = %s, PIO4 = %s, PI = %s;' % (two(pi / 2), two(pi / 4), two(pi)))
mp.dps = 500; q = int(floor(2 / pi * mpf(2) ** 1216)); mp.dps = 60; out.append(table('TWO_PI_BITS', 'u64', ['0ull'] + ['0x%016Xull' % (q >> 64 * (18 - i) & (1 << 64) - 1) for i in range(19)], 4))

# sin r = r + r^3 * S(r^2) and cos r = 1 - r^2/2 + r^4 * C(r^2), for r up to pi/4: polynomials that spread their error evenly
z = (pi / 4) ** 2 * mpf('1.0001'); small = mpf(10) ** -12
S = lambda x: (sin(sqrt(x)) / sqrt(x) - 1) / x if x > small else -mpf(1) / 6 + x / 120; C = lambda x: (cos(sqrt(x)) - 1 + x / 2) / x ** 2 if x > small else mpf(1) / 24 - x / 720
for name, f, n in (('SIN', S, 7), ('COS', C, 7)):
    co, err = chebyfit(f, [0, z], n, error=True); assert err < mpf(2) ** -58, (name, err)
    for k, v in enumerate(reversed(co)): c('%s_%d' % (name, k + 1), v)
out.append(table('ATAN_T', 'rt_two', [two(atan(mpf(j) / 16)) for j in range(17)], 2))
print('\n'.join(out))

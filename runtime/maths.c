// sin, cos, tan, exp, ln, pow and atan2, part of rt.c.
// We bring our own, because those of a C library, a browser and Node differ in the last digit, and then one program would print different numbers in different places.
// These use nothing but float arithmetic, which every machine does exactly alike. A result is off by less than 0.9 of its last digit, and that of tan by less than 1: at most 0.95 in 18 million values (tests/maths.mjs measures it).
typedef struct { f64 h, l; } rt_two; // stands for h + l: a float, and what was rounded off, so twice the digits
typedef struct { f64 inv, h, l; } rt_ln_row;
#include "tables.h"
#define rt_inf __builtin_inf()
#define rt_nan __builtin_nan("")
static inline f64 rt_real(u64 u) { f64 x; memcpy(&x, &u, 8); return x; }
static inline f64 rt_pow2(i32 e) { return rt_real((u64)(e + 1023) << 52); } // for e from -1022 to 1023
static inline rt_two rt_sum(f64 a, f64 b) { f64 s = a + b, t = s - a; return (rt_two){ s, (a - (s - t)) + (b - t) }; } // exact
static inline rt_two rt_tidy(f64 a, f64 b) { f64 s = a + b; return (rt_two){ s, b - (s - a) }; } // the same for |a| > |b|
static inline rt_two rt_prod(f64 a, f64 b) { // exact as well, as long as nothing gets too large or too small: each factor is cut into halves
  f64 p = a * b, c = a * 134217729.0, ah = c - (c - a), al = a - ah, d = b * 134217729.0, bh = d - (d - b), bl = b - bh; return (rt_two){ p, ((ah * bh - p) + ah * bl + al * bh) + al * bl };
}
static inline rt_two rt_quot(rt_two a, rt_two b) { f64 i = 1.0 / b.h, q = a.h * i; rt_two p = rt_prod(q, b.h); return rt_tidy(q, (((a.h - p.h) - p.l) + a.l - q * b.l) * i); } // a first guess, and what is still missing

// e^(h + l) for h from -746 to 710: 2^(k/32) from the table, times e^r for a very small r
static inline f64 rt_raise(f64 h, f64 l) {
  f64 z = h * EXP_INV + 0x1.8p52; i32 k = (i32)(u32)rt_bits(z); z -= 0x1.8p52; f64 r = ((h - z * EXP_H) - z * EXP_L) + l, p = r + r * r * (0.5 + r * (1.0 / 6 + r * (1.0 / 24 + r * (1.0 / 120 + r * (1.0 / 720)))));
  rt_two t = EXP_T[k & 31]; f64 y = t.h + (t.l + t.h * p); k >>= 5; return k > 1023 ? y * 0x1p1023 * rt_pow2(k - 1023) : k < -1022 ? y * rt_pow2(k + 200) * 0x1p-200 : y * rt_pow2(k);
}
RT(rt_exp) f64 rt_exp(f64 x) { return x < 710.0 && x > -746.0 ? rt_raise(x, 0.0) : x < 0 ? 0.0 : x + rt_inf; }

// cuts a positive x into 2^k * m and finds the row for m. Then ln x = k * ln 2 + row + ln(1 + r), and r is exact as a pair
static inline rt_two rt_near1(f64 x, i32 *k, rt_ln_row *t) {
  u64 u = rt_bits(x); *k = 0; if (UNLIKELY(u < 0x0010000000000000ull)) { u = rt_bits(x * 0x1p52); *k = -52; }
  u64 d = u - LN_OFF; *t = LN_T[d >> 46 & 63]; *k += (i32)((i64)d >> 52); u -= d & 0xFFF0000000000000ull; f64 m = rt_real(u), h = rt_real(u & 0xFFFFFFFF00000000ull); return rt_sum(h * t->inv - 1.0, (m - h) * t->inv);
}
RT(rt_ln) f64 rt_ln(f64 x) {
  if (UNLIKELY(!(x > 0 && x < rt_inf))) return x == 0 ? -rt_inf : x < 0 ? rt_nan : x;
  i32 k; rt_ln_row t; rt_two r = rt_near1(x, &k, &t); rt_two s = rt_tidy(k * LN2_H + t.h, r.h); f64 z = r.h;
  return s.h + (s.l + r.l + (k * LN2_L + t.l) + z * z * (-0.5 + z * (1.0 / 3 + z * (-1.0 / 4 + z * (1.0 / 5 + z * (-1.0 / 6 + z * (1.0 / 7 + z * (-1.0 / 8))))))));
}
RT(rt_pow) f64 rt_pow(f64 x, f64 y) {
  if (y == 0 || x == 1) return 1.0; if (x != x || y != y) return x + y; f64 a = __builtin_fabs(x), b = __builtin_fabs(y);
  int whole = b >= 0x1p53 || (f64)(i64)b == b, odd = whole && b < 0x1p53 && ((i64)b & 1), minus = odd && (rt_bits(x) >> 63); if (x < 0 && a < rt_inf && !whole) return rt_nan;
  if (a == 1) return minus ? -1.0 : 1.0; f64 big = minus ? -rt_inf : rt_inf, none = minus ? -0.0 : 0.0;
  if (a == 0 || a == rt_inf || b > 0x1p65) return (a > 1) == (y > 0) ? big : none; if (b < 0x1p-65) return 1.0;
  i32 k; rt_ln_row t; rt_two r = rt_near1(a, &k, &t); rt_two s = rt_sum(k * LN2_H + t.h, r.h), q = rt_prod(r.h, r.h); rt_two v = rt_sum(s.h, -0.5 * q.h); f64 z = r.h; // ln a with 20 digits, so that the power still has 17
  f64 l = v.l + s.l - 0.5 * q.l + (r.l - z * r.l) + (k * LN2_L + t.l) + z * z * z * (1.0 / 3 + z * (-1.0 / 4 + z * (1.0 / 5 + z * (-1.0 / 6 + z * (1.0 / 7 + z * (-1.0 / 8 + z * (1.0 / 9 + z * (-1.0 / 10))))))));
  v = rt_tidy(v.h, l); s = rt_prod(y, v.h); s.l += y * v.l; if (s.h > 710.0) return big; if (s.h < -746.0) return none; f64 w = rt_raise(s.h, s.l); return minus ? -w : w;
}

// x as n quarter turns and a rest of at most one half of a quarter turn
static inline void rt_mul_wide(u64 a, u64 b, u64 *h, u64 *l) { u64 c = (u32)a * (u64)(u32)b, d = (a >> 32) * (u32)b + (c >> 32), e = (u32)a * (b >> 32) + (u32)d; *h = (a >> 32) * (b >> 32) + (d >> 32) + (e >> 32); *l = e << 32 | (u32)c; }
static __attribute__((noinline, unused)) rt_two rt_far_turns(f64 x, i32 *n) { // for x from 2^20 on: only 192 digits of 2/pi matter, because the ones before them add whole turns
  u64 u = rt_bits(x), m = (u & 0xFFFFFFFFFFFFFull) | 1ull << 52, w[3], h, g, p0, p1, p2; i32 s = (i32)(u >> 52 & 2047) - 1075 - 2 + 64, i = s >> 6, k = s & 63;
  for (int j = 0; j < 3; j++) w[j] = k ? TWO_PI_BITS[i + j] << k | TWO_PI_BITS[i + j + 1] >> (64 - k) : TWO_PI_BITS[i + j];
  rt_mul_wide(m, w[2], &h, &p0); rt_mul_wide(m, w[1], &g, &p1); p1 += h; p2 = m * w[0] + g + (p1 < h);
  *n = (i32)((p2 + (1ull << 61)) >> 62); p2 -= (u64)*n << 62; int minus = (int)(p2 >> 63); if (minus) { p0 = ~p0 + 1; p1 = ~p1 + !p0; p2 = ~p2 + (!p0 && !p1); }
  i32 z = 0; if (!p2) { p2 = p1; p1 = p0; p0 = 0; z = 64; } if (!p2) return (rt_two){ 0.0, 0.0 }; k = __builtin_clzll(p2); z += k; if (k) { p2 = p2 << k | p1 >> (64 - k); p1 = p1 << k | p0 >> (64 - k); }
  rt_two f = { (f64)(p2 >> 11) * rt_pow2(-51 - z), (f64)((p2 << 53 | p1 >> 11) >> 11) * rt_pow2(-104 - z) }, r = rt_prod(f.h, PIO2.h); r = rt_tidy(r.h, r.l + f.h * PIO2.l + f.l * PIO2.h);
  if (minus) { r.h = -r.h; r.l = -r.l; } if (u >> 63) { r.h = -r.h; r.l = -r.l; *n = -*n; } return r;
}
static inline rt_two rt_turns(f64 x, i32 *n) {
  if (__builtin_fabs(x) < 0x1p20) {
    f64 z = x * TWO_PI + 0x1.8p52; *n = (i32)(u32)rt_bits(z); z -= 0x1.8p52; rt_two a = rt_sum(x - z * PIO2_1, -(z * PIO2_2)), b = rt_sum(a.h, -(z * PIO2_3)); return rt_tidy(b.h, b.l + a.l - z * PIO2_4);
  }
  if (x - x != 0) { *n = 0; return (rt_two){ rt_nan, 0.0 }; } return rt_far_turns(x, n);
}
static inline rt_two rt_sin_part(rt_two r) { f64 z = r.h * r.h; return (rt_two){ r.h, r.h * z * (SIN_1 + z * (SIN_2 + z * (SIN_3 + z * (SIN_4 + z * (SIN_5 + z * (SIN_6 + z * SIN_7)))))) + r.l * (1.0 - 0.5 * z) }; }
static inline rt_two rt_cos_part(rt_two r) { rt_two z = rt_prod(r.h, r.h); rt_two w = rt_tidy(1.0, -0.5 * z.h); w.l += z.h * z.h * (COS_1 + z.h * (COS_2 + z.h * (COS_3 + z.h * (COS_4 + z.h * (COS_5 + z.h * (COS_6 + z.h * COS_7)))))) - 0.5 * z.l - r.h * r.l; return w; }
static inline f64 rt_wave(rt_two r, i32 n) { rt_two w = n & 1 ? rt_cos_part(r) : rt_sin_part(r); f64 y = w.h + w.l; return n & 2 ? -y : y; }
RT(rt_sin) f64 rt_sin(f64 x) { if (__builtin_fabs(x) < 0x1p-27) return x; i32 n; rt_two r = rt_turns(x, &n); return rt_wave(r, n); }
RT(rt_cos) f64 rt_cos(f64 x) { i32 n; rt_two r = rt_turns(x, &n); return rt_wave(r, n + 1); }
RT(rt_tan) f64 rt_tan(f64 x) {
  if (__builtin_fabs(x) < 0x1p-27) return x; i32 n; rt_two r = rt_turns(x, &n), s = rt_sin_part(r), c = rt_cos_part(r); s = rt_tidy(s.h, s.l); c = rt_tidy(c.h, c.l); if (n & 1) { rt_two t = s; s = (rt_two){ -c.h, -c.l }; c = t; }
  s = rt_quot(s, c); return s.h + s.l;
}

// the angle of the point (x, y): atan of the smaller over the larger side, from the nearest sixteenth, then turned to where the point is
RT(rt_atan2) f64 rt_atan2(f64 y, f64 x) {
  if (x != x || y != y) return x + y; int left = (int)(rt_bits(x) >> 63), down = (int)(rt_bits(y) >> 63); f64 a = __builtin_fabs(y), b = __builtin_fabs(x), t; rt_two g; int steep = a > b; if (steep) { t = a; a = b; b = t; }
  if (b == 0) g = (rt_two){ 0.0, 0.0 }; else if (a == rt_inf) g = PIO4;
  else {
    if (b > 0x1p900) { a *= 0x1p-200; b *= 0x1p-200; } else if (b < 0x1p-700) { a *= 0x1p300; b *= 0x1p300; }
    f64 q = a / b; if (q < 0x1p-60) g = (rt_two){ q, 0.0 };
    else { // atan(a/b) = atan(c) + atan((a - c*b) / (b + c*a)). As c has at most 5 digits, its products with the halves of a and b are exact
      i32 j = (i32)(q * 16.0 + 0.5); f64 c = j * 0.0625, ah = rt_real(rt_bits(a) & ~0xFFFFFFFFull), bh = rt_real(rt_bits(b) & ~0xFFFFFFFFull);
      rt_two d = rt_tidy(b, c * ah); d = rt_tidy(d.h, d.l + c * (a - ah)); rt_two u = rt_quot(rt_sum(a - c * bh, -(c * (b - bh))), d); f64 z = u.h * u.h; rt_two s = rt_tidy(ATAN_T[j].h, u.h); g = rt_tidy(s.h, s.l + ATAN_T[j].l + u.l + u.h * z * (-1.0 / 3 + z * (1.0 / 5 + z * (-1.0 / 7 + z * (1.0 / 9 + z * (-1.0 / 11))))));
    }
  }
  if (steep) { rt_two s = rt_tidy(PIO2.h, -g.h); g = (rt_two){ s.h, s.l + PIO2.l - g.l }; } if (left) { rt_two s = rt_tidy(PI.h, -g.h); g = (rt_two){ s.h, s.l + PI.l - g.l }; } t = g.h + g.l; return down ? -t : t;
}

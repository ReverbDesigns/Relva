// The native half of maths.mjs. Measures sin, cos, tan, exp, ln, pow and atan2 against a library with twice the digits, and writes every value it tried to a file, so that WebAssembly can be compared bit for bit.
#include RUNTIME
#ifdef __APPLE__ // there is no library with twice the digits. What is left are the special values, the exact powers, and the same bits as WebAssembly, whose digits were measured on other systems
typedef f64 Q;
#define MEASURED 0
#define fabsq fabs
#define sinq sin
#define cosq cos
#define tanq tan
#define expq exp
#define logq log
#define powq pow
#define atan2q atan2
#else
#include <quadmath.h>
typedef __float128 Q;
#define MEASURED 1
#endif
 static u64 S; static FILE *out; static long bad;
static u64 rnd(void) { S ^= S << 13; S ^= S >> 7; S ^= S << 17; return S; } static f64 part(void) { return (f64)(rnd() >> 11) * 0x1p-53; } static f64 any(void) { for (;;) { f64 x = rt_real(rnd()); if (x - x == 0) return x; } }
static f64 off(f64 got, Q want) { // by how many units of the last digit
  if (!MEASURED) return 0; f64 w = (f64)want; if (w != w || w - w != 0) return got == w || (got != got && w != w) ? 0 : 1e9; if (got - got != 0) return 1e9; int e; frexp(w, &e); return (f64)(fabsq((Q)got - want) / (Q)ldexp(1.0, (e < -1021 ? -1021 : e) - 53));
}
static void put(i32 f, f64 x, f64 y, f64 r) { f64 k = f; fwrite(&k, 8, 1, out); fwrite(&x, 8, 1, out); fwrite(&y, 8, 1, out); fwrite(&r, 8, 1, out); }
static f64 own(i32 f, f64 x, f64 y) { switch (f) { case 0: return rt_sin(x); case 1: return rt_cos(x); case 2: return rt_tan(x); case 3: return rt_exp(x); case 4: return rt_ln(x); case 5: return rt_pow(x, y); default: return rt_atan2(x, y); } }
static Q quad(i32 f, Q x, Q y) { switch (f) { case 0: return sinq(x); case 1: return cosq(x); case 2: return tanq(x); case 3: return expq(x); case 4: return logq(x); case 5: return powq(x, y); default: return atan2q(x, y); } }
static f64 clib(i32 f, f64 x, f64 y) { switch (f) { case 0: return sin(x); case 1: return cos(x); case 2: return tan(x); case 3: return exp(x); case 4: return log(x); case 5: return pow(x, y); default: return atan2(x, y); } }
#define LIMIT(f) ((f) == 2 ? 1.0 : 0.9) // tan divides one rounded value by another, so it comes closer to the next digit than the others
static const char *NAME[] = { "sin", "cos", "tan", "exp", "ln", "pow", "atan2" };
static void odd(i32 f, f64 x, f64 y) { // special values: the sign of a zero, infinity and "no number" have to be as in C, and everything else within one digit of the library with twice the digits
  f64 a = own(f, x, y), b = clib(f, x, y); if (b != 0 && b - b == 0) b = (f64)quad(f, x, y); // for ordinary numbers, some C libraries for Windows are far off
  put(f, x, y, a); int ok = b != b ? a != a : rt_bits(a) == rt_bits(b); if (!ok && a - a == 0 && b - b == 0 && (a > 0) == (b > 0) && a != 0 && b != 0) { i64 d = (i64)rt_bits(a) - (i64)rt_bits(b); ok = !MEASURED || (d >= -1 && d <= 1); }
  if (!ok && bad++ < 10) printf("FAIL %s(%.17g, %.17g) = %.17g, and in C %.17g\n", NAME[f], x, y, a, b);
}
int main(int c, char **v) {
  S = strtoull(v[1], 0, 10) * 0x9E3779B97F4A7C15ull | 1; long n = atol(v[2]); out = fopen(v[3], "wb"); f64 most = 0; long tried = 0;
  for (int g = 0; g < 21; g++) { // seven functions, three ranges each: everyday, large or near 1, and any float at all
    i32 f = g / 3; f64 worst = 0, wx = 0, wy = 0; for (long i = 0; i < n; i++) {
      f64 x, y = 0, p = part(), q = part(); switch (g) { case 9: x = p * 1455.5 - 745.5; break; case 10: x = p * 2 - 1; break; case 11: x = (p - 0.5) * exp(q * 60 - 40); break; case 12: x = p * 100; break; case 13: x = 0.97 + p * 0.06; break; case 14: x = fabs(any()); break;
        case 15: x = p * 20; y = q * 40 - 20; break; case 16: x = 0.999 + p * 0.002; y = (q - 0.5) * 1.4e6; break; case 17: x = fabs(any()); y = (q - 0.5) * 3; break; case 18: x = p * 2 - 1; y = q * 2 - 1; break; case 19: x = p * 0.1; y = q; break; case 20: x = any(); y = any(); break; default: x = g % 3 == 0 ? p * 8 - 4 : g % 3 == 1 ? p * 2097152 : any(); }
      f64 r = own(f, x, y), d = off(r, quad(f, x, y)); put(f, x, y, r); tried++; if (d > worst) { worst = d; wx = x; wy = y; }
    }
    if (worst > LIMIT(f) && bad++ < 10) printf("FAIL %s(%.17g, %.17g) is off by %.3g of its last digit\n", NAME[f], wx, wy, worst); if (worst > most && worst < 1e9) most = worst;
  }
  f64 V[] = { 0.0, 1.0, 0.5, 2.0, 3.0, 7.0, 1.5, 0.1, 10.0, 1e15, 1e22, 0x1p-1074, 0x1.ffffffffffffep-1023, 0x1p-1022, 0x1.fffffffffffffp1023, INFINITY, 1e-300, 1e300, 0x1p-27, 0x1.fffffffffffffp-28, 0x1p20, 0x1.fffffffffffffp19, 0x1p53, 0x1.fffffffffffffp52, 0x1p63, 0x1p64, 0x1p65, 0x1.0000000000001p65, 0x1p-65, 0x1.fffffffffffffp-66, 0x1.fffffffffffffp-1, 0x1.0000000000001p0, 709.782712893384, 709.7827128933841, 710.0, 745.1332191019411, 745.1332191019412, 746.0, 1023.0, 1024.0, 1074.0, 1075.0, 1076.0, 3.141592653589793, 1.5707963267948966, 0.7853981633974483, 6.283185307179586, 0x1p900, 0x1.0000000000001p900, 0x1p-700, 0x1.fffffffffffffp-701, 0x1p-60, 0.0625, 0.03125, 0.09375, NAN };
  int m = sizeof V / 8; for (int i = 0; i < 2 * m; i++) for (i32 f = 0; f < 7; f++) for (int j = 0; j < (f < 5 ? 1 : 2 * m); j++) odd(f, i < m ? V[i] : -V[i - m], f < 5 ? 0.0 : j < m ? V[j] : -V[j - m]);
  for (int e = -1074; e < 1024; e++) for (i32 f = 0; f < 6; f++) odd(f, ldexp(1.0 + part(), e), 0.5); for (int i = 1; i < 3000; i++) for (i32 f = 0; f < 3; f++) odd(f, i * 1.5707963267948966, 0.0);
  // angles that are almost exactly a whole number of quarter turns, where every digit of the reduction counts: up to 2^60 turns, and the worst floats of all
  for (i32 f = 0; f < 3; f++) for (int i = 0; i < 4000; i++) { f64 x = i == 0 ? ldexp(5319372648326541.0, 255) : i == 1 ? ldexp(6381956970095103.0, 797) : (f64)(rnd() >> (4 + i % 44)) * 1.5707963267948966, r = own(f, x, 0), d = off(r, quad(f, x, 0)); put(f, x, 0, r); if (d > LIMIT(f) && bad++ < 10) printf("FAIL %s(%.17g) is off by %.3g of its last digit\n", NAME[f], x, d); }
  long exact = 0; for (i64 b = 2; b < 3000; b++) { unsigned __int128 p = b; for (int e = 2; (p *= b) >> 100 == 0; e++) { f64 r = (f64)p; if ((unsigned __int128)r != p) continue; exact++; if (rt_pow((f64)b, e) != r && bad++ < 10) printf("FAIL pow(%ld, %d) should be exact\n", (long)b, e); } }
  fclose(out); printf("%ld %.2f %ld %ld\n", tried, most, exact, bad); return 0;
}

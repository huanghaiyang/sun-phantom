#include <cmath>
#include <complex>
#include <cstdio>
#include <vector>
using cd = std::complex<double>;
using namespace std;

static cd lentzDn(cd z, int N) {
  cd zinv = 2.0 / z;
  cd alpha = ((double)N + 0.5) * zinv;
  cd aj = -((double)N + 1.5) * zinv;
  cd a1 = aj + 1.0 / alpha, a2 = aj;
  cd ratio = a1 / a2, run = alpha * ratio;
  int g = 0;
  while (std::abs(std::abs(ratio) - 1.0) > 1e-12 && g++ < 2000) {
    aj = zinv - aj;
    a1 = 1.0 / a1 + aj;
    a2 = 1.0 / a2 + aj;
    ratio = a1 / a2;
    zinv *= -1.0;
    run = ratio * run;
  }
  return -(double)N / z + run;
}

int main() {
  double x = 1.0, mRe = 1.33, mImag = 1e-6;
  cd m(mRe, mImag), mx = m * x;
  int nmax = (int)(x + 4.05 * std::cbrt(x) + 2.0);

  std::vector<cd> D(nmax + 2, cd(0, 0));
  cd last = lentzDn(mx, nmax + 1);
  printf("lentz D_%d = %f%+fi\n", nmax + 1, last.real(), last.imag());
  for (int n = nmax + 1; n >= 2; n--) {
    last = (double)n / mx - 1.0 / (last + (double)n / mx);
    D[n - 1] = last;
  }
  printf("D1 = %f%+fi (expect ~1.2232)\n", D[1].real(), D[1].imag());

  double az = std::abs(cd(x, 0));
  int nstart = (int)std::max((double)nmax, az) + 25 + (int)(1.5 * std::sqrt(az));
  std::vector<cd> psi(nstart + 2, cd(0, 0));
  psi[nstart] = 1e-50;
  for (int n = nstart; n >= 1; n--) {
    psi[n - 1] = (2.0 * n + 1.0) / cd(x, 0) * psi[n] - psi[n + 1];
    if (std::abs(psi[n - 1]) > 1e200)
      for (int k = n - 1; k <= nstart; k++) psi[k] /= 1e200;
  }
  cd p0 = std::sin(cd(x, 0)), p1 = std::sin(cd(x, 0)) / x - std::cos(cd(x, 0));
  cd scale = (std::abs(p1) > std::abs(p0)) ? p1 / psi[1] : p0 / psi[0];
  for (int k = 0; k <= nmax; k++) psi[k] *= scale;
  printf("psi0=%.6f psi1=%.6f psi2=%.8f psi3=%.10f\n", psi[0].real(), psi[1].real(),
         psi[2].real(), psi[3].real());

  double sx = std::sin(x), cx = std::cos(x);
  cd chiPrev(cx, 0), chiCur(cx / x + sx, 0);
  for (int n = 1; n <= 3; n++) {
    cd xiPrev = psi[n - 1] + cd(0, 1) * chiPrev;
    cd xiCur = psi[n] + cd(0, 1) * chiCur;
    cd t = D[n] / m + (double)n / x;
    cd a = (t * psi[n] - psi[n - 1]) / (t * xiCur - xiPrev);
    t = D[n] * m + (double)n / x;
    cd b = (t * psi[n] - psi[n - 1]) / (t * xiCur - xiPrev);
    printf("n=%d a=%f%+fi b=%f%+fi\n", n, a.real(), a.imag(), b.real(), b.imag());
    cd chiNext = (2.0 * n + 1.0) / x * chiCur - chiPrev;
    chiPrev = chiCur;
    chiCur = chiNext;
  }
  printf("expect a1=0.015304+0.122759i b1=0.000266+0.016297i\n");
}

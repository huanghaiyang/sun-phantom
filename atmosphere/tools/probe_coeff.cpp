// 开发探针：与 miepython 对照，定位小尺寸参数下的系数误差。
#include "atmo/mie.h"
#include <complex>
#include <cstdio>
#include <vector>
using namespace atmo;
using cd = std::complex<double>;

int main() {
  for (double x : {1.0, 5.0}) {
    double mRe = 1.33, mImag = 1e-6;
    cd m(mRe, mImag), mx = m * x;
    int nmax = (int)std::ceil(x + 4.0 * std::cbrt(x) + 2.0);
    int nstart = nmax + 15;
    std::vector<cd> D(nstart + 2, cd(0, 0));
    for (int n = nstart; n >= 1; n--) D[n] = mx / (double)(n + 1) - 1.0 / (D[n + 1] + mx / (double)(n + 1));
    std::printf("x=%.1f nmax=%d D1=%f%+fi\n", x, nmax, D[1].real(), D[1].imag());
    // 用精确闭式核对 D1
    cd z = mx;
    cd psi1 = std::sin(z) / z - std::cos(z);
    cd psi0 = std::sin(z);
    cd psi1p = psi0 - psi1 / z;
    std::printf("   exact D1=%f%+fi\n", (psi1p / psi1).real(), (psi1p / psi1).imag());

    std::vector<cd> psi(nmax + 2), xi(nmax + 2);
    psi[0] = std::sin(cd(x, 0));
    psi[1] = std::sin(cd(x, 0)) / x - std::cos(cd(x, 0));
    xi[0] = std::sin(cd(x, 0)) - cd(0, 1) * std::cos(cd(x, 0));
    xi[1] = (std::sin(cd(x, 0)) / x - std::cos(cd(x, 0))) -
            cd(0, 1) * (std::cos(cd(x, 0)) / x + std::sin(cd(x, 0)));
    for (int n = 1; n <= nmax; n++) {
      psi[n + 1] = (2.0 * n + 1.0) / x * psi[n] - psi[n - 1];
      xi[n + 1] = (2.0 * n + 1.0) / x * xi[n] - xi[n - 1];
    }
    for (int n = 1; n <= 3 && n <= nmax; n++) {
      cd an = ((D[n] / m + (double)n / x) * psi[n] - psi[n - 1]) /
              ((D[n] / m + (double)n / x) * xi[n] - xi[n - 1]);
      cd bn = ((m * D[n] + (double)n / x) * psi[n] - psi[n - 1]) /
              ((m * D[n] + (double)n / x) * xi[n] - xi[n - 1]);
      std::printf("   n=%d a=%f%+fi b=%f%+fi |a|=%.4f |b|=%.4f\n", n, an.real(), an.imag(),
                  bn.real(), bn.imag(), std::abs(an), std::abs(bn));
    }
  }
}

// 开发探针：用角向积分独立验证不对称因子，同时导出相函数采样。
#include "atmo/mie.h"
#include <cstdio>
#include <complex>
#include <vector>
using namespace atmo;
using cd = std::complex<double>;

static void coeffs(double x, double mRe, double mImag, std::vector<cd>& a, std::vector<cd>& b, double& qsca) {
  int nmax = (int)std::ceil(x + 4.0 * std::cbrt(x) + 2.0);
  cd m(mRe, mImag), mx = m * x;
  int nstart = nmax + 15;
  std::vector<cd> D(nstart + 2, cd(0, 0));
  for (int n = nstart; n >= 1; n--) D[n] = mx / (double)(n + 1) - 1.0 / (D[n + 1] + mx / (double)(n + 1));
  std::vector<cd> psi(nmax + 2), xi(nmax + 2);
  psi[0] = std::sin(cd(x, 0));
  psi[1] = std::sin(cd(x, 0)) / cd(x, 0) - std::cos(cd(x, 0));
  xi[0] = std::sin(cd(x, 0)) - cd(0, 1) * std::cos(cd(x, 0));
  xi[1] = (std::sin(cd(x, 0)) / cd(x, 0) - std::cos(cd(x, 0))) -
          cd(0, 1) * (std::cos(cd(x, 0)) / cd(x, 0) + std::sin(cd(x, 0)));
  for (int n = 1; n <= nmax; n++) {
    psi[n + 1] = (2.0 * n + 1.0) / cd(x, 0) * psi[n] - psi[n - 1];
    xi[n + 1] = (2.0 * n + 1.0) / cd(x, 0) * xi[n] - xi[n - 1];
  }
  a.assign(nmax + 1, cd(0, 0));
  b.assign(nmax + 1, cd(0, 0));
  double s = 0;
  for (int n = 1; n <= nmax; n++) {
    cd an = ((D[n] / m + (double)n / x) * psi[n] - psi[n - 1]) /
            ((D[n] / m + (double)n / x) * xi[n] - xi[n - 1]);
    cd bn = ((m * D[n] + (double)n / x) * psi[n] - psi[n - 1]) /
            ((m * D[n] + (double)n / x) * xi[n] - xi[n - 1]);
    a[n] = an; b[n] = bn;
    s += (2.0 * n + 1.0) * (std::norm(an) + std::norm(bn));
  }
  qsca = 2.0 / (x * x) * s;
}

static double gAngular(double x, double mRe, double mImag, int NA = 6000) {
  std::vector<cd> a, b;
  double qsca = 0;
  coeffs(x, mRe, mImag, a, b, qsca);
  int nmax = (int)a.size() - 1;
  double gsum = 0, wsum = 0;
  for (int i = 0; i < NA; i++) {
    // θ 用三次方聚类，前向峰（θ<1/x）也能采到
    double u = (i + 0.5) / NA;
    double theta = PI * u * u * u;
    double dtheta = PI * 3.0 * u * u / NA;
    double mu = std::cos(theta);
    std::vector<double> pi(nmax + 2, 0.0), tau(nmax + 2, 0.0);
    pi[1] = 1.0;
    cd S1(0, 0), S2(0, 0);
    for (int n = 1; n <= nmax; n++) {
      double nn = n;
      if (n > 1) pi[n] = ((2 * nn - 1) * mu * pi[n - 1] - nn * pi[n - 2]) / (nn - 1);
      tau[n] = nn * mu * pi[n] - (nn + 1) * (n > 1 ? pi[n - 1] : 0.0);
      double c = (2 * nn + 1) / (nn * (nn + 1));
      S1 += c * (a[n] * pi[n] + b[n] * tau[n]);
      S2 += c * (a[n] * tau[n] + b[n] * pi[n]);
    }
    double p = (std::norm(S1) + std::norm(S2)) / (2.0 * PI * x * x * qsca);
    double dOmega = 2.0 * PI * std::sin(theta) * dtheta;
    gsum += p * mu * dOmega;
    wsum += p * dOmega;
  }
  return gsum / std::max(1e-30, wsum);
}

int main() {
  for (double x : {1.0, 5.0, 10.0, 50.0, 200.0, 1000.0}) {
    MieResult m = mieSphere(x, 1.33, 1e-6);
    double g2 = gAngular(x, 1.33, 1e-6);
    std::printf("x=%7.1f qext=%.4f qsca=%.4f gFormula=%.4f gAngular=%.4f\n", x, m.qext, m.qsca, m.g, g2);
  }
}

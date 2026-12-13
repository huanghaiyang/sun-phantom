// 米氏散射：球形粒子、复折射率、对数正态粒径分布。
//
// 数值方法（Wiscombe / Bohren–Huffman / Lentz）：
//   · ψ_n 用 Miller 下行递推（ψ 是衰减解，上行递推在 n>|z| 后会被 χ_n 污染）
//   · χ_n 上行递推（它是增长解，上行才是稳定方向），ξ_n = ψ_n + iχ_n
//   · D_n = ψ_n'/ψ_n 用 Lentz 连分式做种子再下行，避免从 0 起跳时的振荡
// 校验基准：miepython 3.4（x=1, m=1.33 → Qext=0.0939；x=200 → 2.0556, g=0.8755）
#include "atmo/mie.h"

namespace atmo {

using cd = std::complex<double>;

namespace {

// Lentz 连分式求 D_N(z)
cd lentzDn(cd z, int N) {
  cd zinv = 2.0 / z;
  cd alpha = (static_cast<double>(N) + 0.5) * zinv;
  cd aj = -(static_cast<double>(N) + 1.5) * zinv;
  cd alphaJ1 = aj + 1.0 / alpha;
  cd alphaJ2 = aj;
  cd ratio = alphaJ1 / alphaJ2;
  cd runratio = alpha * ratio;
  int guard = 0;
  while (std::abs(std::abs(ratio) - 1.0) > 1e-12 && guard++ < 2000) {
    aj = zinv - aj;
    alphaJ1 = 1.0 / alphaJ1 + aj;
    alphaJ2 = 1.0 / alphaJ2 + aj;
    ratio = alphaJ1 / alphaJ2;
    zinv *= -1.0;
    runratio = ratio * runratio;
  }
  return -static_cast<double>(N) / z + runratio;
}

// D[k] = ψ_k'(z)/ψ_k(z)，k = 1..nmax
void logarithmicDerivatives(cd z, int nmax, std::vector<cd>& D) {
  D.assign(nmax + 2, cd(0, 0));
  cd last = lentzDn(z, nmax + 1);       // D_{nmax+1}
  for (int n = nmax + 1; n >= 2; n--) {
    // 关系式 D_{k-1} = k/z − 1/(D_k + k/z)，所以本次算出的是 D_{n-1}
    last = static_cast<double>(n) / z - 1.0 / (last + static_cast<double>(n) / z);
    D[n - 1] = last;
  }
}

// ψ_0..ψ_nstop（Miller 下行 + 用 sin z / cos z 定标）
void psiDownwards(cd z, int nstop, std::vector<cd>& psi) {
  double az = std::abs(z);
  int nstart = static_cast<int>(std::max(static_cast<double>(nstop), az)) + 25 +
               static_cast<int>(1.5 * std::sqrt(az));
  psi.assign(nstart + 2, cd(0, 0));
  psi[nstart] = 1e-50;
  for (int n = nstart; n >= 1; n--) {
    psi[n - 1] = (2.0 * n + 1.0) / z * psi[n] - psi[n + 1];
    if (std::abs(psi[n - 1]) > 1e200) {
      for (int k = n - 1; k <= nstart; k++) psi[k] /= 1e200;
    }
  }
  cd psi0 = std::sin(z);
  cd psi1 = std::sin(z) / z - std::cos(z);
  cd scale = (std::abs(psi1) > std::abs(psi0)) ? psi1 / psi[1] : psi0 / psi[0];
  for (int k = 0; k <= nstop; k++) psi[k] *= scale;
}

}  // namespace

MieResult mieSphere(double x, double mRe, double mImag) {
  MieResult out;
  if (!(x > 1e-6)) return out;
  const cd m(mRe, std::max(0.0, mImag));
  const cd mx = m * x;
  const int nmax = std::max(2, static_cast<int>(x + 4.05 * std::cbrt(x) + 2.0));

  std::vector<cd> D;
  logarithmicDerivatives(mx, nmax, D);
  std::vector<cd> psi;
  psiDownwards(cd(x, 0), nmax, psi);

  // χ_0 = cos x，χ_1 = cos x / x + sin x（ξ_n = ψ_n + iχ_n）
  const double sx = std::sin(x), cx = std::cos(x);
  cd chiPrev = cd(cx, 0);
  cd chiCur = cd(cx / x + sx, 0);

  double qext = 0, qsca = 0;
  std::vector<cd> a(nmax + 1), b(nmax + 1);
  for (int n = 1; n <= nmax; n++) {
    const double nf = static_cast<double>(n);
    cd xiPrev = psi[n - 1] + cd(0, 1) * chiPrev;
    cd xiCur = psi[n] + cd(0, 1) * chiCur;
    cd t = D[n] / m + nf / x;
    a[n] = (t * psi[n] - psi[n - 1]) / (t * xiCur - xiPrev);
    t = D[n] * m + nf / x;
    b[n] = (t * psi[n] - psi[n - 1]) / (t * xiCur - xiPrev);
    qext += (2.0 * nf + 1.0) * (a[n].real() + b[n].real());
    qsca += (2.0 * nf + 1.0) * (std::norm(a[n]) + std::norm(b[n]));
    // χ 上行递推
    cd chiNext = (2.0 * nf + 1.0) / x * chiCur - chiPrev;
    chiPrev = chiCur;
    chiCur = chiNext;
  }
  const double x2 = x * x;
  out.qext = std::max(0.0, qext * 2.0 / x2);
  out.qsca = clampd(qsca * 2.0 / x2, 0.0, out.qext);

  double gsum = 0;
  for (int n = 1; n <= nmax; n++) {
    const double nf = static_cast<double>(n);
    if (n < nmax) {
      cd c1 = a[n] * std::conj(a[n + 1]) + b[n] * std::conj(b[n + 1]);
      gsum += (nf * (nf + 2.0) / (nf + 1.0)) * c1.real();
    }
    cd c2 = a[n] * std::conj(b[n]);
    gsum += ((2.0 * nf + 1.0) / (nf * (nf + 1.0))) * c2.real();
  }
  out.g = out.qsca > 1e-12 ? clampd(gsum * 4.0 / (x2 * out.qsca), -0.99, 0.99) : 0.0;
  return out;
}
MieResult miePolydisperse(double lambdaNm, double nReal, double nImag,
                          SizeDistribution dist, int nodes) {
  MieResult acc;
  const double lm = lambdaNm * 1e-9;
  const double rEff = std::max(1e-4, dist.rEffUm) * 1e-6;
  const double s = std::max(1.01, dist.sigmaG);
  double wsum = 0, ext = 0, sca = 0, g = 0;
  // 对数正态分布：r = r_eff · exp(√2·lnσ_g·t)，在 t∈[-2.5,2.5] 上取矩形节点
  for (int i = 0; i < nodes; i++) {
    double t = -2.5 + 5.0 * (i + 0.5) / nodes;
    double r = rEff * std::exp(std::sqrt(2.0) * std::log(s) * t);
    double w = std::exp(-0.5 * t * t);
    double x = 2.0 * PI * r / lm;
    if (x < 1e-6) continue;
    MieResult m = mieSphere(x, nReal, nImag);
    double area = PI * r * r;
    ext += w * m.qext * area;
    sca += w * m.qsca * area;
    g += w * m.qsca * area * m.g;
    wsum += w * area;
  }
  if (wsum <= 0) return acc;
  acc.qext = ext / wsum;
  acc.qsca = sca / wsum;
  acc.g = sca > 1e-30 ? g / sca : 0.0;
  return acc;
}

double extinctionCoefficient(double lambdaNm, double nReal, double nImag,
                             SizeDistribution dist, double numberDensity,
                             MieResult* out) {
  MieResult m = miePolydisperse(lambdaNm, nReal, nImag, dist);
  double rEff = std::max(1e-4, dist.rEffUm) * 1e-6;
  double sigma = m.qext * PI * rEff * rEff;
  if (out) *out = m;
  return sigma * numberDensity;
}

double hgPhase(double cosTheta, double g) {
  double g2 = g * g;
  double denom = std::pow(std::max(1e-6, 1.0 + g2 - 2.0 * g * cosTheta), 1.5);
  return (1.0 - g2) / (4.0 * PI * denom);
}

double csPhase(double cosTheta, double g) {
  double g2 = g * g;
  double num = 3.0 * (1.0 - g2) * (1.0 + cosTheta * cosTheta);
  double den = 8.0 * PI * (2.0 + g2) *
               std::pow(std::max(1e-6, 1.0 + g2 - 2.0 * g * cosTheta), 1.5);
  return num / den;
}

double rayleighPhase(double cosTheta) {
  return 3.0 / (16.0 * PI) * (1.0 + cosTheta * cosTheta);
}

}  // namespace atmo

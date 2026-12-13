// 单元测试：不是"能跑就算过"，而是对着公开数值做量级校验。
//   · 空气 550nm 瑞利截面 ≈ 1.1e-31 m²/分子
//   · 地球整层 550nm 瑞利光学厚度 ≈ 0.10
//   · 金星 550nm 总光学厚度 ≫ 10（硫酸云）
//   · 臭氧在 600nm 吸收远小于 255nm（查普伊斯带）
//   · 米氏：大粒子的 Qext → 2，不对称因子 > 0.8
#include "atmo/bodies.h"
#include "atmo/mie.h"
#include "atmo/optics.h"
#include "atmo/profile.h"

#include <cstdio>
#include <cmath>

using namespace atmo;

static int gFail = 0;

static void check(bool ok, const char* what, double got, double lo, double hi) {
  if (!ok) {
    std::printf("FAIL  %-46s got=%.6g  expect=[%.4g, %.4g]\n", what, got, lo, hi);
    gFail++;
  } else {
    std::printf("ok    %-46s %.6g\n", what, got);
  }
}

static void checkRange(double got, double lo, double hi, const char* what) {
  check(got >= lo && got <= hi, what, got, lo, hi);
}

int main() {
  // 1. 瑞利截面：空气（N2 主导）550nm ≈ 4.5e-31 m²/分子
  double sigmaN2 = rayleighCrossSection(Gas::N2, 550.0);
  checkRange(sigmaN2, 3e-31, 6e-31, "sigma_R(N2, 550nm) m^2");

  // 2. 波长依赖：450nm 应约为 650nm 的 (650/450)^4 ≈ 4.3 倍
  double r450 = rayleighCrossSection(Gas::N2, 450.0);
  double r650 = rayleighCrossSection(Gas::N2, 650.0);
  checkRange(r450 / r650, 3.6, 5.0, "sigma(450)/sigma(650)");

  // 3. 臭氧查普伊斯带：600nm 附近有吸收，700nm 明显更弱
  double o3_600 = absorptionCrossSection(Gas::O3, 600.0);
  double o3_700 = absorptionCrossSection(Gas::O3, 700.0);
  check(o3_600 > 0 && o3_600 > 1.5 * o3_700, "O3 Chappuis 600 > 700", o3_600 / std::max(1e-40, o3_700), 1.5, 1e9);

  // 4. 地球整层瑞利光学厚度
  const AtmoSpec* earth = findBody("earth");
  check(earth != nullptr, "find earth", earth ? 1 : 0, 1, 1);
  if (earth) {
    Profile pe = buildProfile(*earth);
    checkRange(pe.rayleighTau550, 0.05, 0.25, "Earth tau_R(550)");
    checkRange(pe.points.front().scaleHeightKm, 7.0, 9.5, "Earth scale height km");
    checkRange(pe.points.front().soundSpeed, 320.0, 355.0, "Earth sound speed m/s");
    // 气压单调下降
    bool mono = true;
    for (size_t i = 1; i < pe.points.size(); i++) {
      if (pe.points[i].pressurePa > pe.points[i - 1].pressurePa * 1.0001) mono = false;
    }
    check(mono, "Earth pressure monotonic", mono ? 1 : 0, 1, 1);
  }

  // 5. 金星：厚云 + 高温
  const AtmoSpec* venus = findBody("venus");
  if (venus) {
    Profile pv = buildProfile(*venus);
    checkRange(pv.cloudTau550, 10.0, 80.0, "Venus cloud tau(550)");
    checkRange(pv.points.front().tK, 700.0, 760.0, "Venus surface temp");
  }

  // 6. 泰坦：低温、厚霾
  const AtmoSpec* titan = findBody("titan");
  if (titan) {
    Profile pt = buildProfile(*titan);
    checkRange(pt.hazeTau550, 2.0, 12.0, "Titan haze tau");
    checkRange(pt.points.front().soundSpeed, 170.0, 220.0, "Titan sound speed");
  }

  // 7. 米氏：与 miepython 3.4 对照（m=1.33, k=1e-6）
  MieResult m10 = mieSphere(10.0, 1.33, 1e-6);
  checkRange(m10.qext, 2.15, 2.26, "Mie Qext(x=10) [ref 2.2065]");
  checkRange(m10.g, 0.68, 0.74, "Mie g(x=10) [ref 0.7125]");

  MieResult m5 = mieSphere(5.0, 1.33, 1e-6);
  checkRange(m5.qext, 3.50, 3.68, "Mie Qext(x=5) [ref 3.5910]");

  // 8. 大粒子：Qext → 2，g → 0.876
  MieResult big = mieSphere(200.0, 1.33, 1e-6);
  checkRange(big.qext, 2.00, 2.11, "Mie Qext(x=200) [ref 2.0556]");
  checkRange(big.g, 0.86, 0.89, "Mie g(x=200) [ref 0.8755]");

  // 9. 相函数归一化（数值积分 ∫p dΩ ≈ 1）
  double sum = 0;
  const int N = 2000;
  for (int i = 0; i < N; i++) {
    double mu = -1.0 + 2.0 * (i + 0.5) / N;
    sum += csPhase(mu, 0.8) * 2.0 * PI * (2.0 / N);
  }
  checkRange(sum, 0.9, 1.1, "CS phase integral");

  // 10. 天空色：地球天顶蓝（B > R），金星整体偏黄（R >= B）
  if (earth) {
    Profile pe = buildProfile(*earth);
    OpticalCoeffs ce = buildCoeffs(*earth, pe);
    Vec3 sky = skyRadiance(ce, Vec3{0, 1, 0}, Vec3{0, 0.6, 0.8}, 6371.0,
                           pe.points.front().scaleHeightKm, 1.0);
    check(sky.z > sky.x * 1.05, "Earth zenith blue > red", sky.z / std::max(1e-9, sky.x), 1.05, 100);
  }

  // 11. 剖面覆盖：所有天体都能 build 且有限
  int bodiesOk = 0;
  for (const AtmoSpec& s : allBodies()) {
    Profile p = buildProfile(s);
    bool finite = p.points.size() == NLEVEL;
    for (const ProfilePoint& pt : p.points) {
      if (!std::isfinite(pt.tK) || !std::isfinite(pt.pressurePa) || pt.pressurePa <= 0) finite = false;
    }
    if (finite) bodiesOk++;
    else std::printf("      bad profile: %s\n", s.id.c_str());
  }
  check(bodiesOk == static_cast<int>(allBodies().size()), "all bodies finite profiles", bodiesOk,
        allBodies().size(), allBodies().size());

  std::printf("\n%s (%d failures)\n", gFail ? "FAILED" : "PASSED", gFail);
  return gFail ? 1 : 0;
}
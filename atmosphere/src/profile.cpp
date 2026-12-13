#include "atmo/profile.h"

#include <cstdio>

namespace atmo {

namespace {

// 分段线性温度插值；节点之外：地面侧取首节点，顶部按平流层顶斜率外推后钳到 60K
double interpTemp(const std::vector<TempKnot>& knots, double zKm, double tSurface) {
  if (knots.empty()) return tSurface;
  if (zKm <= knots.front().zKm) return knots.front().tK;
  for (size_t i = 1; i < knots.size(); i++) {
    if (zKm <= knots[i].zKm) {
      double span = std::max(1e-6, knots[i].zKm - knots[i - 1].zKm);
      double t = (zKm - knots[i - 1].zKm) / span;
      return lerp(knots[i - 1].tK, knots[i].tK, t);
    }
  }
  // 顶部外推：用最后一段的斜率，最多延 3 个节点跨度
  const TempKnot& a = knots[knots.size() - 2 >= 0 ? knots.size() - 2 : 0];
  const TempKnot& b = knots.back();
  double slope = (b.tK - a.tK) / std::max(1e-6, b.zKm - a.zKm);
  double dz = std::min(zKm - b.zKm, 3.0 * std::max(1.0, b.zKm - a.zKm));
  return clampd(b.tK + slope * dz, 40.0, 4000.0);
}

// 双原子/多原子自由度 → 绝热指数
double gammaOf(Gas g) {
  switch (g) {
    case Gas::He: case Gas::Ne: case Gas::Ar: case Gas::Kr: case Gas::Xe:
      return 1.667;
    case Gas::CO2: case Gas::CH4: case Gas::N2O: case Gas::C2H2:
    case Gas::C2H6: case Gas::SO2: case Gas::H2S: case Gas::NH3:
    case Gas::H2O: case Gas::O3: case Gas::NO2: case Gas::HCN:
    case Gas::OCS: case Gas::PH3: case Gas::Cl2: case Gas::HCl: case Gas::HF:
      return 1.30;
    default:
      return 1.40;
  }
}

}  // namespace

double meanMolarMass(const double vmr[NGAS]) {
  double sum = 0, mass = 0;
  for (int i = 0; i < NGAS; i++) {
    double v = std::max(0.0, vmr[i]);
    sum += v;
    mass += v * gasMolarMass(static_cast<Gas>(i));
  }
  if (sum <= 1e-12) return 28.97;
  // 归一化：允许输入不是严格 1.0（外行星大气常按 0.98 给）
  return mass / sum;
}

double soundSpeed(double tempK, double molarMassGmol) {
  double m = std::max(1.0, molarMassGmol) * 1e-3;
  // 用一个保守的 γ：多原子大气（金星/泰坦）实际声速比双原子低约 8%
  double gamma = molarMassGmol > 35.0 ? 1.32 : 1.40;
  return std::sqrt(gamma * R_GAS * std::max(10.0, tempK) / m);
}

double zonalWind(const AtmoSpec& spec, double zKm) {
  if (spec.windMax <= 0) return 0.0;
  double peak = std::max(1.0, spec.windAltKm);
  double x = zKm / peak;
  // 峰值在 windAltKm，地面 30%，顶部指数衰减
  double base = 0.30 + 0.70 * std::exp(-sq((x - 1.0) * 1.6));
  return spec.windMax * base * std::exp(-std::max(0.0, zKm - peak * 2.0) / (peak * 6.0));
}

void vmrAt(const AtmoSpec& spec, double zKm, double out[NGAS]) {
  for (int i = 0; i < NGAS; i++) out[i] = std::max(0.0, spec.vmr[i]);
  // 云层内：凝结成分按饱和蒸汽压/总压削减（简化，但有物理依据）
  double pTotal = std::exp(-zKm / 12.0) * std::max(1.0, spec.surfacePressurePa);
  for (const CloudDeck& c : spec.clouds) {
    if (c.species == Condensate::None) continue;
    if (zKm < c.baseKm || zKm > c.topKm) continue;
    Gas g = Gas::H2O;
    switch (c.species) {
      case Condensate::Water: g = Gas::H2O; break;
      case Condensate::Ammonia: g = Gas::NH3; break;
      case Condensate::Methane: g = Gas::CH4; break;
      case Condensate::SulfuricAcid: g = Gas::SO2; break;
      case Condensate::SO2Frost: g = Gas::SO2; break;
      case Condensate::CO2Ice: g = Gas::CO2; break;
      default: continue;
    }
    double psat = saturationPressure(c.species, interpTemp(spec.tempKnots, zKm, spec.tempSurfaceK));
    double cap = psat / std::max(1.0, pTotal);
    out[static_cast<int>(g)] = std::min(out[static_cast<int>(g)], cap);
  }
}

double atmosphereTopKm(const AtmoSpec& spec) {
  if (spec.stellarTeffK > 0) return std::max(20.0, spec.topAltitudeKm);
  double top = std::max(5.0, spec.topAltitudeKm);
  if (!spec.tempKnots.empty()) top = std::max(top, spec.tempKnots.back().zKm * 1.2);
  return top;
}

Profile buildProfile(const AtmoSpec& spec) {
  Profile p;
  p.id = spec.id;
  p.name = spec.name;
  p.surfaceRadiusKm = spec.surfaceRadiusKm;
  p.topAltitudeKm = atmosphereTopKm(spec);
  p.points.resize(NLEVEL);

  const double top = p.topAltitudeKm;
  double pPrev = spec.surfacePressurePa;
  double tPrev = spec.tempSurfaceK;

  for (int i = 0; i < NLEVEL; i++) {
    double u = static_cast<double>(i) / (NLEVEL - 1);
    // 近地加密：u² 分布，前 10 层覆盖 1% 高度
    double zKm = top * u * u;
    double tK = spec.stellarTeffK > 0
                    ? lerp(spec.stellarTeffK, spec.stellarTeffK * 0.72, std::pow(u, 0.6))
                    : interpTemp(spec.tempKnots, zKm, spec.tempSurfaceK);

    double vmr[NGAS];
    vmrAt(spec, zKm, vmr);
    double molar = meanMolarMass(vmr);

    double dz = (i == 0) ? 0.0 : (zKm - (p.points[i - 1].zKm));
    double pressure;
    if (i == 0) {
      pressure = spec.surfacePressurePa;
    } else {
      // 静力平衡：P_{i} = P_{i-1} · exp(-g·M·dz / (R·T_mean))
      double g = spec.surfaceGravity * sq(spec.surfaceRadiusKm / (spec.surfaceRadiusKm + zKm));
      double m = molar * 1e-3;
      double tMean = std::max(20.0, 0.5 * (tPrev + tK));
      pressure = pPrev * std::exp(-g * m * dz * 1000.0 / (R_GAS * tMean));
    }
    pressure = std::max(pressure, 1e-12);
    double rho = pressure * molar * 1e-3 / (R_GAS * std::max(10.0, tK));

    // 折射率（以 550nm 计）：按分压加权
    double refr = 0.0;
    for (int gi = 0; gi < NGAS; gi++) {
      refr += vmr[gi] * (gasRefractivity(static_cast<Gas>(gi)) - 1.0);
    }
    refr *= 1e6 * (pressure / P_EARTH) * (T_EARTH / std::max(10.0, tK));

    double g = spec.surfaceGravity * sq(spec.surfaceRadiusKm / (spec.surfaceRadiusKm + zKm));
    ProfilePoint& pt = p.points[i];
    pt.zKm = zKm;
    pt.tK = tK;
    pt.pressurePa = pressure;
    pt.rhoKgM3 = rho;
    pt.soundSpeed = soundSpeed(tK, molar);
    pt.windMs = zonalWind(spec, zKm);
    pt.refractivity = refr;
    pt.meanMolarMass = molar;
    pt.scaleHeightKm = (R_GAS * tK) / (molar * 1e-3 * g) / 1000.0;

    pPrev = pressure;
    tPrev = tK;
  }

  // 统计：柱量、整层光学厚度
  for (int gi = 0; gi < NGAS; gi++) p.vmrColumn[gi] = spec.vmr[gi];

  double tauR = 0;
  for (int i = 1; i < NLEVEL; i++) {
    const ProfilePoint& a = p.points[i - 1];
    const ProfilePoint& b = p.points[i];
    double dz = (b.zKm - a.zKm) * 1000.0;
    double n = 0.5 * (a.pressurePa + b.pressurePa) /
               (K_BOLTZMANN * 0.5 * (a.tK + b.tK));
    double vmr[NGAS];
    vmrAt(spec, 0.5 * (a.zKm + b.zKm), vmr);
    double beta = 0;
    for (int gi = 0; gi < NGAS; gi++) {
      beta += vmr[gi] * rayleighCrossSection(static_cast<Gas>(gi), 550.0);
    }
    tauR += beta * n * dz;
  }
  p.rayleighTau550 = tauR;
  for (const CloudDeck& c : spec.clouds) p.cloudTau550 += c.tau550 * c.coverage;
  for (const HazeDeck& h : spec.hazes) p.hazeTau550 += h.tau550;
  p.ozoneDU = spec.ozoneColumnDU;

  // 天顶/地平/日落颜色：这里只做快速估计，精确值在 optics.cpp 里重算
  double betaR[3] = {0, 0, 0};
  for (int gi = 0; gi < NGAS; gi++) {
    double v = spec.vmr[gi];
    if (v <= 0) continue;
    for (int k = 0; k < 3; k++) {
      double nm = (k == 0) ? 610.0 : (k == 1 ? 550.0 : 465.0);
      betaR[k] += v * rayleighCrossSection(static_cast<Gas>(gi), nm);
    }
  }
  double norm = std::max(1e-30, std::max(betaR[0], std::max(betaR[1], betaR[2])));
  for (int k = 0; k < 3; k++) {
    double rel = betaR[k] / norm;
    p.skyRGB[k] = std::pow(rel, 0.55);
    p.horizonRGB[k] = std::pow(rel, 0.35) * 0.9;
    p.sunsetRGB[k] = std::pow(1.0 - 0.55 * rel, 2.2);
  }
  return p;
}

ProfilePoint sampleProfile(const Profile& p, double zKm) {
  if (p.points.empty()) return ProfilePoint{};
  if (zKm <= p.points.front().zKm) return p.points.front();
  if (zKm >= p.points.back().zKm) return p.points.back();
  size_t lo = 0, hi = p.points.size() - 1;
  while (hi - lo > 1) {
    size_t mid = (lo + hi) / 2;
    if (p.points[mid].zKm <= zKm) lo = mid; else hi = mid;
  }
  const ProfilePoint& a = p.points[lo];
  const ProfilePoint& b = p.points[hi];
  double span = std::max(1e-9, b.zKm - a.zKm);
  double t = clampd((zKm - a.zKm) / span, 0.0, 1.0);
  ProfilePoint o;
  o.zKm = zKm;
  o.tK = lerp(a.tK, b.tK, t);
  o.pressurePa = std::exp(lerp(std::log(std::max(1e-12, a.pressurePa)),
                              std::log(std::max(1e-12, b.pressurePa)), t));
  o.rhoKgM3 = lerp(a.rhoKgM3, b.rhoKgM3, t);
  o.soundSpeed = lerp(a.soundSpeed, b.soundSpeed, t);
  o.windMs = lerp(a.windMs, b.windMs, t);
  o.refractivity = lerp(a.refractivity, b.refractivity, t);
  o.meanMolarMass = lerp(a.meanMolarMass, b.meanMolarMass, t);
  o.scaleHeightKm = lerp(a.scaleHeightKm, b.scaleHeightKm, t);
  return o;
}

double numberDensityAt(const Profile& p, double zKm) {
  ProfilePoint pt = sampleProfile(p, zKm);
  return pt.pressurePa / (K_BOLTZMANN * std::max(10.0, pt.tK));
}

double scaleHeightAt(const Profile& p, double zKm) {
  return std::max(0.5, sampleProfile(p, zKm).scaleHeightKm);
}

}  // namespace atmo
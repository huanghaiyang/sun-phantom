#include "atmo/core.h"

namespace atmo {

// CIE 1931 匹配函数的多瓣高斯近似（Wyman 2013），用于把光谱折成 RGB
static double lobe(double x, double mu, double s1, double s2) {
  double s = x < mu ? s1 : s2;
  double t = (x - mu) / s;
  return std::exp(-0.5 * t * t);
}
static double cieX(double nm) { return 1.056 * lobe(nm, 599.8, 37.9, 31.0) + 0.362 * lobe(nm, 442.0, 16.0, 26.7) - 0.065 * lobe(nm, 501.1, 20.4, 26.2); }
static double cieY(double nm) { return 0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1); }
static double cieZ(double nm) { return 1.217 * lobe(nm, 437.0, 11.8, 36.0) + 0.681 * lobe(nm, 459.0, 26.0, 13.8); }

Vec3 spectrumToRGB(const double* spec, int n) {
  double X = 0, Y = 0, Z = 0;
  for (int i = 0; i < n; i++) {
    double nm = lambdaAt(i);
    double v = spec[i];
    if (!(v == v) || v < 0) v = 0;
    X += v * cieX(nm);
    Y += v * cieY(nm);
    Z += v * cieZ(nm);
  }
  double norm = std::max(1e-12, Y);
  double x = X / norm, y = 1.0, z = Z / norm;
  // XYZ → 线性 sRGB
  Vec3 rgb;
  rgb.x = 3.2406 * x - 1.5372 * y - 0.4986 * z;
  rgb.y = -0.9689 * x + 1.8758 * y + 0.0415 * z;
  rgb.z = 0.0557 * x - 0.2040 * y + 1.0570 * z;
  // 不让负值漏到 shader 里
  rgb.x = std::max(0.0, rgb.x);
  rgb.y = std::max(0.0, rgb.y);
  rgb.z = std::max(0.0, rgb.z);
  return rgb;
}

// 太阳光谱：普朗克谱 × 粗略吸收线，归一化后只关心可见光段的相对形状
double solarIrradiance(double nm) {
  const double T = 5772.0;
  const double h = 6.62607015e-34, c = C_LIGHT, k = K_BOLTZMANN;
  double lm = nm * 1e-9;
  double B = (2 * h * c * c) / (std::pow(lm, 5) * (std::exp(h * c / (lm * k * T)) - 1.0));
  // 几个宽吸收带（Ca II H/K、Na D、Hα、水汽），只为让"太阳"不是纯灰体
  double dip = 1.0
      - 0.10 * std::exp(-0.5 * sq((nm - 393.4) / 6.0))
      - 0.08 * std::exp(-0.5 * sq((nm - 396.8) / 6.0))
      - 0.12 * std::exp(-0.5 * sq((nm - 589.0) / 3.0))
      - 0.07 * std::exp(-0.5 * sq((nm - 656.3) / 4.0))
      - 0.05 * std::exp(-0.5 * sq((nm - 720.0) / 25.0));
  double ref = (2 * h * c * c) / (std::pow(550e-9, 5) * (std::exp(h * c / (550e-9 * k * T)) - 1.0));
  return std::max(0.0, B / ref * dip);
}

// ── 气体表 ────────────────────────────────────────────────────────────────
struct GasInfo {
  Gas gas;
  const char* name;
  double molarMass;      // g/mol
  double refractivity;   // n-1 @ STP
  double kingFactor;     // 退偏修正
  double vmrDefault;     // 地球型参考丰度
};

static const GasInfo GASES[] = {
    {Gas::N2, "N2", 28.0134, 2.98e-4, 1.020, 0.7808},
    {Gas::O2, "O2", 31.9988, 2.71e-4, 1.096, 0.2095},
    {Gas::Ar, "Ar", 39.9480, 2.81e-4, 1.000, 0.0093},
    {Gas::CO2, "CO2", 44.0095, 4.49e-4, 1.145, 0.0004},
    {Gas::CH4, "CH4", 16.0425, 4.41e-4, 1.000, 1.7e-6},
    {Gas::H2, "H2", 2.0159, 1.32e-4, 1.000, 5e-7},
    {Gas::He, "He", 4.0026, 3.50e-5, 1.000, 5.2e-6},
    {Gas::H2O, "H2O", 18.0153, 2.55e-4, 1.000, 0.001},
    {Gas::O3, "O3", 47.9982, 5.20e-4, 1.000, 1e-7},
    {Gas::SO2, "SO2", 64.0660, 6.86e-4, 1.000, 1e-8},
    {Gas::H2S, "H2S", 34.0810, 6.35e-4, 1.000, 1e-8},
    {Gas::NH3, "NH3", 17.0305, 3.76e-4, 1.000, 1e-8},
    {Gas::NO2, "NO2", 46.0055, 4.90e-4, 1.000, 1e-9},
    {Gas::CO, "CO", 28.0101, 3.30e-4, 1.000, 1e-7},
    {Gas::Ne, "Ne", 20.1797, 6.70e-5, 1.000, 1.8e-5},
    {Gas::HCl, "HCl", 36.4609, 9.00e-4, 1.000, 1e-9},
    {Gas::HF, "HF", 20.0063, 6.00e-4, 1.000, 1e-10},
    {Gas::C2H2, "C2H2", 26.0373, 5.30e-4, 1.000, 1e-8},
    {Gas::C2H6, "C2H6", 30.0690, 5.90e-4, 1.000, 1e-7},
    {Gas::PH3, "PH3", 33.9976, 6.20e-4, 1.000, 1e-7},
    {Gas::HCN, "HCN", 27.0253, 4.00e-4, 1.000, 1e-8},
    {Gas::N2O, "N2O", 44.0128, 5.10e-4, 1.000, 3.3e-7},
    {Gas::Kr, "Kr", 83.7980, 4.20e-4, 1.000, 1.1e-6},
    {Gas::Xe, "Xe", 131.2930, 7.00e-4, 1.000, 8.7e-8},
    {Gas::Cl2, "Cl2", 70.9060, 1.09e-3, 1.000, 1e-12},
    {Gas::OCS, "OCS", 60.0750, 8.10e-4, 1.000, 1e-9},
};

static const GasInfo& info(Gas g) {
  for (const auto& i : GASES)
    if (i.gas == g) return i;
  return GASES[0];
}

const char* gasName(Gas g) { return info(g).name; }
double gasMolarMass(Gas g) { return info(g).molarMass; }
double gasRefractivity(Gas g) { return info(g).refractivity; }

double rayleighCrossSection(Gas g, double nm) {
  const GasInfo& gi = info(g);
  // (n-1) 随波长略微色散：可见光段按 Cauchy 近似 n-1 ∝ 1 + B/λ²
  double nMinus1 = gi.refractivity * (1.0 + 0.0055 * sq(550.0 / nm - 1.0));
  double N = 101325.0 / (K_BOLTZMANN * 273.15);  // 1/m³ @ STP
  double lm = nm * 1e-9;
  double n = 1.0 + nMinus1;
  // σ = 24π³/λ⁴N² · ((n²-1)/(n²+2))² · King
  double sigma = (24.0 * PI * PI * PI * std::pow(lm, -4.0)) * sq((n * n - 1.0) / (n * n + 2.0)) / (N * N);
  return sigma * gi.kingFactor;
}

// 可见光段真正有意义的吸收带（近似带模型：中心波长、半宽、峰值截面）
struct Band { double center; double halfWidth; double peak; };
static const Band O3_BANDS[] = {{602.0, 45.0, 3.4e-25}, {575.0, 18.0, 1.0e-25}, {690.0, 30.0, 4.0e-26}};  // 查普伊斯
static const Band NO2_BANDS[] = {{410.0, 22.0, 6.0e-25}, {445.0, 30.0, 2.0e-25}};
static const Band CH4_BANDS[] = {{620.0, 25.0, 6.0e-28}, {700.0, 30.0, 3.0e-28}, {545.0, 18.0, 2.0e-29}};
static const Band NH3_BANDS[] = {{610.0, 30.0, 8.0e-28}, {660.0, 25.0, 3.0e-28}};
static const Band H2O_BANDS[] = {{590.0, 20.0, 6.0e-31}, {650.0, 25.0, 3.0e-31}, {720.0, 35.0, 2.0e-30}};
static const Band C2H2_BANDS[] = {{610.0, 20.0, 2.0e-30}, {680.0, 18.0, 1.0e-30}};
static const Band C2H6_BANDS[] = {{590.0, 18.0, 8.0e-31}, {700.0, 22.0, 6.0e-31}};

static double bandSum(const Band* b, int n, double nm) {
  double s = 0;
  for (int i = 0; i < n; i++) s += b[i].peak * std::exp(-0.5 * sq((nm - b[i].center) / b[i].halfWidth));
  return s;
}

double absorptionCrossSection(Gas g, double nm) {
  switch (g) {
    case Gas::O3: return bandSum(O3_BANDS, 3, nm);
    case Gas::NO2: return bandSum(NO2_BANDS, 2, nm);
    case Gas::CH4: return bandSum(CH4_BANDS, 3, nm);
    case Gas::NH3: return bandSum(NH3_BANDS, 2, nm);
    case Gas::H2O: return bandSum(H2O_BANDS, 3, nm);
    case Gas::C2H2: return bandSum(C2H2_BANDS, 2, nm);
    case Gas::C2H6: return bandSum(C2H6_BANDS, 2, nm);
    case Gas::SO2: return 2.0e-28 * std::exp(-0.5 * sq((nm - 310.0) / 25.0));  // 主要在紫外
    case Gas::H2S: return 1.0e-27 * std::exp(-0.5 * sq((nm - 330.0) / 30.0));
    default: return 0.0;
  }
}

double continuumCrossSection(Gas g, double nm, double pressurePa) {
  // 碰撞诱导吸收：与分压成正比，只在高压气态行星里可见
  double pBar = pressurePa / 1e5;
  if (g == Gas::H2) return 4.0e-32 * pBar * std::exp(-0.5 * sq((nm - 620.0) / 180.0));
  if (g == Gas::CO2) return 3.0e-31 * pBar * std::exp(-0.5 * sq((nm - 620.0) / 220.0));
  if (g == Gas::CH4) return 2.0e-31 * pBar * std::exp(-0.5 * sq((nm - 640.0) / 200.0));
  return 0.0;
}

// ── 凝结核 ────────────────────────────────────────────────────────────────
struct CondInfo {
  Condensate c;
  const char* name;
  double density;
  double nReal;
  double T0, P0, latent;   // 参考点与潜热（J/mol）
};

static const CondInfo CONDS[] = {
    {Condensate::Water, "H2O", 1000.0, 1.333, 273.16, 611.0, 45000.0},
    {Condensate::SulfuricAcid, "H2SO4", 1840.0, 1.430, 300.0, 1e-3, 62000.0},
    {Condensate::Ammonia, "NH3", 817.0, 1.380, 195.4, 6077.0, 23000.0},
    {Condensate::AmmoniumHydrosulfide, "NH4SH", 1280.0, 1.500, 200.0, 1.0, 30000.0},
    {Condensate::Methane, "CH4", 422.0, 1.310, 90.7, 11700.0, 8200.0},
    {Condensate::Nitrogen, "N2", 1026.0, 1.200, 63.15, 12500.0, 5600.0},
    {Condensate::CO2Ice, "CO2", 1560.0, 1.400, 194.7, 101000.0, 25000.0},
    {Condensate::Dust, "dust", 2500.0, 1.530, 300.0, 0.0, 0.0},
    {Condensate::Tholin, "tholin", 1300.0, 1.650, 300.0, 0.0, 0.0},
    {Condensate::SO2Frost, "SO2", 1780.0, 1.400, 197.0, 1600.0, 24000.0},
    {Condensate::Silicate, "silicate", 3000.0, 1.600, 300.0, 0.0, 0.0},
    {Condensate::Iron, "iron", 7870.0, 2.900, 300.0, 0.0, 0.0},
    {Condensate::None, "none", 0.0, 1.0, 0.0, 0.0, 0.0},
};

static const CondInfo& cinfo(Condensate c) {
  for (const auto& i : CONDS)
    if (i.c == c) return i;
  return CONDS[12];
}

const char* condensateName(Condensate c) { return cinfo(c).name; }
double condensateDensity(Condensate c) { return cinfo(c).density; }
double condensateRefractiveIndex(Condensate c) { return cinfo(c).nReal; }

double saturationPressure(Condensate c, double T) {
  const CondInfo& ci = cinfo(c);
  if (ci.P0 <= 0 || ci.latent <= 0) return 0.0;
  // Clausius–Clapeyron 积分形式
  double invT = 1.0 / std::max(1.0, T);
  double invT0 = 1.0 / ci.T0;
  return ci.P0 * std::exp(-ci.latent / R_GAS * (invT - invT0));
}

}  // namespace atmo



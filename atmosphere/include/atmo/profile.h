// 垂直剖面：温度分层 → 静力平衡 → 数密度 → 声速/风/折射率
//
// 每一层都按"混合气体分压"计算，不是拿一个平均分子量糊过去：
//   泰坦的 1.5 bar 氮气 + 5% 甲烷、地球的 78/21 氮氧、金星的 96% CO₂，
//   得到的标高、密度、声速、折射率全都不同。
// 云层单独记：底/顶高度、光学厚度、有效半径、覆盖率，
// 因为米氏散射的强弱由粒径决定（金星云滴 1 μm、木星氨晶 30 μm）。
#pragma once

#include "atmo/core.h"
#include "atmo/mie.h"

namespace atmo {

constexpr int NGAS = 26;
constexpr int NLEVEL = 128;

// 温度剖面的分段节点（高度 km，温度 K）
struct TempKnot {
  double zKm;
  double tK;
};

struct CloudDeck {
  Condensate species = Condensate::None;
  double baseKm = 0;
  double topKm = 0;
  double tau550 = 0;      // 550nm 垂直光学厚度
  double coverage = 0;    // 0–1
  double rEffUm = 1.0;
  double sigmaG = 1.5;
  double nReal = 1.33;
  double nImag = 0.0;
};

struct HazeDeck {
  Condensate species = Condensate::Dust;
  double scaleHeightKm = 8.0;
  double tau550 = 0;      // 柱光学厚度（已含覆盖率）
  double angstrom = 1.0;  // τ(λ) ∝ λ^-angstrom
  double rEffUm = 0.35;
  double sigmaG = 2.0;
  double nReal = 1.50;
  double nImag = 0.01;
};

// 一个天体的全部大气输入参数
struct AtmoSpec {
  std::string id;
  std::string name;
  double surfaceRadiusKm = 6371.0;
  double surfaceGravity = 9.80665;     // m/s²
  double surfacePressurePa = 101325.0;
  double vmr[NGAS] = {0};              // 体积混合比（表面）
  double tempSurfaceK = 288.15;
  std::vector<TempKnot> tempKnots;     // 从地面往上
  double topAltitudeKm = 120.0;        // 计算上限
  std::vector<CloudDeck> clouds;
  std::vector<HazeDeck> hazes;
  double ozoneColumnDU = 0.0;          // 多布森单位（仅在 VMR 未给 O3 时使用）
  double albedo = 0.30;                // 地表反照率
  double windMax = 0.0;                // 最大纬向风 m/s
  double windAltKm = 20.0;             // 风速峰值高度
  double dustTau = 0.0;                // 尘暴光学厚度
  double geometryScale = 1.0;          // 云层高度缩放（外卖行星用）
  // 恒星侧：若 >0，则该天体是恒星大气（光球/色球），忽略地表压力
  double stellarTeffK = 0.0;
};

struct ProfilePoint {
  double zKm = 0;
  double tK = 0;
  double pressurePa = 0;
  double rhoKgM3 = 0;
  double soundSpeed = 0;
  double windMs = 0;
  double refractivity = 0;     // (n-1)×1e6
  double meanMolarMass = 0;    // g/mol
  double scaleHeightKm = 0;
};

struct Profile {
  std::string id;
  std::string name;
  double surfaceRadiusKm = 0;
  double topAltitudeKm = 0;
  std::vector<ProfilePoint> points;   // NLEVEL 层，自地表向上
  double vmrColumn[NGAS] = {0};       // 用于统计/调试
  double rayleighTau550 = 0;          // 整层瑞利光学厚度
  double cloudTau550 = 0;
  double hazeTau550 = 0;
  double ozoneDU = 0;
  double skyRGB[3] = {0, 0, 0};       // 天顶散射颜色（线性 sRGB）
  double horizonRGB[3] = {0, 0, 0};
  double sunsetRGB[3] = {0, 0, 0};
};

// 按静力平衡积分出完整剖面（128 层，等比高度分布 + 近地加密）
Profile buildProfile(const AtmoSpec& spec);

// 层间线性插值（高度 km）
ProfilePoint sampleProfile(const Profile& p, double zKm);

// 给定高度处的数密度（1/m³）与标高
double numberDensityAt(const Profile& p, double zKm);
double scaleHeightAt(const Profile& p, double zKm);

// 大气顶高度：压强降到 1e-7 Pa 或温度节点用尽为止
double atmosphereTopKm(const AtmoSpec& spec);

// 组分在高度 z 的混合比（考虑凝结/沉降的简化：云层内该成分按饱和压削减）
void vmrAt(const AtmoSpec& spec, double zKm, double out[NGAS]);

// 平均分子量 g/mol
double meanMolarMass(const double vmr[NGAS]);

// 声速 m/s（理想气体，γ 按双原子/多原子混合近似）
double soundSpeed(double tempK, double molarMassGmol);

// 纬向风剖面（急流）：sin 形峰值 + 随高度衰减
double zonalWind(const AtmoSpec& spec, double zKm);

}  // namespace atmo
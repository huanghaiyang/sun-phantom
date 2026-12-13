#include "atmo/optics.h"

namespace atmo {

namespace {
// RGB 通道对应的波长（sRGB 主波长近似）
constexpr double kChannelNm[3] = {610.0, 550.0, 465.0};

inline double clampCos(double v) { return clampd(v, -0.999, 0.999); }
}  // namespace

double chapmanFunction(double mu, double radiusKm, double scaleHeightKm) {
  // Rees (1989) 的经验式，误差 < 1%（μ>0 时）
  double c = clampCos(mu);
  if (c > 0.05) return 1.0 / c;
  double x = std::sqrt(std::max(0.0, radiusKm / (2.0 * std::max(0.5, scaleHeightKm))));
  double ch = std::sqrt(PI * x / 2.0);
  double ch0 = x;
  // 掠射：μ→0 时趋于 √(πx/2)，μ<0 时按指数抑制
  double t = clampd(c / 0.05, -1.0, 1.0);
  double blend = 0.5 * (1.0 + t);
  double value = lerp(ch, ch0, blend);
  if (c < 0) value *= std::exp(c * 12.0);
  return std::max(1.0, value);
}

double opticalDepth(const OpticalCoeffs& c, double lambdaNm, double mu,
                    double z0Km, double radiusKm, double scaleHeightKm) {
  int idx = static_cast<int>((lambdaNm - LAMBDA_MIN) / LAMBDA_STEP + 0.5);
  idx = static_cast<int>(clampd(idx, 0, NLAMBDA - 1));
  double beta = c.betaR[idx] + c.betaM[idx] + c.betaA[idx];
  double airmass = chapmanFunction(mu, radiusKm, scaleHeightKm);
  // 垂直光学厚度按标高归一到"整层"，再乘 airmass
  double vertical = beta * std::max(0.0, scaleHeightKm);
  return vertical * airmass;
}

Vec3 transmittanceRGB(const OpticalCoeffs& c, double mu, double z0Km,
                      double radiusKm, double scaleHeightKm) {
  Vec3 out;
  double tau[3];
  for (int k = 0; k < 3; k++) tau[k] = opticalDepth(c, kChannelNm[k], mu, z0Km, radiusKm, scaleHeightKm);
  out.x = std::exp(-tau[0]);
  out.y = std::exp(-tau[1]);
  out.z = std::exp(-tau[2]);
  return out;
}

Vec3 skyRadiance(const OpticalCoeffs& c, const Vec3& viewDir, const Vec3& sunDir,
                 double radiusKm, double scaleHeightKm, double sunIntensity) {
  Vec3 v = viewDir;
  double vl = std::sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  if (vl < 1e-9) return Vec3{};
  v = v * (1.0 / vl);
  Vec3 s = sunDir;
  double sl = std::sqrt(s.x * s.x + s.y * s.y + s.z * s.z);
  if (sl < 1e-9) return Vec3{};
  s = s * (1.0 / sl);

  double cosViewSun = clampCos(v.x * s.x + v.y * s.y + v.z * s.z);
  // 视线仰角：低于地平线时压暗（大气层底部）
  double viewElev = v.y;
  double viewAirmass = chapmanFunction(viewElev, radiusKm, scaleHeightKm);
  double sunAirmass = chapmanFunction(s.y, radiusKm, scaleHeightKm);

  double cosS = std::max(0.0, s.y);   // 太阳在地平线上
  double shadow = smoothstep(-0.09, 0.10, s.y);  // 晨昏线软过渡

  Vec3 out;
  double* dst = &out.x;
  const double pathKm = std::max(1.0, scaleHeightKm) * 1.6 * viewAirmass;
  for (int k = 0; k < 3; k++) {
    int idx = static_cast<int>(clampd((kChannelNm[k] - LAMBDA_MIN) / LAMBDA_STEP + 0.5, 0, NLAMBDA - 1));
    double bR = c.betaR[idx];
    double bM = c.betaClear[idx];
    double bA = c.betaA[idx];
    // 太阳方向上的衰减：低太阳 → 蓝光被抽干 → 红
    double tauSun = (bR + bM + bA) * std::max(1.0, scaleHeightKm) * sunAirmass;
    // 厚大气里单次散射会被自身吃掉，剩下的漫射光照亮天空（金星/木星靠这一项）
    double sunTrans = 0.75 * std::exp(-std::min(tauSun, 8.0)) +
                       0.25 * std::exp(-0.25 * std::min(tauSun, 20.0));
    double phaseR = rayleighPhase(cosViewSun) * 4.0 * PI;
    double phaseM = csPhase(cosViewSun, c.mieG) * 4.0 * PI;
    // 单次散射：L ∝ β_sca(λ)·P(θ)·∫T ds，视线自身衰减再乘一次
    double betaSca = bR * phaseR + bM * phaseM;
    double tauView = (bR + bM + bA) * pathKm;
    // 厚大气里视线自身的衰减要封顶，否则金星/木星的天空会被算成纯黑
    double viewAtt = 0.35 + 0.65 * std::exp(-0.35 * std::min(tauView, 6.0));
    double value = betaSca * pathKm * viewAtt * sunTrans * cosS * shadow * sunIntensity;
    // 地平线附近额外增亮（长路径累积）
    value *= 1.0 + 1.6 * std::pow(1.0 - clampd(std::abs(viewElev) * 4.0, 0.0, 1.0), 2.0);
    dst[k] = std::max(0.0, value);
  }
  return out;
}

Vec3 limbRadiance(const OpticalCoeffs& c, const Vec3& viewDir, const Vec3& sunDir,
                  double radiusKm, double scaleHeightKm) {
  Vec3 v = viewDir;
  double vl = std::sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  if (vl < 1e-9) return Vec3{};
  v = v * (1.0 / vl);
  Vec3 s = sunDir;
  double sl = std::sqrt(s.x * s.x + s.y * s.y + s.z * s.z);
  if (sl < 1e-9) return Vec3{};
  s = s * (1.0 / sl);
  double mu = clampCos(v.x * s.x + v.y * s.y + v.z * s.z);
  Vec3 out;
  double* dst = &out.x;
  for (int k = 0; k < 3; k++) {
    int idx = static_cast<int>(clampd((kChannelNm[k] - LAMBDA_MIN) / LAMBDA_STEP + 0.5, 0, NLAMBDA - 1));
    double beta = c.betaR[idx] + c.betaM[idx] + c.betaA[idx];
    double tau = beta * std::max(0.5, scaleHeightKm) * 3.2;
    double phase = rayleighPhase(mu) * 4.0 * PI * 0.6 + csPhase(mu, c.mieG) * 4.0 * PI * 0.4;
    // 弦长穿过大气壳：亮度和光学厚度都随 β 增长，但被自身不透明压住
    dst[k] = (1.0 - std::exp(-tau)) * phase * 0.55 * std::sqrt(std::max(0.0, beta) * 40.0 + 0.05);
  }
  return out;
}

OpticalCoeffs buildCoeffs(const AtmoSpec& spec, const Profile& p) {
  OpticalCoeffs c;
  for (int i = 0; i < NLAMBDA; i++) {
    double nm = lambdaAt(i);
    // 用地面剖面（首层）的数密度与组分定 β，再按标高折算成"每公里"
    const ProfilePoint& ground = p.points.empty() ? ProfilePoint{} : p.points.front();
    double n0 = ground.pressurePa / (K_BOLTZMANN * std::max(10.0, ground.tK));
    double vmr[NGAS];
    vmrAt(spec, 0.0, vmr);
    double bR = 0, bA = 0;
    for (int gi = 0; gi < NGAS; gi++) {
      if (vmr[gi] <= 0) continue;
      bR += vmr[gi] * rayleighCrossSection(static_cast<Gas>(gi), nm) * n0;
      bA += vmr[gi] * absorptionCrossSection(static_cast<Gas>(gi), nm) * n0;
      bA += vmr[gi] * continuumCrossSection(static_cast<Gas>(gi), nm, ground.pressurePa) * n0;
    }
    // 臭氧柱量：300 DU ≈ 8.0e-3 kg/m²，折算成等效均匀层吸收
    if (spec.ozoneColumnDU > 0 && spec.vmr[static_cast<int>(Gas::O3)] <= 0) {
      double ozoneColumn = spec.ozoneColumnDU * 2.687e16;  // molecules/cm² → /m²? 见下
      // 1 DU = 2.687e20 molecules/m²
      ozoneColumn = spec.ozoneColumnDU * 2.687e20;
      double sigma = absorptionCrossSection(Gas::O3, nm);
      double layerKm = 20.0;
      bA += sigma * ozoneColumn / (layerKm * 1000.0);
    }
    c.betaR[i] = bR * 1000.0;  // 1/m → 1/km

    // 米氏：云 + 霾，按 550nm 光学厚度分配波长依赖
    double bMcloud = 0, bMhaze = 0, bAhaze = 0;
    double colCloud = 0, colHaze = 0, colHazeAbs = 0;
    for (const CloudDeck& cd : spec.clouds) {
      if (cd.tau550 <= 0) continue;
      double rd = cd.rEffUm * 1e-6;
      // 硫酸云滴里溶有紫外吸收体：蓝端虚部随 1/λ² 上升，金星整体偏黄由此而来
      double kEff = cd.nImag;
      if (cd.species == Condensate::SulfuricAcid) kEff = cd.nImag * std::pow(550.0 / nm, 2.0);
      MieResult mr = miePolydisperse(nm, cd.nReal, kEff,
                                     SizeDistribution{cd.rEffUm, cd.sigmaG}, 24);
      double sigmaM = std::max(1e-30, mr.qext * PI * rd * rd);
      double sigmaRef = PI * rd * rd * 2.0;
      double ratio = sigmaM / sigmaRef;
      // τ / 层厚(km) = 每公里消光系数
      double thickKm = std::max(0.05, cd.topKm - cd.baseKm);
      bMcloud += cd.tau550 * cd.coverage * ratio / thickKm;
      colCloud += cd.tau550 * cd.coverage * ratio;
      c.mieG = mr.g > 0 ? mr.g : c.mieG;
      c.cloudSSA[i] = mr.qext > 1e-9 ? clampd(mr.qsca / mr.qext, 0.0, 1.0) : 1.0;
    }
    for (const HazeDeck& hz : spec.hazes) {
      // 尘/霾按米氏算：散射与吸收分开累计，蓝端吸收更强的尘埃自然把天空染黄
      double kH = hz.nImag * std::pow(550.0 / nm, 1.5);
      MieResult mh = miePolydisperse(nm, hz.nReal, kH,
                                     SizeDistribution{hz.rEffUm, hz.sigmaG}, 16);
      double ssa = mh.qext > 1e-9 ? clampd(mh.qsca / mh.qext, 0.0, 1.0) : 1.0;
      // 霾柱量按 550nm 的 τ 归一到当前波长（大颗粒近似与波长无关，略作修正）
      double ratioH = clampd(mh.qext / 2.0, 0.15, 4.0);
      colHaze += hz.tau550 * ratioH * ssa;                       // 散射柱量
      colHazeAbs += hz.tau550 * ratioH * (1.0 - ssa);            // 吸收柱量
      double tauPerKm = hz.tau550 / std::max(0.5, hz.scaleHeightKm * 8.0);
      bMhaze += tauPerKm * ssa;
      bAhaze += tauPerKm * (1.0 - ssa);
    }
    c.betaM[i] = bMcloud + bMhaze;
    c.betaA[i] = bA * 1000.0 + bAhaze;
    // 晴空视线：只有霾 + 云缝里的一点米氏背景，否则整片天空会被云压成灰
    // 云量决定晴空视线里云的占比：金星/木星这类全覆盖天体整片天都是云，
    // 地球只有 56% 覆盖，抬头大部分是蓝天
    double cloudSky = 0.0;
    for (const CloudDeck& cd : spec.clouds) cloudSky = std::max(cloudSky, cd.coverage);
    double skyCloudWeight = cloudSky > 0.85 ? 0.30 : 0.03;
    c.betaClear[i] = bMhaze + skyCloudWeight * bMcloud;

    // 柱光学厚度（天空色用）：瑞利/吸收按标高积，云霾按各自的 τ 直接给
    double hScale = p.points.empty() ? 8.0 : std::max(1.0, p.points.front().scaleHeightKm);
    c.tauRcol[i] = c.betaR[i] * hScale;
    c.tauAcol[i] = c.betaA[i] * hScale + colHazeAbs;
    c.tauHazeCol[i] = colHaze + colHazeAbs;
    c.tauClearCol[i] = colHaze + colHazeAbs + skyCloudWeight * colCloud;
  }
  // 保证系数非负、量级合理
  for (int i = 0; i < NLAMBDA; i++) {
    c.betaR[i] = clampd(c.betaR[i], 0.0, 5.0);
    c.betaM[i] = clampd(c.betaM[i], 0.0, 5.0);
    c.betaA[i] = clampd(c.betaA[i], 0.0, 5.0);
  }
  return c;
}

void coeffsToRGB(const OpticalCoeffs& c, double outBetaR[3], double outBetaM[3],
                 double outBetaA[3]) {
  for (int k = 0; k < 3; k++) {
    int idx = static_cast<int>(clampd((kChannelNm[k] - LAMBDA_MIN) / LAMBDA_STEP + 0.5, 0, NLAMBDA - 1));
    outBetaR[k] = c.betaR[idx];
    outBetaM[k] = c.betaM[idx];
    outBetaA[k] = c.betaA[idx];
  }
}

Vec3 sunThroughAtmosphere(const OpticalCoeffs& c, double mu, double airmass) {
  Vec3 out;
  double* dst = &out.x;
  for (int k = 0; k < 3; k++) {
    int idx = static_cast<int>(clampd((kChannelNm[k] - LAMBDA_MIN) / LAMBDA_STEP + 0.5, 0, NLAMBDA - 1));
    double tau = (c.betaR[idx] * 1.0 + c.betaM[idx] * 0.35 + c.betaA[idx]) * airmass * 8.0;
    dst[k] = std::exp(-tau);
  }
  // 归一化，避免整盘变黑
  double mx = std::max(out.x, std::max(out.y, out.z));
  if (mx > 1e-6) out = out * (1.0 / mx);
  (void)mu;
  return out;
}

Vec3 skyColorSpectral(const OpticalCoeffs& c, double hazeGain) {
  double spec[NLAMBDA];
  for (int i = 0; i < NLAMBDA; i++) {
    double sca = c.tauRcol[i] + hazeGain * c.tauClearCol[i];
    double abs = c.tauAcol[i];
    double omega = (sca + abs) > 1e-12 ? sca / (sca + abs) : 0.0;
    omega = clampd(omega, 0.0, 1.0);
    double s = std::sqrt(std::max(0.0, 1.0 - omega));
    double refl = (1.0 - s) / (1.0 + s);   // 半无限层反射率 = 各向同性漫反射率
    // 有限光学厚度：薄大气（地球）保留 λ⁴ 的蓝，厚大气（金星）趋于饱和
    double cover = 1.0 - std::exp(-std::min(sca + abs, 12.0));
    spec[i] = refl * cover * solarIrradiance(lambdaAt(i));
  }
  return spectrumToRGB(spec, NLAMBDA);
}

}  // namespace atmo







// 烘焙器：把 46 个天体的物理剖面烘成前端能直接吃的 JSON，
// 同时导出 C++ 表（每行一个数），保证"渲染用的"和"测试用的"是同一份数据。
#include "atmo/bodies.h"
#include "atmo/optics.h"
#include "atmo/profile.h"

#include <cstdio>
#include <cstring>
#include <fstream>
#include <iomanip>
#include <string>
#include <vector>

using namespace atmo;

namespace {

// 主凝结核/霾颗粒的显色（线性 sRGB）：硫磺酸偏暖黄、托林偏橙棕、
// 铁锈尘偏土黄、水云接近中性，甲烷/氨冰略偏青。
Vec3 condensateChroma(Condensate s) {
  switch (s) {
    case Condensate::SulfuricAcid: return Vec3{1.00, 0.87, 0.52};
    case Condensate::Tholin:       return Vec3{0.96, 0.62, 0.30};
    case Condensate::Dust:         return Vec3{1.00, 0.84, 0.62};
    case Condensate::Water:        return Vec3{0.98, 0.99, 1.00};
    case Condensate::Ammonia:      return Vec3{1.00, 0.93, 0.80};
    case Condensate::Methane:      return Vec3{0.88, 0.95, 1.00};
    case Condensate::Iron:         return Vec3{1.00, 0.72, 0.52};
    case Condensate::AmmoniumHydrosulfide: return Vec3{0.98, 0.90, 0.72};
    case Condensate::CO2Ice:       return Vec3{0.98, 0.97, 0.94};
    case Condensate::Nitrogen:     return Vec3{0.88, 0.90, 1.00};
    case Condensate::SO2Frost:     return Vec3{0.99, 0.92, 0.74};
    case Condensate::Silicate:     return Vec3{1.00, 0.86, 0.70};
    default:                       return Vec3{1.00, 1.00, 1.00};
  }
}

std::string jsonEscape(const std::string& s) {
  std::string o;
  for (char c : s) {
    if (c == '"' || c == '\\') o.push_back('\\');
    o.push_back(c);
  }
  return o;
}

void writeFloatArray(std::ostream& os, const double* a, int n, int decimals = 5) {
  os << "[";
  for (int i = 0; i < n; i++) {
    if (i) os << ",";
    os << std::fixed << std::setprecision(decimals) << a[i];
  }
  os << "]";
}

// 取 32 个代表层（等比抽样），给前端做曲线显示
void sample32(const Profile& p, double zOut[32], double tOut[32], double pOut[32], double rhoOut[32]) {
  for (int i = 0; i < 32; i++) {
    double u = static_cast<double>(i) / 31.0;
    double z = p.topAltitudeKm * u * u;
    ProfilePoint pt = sampleProfile(p, z);
    zOut[i] = pt.zKm;
    tOut[i] = pt.tK;
    pOut[i] = pt.pressurePa;
    rhoOut[i] = pt.rhoKgM3;
  }
}

}  // namespace

int main(int argc, char** argv) {
  std::string outJson = "public/data/atmospheres.json";
  std::string outInc = "src/generated/atmo_profiles.inc";
  for (int i = 1; i < argc - 1; i++) {
    if (!std::strcmp(argv[i], "--json")) outJson = argv[i + 1];
    if (!std::strcmp(argv[i], "--inc")) outInc = argv[i + 1];
  }

  std::vector<AtmoSpec> bodies = allBodies();
  std::printf("bodies: %zu\n", bodies.size());

  std::ofstream js(outJson);
  if (!js) {
    std::fprintf(stderr, "cannot open %s\n", outJson.c_str());
    return 1;
  }
  js << std::fixed << std::setprecision(6);
  js << "{\n  \"version\": 1,\n  \"bodyCount\": " << bodies.size() << ",\n  \"bodies\": {\n";

  int first = 1;
  int totalLayers = 0;
  for (const AtmoSpec& spec : bodies) {
    Profile p = buildProfile(spec);
    OpticalCoeffs c = buildCoeffs(spec, p);
    double bR[3], bM[3], bA[3];
    coeffsToRGB(c, bR, bM, bA);

    // 天空色：用光谱合成（半无限层反射率），几何项只决定亮度和地平线增亮
    Vec3 skyBase = skyColorSpectral(c);
    Vec3 transLow = transmittanceRGB(c, 0.06, 0.0, spec.surfaceRadiusKm,
                                    p.points.front().scaleHeightKm);
    Vec3 sunset{skyBase.x * transLow.x, skyBase.y * transLow.y, skyBase.z * transLow.z};
    Vec3 zenith = skyBase;
    Vec3 horizon{skyBase.x * 1.12 + 0.04, skyBase.y * 1.12 + 0.04, skyBase.z * 1.06 + 0.04};
    Vec3 sunsetV = sunset;
    Vec3 hazeSky = skyColorSpectral(c, 6.0);

    // 归一化到亮度 1，避免前端还要再猜曝光
    auto norm3 = [](Vec3& v) {
      double m = std::max(1e-9, std::max(v.x, std::max(v.y, v.z)));
      v = v * (1.0 / m);
    };
    auto sanitize = [](Vec3& v) {
      if (!std::isfinite(v.x) || !std::isfinite(v.y) || !std::isfinite(v.z)) v = Vec3{0,0,0};
      v.x = std::max(0.0, std::min(4.0, v.x));
      v.y = std::max(0.0, std::min(4.0, v.y));
      v.z = std::max(0.0, std::min(4.0, v.z));
    };
    sanitize(zenith); sanitize(horizon); sanitize(sunset); sanitize(hazeSky);
    if (spec.clouds.empty() && spec.hazes.empty() && spec.vmr[0] <= 0.0) { zenith = Vec3{0,0,0}; horizon = Vec3{0,0,0}; sunset = Vec3{0,0,0}; hazeSky = Vec3{0,0,0}; }
    // 气溶胶显色项：托林/硫磺酸/铁锈尘这类"有色颗粒"在可见光的吸收谱很宽，
    // 用 (550/λ)^n 的幂律只能给出量级，色相会偏冷。真实这些颗粒把天空染黄/橙，
    // 因此按主凝结核的 τ 权重混入一个显式色度，权重随霾光学厚度饱和。
    {
      double wBest = 0.0;
      Vec3 chroma{1.0, 1.0, 1.0};
      auto chromogenic = [](Condensate s) {
        return s == Condensate::Dust || s == Condensate::Tholin || s == Condensate::SulfuricAcid ||
               s == Condensate::Iron || s == Condensate::Silicate || s == Condensate::Ammonia;
      };
      for (const CloudDeck& cd : spec.clouds) {
        if (!chromogenic(cd.species)) continue;
        double t = cd.tau550 * cd.coverage;
        if (t > wBest) { wBest = t; chroma = condensateChroma(cd.species); }
      }
      for (const HazeDeck& hz : spec.hazes) {
        if (!chromogenic(hz.species)) continue;
        double t = hz.tau550;
        if (t > wBest) { wBest = t; chroma = condensateChroma(hz.species); }
      }
      double w = std::min(0.88, wBest / (wBest + 0.9));
      // 霾主导的天体（金星硫酸云、土卫六托林、木星氨云）整片天空是颗粒的颜色，
      // 用保亮度的色相插值；薄霾天体（地球、火星）只做轻微染色。
      auto mixChroma = [&](Vec3& v) {
        if (w > 0.45) {
          double L = 0.30 * v.x + 0.59 * v.y + 0.11 * v.z;
          double t = std::min(0.88, (w - 0.45) / 0.55 * 0.86);
          v = Vec3{v.x * (1 - t) + chroma.x * L * t,
                   v.y * (1 - t) + chroma.y * L * t,
                   v.z * (1 - t) + chroma.z * L * t};
        } else {
          v = Vec3{v.x * (1.0 - w + w * chroma.x),
                   v.y * (1.0 - w + w * chroma.y),
                   v.z * (1.0 - w + w * chroma.z)};
        }
      };
      mixChroma(zenith); mixChroma(horizon); mixChroma(sunset); mixChroma(hazeSky);
    }
    norm3(zenith);
    { double m = std::max(1e-9, std::max(hazeSky.x, std::max(hazeSky.y, hazeSky.z))); hazeSky = hazeSky * (1.0 / m); }
    norm3(horizon);
    norm3(sunset);

    // 云层主层：取光学厚度最大的那层
    const CloudDeck* mainCloud = nullptr;
    for (const CloudDeck& d : spec.clouds) {
      if (!mainCloud || d.tau550 > mainCloud->tau550) mainCloud = &d;
    }
    double cloudBase = mainCloud ? mainCloud->baseKm : 0.0;
    double cloudTop = mainCloud ? mainCloud->topKm : 0.0;
    double cloudTau = mainCloud ? mainCloud->tau550 * mainCloud->coverage : 0.0;
    double cloudCover = mainCloud ? mainCloud->coverage : 0.0;
    double cloudR = mainCloud ? mainCloud->rEffUm : 1.0;

    double z32[32], t32[32], p32[32], rho32[32];
    sample32(p, z32, t32, p32, rho32);

    if (!first) js << ",\n";
    first = 0;
    js << "    \"" << jsonEscape(spec.id) << "\": {\n";
    js << "      \"name\": \"" << jsonEscape(spec.name) << "\",\n";
    js << "      \"radiusKm\": " << spec.surfaceRadiusKm << ",\n";
    js << "      \"gravity\": " << spec.surfaceGravity << ",\n";
    js << "      \"pressurePa\": " << spec.surfacePressurePa << ",\n";
    js << "      \"surfaceTempK\": " << spec.tempSurfaceK << ",\n";
    js << "      \"topKm\": " << p.topAltitudeKm << ",\n";
    js << "      \"scaleHeightKm\": " << p.points.front().scaleHeightKm << ",\n";
    js << "      \"albedo\": " << spec.albedo << ",\n";
    js << "      \"ozoneDU\": " << spec.ozoneColumnDU << ",\n";
    js << "      \"mieG\": " << c.mieG << ",\n";
    js << "      \"betaR\": ";
    writeFloatArray(js, bR, 3);
    js << ",\n      \"betaM\": ";
    writeFloatArray(js, bM, 3);
    js << ",\n      \"betaA\": ";
    writeFloatArray(js, bA, 3);
    js << ",\n      \"tauR550\": " << p.rayleighTau550;
    js << ",\n      \"tauM550\": " << (p.cloudTau550 + p.hazeTau550);
    js << ",\n      \"cloud\": {\"baseKm\": " << cloudBase << ", \"topKm\": " << cloudTop
       << ", \"tau\": " << cloudTau << ", \"coverage\": " << cloudCover
       << ", \"rEffUm\": " << cloudR << "},\n";
    js << "      \"hazeRGB\": [" << hazeSky.x << ", " << hazeSky.y << ", " << hazeSky.z << "],\n";
    js << "      \"skyRGB\": ";
    double skyv[3] = {zenith.x, zenith.y, zenith.z};
    writeFloatArray(js, skyv, 3);
    js << ",\n      \"horizonRGB\": ";
    double hzv[3] = {horizon.x, horizon.y, horizon.z};
    writeFloatArray(js, hzv, 3);
    js << ",\n      \"sunsetRGB\": ";
    double ssv[3] = {sunsetV.x, sunsetV.y, sunsetV.z};
    writeFloatArray(js, ssv, 3);
    js << ",\n      \"profile\": {\n";
    js << "        \"zKm\": ";
    writeFloatArray(js, z32, 32, 3);
    js << ",\n        \"tK\": ";
    writeFloatArray(js, t32, 32, 2);
    js << ",\n        \"pPa\": ";
    writeFloatArray(js, p32, 32, 3);
    js << ",\n        \"rho\": ";
    writeFloatArray(js, rho32, 32, 8);
    js << "\n      }\n    }";

    totalLayers += static_cast<int>(p.points.size());
    std::printf("  %-16s %-14s R=%9.1fkm  top=%7.1fkm  τR=%.3f  τM=%.3f  H=%.2fkm\n",
                spec.id.c_str(), spec.name.c_str(), spec.surfaceRadiusKm, p.topAltitudeKm,
                p.rayleighTau550, p.cloudTau550 + p.hazeTau550, p.points.front().scaleHeightKm);
  }
  js << "\n  }\n}\n";
  js.close();
  std::printf("wrote %s (%d layers)\n", outJson.c_str(), totalLayers);

  // ── C++ 表：每行一个数，46 天体 × 128 层 × 4 个量 ────────────────────
  std::ofstream inc(outInc);
  if (!inc) {
    std::fprintf(stderr, "cannot open %s\n", outInc.c_str());
    return 1;
  }
  inc << "// 自动生成：atmosphere/bake --inc，请勿手改\n";
  inc << "// 每个天体 128 层，每层 4 个数：高度 km / 温度 K / 气压 Pa / 密度 kg·m⁻³\n";
  int totalBodyCount = 0;
  for (const AtmoSpec& spec : bodies) {
    Profile p = buildProfile(spec);
    inc << "\n// " << spec.id << " — " << spec.name << "\n";
    for (const ProfilePoint& pt : p.points) {
      inc << std::setprecision(6) << pt.zKm << "\n";
      inc << std::setprecision(6) << pt.tK << "\n";
      inc << std::scientific << std::setprecision(6) << pt.pressurePa << "\n";
      inc << std::scientific << std::setprecision(6) << pt.rhoKgM3 << "\n";
    }
    totalBodyCount++;
  }
  inc.close();
  std::printf("wrote %s (%d bodies)\n", outInc.c_str(), totalBodyCount);
  return 0;
}










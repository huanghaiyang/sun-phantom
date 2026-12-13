#include "atmo/bodies.h"

namespace atmo {

namespace {

struct Builder {
  AtmoSpec s;
  Builder(const std::string& id, const std::string& name, double radiusKm,
          double gravity, double pressurePa, double tempK) {
    s.id = id;
    s.name = name;
    s.surfaceRadiusKm = radiusKm;
    s.surfaceGravity = gravity;
    s.surfacePressurePa = pressurePa;
    s.tempSurfaceK = tempK;
  }
  Builder& gas(Gas g, double vmr) {
    s.vmr[static_cast<int>(g)] = vmr;
    return *this;
  }
  Builder& t(double zKm, double k) {
    s.tempKnots.push_back(TempKnot{zKm, k});
    return *this;
  }
  Builder& top(double km) {
    s.topAltitudeKm = km;
    return *this;
  }
  Builder& cloud(Condensate c, double baseKm, double topKm, double tau, double cover,
                 double rEffUm, double sigmaG, double nReal, double nImag) {
    CloudDeck d;
    d.species = c;
    d.baseKm = baseKm;
    d.topKm = topKm;
    d.tau550 = tau;
    d.coverage = cover;
    d.rEffUm = rEffUm;
    d.sigmaG = sigmaG;
    d.nReal = nReal;
    d.nImag = nImag;
    s.clouds.push_back(d);
    return *this;
  }
  Builder& haze(Condensate c, double scaleH, double tau, double angstrom,
                double rEffUm, double nReal, double nImag) {
    HazeDeck h;
    h.species = c;
    h.scaleHeightKm = scaleH;
    h.tau550 = tau;
    h.angstrom = angstrom;
    h.rEffUm = rEffUm;
    h.nReal = nReal;
    h.nImag = nImag;
    s.hazes.push_back(h);
    return *this;
  }
  Builder& ozone(double du) {
    s.ozoneColumnDU = du;
    return *this;
  }
  Builder& albedo(double a) {
    s.albedo = a;
    return *this;
  }
  Builder& wind(double max, double altKm) {
    s.windMax = max;
    s.windAltKm = altKm;
    return *this;
  }
  Builder& star(double teff) {
    s.stellarTeffK = teff;
    return *this;
  }
  AtmoSpec finish() const { return s; }
};

}  // namespace

const std::vector<AtmoSpec>& solarSystemBodies() {
  static std::vector<AtmoSpec> v;
  if (!v.empty()) return v;

  // ── 地球：78% N2 / 21% O2，300 DU 臭氧，水云 1–12 km，8 μm 云滴 ──────────
  v.push_back(Builder("earth", "地球", 6371.0, 9.80665, 101325.0, 288.15)
                  .gas(Gas::N2, 0.78084).gas(Gas::O2, 0.20946).gas(Gas::Ar, 0.00934)
                  .gas(Gas::CO2, 0.00042).gas(Gas::Ne, 0.0000182).gas(Gas::He, 0.0000052)
                  .gas(Gas::CH4, 0.0000019).gas(Gas::H2O, 0.0120)
                  .t(0, 288.15).t(2, 275).t(8, 236).t(11, 217).t(20, 217)
                  .t(32, 228).t(48, 271).t(55, 262).t(75, 208).t(90, 187)
                  .t(110, 210).t(140, 350).t(200, 600)
                  .top(200)
                  .cloud(Condensate::Water, 1.0, 12.0, 9.0, 0.56, 8.0, 1.6, 1.33, 1e-6)
                  .haze(Condensate::Dust, 3.0, 0.08, 1.3, 0.30, 1.53, 0.008)
                  .ozone(300)
                  .albedo(0.306)
                  .wind(62.0, 12.0)
                  .finish());

  // ── 金星：96.5% CO2 / 3.5% N2，92 bar，737K，硫酸云 45–70 km ────────────
  v.push_back(Builder("venus", "金星", 6051.8, 8.87, 9.2e6, 737.0)
                  .gas(Gas::CO2, 0.965).gas(Gas::N2, 0.0345).gas(Gas::SO2, 0.00015)
                  .gas(Gas::Ar, 0.00007).gas(Gas::H2O, 0.00003).gas(Gas::OCS, 0.0000004)
                  .t(0, 737).t(10, 660).t(30, 500).t(50, 350).t(60, 263)
                  .t(70, 230).t(90, 180).t(120, 160).t(160, 175)
                  .top(160)
                  .cloud(Condensate::SulfuricAcid, 45.0, 70.0, 28.0, 1.0, 1.0, 1.45, 1.44, 0.020)
                  .cloud(Condensate::Water, 30.0, 45.0, 1.2, 0.9, 4.0, 1.5, 1.33, 1e-6)
                  .haze(Condensate::SulfuricAcid, 6.0, 0.6, 0.4, 0.25, 1.44, 0.006)
                  .albedo(0.77)
                  .wind(100.0, 65.0)
                  .finish());

  // ── 火星：95% CO2，610 Pa，210K，沙尘暴主导，CO2 冰云 ───────────────────
  v.push_back(Builder("mars", "火星", 3389.5, 3.721, 610.0, 214.0)
                  .gas(Gas::CO2, 0.9532).gas(Gas::N2, 0.0278).gas(Gas::Ar, 0.0160)
                  .gas(Gas::O2, 0.0013).gas(Gas::CO, 0.0008).gas(Gas::H2O, 0.0002)
                  .t(0, 214).t(8, 195).t(20, 180).t(45, 165).t(60, 150)
                  .t(90, 140).t(120, 145).t(160, 160)
                  .top(160)
                  .cloud(Condensate::CO2Ice, 20.0, 40.0, 0.9, 0.25, 20.0, 1.5, 1.34, 0.0001)
                  .cloud(Condensate::Water, 8.0, 22.0, 0.4, 0.18, 2.5, 1.6, 1.33, 1e-6)
                  .haze(Condensate::Dust, 11.0, 0.8, 1.6, 1.2, 1.50, 0.055)
                  .albedo(0.25)
                  .wind(30.0, 30.0)
                  .finish());

  // ── 木星：1 bar 层 165K，氨云 + 硫化氢铵 + 水，氨晶粒 30 μm ─────────────
  v.push_back(Builder("jupiter", "木星", 69911.0, 24.79, 101325.0, 165.0)
                  .gas(Gas::H2, 0.864).gas(Gas::He, 0.134).gas(Gas::CH4, 0.0024)
                  .gas(Gas::NH3, 0.00035).gas(Gas::H2S, 0.00007).gas(Gas::H2O, 0.0004)
                  .gas(Gas::PH3, 0.000003)
                  .t(0, 165).t(20, 150).t(60, 130).t(100, 118).t(160, 105)
                  .t(240, 160).t(320, 250)
                  .top(320)
                  .cloud(Condensate::Ammonia, 0.0, 26.0, 7.5, 1.0, 30.0, 1.55, 1.43, 0.0005)
                  .cloud(Condensate::AmmoniumHydrosulfide, 30.0, 60.0, 3.0, 0.9, 12.0, 1.6, 1.62, 0.002)
                  .cloud(Condensate::Water, 68.0, 96.0, 2.0, 0.85, 20.0, 1.6, 1.33, 0.0008)
                  .haze(Condensate::Tholin, 16.0, 0.5, 2.4, 0.25, 1.65, 0.05)
                  .albedo(0.503)
                  .wind(150.0, 25.0)
                  .finish());

  // ── 土星：95.7% H2，135K，氨云稀薄，风速 400 m/s ───────────────────────
  v.push_back(Builder("saturn", "土星", 58232.0, 10.44, 101325.0, 134.0)
                  .gas(Gas::H2, 0.9575).gas(Gas::He, 0.0408).gas(Gas::CH4, 0.00045)
                  .gas(Gas::NH3, 0.0001).gas(Gas::H2O, 0.00005)
                  .t(0, 134).t(40, 118).t(90, 100).t(160, 90).t(260, 120)
                  .top(280)
                  .cloud(Condensate::Ammonia, 0.0, 40.0, 4.0, 0.95, 22.0, 1.55, 1.43, 0.0005)
                  .cloud(Condensate::AmmoniumHydrosulfide, 50.0, 95.0, 2.2, 0.85, 15.0, 1.6, 1.62, 0.002)
                  .cloud(Condensate::Water, 120.0, 170.0, 3.0, 0.8, 24.0, 1.6, 1.33, 0.0008)
                  .haze(Condensate::Tholin, 30.0, 0.35, 2.0, 0.25, 1.65, 0.05)
                  .albedo(0.342)
                  .wind(420.0, 20.0)
                  .finish());

  // ── 天王星：83% H2 / 15% He / 2.3% CH4，76K，甲烷吸收是青蓝色的根因 ─────
  v.push_back(Builder("uranus", "天王星", 25362.0, 8.87, 101325.0, 76.0)
                  .gas(Gas::H2, 0.825).gas(Gas::He, 0.152).gas(Gas::CH4, 0.023)
                  .gas(Gas::H2S, 0.00002)
                  .t(0, 76).t(50, 68).t(120, 58).t(300, 65).t(600, 100)
                  .top(600)
                  .cloud(Condensate::Methane, 0.0, 60.0, 1.2, 0.5, 8.0, 1.5, 1.31, 0.001)
                  .haze(Condensate::Tholin, 40.0, 1.6, 2.2, 0.22, 1.70, 0.06)
                  .albedo(0.30)
                  .wind(240.0, 40.0)
                  .finish());

  // ── 海王星：80% H2 / 19% He，72K，风速 600 m/s ──────────────────────────
  v.push_back(Builder("neptune", "海王星", 24622.0, 11.15, 101325.0, 72.0)
                  .gas(Gas::H2, 0.800).gas(Gas::He, 0.190).gas(Gas::CH4, 0.015)
                  .t(0, 72).t(40, 64).t(120, 55).t(300, 62).t(700, 95)
                  .top(700)
                  .cloud(Condensate::Methane, 10.0, 55.0, 0.9, 0.4, 6.0, 1.5, 1.31, 0.001)
                  .haze(Condensate::Tholin, 35.0, 0.9, 1.8, 0.20, 1.70, 0.06)
                  .albedo(0.29)
                  .wind(600.0, 30.0)
                  .finish());

  // ── 月球：几乎真空的外逸层（Ar/He/Na/K），没有云 ────────────────────────
  v.push_back(Builder("moon", "月球", 1737.4, 1.62, 3e-15, 250.0)
                  .gas(Gas::He, 0.4).gas(Gas::Ar, 0.4).gas(Gas::Ne, 0.2)
                  .t(0, 250).t(30, 300).t(100, 400)
                  .top(200).albedo(0.12).finish());

  // ── 木卫一：SO2 火山大气，极薄但显著的二氧化硫吸收 ──────────────────────
  v.push_back(Builder("io", "木卫一", 1821.6, 1.796, 0.001, 110.0)
                  .gas(Gas::SO2, 0.90).gas(Gas::O2, 0.06).gas(Gas::N2, 0.04)
                  .t(0, 110).t(50, 120).t(200, 150)
                  .top(300)
                  .cloud(Condensate::SO2Frost, 20.0, 80.0, 0.5, 0.4, 1.0, 1.5, 1.35, 0.001)
                  .haze(Condensate::Dust, 30.0, 0.25, 1.2, 0.4, 1.5, 0.01)
                  .albedo(0.63)
                  .finish());

  // ── 木卫二：O2 外逸层，冰面反照率高 ────────────────────────────────────
  v.push_back(Builder("europa", "木卫二", 1560.8, 1.315, 1e-9, 102.0)
                  .gas(Gas::O2, 0.99).gas(Gas::H2O, 0.01)
                  .t(0, 102).t(100, 120).t(300, 160)
                  .top(400).albedo(0.67).finish());

  // ── 木卫三：O2 极薄，极区极光 ───────────────────────────────────────────
  v.push_back(Builder("ganymede", "木卫三", 2634.1, 1.428, 1e-10, 110.0)
                  .gas(Gas::O2, 0.95).gas(Gas::H2O, 0.05)
                  .t(0, 110).t(150, 130).t(400, 180)
                  .top(500).albedo(0.43).finish());

  // ── 木卫四：CO2 稀薄大气 ───────────────────────────────────────────────
  v.push_back(Builder("callisto", "木卫四", 2410.3, 1.235, 1e-8, 134.0)
                  .gas(Gas::CO2, 0.9).gas(Gas::O2, 0.1)
                  .t(0, 134).t(200, 150).t(500, 190)
                  .top(600).albedo(0.22).finish());

  // ── 泰坦：94% N2 + 5.5% CH4，1.47 bar，94K，橙色有机霾 ─────────────────
  v.push_back(Builder("titan", "土卫六", 2574.7, 1.352, 147000.0, 94.0)
                  .gas(Gas::N2, 0.940).gas(Gas::CH4, 0.055).gas(Gas::H2, 0.001)
                  .gas(Gas::C2H6, 0.00002).gas(Gas::C2H2, 0.000003)
                  .t(0, 94).t(10, 88).t(30, 80).t(60, 74).t(100, 72)
                  .t(200, 80).t(400, 110).t(700, 140)
                  .top(700)
                  .cloud(Condensate::Methane, 8.0, 18.0, 3.5, 0.6, 3.0, 1.5, 1.31, 0.0005)
                  .haze(Condensate::Tholin, 60.0, 8.0, 2.6, 0.10, 1.75, 0.35)
                  .albedo(0.22)
                  .wind(20.0, 40.0)
                  .finish());

  // ── 土卫二：水汽羽流，南极喷发 ─────────────────────────────────────────
  v.push_back(Builder("enceladus", "土卫二", 252.1, 0.113, 1e-6, 75.0)
                  .gas(Gas::H2O, 0.95).gas(Gas::N2, 0.03).gas(Gas::CO2, 0.02)
                  .t(0, 75).t(50, 90).t(200, 120)
                  .top(300)
                  .cloud(Condensate::Water, 5.0, 40.0, 0.8, 0.35, 1.0, 1.4, 1.33, 1e-6)
                  .albedo(0.81)
                  .finish());

  // ── 海卫一：N2 主导的稀薄大气，1.4 Pa，氮霜云 ──────────────────────────
  v.push_back(Builder("triton", "海卫一", 1353.4, 0.779, 1.4, 38.0)
                  .gas(Gas::N2, 0.99).gas(Gas::CH4, 0.0001).gas(Gas::CO, 0.0001)
                  .t(0, 38).t(30, 45).t(100, 60)
                  .top(200)
                  .cloud(Condensate::Nitrogen, 5.0, 30.0, 0.3, 0.2, 1.0, 1.5, 1.25, 0.0)
                  .albedo(0.76)
                  .finish());

  // ── 冥王星：N2/CH4/CO，1 Pa，蓝色霾层 ─────────────────────────────────
  v.push_back(Builder("pluto", "冥王星", 1188.3, 0.62, 1.0, 40.0)
                  .gas(Gas::N2, 0.99).gas(Gas::CH4, 0.005).gas(Gas::CO, 0.0005)
                  .t(0, 40).t(20, 55).t(80, 90).t(200, 110)
                  .top(300)
                  .cloud(Condensate::Nitrogen, 10.0, 40.0, 0.2, 0.15, 1.0, 1.5, 1.25, 0.0)
                  .haze(Condensate::Tholin, 50.0, 0.35, 2.8, 0.15, 1.75, 0.10)
                  .albedo(0.52)
                  .finish());

  // ── 冥卫一：无大气 ────────────────────────────────────────────────────
  v.push_back(Builder("charon", "冥卫一", 606.0, 0.288, 1e-12, 53.0)
                  .gas(Gas::N2, 1.0)
                  .t(0, 53).t(200, 80)
                  .top(200).albedo(0.38).finish());

  // ── 水星：外逸层 Na/K/O/H ─────────────────────────────────────────────
  v.push_back(Builder("mercury", "水星", 2439.7, 3.70, 1e-12, 440.0)
                  .gas(Gas::He, 0.4).gas(Gas::Ne, 0.15).gas(Gas::Ar, 0.05)
                  .gas(Gas::CO2, 0.2)
                  .t(0, 440).t(50, 500).t(150, 600)
                  .top(300).albedo(0.088).finish());

  // ── 谷神星：水汽外逸 ──────────────────────────────────────────────────
  v.push_back(Builder("ceres", "谷神星", 473.0, 0.28, 1e-9, 168.0)
                  .gas(Gas::H2O, 0.9).gas(Gas::CO2, 0.1)
                  .t(0, 168).t(100, 190).t(300, 220)
                  .top(300).albedo(0.09).finish());

  return v;
}

const std::vector<AtmoSpec>& exoplanetArchetypes() {
  static std::vector<AtmoSpec> v;
  if (!v.empty()) return v;

  // 热木星：潮汐锁定、2–3 个木星质量、1 bar 层 1200–2000K，逆温 + 硅酸盐云
  v.push_back(Builder("hotJupiter", "热木星", 78000.0, 26.0, 101325.0, 1500.0)
                  .gas(Gas::H2, 0.88).gas(Gas::He, 0.11).gas(Gas::H2O, 0.004)
                  .gas(Gas::CO, 0.002).gas(Gas::CO2, 0.0005)
                  .t(0, 1500).t(60, 1300).t(160, 1000).t(300, 800).t(500, 1000)
                  .top(500)
                  .cloud(Condensate::Silicate, 20.0, 90.0, 6.0, 0.9, 6.0, 1.6, 1.62, 0.01)
                  .haze(Condensate::Iron, 30.0, 1.4, 1.0, 0.3, 1.9, 0.02)
                  .albedo(0.08).wind(1200.0, 60.0).finish());

  // 温带木星：720K，水云为主
  v.push_back(Builder("warmJupiter", "温带木星", 62000.0, 20.0, 101325.0, 720.0)
                  .gas(Gas::H2, 0.87).gas(Gas::He, 0.12).gas(Gas::H2O, 0.012)
                  .gas(Gas::CO2, 0.001)
                  .t(0, 720).t(80, 620).t(200, 480).t(400, 420)
                  .top(400)
                  .cloud(Condensate::Water, 15.0, 70.0, 8.0, 1.0, 14.0, 1.55, 1.33, 0.001)
                  .cloud(Condensate::Silicate, 90.0, 160.0, 2.0, 0.6, 4.0, 1.6, 1.62, 0.01)
                  .albedo(0.20).wind(300.0, 40.0).finish());

  // 迷你海王星：2–4 地球半径，富氢包层 + 厚水汽
  v.push_back(Builder("miniNeptune", "迷你海王星", 21000.0, 14.0, 200000.0, 480.0)
                  .gas(Gas::H2, 0.72).gas(Gas::He, 0.24).gas(Gas::H2O, 0.035)
                  .gas(Gas::CH4, 0.002)
                  .t(0, 480).t(100, 400).t(260, 320).t(600, 360)
                  .top(600)
                  .cloud(Condensate::Water, 30.0, 140.0, 10.0, 0.95, 10.0, 1.55, 1.33, 0.001)
                  .haze(Condensate::Tholin, 80.0, 1.8, 2.5, 0.22, 1.7, 0.06)
                  .albedo(0.25).wind(400.0, 60.0).finish());

  // 超级地球：2 地球半径，1.4 地球重力，富氮 + 水云
  v.push_back(Builder("superEarth", "超级地球", 12742.0, 13.1, 180000.0, 290.0)
                  .gas(Gas::N2, 0.75).gas(Gas::O2, 0.10).gas(Gas::CO2, 0.06)
                  .gas(Gas::H2O, 0.08).gas(Gas::Ar, 0.01)
                  .t(0, 290).t(10, 270).t(30, 220).t(60, 200).t(120, 210)
                  .top(200)
                  .cloud(Condensate::Water, 2.0, 30.0, 12.0, 0.7, 9.0, 1.6, 1.33, 1e-6)
                  .haze(Condensate::Dust, 5.0, 0.12, 1.2, 0.3, 1.5, 0.008)
                  .ozone(400).albedo(0.32).wind(80.0, 15.0).finish());

  // 海洋行星：全球海洋 + 厚水汽，云顶 900K 的"蒸汽世界"型
  v.push_back(Builder("oceanWorld", "海洋行星", 9000.0, 10.5, 300000.0, 330.0)
                  .gas(Gas::H2O, 0.60).gas(Gas::N2, 0.30).gas(Gas::CO2, 0.08)
                  .t(0, 330).t(20, 320).t(80, 300).t(200, 280)
                  .top(300)
                  .cloud(Condensate::Water, 5.0, 120.0, 28.0, 0.98, 12.0, 1.5, 1.33, 1e-6)
                  .haze(Condensate::Water, 15.0, 0.6, 0.5, 0.5, 1.33, 0.0)
                  .albedo(0.45).wind(120.0, 30.0).finish());

  // 碳行星：CO/CH4 主导，缺水的碳化硅/石墨尘埃
  v.push_back(Builder("carbonPlanet", "碳行星", 11000.0, 11.0, 120000.0, 400.0)
                  .gas(Gas::CO, 0.55).gas(Gas::CH4, 0.30).gas(Gas::H2, 0.10)
                  .gas(Gas::CO2, 0.05)
                  .t(0, 400).t(40, 360).t(120, 300).t(260, 280)
                  .top(300)
                  .cloud(Condensate::Tholin, 20.0, 90.0, 6.0, 0.8, 0.6, 1.7, 1.85, 0.05)
                  .haze(Condensate::Dust, 12.0, 1.2, 0.9, 0.15, 2.0, 0.3)
                  .albedo(0.10).wind(60.0, 40.0).finish());

  // 硫 worlds：金星类的极端版，SO2 云 + 硫霜
  v.push_back(Builder("sulfurWorld", "硫磺世界", 6800.0, 8.4, 4.0e6, 650.0)
                  .gas(Gas::CO2, 0.90).gas(Gas::SO2, 0.06).gas(Gas::N2, 0.03)
                  .gas(Gas::H2S, 0.005).gas(Gas::OCS, 0.0002)
                  .t(0, 650).t(20, 560).t(50, 430).t(80, 330).t(120, 280)
                  .top(150)
                  .cloud(Condensate::SulfuricAcid, 30.0, 60.0, 32.0, 1.0, 0.8, 1.45, 1.44, 0.008)
                  .haze(Condensate::SO2Frost, 8.0, 1.2, 0.3, 0.3, 1.35, 0.002)
                  .albedo(0.65).wind(180.0, 55.0).finish());

  // 熔岩世界：硅酸盐蒸汽 + 熔岩海，日侧 2000K，夜侧凝结成岩雨
  v.push_back(Builder("lavaWorld", "熔岩世界", 8500.0, 15.0, 50000.0, 1800.0)
                  .gas(Gas::CO2, 0.30).gas(Gas::CO, 0.40).gas(Gas::SO2, 0.20)
                  .gas(Gas::H2O, 0.05).gas(Gas::N2, 0.05)
                  .t(0, 1800).t(40, 1600).t(120, 1300).t(300, 1100)
                  .top(300)
                  .cloud(Condensate::Silicate, 10.0, 60.0, 9.0, 0.85, 3.0, 1.6, 1.62, 0.005)
                  .haze(Condensate::Iron, 10.0, 0.8, 1.0, 0.2, 2.0, 0.05)
                  .albedo(0.05).wind(200.0, 40.0).finish());

  // 冰世界：表面 60K，氮/甲烷稀薄大气
  v.push_back(Builder("iceWorld", "冰封世界", 5000.0, 5.0, 2000.0, 60.0)
                  .gas(Gas::N2, 0.70).gas(Gas::CH4, 0.20).gas(Gas::CO, 0.10)
                  .t(0, 60).t(20, 80).t(80, 120).t(200, 150)
                  .top(250)
                  .cloud(Condensate::Nitrogen, 5.0, 30.0, 0.6, 0.3, 1.0, 1.5, 1.25, 0.0)
                  .haze(Condensate::Tholin, 25.0, 0.7, 2.6, 0.18, 1.75, 0.08)
                  .albedo(0.65).finish());

  // 沙漠世界：干、尘重、氧化铁红
  v.push_back(Builder("desertWorld", "沙漠世界", 7000.0, 7.0, 40000.0, 300.0)
                  .gas(Gas::CO2, 0.80).gas(Gas::N2, 0.17).gas(Gas::Ar, 0.03)
                  .t(0, 300).t(10, 285).t(40, 260).t(120, 230)
                  .top(200)
                  .haze(Condensate::Dust, 8.0, 1.8, 1.7, 1.2, 1.52, 0.050)
                  .albedo(0.22).wind(90.0, 20.0).finish());

  // 氦行星：富 He，低分子量，标高极大，云几乎不存在
  v.push_back(Builder("heliumPlanet", "氦行星", 48000.0, 9.0, 101325.0, 200.0)
                  .gas(Gas::He, 0.90).gas(Gas::H2, 0.09).gas(Gas::CH4, 0.01)
                  .t(0, 200).t(100, 170).t(300, 150).t(800, 220)
                  .top(800)
                  .haze(Condensate::Tholin, 60.0, 0.4, 2.0, 0.2, 1.7, 0.05)
                  .albedo(0.15).wind(250.0, 100.0).finish());

  // 氨世界：冷气巨，氨云极厚
  v.push_back(Builder("ammoniaWorld", "氨云世界", 40000.0, 8.0, 101325.0, 110.0)
                  .gas(Gas::H2, 0.80).gas(Gas::He, 0.12).gas(Gas::NH3, 0.07)
                  .gas(Gas::CH4, 0.01)
                  .t(0, 110).t(80, 95).t(240, 80).t(600, 95)
                  .top(600)
                  .cloud(Condensate::Ammonia, 5.0, 150.0, 20.0, 1.0, 26.0, 1.55, 1.43, 0.001)
                  .albedo(0.55).wind(320.0, 50.0).finish());

  // 甲烷世界：海王星类但更冷
  v.push_back(Builder("methaneWorld", "甲烷世界", 30000.0, 9.5, 101325.0, 60.0)
                  .gas(Gas::H2, 0.78).gas(Gas::He, 0.18).gas(Gas::CH4, 0.04)
                  .t(0, 60).t(80, 52).t(300, 45).t(700, 70)
                  .top(700)
                  .cloud(Condensate::Methane, 5.0, 90.0, 3.0, 0.7, 5.0, 1.5, 1.31, 0.001)
                  .haze(Condensate::Tholin, 40.0, 0.8, 2.0, 0.2, 1.7, 0.06)
                  .albedo(0.30).wind(500.0, 40.0).finish());

  // 潮汐锁定岩石：昼侧岩石蒸汽，夜侧凝结，形成昼夜大气环流
  v.push_back(Builder("eyeballWorld", "眼球世界", 9000.0, 12.0, 60000.0, 320.0)
                  .gas(Gas::N2, 0.70).gas(Gas::H2O, 0.20).gas(Gas::CO2, 0.10)
                  .t(0, 320).t(30, 290).t(100, 240).t(250, 200)
                  .top(250)
                  .cloud(Condensate::Water, 5.0, 60.0, 14.0, 0.6, 10.0, 1.6, 1.33, 1e-6)
                  .albedo(0.35).wind(60.0, 30.0).finish());

  // 氦气巨（puff planet）：低密度，半径大，质量小
  v.push_back(Builder("puffPlanet", "蓬松行星", 95000.0, 3.0, 30000.0, 400.0)
                  .gas(Gas::H2, 0.75).gas(Gas::He, 0.22).gas(Gas::H2O, 0.02)
                  .t(0, 400).t(200, 330).t(600, 280).t(1200, 300)
                  .top(1200)
                  .cloud(Condensate::Water, 60.0, 400.0, 2.0, 0.5, 8.0, 1.5, 1.33, 1e-4)
                  .albedo(0.40).wind(200.0, 200.0).finish());

  // 超高热木星：硅酸盐 + 铁云，3500K
  v.push_back(Builder("ultraHotJupiter", "极热木星", 85000.0, 30.0, 101325.0, 3500.0)
                  .gas(Gas::H2, 0.70).gas(Gas::He, 0.25).gas(Gas::CO, 0.03)
                  .gas(Gas::CO2, 0.01)
                  .t(0, 3500).t(80, 3000).t(200, 2400).t(500, 1800)
                  .top(500)
                  .cloud(Condensate::Iron, 20.0, 100.0, 12.0, 0.95, 2.0, 1.6, 1.9, 0.03)
                  .cloud(Condensate::Silicate, 120.0, 260.0, 4.0, 0.8, 3.0, 1.6, 1.62, 0.01)
                  .albedo(0.06).wind(2500.0, 80.0).finish());

  // 亚海王星：介于地球与海王星之间，富水
  v.push_back(Builder("subNeptune", "亚海王星", 16000.0, 11.0, 80000.0, 350.0)
                  .gas(Gas::H2, 0.60).gas(Gas::He, 0.25).gas(Gas::H2O, 0.14)
                  .gas(Gas::CH4, 0.01)
                  .t(0, 350).t(100, 300).t(300, 240).t(700, 260)
                  .top(700)
                  .cloud(Condensate::Water, 20.0, 200.0, 6.0, 0.8, 8.0, 1.5, 1.33, 1e-4)
                  .haze(Condensate::Tholin, 60.0, 0.9, 2.2, 0.2, 1.7, 0.06)
                  .albedo(0.28).wind(350.0, 70.0).finish());

  // 巨地球：5 地球半径，氢包层很薄
  v.push_back(Builder("megaEarth", "巨地球", 32000.0, 22.0, 400000.0, 500.0)
                  .gas(Gas::H2, 0.45).gas(Gas::He, 0.15).gas(Gas::H2O, 0.30)
                  .gas(Gas::CO2, 0.10)
                  .t(0, 500).t(150, 420).t(400, 340).t(900, 320)
                  .top(900)
                  .cloud(Condensate::Water, 40.0, 260.0, 14.0, 0.9, 12.0, 1.5, 1.33, 1e-4)
                  .albedo(0.30).wind(500.0, 100.0).finish());

  // 流浪行星：无恒星，大气顶部冷到 20K，甲烷凝华
  v.push_back(Builder("roguePlanet", "流浪行星", 60000.0, 15.0, 50000.0, 45.0)
                  .gas(Gas::H2, 0.85).gas(Gas::He, 0.13).gas(Gas::CH4, 0.02)
                  .t(0, 45).t(150, 35).t(400, 25).t(900, 20)
                  .top(900)
                  .cloud(Condensate::Methane, 60.0, 300.0, 5.0, 0.8, 8.0, 1.5, 1.31, 0.001)
                  .albedo(0.10).wind(100.0, 100.0).finish());

  // 海洋冰下世界（hycean）：氢气 + 全球海洋
  v.push_back(Builder("hycean", "氢海行星", 18000.0, 13.5, 150000.0, 400.0)
                  .gas(Gas::H2, 0.70).gas(Gas::He, 0.10).gas(Gas::H2O, 0.18)
                  .gas(Gas::NH3, 0.02)
                  .t(0, 400).t(100, 350).t(300, 300).t(700, 290)
                  .top(700)
                  .cloud(Condensate::Water, 20.0, 220.0, 18.0, 0.95, 10.0, 1.5, 1.33, 1e-4)
                  .haze(Condensate::Tholin, 50.0, 1.1, 2.3, 0.2, 1.7, 0.06)
                  .albedo(0.35).wind(260.0, 60.0).finish());

  // 铁行星：金属蒸汽 + 铁云，高反照率
  v.push_back(Builder("ironWorld", "铁核世界", 5000.0, 18.0, 2000.0, 900.0)
                  .gas(Gas::CO2, 0.50).gas(Gas::CO, 0.30).gas(Gas::SO2, 0.10)
                  .gas(Gas::H2O, 0.10)
                  .t(0, 900).t(30, 800).t(100, 700).t(250, 650)
                  .top(250)
                  .cloud(Condensate::Iron, 10.0, 70.0, 4.0, 0.6, 1.5, 1.6, 1.9, 0.02)
                  .albedo(0.15).wind(150.0, 30.0).finish());

  // 全硅酸盐：无氢，纯岩石蒸汽
  v.push_back(Builder("silicateWorld", "硅酸盐世界", 7600.0, 14.0, 20000.0, 1400.0)
                  .gas(Gas::CO2, 0.55).gas(Gas::CO, 0.30).gas(Gas::SO2, 0.15)
                  .t(0, 1400).t(50, 1200).t(150, 1000).t(300, 900)
                  .top(300)
                  .cloud(Condensate::Silicate, 15.0, 90.0, 5.0, 0.7, 2.0, 1.6, 1.62, 0.008)
                  .albedo(0.12).wind(220.0, 40.0).finish());

  // 二氧化碳冰世界
  v.push_back(Builder("co2World", "干冰世界", 4500.0, 4.0, 5000.0, 180.0)
                  .gas(Gas::CO2, 0.90).gas(Gas::N2, 0.09).gas(Gas::Ar, 0.01)
                  .t(0, 180).t(20, 160).t(80, 130).t(200, 120)
                  .top(250)
                  .cloud(Condensate::CO2Ice, 10.0, 60.0, 2.0, 0.5, 15.0, 1.5, 1.34, 0.0001)
                  .haze(Condensate::Dust, 10.0, 0.5, 1.5, 0.7, 1.5, 0.01)
                  .albedo(0.45).wind(40.0, 20.0).finish());

  // 薄大气岩石（类水星但稍厚）
  v.push_back(Builder("thinRock", "裸岩世界", 3000.0, 3.3, 20.0, 230.0)
                  .gas(Gas::CO2, 0.85).gas(Gas::N2, 0.10).gas(Gas::Ar, 0.05)
                  .t(0, 230).t(30, 250).t(150, 300)
                  .top(200).albedo(0.12).finish());

  // 无大气（月球类）
  v.push_back(Builder("airless", "无大气天体", 1500.0, 1.6, 1e-13, 200.0)
                  .gas(Gas::He, 0.6).gas(Gas::Ar, 0.4)
                  .t(0, 200).t(100, 260).t(300, 320)
                  .top(300).albedo(0.14).finish());

  return v;
}

const std::vector<AtmoSpec>& stellarBodies() {
  static std::vector<AtmoSpec> v;
  if (!v.empty()) return v;

  // G2V 太阳光球：5772K，氢负离子吸收导致 450–550nm 略暗（所以偏黄）
  v.push_back(Builder("sun", "太阳（光球）", 696000.0, 274.0, 1e4, 5772.0)
                  .gas(Gas::H2, 0.90).gas(Gas::He, 0.10)
                  .star(5772.0).top(3000).albedo(0.0).finish());

  // M 型红矮星：3200K，分子带（TiO/VO）让可见光偏橙红
  v.push_back(Builder("redDwarf", "红矮星", 200000.0, 200.0, 1e4, 3200.0)
                  .gas(Gas::H2, 0.95).gas(Gas::He, 0.05)
                  .star(3200.0).top(2500).albedo(0.0).finish());

  // A 型蓝白星：9500K
  v.push_back(Builder("blueStar", "蓝白星", 900000.0, 400.0, 1e4, 9500.0)
                  .gas(Gas::H2, 0.92).gas(Gas::He, 0.08)
                  .star(9500.0).top(3500).albedo(0.0).finish());

  // 红巨星：3500K，半径巨大
  v.push_back(Builder("redGiant", "红巨星", 5.0e7, 20.0, 1e2, 3500.0)
                  .gas(Gas::H2, 0.85).gas(Gas::He, 0.15)
                  .star(3500.0).top(8000).albedo(0.0).finish());

  return v;
}

std::vector<AtmoSpec> allBodies() {
  std::vector<AtmoSpec> out;
  for (const auto& s : solarSystemBodies()) out.push_back(s);
  for (const auto& s : exoplanetArchetypes()) out.push_back(s);
  for (const auto& s : stellarBodies()) out.push_back(s);
  return out;
}

const AtmoSpec* findBody(const std::string& id) {
  static std::vector<AtmoSpec> all = allBodies();
  for (const auto& s : all) if (s.id == id) return &s;
  return nullptr;
}

std::string archetypeFor(const std::string& type, double radiusKm, double tempK) {
  if (type == "gas") {
    if (tempK > 1200) return "hotJupiter";
    if (tempK > 600) return "warmJupiter";
    if (radiusKm < 40000) return "subNeptune";
    return "jupiter";
  }
  if (type == "ice") {
    if (tempK < 80) return "methaneWorld";
    if (tempK < 150) return "ammoniaWorld";
    return "neptune";
  }
  if (type == "lava") return "lavaWorld";
  if (type == "rock") {
    if (radiusKm < 2000) return "airless";
    if (tempK > 700) return "silicateWorld";
    if (tempK < 100) return "iceWorld";
    if (tempK > 380) return "desertWorld";
    return "earth";
  }
  return "earth";
}

}  // namespace atmo



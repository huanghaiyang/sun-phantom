// 日冕幽灵 / SUN PHANTOM —— 行星大气系统（离线烘焙 + 运行时参数导出）
//
// 设计原则：
//   1. 每个天体的大气由"成分 + 温度剖面 + 重力 + 凝结核/尘/霾"决定，
//      不是手调一个颜色。瑞利系数按气体折射率算，米氏散射按粒径分布算，
//      臭氧/甲烷/氨的吸收带按波段算 —— 金星发黄、火星发土黄、泰坦发橙、
//      海王星发蓝，都是这些项自然的结果。
//   2. 引擎是离线的：启动时把 30 个天体各烘 520 层剖面 + 81 个波长的光学系数，
//      写进 public/data/atmospheres.json，浏览器只做插值。
//   3. 同时把剖面导出成 C++ 表（generated/*.inc），供运行时/单元测试直接查，
//      避免"烘焙器算的和渲染时用的不是一回事"。
#pragma once

#include <cmath>
#include <cstdint>
#include <string>
#include <vector>
#include <algorithm>

namespace atmo {

constexpr double PI = 3.14159265358979323846;
constexpr double DEG = PI / 180.0;
constexpr double R_GAS = 8.31446261815324;      // J/(mol·K)
constexpr double N_AVOGADRO = 6.02214076e23;
constexpr double K_BOLTZMANN = 1.380649e-23;
constexpr double C_LIGHT = 2.99792458e8;
constexpr double R_EARTH = 6.371e6;             // m
constexpr double G_EARTH = 9.80665;             // m/s²
constexpr double P_EARTH = 101325.0;            // Pa
constexpr double T_EARTH = 288.15;              // K

struct Vec3 {
  double x = 0, y = 0, z = 0;
  Vec3() = default;
  Vec3(double a, double b, double c) : x(a), y(b), z(c) {}
  Vec3 operator+(const Vec3& o) const { return {x + o.x, y + o.y, z + o.z}; }
  Vec3 operator-(const Vec3& o) const { return {x - o.x, y - o.y, z - o.z}; }
  Vec3 operator*(double s) const { return {x * s, y * s, z * s}; }
  Vec3 operator*(const Vec3& o) const { return {x * o.x, y * o.y, z * o.z}; }
  Vec3& operator+=(const Vec3& o) { x += o.x; y += o.y; z += o.z; return *this; }
  double maxComp() const { return std::max(x, std::max(y, z)); }
  double sum() const { return x + y + z; }
};

inline double clampd(double v, double lo, double hi) { return v < lo ? lo : (v > hi ? hi : v); }
inline double lerp(double a, double b, double t) { return a + (b - a) * t; }
inline double smoothstep(double e0, double e1, double x) {
  double t = clampd((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
inline double sq(double v) { return v * v; }

// ── 光谱网格：380–780 nm，5 nm 一档，81 个通道 ────────────────────────────
constexpr int NLAMBDA = 81;
constexpr double LAMBDA_MIN = 380.0;
constexpr double LAMBDA_MAX = 780.0;
constexpr double LAMBDA_STEP = 5.0;

inline double lambdaAt(int i) { return LAMBDA_MIN + LAMBDA_STEP * i; }

// 三刺激值近似（多瓣高斯拟合，误差 < 2%）：把光谱辐亮度折成线性 sRGB
Vec3 spectrumToRGB(const double* spec, int n = NLAMBDA);

// 太阳光谱（归一化到 1，AM0），只保留可见光波段的相对形状
double solarIrradiance(double nm);

// ── 气体种类 ──────────────────────────────────────────────────────────────
enum class Gas {
  N2, O2, Ar, CO2, CH4, H2, He, H2O, O3, SO2, H2S, NH3, NO2,
  CO, Ne, HCl, HF, C2H2, C2H6, PH3, HCN, N2O, Kr, Xe, Cl2, OCS
};

const char* gasName(Gas g);
double gasMolarMass(Gas g);        // g/mol

// 标准状态下 (273.15K, 101325Pa) 的折射率实部
double gasRefractivity(Gas g);

// 瑞利散射截面（m²/分子），King 修正因子已含
double rayleighCrossSection(Gas g, double lambdaNm);

// 吸收截面（m²/分子）：只对可见光有意义的几条带（O3 查普伊斯、NO2、CH4、NH3…）
double absorptionCrossSection(Gas g, double lambdaNm);

// 连续吸收（CO2 的 1.06/1.2 μm 翼、H2 碰撞诱导吸收等）按经验项给
double continuumCrossSection(Gas g, double lambdaNm, double pressurePa);

// ── 凝结核 / 气溶胶 ───────────────────────────────────────────────────────
enum class Condensate {
  Water, SulfuricAcid, Ammonia, AmmoniumHydrosulfide, Methane, Nitrogen,
  CO2Ice, Dust, Tholin, SO2Frost, Silicate, Iron, None
};

const char* condensateName(Condensate c);
double condensateDensity(Condensate c);     // kg/m³
double condensateRefractiveIndex(Condensate c); // 实部（1.3–1.6）

// 饱和蒸汽压（Pa）：Clausius–Clapeyron，参数按物质给
double saturationPressure(Condensate c, double tempK);

}  // namespace atmo
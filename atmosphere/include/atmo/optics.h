// 光学积分：弦长、Chapman 掠射、逐波长透过率、单次散射天空色
//
// 渲染时前端拿的是烘焙好的 β_R/β_M/β_O3（每公里），
// 这里的函数负责把"物理量 → 屏幕颜色"这一步做对：
//   · 天顶蓝、地平线白、日落红，同一条公式自然给出
//   · 火星的土黄来自尘霾 β_M 的波长依赖（Ångström 指数）
//   · 金星的整体偏黄来自硫酸云 + 强米氏前向散射
#pragma once

#include "atmo/core.h"
#include "atmo/profile.h"
#include "atmo/mie.h"

namespace atmo {

struct OpticalCoeffs {
  double betaR[NLAMBDA];   // 1/km
  double betaM[NLAMBDA];   // 1/km（云 + 霾，整层平均）
  double betaClear[NLAMBDA]; // 1/km（无云视线上的米氏散射背景：霾 + 少量云边缘）
  double betaA[NLAMBDA];   // 1/km（吸收：臭氧/甲烷/二氧化氮…）
  // 竖直柱光学厚度（无量纲）：天空色必须用柱量而不是"每公里 × 9"，
  // 否则土卫六 4.2 的托林霾会被稀释成薄霾，天空算成蓝的。
  double tauRcol[NLAMBDA];
  double tauClearCol[NLAMBDA]; // 霾 + 云缝（晴空视线）
  double tauAcol[NLAMBDA];
  double tauHazeCol[NLAMBDA];  // 全部霾柱量（不含云）
  double cloudSSA[NLAMBDA];    // 云的单次散射反照率（用于雾感/白化程度）
  double mieG = 0.76;
};

// 太阳天顶角的 Chapman 函数（球面大气，含掠射增强）
double chapmanFunction(double mu, double radiusKm, double scaleHeightKm);

// 从高度 z0 沿方向 mu（天顶余弦）到大气顶的光学厚度
double opticalDepth(const OpticalCoeffs& c, double lambdaNm, double mu,
                    double z0Km, double radiusKm, double scaleHeightKm);

// 三通道透过率（RGB，线性）
Vec3 transmittanceRGB(const OpticalCoeffs& c, double mu, double z0Km,
                      double radiusKm, double scaleHeightKm);

// 单次散射天空色：视线方向 viewDir 与太阳方向 sunDir（都在本地水平坐标，
// y 向上），返回线性 RGB。肉眼看到的"天蓝/日落红/火星土黄"由它决定。
Vec3 skyRadiance(const OpticalCoeffs& c, const Vec3& viewDir, const Vec3& sunDir,
                 double radiusKm, double scaleHeightKm, double sunIntensity);

// 行星边缘大气环：观察者在轨道的散射亮度（供外层 halo 用）
Vec3 limbRadiance(const OpticalCoeffs& c, const Vec3& viewDir, const Vec3& sunDir,
                  double radiusKm, double scaleHeightKm);

// 光谱合成天空色：半无限大气反射率 R(λ)=(1-s)/(1+s)，s=sqrt(1-ω)，
// ω 为单次散射反照率。这条式子同时给出地球的蓝、火星的土黄、金星的黄白、
// 泰坦的橙 —— 差异全部来自 β_sca 与 β_abs 的波长结构，没有手调色。
Vec3 skyColorSpectral(const OpticalCoeffs& c, double hazeGain = 1.0);

// 由 Profile 生成 81 波长的系数表（1/km）
OpticalCoeffs buildCoeffs(const AtmoSpec& spec, const Profile& p);

// 把系数表压成 3 通道（供 shader 用；保持能量守恒）
void coeffsToRGB(const OpticalCoeffs& c, double outBetaR[3], double outBetaM[3],
                 double outBetaA[3]);

// 太阳透过大气后的颜色（日落时太阳变红/变扁）
Vec3 sunThroughAtmosphere(const OpticalCoeffs& c, double mu, double airmass);

}  // namespace atmo



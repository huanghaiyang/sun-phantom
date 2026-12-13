// 米氏散射：球形粒子、复折射率、对数正态粒径分布。
// 云滴/硫酸气溶胶/氨冰晶/硅酸盐尘埃都走这一条路径，
// 只是 (n, k)、有效半径 r_eff、几何标准差 σ_g 不同。
#pragma once

#include "atmo/core.h"
#include <complex>

namespace atmo {

struct MieResult {
  double qext = 0;   // 消光效率
  double qsca = 0;   // 散射效率
  double g = 0;      // 不对称因子
};

// 单分散：尺寸参数 x = 2πr/λ，复折射率 m = n + ik
MieResult mieSphere(double x, double mRe, double mImag);

struct SizeDistribution {
  double rEffUm = 1.0;    // 有效半径（μm）
  double sigmaG = 1.5;    // 几何标准差
};

// 多分散：按对数正态加权积分（48 个半径节点，Gauss–Hermite 式采样）
MieResult miePolydisperse(double lambdaNm, double nReal, double nImag,
                          SizeDistribution dist, int nodes = 48);

// 消光系数（1/m）：给定数密度与粒径分布
double extinctionCoefficient(double lambdaNm, double nReal, double nImag,
                             SizeDistribution dist, double numberDensity,
                             MieResult* out = nullptr);

// Henyey–Greenstein 相函数（大气渲染里用，前向峰靠 g 控制）
double hgPhase(double cosTheta, double g);
// Cornette–Shanks：比 HG 更贴近米氏云层的双瓣形状
double csPhase(double cosTheta, double g);
// 瑞利相函数
double rayleighPhase(double cosTheta);

}  // namespace atmo
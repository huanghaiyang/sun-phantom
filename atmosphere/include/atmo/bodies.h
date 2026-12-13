// 天体定义：太阳系真实大气 + 太阳系外典型类型（按物理分类，不逐个编造）
//
// 太阳系内的参数取自公开探测结果（金星 92 bar/737K、泰坦 1.47 bar/94K、
// 木星 1 bar 层 165K、海王星 600 m/s 纬向风…）。太阳系外不给"某个编号"，
// 而给类型原型：热木星、迷你海王星、海洋行星、碳行星、熔岩世界、氦行星…
// 前端按程序化星系的 type 映射到原型，这样 5 万个天体也各有着落。
#pragma once

#include "atmo/profile.h"
#include <string>
#include <vector>

namespace atmo {

// 太阳系 8 行星 + 主要卫星 + 矮行星 + 原行星
const std::vector<AtmoSpec>& solarSystemBodies();

// 太阳系外原型
const std::vector<AtmoSpec>& exoplanetArchetypes();

// 恒星大气（光球/色球，用于恒星边缘的临边昏暗与色球辉光）
const std::vector<AtmoSpec>& stellarBodies();

// 全部（用于烘焙）
std::vector<AtmoSpec> allBodies();

const AtmoSpec* findBody(const std::string& id);

// 按程序化行星类型（gas/ice/rock/lava/ocean…）取一个原型 id
std::string archetypeFor(const std::string& type, double radiusKm, double tempK);

}  // namespace atmo
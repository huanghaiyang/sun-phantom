#include "atmo/bodies.h"
#include "atmo/optics.h"
#include <cstdio>
using namespace atmo;
int main(){
  const AtmoSpec* e = findBody("earth");
  Profile p = buildProfile(*e);
  OpticalCoeffs c = buildCoeffs(*e, p);
  for (int idx : {17, 34, 46}) printf("idx=%d nm=%.0f bR=%.6g bM=%.6g bA=%.6g\n", idx, lambdaAt(idx), c.betaR[idx], c.betaM[idx], c.betaA[idx]);
  double bR[3],bM[3],bA[3]; coeffsToRGB(c,bR,bM,bA);
  printf("RGB bR=%.4g %.4g %.4g  bM=%.4g %.4g %.4g  bA=%.4g %.4g %.4g\n", bR[0],bR[1],bR[2],bM[0],bM[1],bM[2],bA[0],bA[1],bA[2]);
  Vec3 s = skyRadiance(c, Vec3{0,1,0}, Vec3{0,0.6,0.8}, 6371, p.points.front().scaleHeightKm, 1.0);
  printf("sky = %.6g %.6g %.6g\n", s.x, s.y, s.z);
  Vec3 h = skyRadiance(c, Vec3{0,0.02,1}, Vec3{0.9,0.06,0.4}, 6371, p.points.front().scaleHeightKm, 1.0);
  printf("horizon = %.6g %.6g %.6g\n", h.x, h.y, h.z);
}

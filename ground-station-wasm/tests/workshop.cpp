#include <SatellightText.h>
#include <cassert>
#include <cstring>

int main() {
  using namespace SatellightText;
  static_assert(UnitJ == SequencedTemperature && UnitK == PlainTemperature,
                "Workshop sketches must retain both schema names");
  Frame j{}, k{};
  assert(unitJ("SECEP,1,TEMP,26.31", 18, 42, 500, j));
  assert(unitK("$Temp,26.31", 18, 42, 1, 500, k));
  assert(!std::memcmp(j.bytes, k.bytes, sizeof j.bytes));
  assert(j.bytes[20] == 0x47 && j.bytes[21] == 0x0a);
  assert(!unitJ("SENSOR,1,TEMP,26.31", 18, 42, 500, j));
  for (auto b : j.bytes) assert(b == 0);
  assert(unitJ("SECEP,1,TEMP,NA", 18, 42, 500, j));
  assert((j.bytes[4] & 7) == 4);
}

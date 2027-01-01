#pragma once
namespace SateLinkText {
constexpr Schema UnitJ = SequencedTemperature;
constexpr Schema UnitK = PlainTemperature;
template<class... Args> inline bool unitJ(Args&&... args) {
  return parseSequencedTemperature(args...);
}
template<class... Args> inline bool unitK(Args&&... args) {
  return parsePlainTemperature(args...);
}
}

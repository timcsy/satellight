# Telemetry data contract (draft)

`telemetry.schema.json` defines the readable, hardware-independent event model for ground decoding, APIs, dashboards, and recorded examples. `examples/telemetry-sample.jsonl` contains synthetic records only; it is not a flight log.

The schema is version `0.1-draft`. It records the currently agreed choices:

- Five TCS34725 light events per measurement cycle; all RGBC channels are recorded to SD. RF inclusion of Clear is still pending link-budget decisions.
- SHT31 humidity events contain RH only. The returned SHT31 temperature value is discarded.
- DS18B20 roles are `payload_internal`, `external_reference`, and `heatsink_surface`.
- Solar panel voltage/current events are engineering power-health data, not substitutes for a sixth optical sensor.
- Each event keeps its own monotonic sample time and sequence to support different sensor rates.

This schema defines the readable event model, not the on-wire encoding. A proposed SD/frame layout and sample-acquisition flow are recorded in [`binary-format.md`](binary-format.md); it is a draft and has a partial receiver implementation and no hardware verification. Sample rates, sensor calibration, quaternion coordinate convention, and final power-channel map remain open.

## Binary radio link

Use custom binary frames end to end. The independent ground station
archives incoming bytes before decoding them. JSON is for ground-side use.
See the [receiver](../../Satellight-Archive/legacy/README.md) and
[acceptance criteria](../../Satellight-Archive/legacy/requirements.md).

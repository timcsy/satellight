# Telemetry data contract (draft)

`telemetry.schema.json` defines the readable, hardware-independent event model for ground decoding, APIs, dashboards, and recorded examples. `examples/telemetry-sample.jsonl` contains synthetic records only; it is not a flight log.

The schema is version `0.1-draft`. It records the currently agreed choices:

- Five TCS34725 light events per measurement cycle; all RGBC channels are recorded to SD. RF inclusion of Clear is still pending link-budget decisions.
- SHT31 humidity events contain RH only. The returned SHT31 temperature value is discarded.
- DS18B20 roles are `payload_internal`, `external_reference`, and `heatsink_surface`.
- Solar panel voltage/current events are engineering power-health data, not substitutes for a sixth optical sensor.
- Each event keeps its own monotonic sample time and sequence to support different sensor rates.

This schema defines the readable event model, not the on-wire encoding. A proposed SD/frame layout and sample-acquisition flow are recorded in [`binary-format.md`](binary-format.md); it is a draft and has not been implemented or hardware-verified. Sample rates, sensor calibration, quaternion coordinate convention, and final power-channel map remain open.

## Wire-profile direction (draft, not yet approved)

The acquisition pipeline and SD binary log are planned to work before the receiver decision. Keep the sensor/event meaning and local archive the same; select only the RF output adapter/profile once the approved receiver path is known. See [`binary-format.md`](binary-format.md) for the proposed frame and acquisition flow.

Keep this event schema and its functional sensor/data meanings independent of the transmission encoding. A pre-flight `wire_profile` may select one matched flight encoder and ground-station decoder:

- `custom_binary`: compact team-defined packet(s); requires permission to operate our ground receiver or an approved integration path, plus a complete framing/version/sequence/checksum definition.
- `base64_text_compat`: encode a binary record as a framed, printable Base64 text line. Unit K says BalloonReceiver logs all received raw text, including unknown headers; a local adapter can read `SerialPortRx` raw logs and decode it to the common event model. This does not make BalloonReceiver's Monitor/Map understand or visualize Base64 fields; that decoder only handles recognized/configured fields. Line framing and raw-log flush behavior still need a sample-based check.

Both decoders must emit the same canonical events and preserve equivalent timestamps, values, quality flags, sequence/loss information, and SD buffering behavior. The dashboard and analysis must not depend on the selected wire profile. Prefer applying the mode switch only at the RF encoder/decoder boundary, so SD keeps the agreed compact local record regardless of which RF compatibility mode is selected. Base64 text length is `4 * ceil(binary_bytes / 3)` characters, before line markers, IDs, checksums and other framing, so its payload expansion is about one third for larger payloads.

Select the profile before a flight and record it in both flight and ground-station logs. Do not switch encodings mid-flight unless an explicit, verified negotiation/synchronization mechanism is designed. Course Unit K supports retaining unknown raw text; the exact Base64 line format and log timing still need a sample-based check. Team/NCKU approval for a custom receiver and RF link-budget measurements remain pending.

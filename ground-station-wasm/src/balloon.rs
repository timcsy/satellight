// Derived classroom records. Use only the final observation in each direct batch.
use super::*;
fn coordinate(e: i64, width: usize) -> String {
    let units = (e.abs() * 600000 + 5000000) / 10000000;
    format!(
        "{:0width$}{:02}.{:04}",
        units / 600000,
        units % 600000 / 10000,
        units % 10000
    )
}
pub fn gga(v: &[i64]) -> Option<String> {
    let [time, lat, lon, alt, fix, sats, hdop] = *v else {
        return None;
    };
    if time <= 0
        || lat.abs() > 900000000
        || lon.abs() > 1800000000
        || !(1..=8).contains(&fix)
        || sats > 99
    {
        return None;
    }
    let body = format!(
        "GPGGA,{:02}{:02}{:02}.00,{},{},{},{},{fix},{sats:02},{:.1},{:.1},M,,M,,",
        time / 3600 % 24,
        time / 60 % 60,
        time % 60,
        coordinate(lat, 2),
        if lat < 0 { "S" } else { "N" },
        coordinate(lon, 3),
        if lon < 0 { "W" } else { "E" },
        hdop as f64 / 100.,
        alt as f64 / 100.
    );
    Some(format!(
        "${body}*{:02X}\r\n",
        body.bytes().fold(0, |a, b| a ^ b)
    ))
}
fn adc(rows: &satelink::columns::Batch, c: &Value) -> Option<String> {
    let mut channels = [const { None }; 7];
    for (_, _, source, v) in rows {
        let i = *source as usize;
        if i >= 7 {
            continue;
        }
        let cal = &c["calibration"][i];
        let x = if c["simulated"] == true {
            *v.first()? as f64 * 0.0025
        } else {
            *v.first()? as f64 * cal[0].as_f64()? + cal[1].as_f64()?
        };
        if !x.is_finite() {
            return None;
        }
        channels[i] = Some(format!("{x:.2}"));
    }
    Some(format!(
        "$ADC,{}\r\n",
        channels.into_iter().collect::<Option<Vec<_>>>()?.join(",")
    ))
}
type Batch = satelink::columns::Batch;

// Both live presentation and file export follow the same sequence and clock.
#[derive(Default)]
struct Clock {
    flight: Option<u32>,
    seq: Option<u32>,
    prev: Option<u32>,
    elapsed: u64,
}
impl Clock {
    fn advance(&mut self, id: u32, seq: u32, ms: u32) -> Result<bool, &'static str> {
        if *self.flight.get_or_insert(id) != id {
            return Err("請分開不同任務");
        }
        if self
            .seq
            .is_some_and(|n| !(1..0x80000000).contains(&seq.wrapping_sub(n)))
        {
            return Ok(false);
        }
        self.seq = Some(seq);
        let dt = ms.wrapping_sub(*self.prev.get_or_insert(ms));
        if dt < 0x80000000 {
            self.elapsed += dt as u64;
            self.prev = Some(ms);
        }
        Ok(true)
    }
}

fn line(rows: &Batch, q: u8, temp: u8, c: &Value) -> Option<(usize, Option<String>)> {
    let (_, k, s, v) = rows.last()?;
    let i = match k {
        35 if *s == temp => 0,
        64 => 1,
        1 | 32 => 2,
        _ => return None,
    };
    let value = if q & 7 != 1 {
        None
    } else {
        match i {
            0 => Some(format!("$Temp,{:.2}\r\n", *v.first()? as f64 / 100.)),
            1 => adc(rows, c),
            _ => gga(v),
        }
    };
    Some((i, value))
}

fn settings(c: &Value) -> Result<(u64, u8), &'static str> {
    let step = c["interval"]
        .as_u64()
        .filter(|x| matches!(x, 1 | 2 | 5 | 10 | 30 | 60))
        .ok_or("取樣間隔錯誤")?
        * 1000;
    let temp = c["temp"]
        .as_u64()
        .filter(|x| matches!(x, 18..=20))
        .ok_or("來源錯誤")? as u8;
    Ok((step, temp))
}

// Process only newly validated frames. The caller owns the cursor, independent
// of the receiver and of other missions. A null line invalidates that slot.
pub fn preview(data: &[u8]) -> Result<Value, &'static str> {
    type Input = (u32, u32, u32, u8, u8, Option<Batch>);
    type State = (Option<u32>, Option<u32>, Option<u32>, u64);
    let (config, (flight, seq, prev, elapsed), frames): (Value, State, Vec<Input>) =
        serde_json::from_slice(data).map_err(|_| "文字轉換輸入錯誤")?;
    let (step, temp) = settings(&config)?;
    let mut clock = Clock {
        flight,
        seq,
        prev,
        elapsed,
    };
    let mut updates = vec![];
    for (id, n, ms, k, q, rows) in frames {
        if !clock.advance(id, n, ms)? || !matches!(k, 32 | 35 | 64 | 226..=228) {
            continue;
        }
        if let Some((slot, value)) = rows.as_ref().and_then(|r| line(r, q, temp, &config)) {
            updates.push((clock.elapsed / step * step, slot, value));
        }
    }
    Ok(json!([
        [clock.flight, clock.seq, clock.prev, clock.elapsed],
        updates
    ]))
}

pub fn render(data: &[u8]) -> Result<Value, &'static str> {
    let pos = data.iter().position(|&b| b == 10).ok_or("缺少設定")?;
    let c: Value = serde_json::from_slice(&data[..pos]).map_err(|_| "設定格式錯誤")?;
    let (step, temp) = settings(&c)?;
    let mut reader = Stream::default();
    let mut clock = Clock::default();
    let mut buckets = std::collections::BTreeMap::new();
    let mut skipped = 0;
    for f in reader.feed(&data[pos + 1..], true) {
        if !clock.advance(f.id, f.seq, f.ms)? {
            skipped += 1;
            continue;
        }
        if !matches!(f.k, 32 | 35 | 64 | 226..=228) {
            continue;
        }
        let Some(rows) = decode(&f) else {
            skipped += 1;
            continue;
        };
        let Some((i, value)) = line(&rows, f.q, temp, &c) else {
            continue;
        };
        let lines = buckets
            .entry(clock.elapsed / step * step)
            .or_insert_with(|| [None, None, None]);
        lines[i] = value;
        if lines[i].is_none() {
            skipped += 1
        }
    }
    let mut raw = String::new();
    let mut gps = String::new();
    let mut timeline = String::from("offset_ms,start,length\r\n");
    let mut parts = vec![];
    let (mut start, mut deadline) = (0, 180000);
    let mut counts = [0; 3];
    for (t, lines) in buckets {
        if lines.iter().all(Option::is_none) {
            continue;
        }
        if t >= deadline {
            if start < raw.len() {
                parts.push(raw[start..].to_string());
                start = raw.len()
            }
            deadline += ((t - deadline) / 180000 + 1) * 180000
        }
        let offset = raw.len();
        for (i, line) in lines.iter().enumerate() {
            if let Some(text) = line {
                counts[i] += 1;
                raw.push_str(text);
                if i == 2 {
                    gps.push_str(
                        &text
                            .split(',')
                            .map(|x| if x.is_empty() { "0" } else { x })
                            .collect::<Vec<_>>()
                            .join(","),
                    )
                }
            }
        }
        timeline.push_str(&format!("{t},{offset},{}\r\n", raw.len() - offset));
        if raw.len() - start >= 512000 {
            parts.push(raw[start..].to_string());
            start = raw.len();
            deadline = t + 180000
        }
    }
    if raw.is_empty() {
        return Err("沒有定位、指定溫度或已校正的 ADC");
    }
    if start < raw.len() {
        parts.push(raw[start..].to_string())
    }
    Ok(
        json!({"raw":raw,"gps":gps,"timeline":timeline,"parts":parts,"counts":counts,"skipped":skipped,"errors":reader.errors}),
    )
}

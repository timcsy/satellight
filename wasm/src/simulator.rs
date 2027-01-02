use super::*;
fn payload(vals: &[i16]) -> Vec<u8> {
    vals.iter().flat_map(|x| x.to_le_bytes()).collect()
}
pub fn tick(t: u32, mode: &[u8]) -> Vec<u8> {
    let mut seq = t.wrapping_mul(12);
    let mut out = vec![];
    let mut add = |k, p: &[u8]| {
        out.extend(wire(k, 1, 1, seq, t.wrapping_mul(1000), p));
        seq = seq.wrapping_add(1)
    };
    let mut gps = vec![];
    let x = t as f64 / 55.;
    for i in [
        1800000000 + t,
        (229999000 + (x.sin() * 32000.) as i32) as u32,
        (1202189000 + (x.cos() * 45000.) as i32) as u32,
        1500 + t * 350,
    ] {
        gps.extend(i.to_le_bytes())
    }
    gps.extend([if mode == b"nofix" { 0 } else { 1 }, 12, 90, 0]);
    add(32, &gps);
    for (id, val) in [(18, 2675), (19, 2400 - (t % 500) as i16), (20, 2810)] {
        if id == 19 && mode == b"stale" {
            seq_skip(&mut add)
        } else {
            add(35, &[&[id][..], &val.to_le_bytes()].concat())
        }
    }
    add(33, &[1, 0x20, 0x10]);
    add(
        34,
        &[&[17][..], &100000u32.saturating_sub(t * 32).to_le_bytes()].concat(),
    );
    let mut p = vec![7];
    for (i, v) in [
        2008u16,
        3160 - (t % 300) as u16,
        2440,
        480,
        1324,
        1992,
        1316,
    ]
    .iter()
    .enumerate()
    {
        p.extend([i as u8, 0, 0]);
        p.extend(v.to_le_bytes())
    }
    add(64, &p);
    let mut light = vec![5];
    for i in 1..=5 {
        light.extend([
            i,
            0,
            0,
            if mode == b"saturation" && i == 1 {
                3
            } else {
                1
            },
        ]);
        light.extend(payload(&[14200, 12000, 9500, 22500]))
    }
    add(16, &light);
    let mut imu = vec![1, 48, 0, 0];
    imu.extend(payload(&[(t % 200) as i16, 2, 16384, 4, 5, 6]));
    imu.extend([1, 0, 0, 2, 0, 0, 3, 0, 0]);
    add(48, &imu);
    let angle = t as f64 * 0.08;
    let mut att = vec![1, 2, 0, 0];
    att.extend(payload(&[
        (angle.cos() * 16384.) as i16,
        0,
        0,
        (angle.sin() * 16384.) as i16,
    ]));
    add(49, &att);
    add(126, &[0]);
    add(if mode == b"unknown" { 127 } else { 126 }, &[1]);
    let mut reader = Stream::default();
    let frames = reader.feed(&out, true);
    let mut bytes = vec![];
    for (i, f) in frames.iter().enumerate() {
        if mode == b"silent" || mode == b"gap" && i == 6 || mode == b"stale" && i == 2 {
            continue;
        }
        let mut b = f.raw.clone();
        if i == 11 {
            match mode {
                b"duplicate" => bytes.extend(&b),
                b"crc" => b[19] ^= 1,
                b"version" => b[2] = 2,
                b"truncated" => b.truncate(12),
                _ => {}
            }
        }
        bytes.extend(b)
    }
    bytes
}
fn seq_skip(add: &mut impl FnMut(u8, &[u8])) {
    add(126, &[0])
}

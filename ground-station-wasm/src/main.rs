use std::{
    env, fs,
    io::{self, Write},
};
fn main() -> io::Result<()> {
    let mut args = env::args().skip(1);
    let op = match args.next().as_deref() {
        Some("br") => 8,
        Some("frames") => 0,
        Some("history") => 6,
        Some("rebuild") => 5,
        _ => {
            eprintln!("satellight-mission br|frames|history|rebuild capture.bin [interval] [temp]");
            std::process::exit(2)
        }
    };
    let mut data = fs::read(args.next().expect("capture.bin"))?;
    if op == 8 {
        let mut cfg=serde_json::json!({"interval":args.next().and_then(|s|s.parse::<u32>().ok()).unwrap_or(1),"temp":args.next().and_then(|s|s.parse::<u32>().ok()).unwrap_or(18)}).to_string().into_bytes();
        cfg.push(10);
        cfg.extend(data);
        data = cfg;
    }
    let res = satellight_mission::Mission::default().call(op, 0, &data);
    io::stdout().write_all(&res)
}

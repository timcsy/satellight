use satelink::{
    columns::decode,
    link::{wire, Feedback, Stream},
    Frame,
};
use serde_json::{json, Value};
use std::cell::RefCell;
use satelink::messages;
mod simulator;

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut s = String::new();
    for v in bytes {
        write!(s, "{v:02x}").unwrap()
    }
    s
}
fn frame(f: &Frame) -> Value {
    let mut sample = decode(f);
    if f.k == 229 && matches!(f.p.first(), Some(3 | 4)) {
        sample = satelink::link::history(&f.raw)
            .first()
            .and_then(|(orig, ..)| decode(orig))
    }
    json!([f.id, f.seq, f.ms, f.k, f.q, hex(&f.p), sample])
}
type Sources=std::collections::BTreeMap<u32,satelink::transcript::Decoder>;
fn records(frames:&[Frame],sources:&mut Sources)->Vec<Value>{
    frames.iter().map(|f|{
        let mut row=frame(f);
        if matches!(f.k,112|240..=254) {
            let decoder=sources.entry(f.id).or_default();
            let out=decoder.push(f);
            let bad=out.is_err();
            row.as_array_mut().unwrap().push(json!([out.unwrap_or_default(),decoder.waiting(),bad]));
        }
        row
    }).collect()
}
#[derive(Default)]
pub struct Mission {
    sources: Sources,
    stream: Stream,
    feedback: Feedback,
}
impl Mission {
    pub fn call(&mut self, op: u32, t: u32, data: &[u8]) -> Vec<u8> {
        let answer = match op {
            0 | 1 | 2 => {
                let frames = if op == 0 {
                    let mut reader = Stream::default();
                    let frames = reader.feed(data, true);
                    return serde_json::to_vec(&json!({"frames":records(&frames,&mut Sources::new()),"errors":reader.errors})).unwrap();
                } else {
                    self.stream.feed(data, op == 2)
                };
                for f in &frames {
                    self.feedback.observe(f)
                }
                json!({"frames":records(&frames,&mut self.sources),"errors":self.stream.errors})
            }
            3 => {
                let bytes = self.feedback.report(t as u64);
                json!([bytes, self.feedback.counts()])
            }
            4 => {
                *self = Self::default();
                json!(true)
            }
            5 => return satelink::link::reconstructed(data),
            6 => {
                let mut rows = vec![];
                for (f, seq, via) in satelink::link::history(data) {
                    if f.k == 228 {
                        if let Some(batch) = decode(&f) {
                            for (ms, k, s, v) in batch {
                                rows.push(json!([f.id, ms, k, s, f.q, via, seq, v]))
                            }
                        }
                    }
                }
                Value::Array(rows)
            }
            7 => return simulator::tick(t, data),
            8 => messages::render(data).unwrap_or_else(|e| json!({"error":e})),
            9 if data.len() >= 2 && data.len() <= 4077 => {
                return wire(data[0], data[1], 1, t, t.wrapping_mul(1000), &data[2..])
            }
            10 => json!(satelink::parse(data).map(|f| frame(&f))),
            11 => messages::preview(data).unwrap_or_else(|e| json!({"error":e})),
            _ => json!(null),
        };
        serde_json::to_vec(&answer).unwrap()
    }
}
thread_local! {
 static SESSION:RefCell<Mission>=RefCell::new(Mission::default());
 static REQ:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
 static RES:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
}
#[no_mangle]
pub extern "C" fn request(n: usize) -> *mut u8 {
    REQ.with_borrow_mut(|b| {
        b.resize(n, 0);
        b.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn execute(op: u32, t: u32) -> *const u8 {
    RES.with_borrow_mut(|v| {
        *v = SESSION.with_borrow_mut(|s| REQ.with_borrow(|x| s.call(op, t, x)));
        v.as_ptr()
    })
}
#[no_mangle]
pub extern "C" fn length() -> usize {
    RES.with_borrow(|b| b.len())
}

#[cfg(test)]
mod checks {
    use super::*;
    #[test]
    fn replay_rollover_and_quality() {
        let mut bytes = b"{\"interval\":1,\"temp\":18}\n".to_vec();
        for (seq, dt, q) in [(1, 0, 1), (2, 1, 4), (3, 1000, 1), (4, 181000, 1)] {
            bytes.extend(wire(
                35,
                q,
                1,
                seq,
                (u32::MAX - 10).wrapping_add(dt),
                &[18, 255, 255],
            ));
        }
        let r = messages::render(&bytes).unwrap();
        assert_eq!(r["parts"].as_array().unwrap().len(), 2);
        assert_eq!(r["raw"], "$Temp,-0.01\r\n$Temp,-0.01\r\n");
        assert_eq!(r["skipped"], 1);
        bytes.extend(wire(35, 1, 2, 1, 0, &[18, 1, 0]));
        assert!(messages::render(&bytes).is_err())
    }
    #[test]
    fn calibration_is_explicit() {
        let b = simulator::tick(1, b"normal");
        let mut s = b"{\"interval\":1,\"temp\":18}\n".to_vec();
        s.extend(&b);
        assert_eq!(messages::render(&s).unwrap()["counts"][1], 0);
        let c = serde_json::json!({"interval":1,"temp":18,"calibration":vec![[0.0025,0.0];7]});
        let mut s = format!("{c}\n").into_bytes();
        s.extend(b);
        assert_eq!(messages::render(&s).unwrap()["counts"][1], 1)
    }
}

"""Offline worksheet. Student writes the original Starter, then checks its output here."""

import argparse
import json
import math
from datetime import UTC, datetime
from pathlib import Path

from lab import checksum
from temperature_batch import unpack


def csv_fix(age, quality, alt_age, utc_age):
    fix = quality > 0 and age <= 3000
    return ",".join(
        [
            "08:00:00" if utc_age <= 3000 else "",
            "23.000000" if fix else "",
            "120.200000" if fix else "",
            "15.0" if fix and alt_age <= 3000 else "",
            str(int(fix)),
        ]
    )


def rom(serial):
    data = bytes([0x28]) + serial.to_bytes(6, "little")
    crc = 0
    for x in data:
        crc ^= x
        for _ in range(8):
            crc = (crc >> 1) ^ (0x8C if crc & 1 else 0)
    return (data + bytes([crc])).hex().upper()


def temperatures(a, b):
    return ",".join(
        f"{x:.2f}" if x is not None else "NA"
        for x in (
            a if -55 <= a <= 125 else None,
            b if -55 <= b <= 125 else None,
            a - b if -55 <= a <= 125 and -55 <= b <= 125 else None,
        )
    )


def voltage(raw, vref, rt, rb, meter):
    if raw == 4095:
        return "NA,FULL"
    vin = raw * vref / 4096 * (rt + rb) / rb
    state = "NEAR" if raw >= 4055 else "LOW" if vin < 7.4 else "OK"
    error = abs(vin - meter)
    return f"{vin:.3f},{state}," + (
        f"{100 * error / abs(meter):.2f}%" if meter else f"{error:.3f}V"
    )


def rotation(samples):
    count = 0
    out = []
    for s in samples:
        if s is None:
            count = 0
            out.append("NA")
        else:
            count = count + 1 if math.sqrt(sum(x * x for x in s)) > 25 else 0
            out.append("ROTATING" if count >= 3 else "STILL_OR_SLOW")
    return ",".join(out)


def questions():
    yield "B", "依 B04、B05 分別寫 loop，輸入兩個週期毫秒數，以逗號分隔。", "1000,1900"
    g = checksum("GNGGA,080000.00,2300.0000,N,12012.0000,E,1,12,0.9,15.0,M,,M,,")
    bad = g[:-2] + ("00" if g[-2:] != "00" else "01")
    yield (
        "C",
        "C03 只篩 GGA，不做校驗。輸入會轉印的完整一行。\n$GPRMC,0800*11\n" + bad,
        bad,
    )
    yield "J", "同一 GGA 送到 J04，校驗後應 FORWARD 或 DROP？", "DROP"
    for a, q, h, t in [
        (3000, 1, 1, 1),
        (3001, 1, 1, 1),
        (1, 0, 1, 1),
        (1, 1, 3001, 3001),
    ]:
        yield (
            "C",
            f"C04 依序填 UTC,LAT,LON,ALT,FIX，空欄留空。UTC 08:00:00，23.000000,120.200000,15.0；定位和品質年齡 {a} ms，品質 {q}，高度年齡 {h}，UTC 年齡 {t}。",
            csv_fix(a, q, h, t),
        )
    yield (
        "D",
        f"單接 U4 掃到 {rom(1)}；接上 J5 後順序為 {rom(2)}、{rom(1)}。輸入 U4,J5 的兩個 ROM。",
        rom(1) + "," + rom(2),
    )
    for a, b in [(27.81, 25.62), (27.81, -127)]:
        yield (
            "D",
            f"D04 內外讀值 {a}、{b}。填內溫,外溫,內減外；兩位小數，無效填 NA。",
            temperatures(a, b),
        )
    for row in [
        (3850, 5, 4700, 6800, 7.96),
        (3850, 5.01, 4690, 6790, 7.96),
        (3400, 5, 4700, 6800, 7.0),
        (4055, 5, 6800, 5600, 11),
        (4095, 5, 6800, 5600, 11),
        (0, 5, 4700, 6800, 0),
    ]:
        yield (
            "E",
            f"E02/E03 模擬 raw,Vref,Rt,Rb,電表={row}。填 Vin 三位小數,OK/LOW/NEAR,誤差兩位百分比含 %。電表 0 用三位絕對誤差含 V；滿刻度填 NA,FULL。零碼須另查訊號。",
            voltage(*row),
        )
    samples = [
        (15, 20, 0),
        (0, 0, 26),
        (0, 0, 28),
        None,
        (0, 26, 0),
        (26, 0, 0),
        (18, 18, 0),
    ]
    yield (
        "F",
        f"F04 進階，連續三筆合成角速度 >25 dps，逐筆填 ROTATING、STILL_OR_SLOW 或 NA，逗號分隔。{samples}",
        rotation(samples),
    )
    yield "J", "已發 1–6，地面看到 1,2,2,4(NA),5。填缺少的序號。", "3,6"
    yield "K", "PuTTY 尚占用同一 COM，切換前應 CLOSE 還是 KEEP？", "CLOSE"
    yield (
        "K",
        "監控只認 $Temp，收到 $Temperature,26.31 和 $Temp,2X.31。填原始行數,標頭命中數,有效數值數。",
        "2,1,0",
    )
    yield "K", "地面站和目標同海拔，目標正東。填方位角,仰角（整數度）。", "90,0"
    yield (
        "M",
        "必要測試 4 項成功、1 項未達標，無特別核准。填整體 PASS 或 FAIL。",
        "FAIL",
    )
    data = bytes.fromhex("12 03 01 47 0A 64 00 FF 64 00 02")
    _, rows = unpack(data, 300)
    yield (
        "延伸",
        f"E2 payload {data.hex(' ')}，最後一筆 300 ms。填三筆溫度（兩位小數，逗號分隔）。",
        ",".join(f"{v / 100:.2f}" for _, v in rows),
    )


def attempt(path, unit, prompt, answer, expected, version, note):
    passed = answer.strip() == expected
    record = {
        "time": datetime.now(UTC).isoformat(),
        "simulation": True,
        "version": version,
        "unit": unit,
        "question": prompt,
        "answer": answer,
        "result": "PASS" if passed else "FAIL",
        "note": note,
    }
    with path.open("a", encoding="utf8") as out:
        print(json.dumps(record, ensure_ascii=False), file=out)
    return passed


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "unit", nargs="?", choices=["B", "C", "D", "E", "F", "J", "K", "M", "延伸"]
    )
    ap.add_argument("--log", type=Path, default=Path("simulation.jsonl"))
    args = ap.parse_args()
    print("模擬驗算，請先自行完成 Starter。失敗紀錄會保留，重測不會覆寫。")
    version = input("程式版本或組別 > ")
    for unit, prompt, expected in questions():
        if args.unit and args.unit != unit:
            continue
        print(unit, prompt)
        answer = input("> ")
        note = input("依據或修正方式 > ")
        print(
            "PASS"
            if attempt(args.log, unit, prompt, answer, expected, version, note)
            else "FAIL，保留紀錄後請查明原因並重測"
        )

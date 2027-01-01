"""Local station. A single writer owns the serial port and capture files."""

import json
import shutil
import sqlite3
import threading
import time
from datetime import UTC, datetime
from pathlib import Path

from receiver import Receiver
from telemetry import NAMES, SCENES, Decoder, Simulator

DEFAULT = dict(
    port="",
    baud=9600,
    limit=512000,
    seconds=180,
    points=[["成大", 22.9999, 120.2189, 15], ["台南", 23.1062, 120.2925, 18]],
    fields=[],
)
COMMANDS = [
    "NOP",
    "TIMESET",
    "TLM_FLUSH",
    "SAFE",
    "28V_ON",
    "28V_OFF",
    "PPS_START",
    "PPS_STOP",
]


def check(cfg):
    if set(cfg) != set(DEFAULT):
        raise ValueError("設定不全")
    for key in ("baud", "limit", "seconds"):
        if type(cfg[key]) != int or not 0 < cfg[key] <= 100000000:
            raise ValueError(key)
    if not isinstance(cfg["port"], str) or not isinstance(cfg["fields"], list):
        raise ValueError()
    if len(cfg["points"]) < 2:
        raise ValueError("至少兩個參考點")
    for name, lat, lon, h in cfg["points"]:
        if not isinstance(name, str) or not (
            -85 <= lat <= 85 and -180 <= lon <= 180 and -1000 < h < 100000
        ):
            raise ValueError("座標")
    for f in cfg["fields"]:
        if not (
            0 <= f["kind"] <= 255
            and 0 <= f["offset"] < 1024
            and f["format"] in ("B", "b", "h", "H", "i", "I", "f")
            and 0 <= f["precision"] <= 8
            and 1 <= f["width"] <= 4
            and 0 <= f["space"] <= 80
        ):
            raise ValueError("欄位設定")
        for key in ("label", "unit", "group"):
            if type(f[key]) != str:
                raise ValueError(key)
        for key in ("scale", "bias"):
            if not isinstance(f[key], (float, int)):
                raise ValueError(key)
        if not (1 <= f.get("version", 1) <= 255 and -1 <= f.get("sensor", -1) <= 255):
            raise ValueError("ID")
    json.dumps(cfg, allow_nan=False)


class Capture:
    def __init__(self, path, cfg):
        self.path = path
        self.cfg = cfg
        self.raw = (path / "rx.bin").open("xb")
        self.seg = None
        self.n = 0
        self.index = (path / "index.csv").open("x")
        self.index.write("unix,offset,length,segment\n")

    def write(self, data):
        if not self.seg or self.now - self.start >= self.cfg["seconds"]:
            if self.seg:
                self.seg.close()
            self.n += 1
            self.seg = (self.path / f"br-{self.n:06}.bin").open("xb")
            self.start = self.now
        self.index.write(f"{self.now},{self.raw.tell()},{len(data)},{self.n}\n")
        self.raw.write(data)
        self.seg.write(data)
        if self.seg.tell() >= self.cfg["limit"]:
            self.seg.close()
            self.seg = None
        return len(data)

    def flush(self):
        self.index.flush()
        self.raw.flush()
        if self.seg:
            self.seg.flush()

    def close(self):
        for f in (self.raw, self.seg, self.index):
            if f:
                f.close()


class Run:
    def __init__(self, path, cfg, mode):
        path.mkdir()
        self.path = path
        self.cfg = cfg
        self.mode = mode
        (path / "config.json").write_text(json.dumps(cfg))
        self.cap = Capture(path, cfg)
        self.rx = Receiver(self.cap)
        self.dec = Decoder(mode == "sim")
        self.db = sqlite3.connect(path / "events.db", check_same_thread=False)
        self.db.executescript("""CREATE TABLE samples(id INTEGER PRIMARY KEY,t REAL,s TEXT);
        CREATE TABLE trail(id INTEGER PRIMARY KEY, lat REAL, lon REAL);
        CREATE TABLE logs(t REAL,kind TEXT,message TEXT);
        CREATE TABLE frames(t REAL,flight INTEGER,seq INTEGER,ms INTEGER,kind INTEGER,flags INTEGER,payload BLOB);""")
        self.num = 0
        self.previous = {}
        self.latest = {}
        self.last_rx = None
        self.dirty = False
        self.tick = 0
        self.tx = 0

    def log(self, kind, msg):
        if kind == "tx":
            self.tx += 1
        self.db.execute("insert into logs values(?,?,?)", (time.time(), kind, msg))
        self.db.commit()

    def ingest(self, data, now, eof=False, snapshot=True):
        self.cap.now = now
        if data:
            self.last_rx = now
            self.rx_tick = self.tick + 1
        frames = self.rx.feed(data, eof=eof)
        if data:
            self.dirty = True
        if self.mode == "sim" and not eof:
            self.tick += 1
        stamp = self.tick if self.mode == "sim" else now
        d = self.dec
        for f in frames:
            self.db.execute(
                "insert into frames values(?,?,?,?,?,?,?)",
                (now, f.flight_id, f.sequence, f.uptime_ms, f.kind, f.flags, f.payload),
            )
            d.consume(f, stamp)
        stats = dict(self.rx.counts + d.stats)
        for key, value in stats.items():
            if value != self.previous.get(key):
                self.log("error", f"{key} +{value - self.previous.get(key, 0)}")
        self.previous = stats
        if not snapshot or (eof and not frames and not self.dirty):
            return
        self.num += 1
        self.dirty = False
        if d.values.get("fix") and stamp - d.times["latitude"] <= 4.5:
            self.db.execute(
                "insert into trail values(?,?,?)",
                (self.num, d.values["latitude"], d.values["longitude"]),
            )
        self.latest = dict(
            id=self.num,
            t=stamp,
            wall=now,
            fresh=d.fresh,
            rx=self.last_rx,
            rx_age=(
                self.tick - getattr(self, "rx_tick", 0)
                if self.mode == "sim"
                else now - (self.last_rx or now)
            ),
            v=d.values,
            ts=d.times,
            stats=stats,
            types=self.rx.types,
            hex=d.hex,
            total=sum(self.rx.types.values()),
            seq=d.last,
        )
        self.db.execute(
            "insert into samples values(?,?,?)",
            (self.num, now, json.dumps(self.latest)),
        )
        self.db.commit()

    def close(self):
        try:
            self.ingest(b"", time.time(), True)
        finally:
            self.db.close()
            self.cap.close()


class Station:
    def __init__(self, root):
        self.root = Path(root)
        self.root.mkdir(exist_ok=True, parents=True)
        self.settings = self.root / "settings.json"
        self.cfg = (
            json.loads(self.settings.read_text())
            if self.settings.exists()
            else DEFAULT.copy()
        )
        self.lock = threading.RLock()
        self.stop = threading.Event()
        self.run = self.port = None
        self.mode = "idle"
        self.backlog = self.peak = 0
        self.scene = "normal"
        self.error = ""
        self.speed = 1
        self.paused = False
        self.step = False
        self.next = 0
        self.retry = 0

    def sessions(self):
        return sorted(
            [x.parent.name for x in self.root.glob("*/events.db")], reverse=True
        )

    def start(self, mode):
        if mode not in ("sim", "serial", "idle"):
            raise ValueError(mode)
        if mode == "serial" and self.cfg["port"] not in ports():
            raise ValueError("請選擇已列舉的串口")
        if self.port:
            self.port.close()
        self.port = None
        self.mode = "idle"
        old, self.run = self.run, None
        if old:
            old.close()
        self.backlog = self.peak = 0
        self.error = ""
        self.scene = "normal"
        self.paused = self.step = False
        self.next = self.retry = 0
        if mode != "idle":
            self.sim = Simulator()
            name = datetime.now(UTC).strftime("%Y%m%d-%H%M%S-%f-") + mode
            self.run = Run(self.root / name, self.cfg.copy(), mode)
            self.mode = mode

    def control(self, q):
        with self.lock:
            if "config" in q:
                cfg = q["config"]
                check(cfg)
                tmp = self.settings.with_suffix(".tmp")
                tmp.write_text(json.dumps(cfg))
                tmp.replace(self.settings)
                self.cfg = cfg
                if self.run:
                    self.run.cfg.update(fields=cfg["fields"], points=cfg["points"])
                    (self.run.path / "config.json").write_text(json.dumps(self.run.cfg))
            if "mode" in q:
                self.start(q["mode"])
            if "commands" in q:
                if self.mode != "sim" or not all(c in COMMANDS for c in q["commands"]):
                    raise ValueError("只接受模擬指令")
                for c in q["commands"]:
                    self.run.log("tx", "SIM ONLY " + c)
            if "scene" in q:
                if self.mode != "sim" or q["scene"] not in SCENES:
                    raise ValueError()
                self.scene = q["scene"]
                self.error = ""
            if q.get("speed") in [1, 2, 4, 8]:
                self.speed = q["speed"]
            if "paused" in q:
                self.paused = bool(q["paused"])
            if q.get("step"):
                self.paused = self.step = True

    def cycle(self):
        now = time.time()
        if self.mode == "sim":
            if not self.step and (self.paused or now < self.next):
                return
            self.step = False
            self.next = now + 1 / self.speed
            if self.scene == "storage":
                raise OSError("模擬磁碟寫入失敗")
            self.run.ingest(self.sim.tick(self.scene), now)
            if self.sim.t >= 1801:
                self.paused = True
        elif self.mode == "serial":
            if now < self.retry:
                if now >= self.next:
                    self.run.ingest(b"", now)
                    self.next = now + 0.25
                return
            import serial

            try:
                if not self.port:
                    cfg = self.run.cfg
                    self.port = serial.Serial(cfg["port"], cfg["baud"], timeout=0)
                    self.error = ""
                    self.run.log("status", "connected")
                if not self.port.is_open:
                    raise OSError("串口已關閉")
                waiting = self.port.in_waiting
                if waiting >= self.run.cfg["baud"] / 20 > self.backlog:
                    self.run.log("error", f"串口積壓 {waiting} B")
                self.backlog = waiting
                self.peak = max(waiting, self.peak)
                data = self.port.read(min(waiting or 1, 65536))
            except (OSError, serial.SerialException) as e:
                self.error = str(e)
                self.run.log("error", self.error)
                if self.port:
                    self.port.close()
                self.port = None
                self.retry = now + 2
                self.run.ingest(b"", now)
                return
            if data:
                self.run.ingest(data, now, snapshot=False)
            if now >= self.next:
                self.run.ingest(b"", now)
                self.next = now + 0.25

    def worker(self):
        while not self.stop.wait(0.015):
            with self.lock:
                try:
                    self.cycle()
                except Exception as e:
                    self.error = str(e)
                    self.paused = True
                    if self.mode == "serial":
                        self.mode = "fault"
                    try:
                        self.run.log("error", str(e))
                    except Exception:
                        pass

    def status(self):
        with self.lock:
            r = self.run
            return dict(
                active=r.path.name if r else "",
                count=r.num if r else 0,
                mode=self.mode,
                error=self.error,
                paused=self.paused,
                scene=self.scene,
                speed=self.speed,
                connected=bool(self.port),
                backlog=self.backlog,
                peak=self.peak,
                threshold=r.cfg["baud"] / 20 if r else 480,
                cfg=self.cfg,
                free=shutil.disk_usage(self.root).free,
                segments=r.cap.n if r else 0,
                tx=r.tx if r else 0,
                types=NAMES,
            )


def ports():
    try:
        from serial.tools import list_ports

        return [p.device for p in list_ports.comports()]
    except ImportError:
        return []

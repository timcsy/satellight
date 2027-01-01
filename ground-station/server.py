import argparse
import csv
import io
import json
import mimetypes
import os
import sqlite3
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import sensor_stream
import archive
import lab
import br_export
from station import Station, ports

BASE = Path(__file__).resolve().parent
MAP = Path(
    os.getenv(
        "SATELLIGHT_MAP", BASE.parents[1] / "各校檔案/預安裝軟體/Balloon_Receiver/Map"
    )
)


def maps():
    result = {}
    if (MAP / "br_map.cfg").exists():
        for line in (MAP / "br_map.cfg").read_text(errors="replace").splitlines():
            if not line or line.startswith(";"):
                continue
            lat, lon, w, h, z, file, *_ = line.split(",")
            if Path(file).name == file and (MAP / file).exists():
                result[file] = [float(lat), float(lon), int(z)]
    return result


def export(db, kind):
    buf = io.StringIO()
    writer = csv.writer(buf)
    if (
        kind == "gps"
        and db.execute("select 1 from sqlite_master where name='legacy_gps'").fetchone()
    ):
        writer.writerow(
            [
                "reconstructed_unix",
                "utc_time",
                "latitude",
                "longitude",
                "altitude_msl_m",
                "quality",
                "satellites",
                "hdop",
            ]
        )
        writer.writerows(db.execute("select * from legacy_gps"))
    elif kind == "gps":
        writer.writerow(
            [
                "unix",
                "flight",
                "sequence",
                "ms",
                "utc",
                "latitude",
                "longitude",
                "altitude_msl_m",
                "quality",
                "satellites",
                "hdop",
            ]
        )
        from receiver import Frame

        for t, flight, seq, ms, k, flags, data in db.execute(
            "select * from frames where kind in (32,228) order by rowid"
        ):
            try:
                for f in sensor_stream.gps_frames(Frame(k, flags, flight, seq, ms, data)):
                    pos = f.position()
                    writer.writerow(
                        [t, flight, seq, f.uptime_ms]
                        + (list(pos.values()) if pos else ["", "", "", "", 0, "", ""])
                    )
            except ValueError:
                continue
    elif kind == "outline":
        import recovery
        recovery.outline(db, buf)
    elif kind == "timeline":
        import recovery
        recovery.export(db, buf)
    elif kind == "sensors":
        from receiver import Frame
        rows = db.execute("select kind,flags,flight,seq,ms,payload from frames where kind=228 order by rowid")
        sensor_stream.export((Frame(*row) for row in rows), buf)
    elif kind == "data":
        writer.writerow(["unix", "channel", "value", "received"])
        for t, s in db.execute("select t,s from samples"):
            a = json.loads(s)
            writer.writerows([t, k, v, a["ts"][k]] for k, v in a["v"].items())
    elif kind == "frames":
        writer.writerow(["unix", "flight", "seq", "ms", "type", "flags", "payload_hex"])
        writer.writerows(
            db.execute("select t,flight,seq,ms,kind,flags,hex(payload) from frames")
        )
    elif kind in ("tx", "error"):
        writer.writerow(["unix", "event"])
        writer.writerows(db.execute("select t,message from logs where kind=?", (kind,)))
    else:
        raise ValueError(kind)
    return buf.getvalue().encode("utf-8-sig")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, body, mime="application/json", code=200, name=None):
        if not isinstance(body, (bytes, Path)):
            body = json.dumps(body).encode()
        body_size = body.stat().st_size if isinstance(body, Path) else len(body)
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Length",
            str(body_size),
        )
        if name:
            self.send_header("Content-Disposition", f'attachment; filename="{name}"')
        self.end_headers()
        if isinstance(body, Path):
            with body.open("rb") as f:
                remaining = body_size
                while remaining:
                    chunk = f.read(min(65536, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        else:
            self.wfile.write(body)

    def do_POST(self):
        if (
            self.path not in ("/control", "/binary", "/legacy", "/lab")
            or self.headers.get("Origin") != "http://" + self.server.host
            or self.headers.get("Content-Type")
            != (
                "application/json"
                if self.path in ("/control", "/lab")
                else "application/octet-stream"
            )
        ):
            return self.send({}, code=403)
        try:
            n = int(self.headers["Content-Length"])
            if self.path == "/lab":
                if not 0 < n <= 8192:
                    raise ValueError("實驗設定過長")
                return self.send(lab.simulate(json.loads(self.rfile.read(n))))
            if self.path != "/control":
                if not 0 < n <= 64 * 1024 * 1024:
                    raise ValueError("請選擇 1 byte 至 64 MiB 檔案")
                blob = self.rfile.read(n)
                if len(blob) != n:
                    raise ValueError("檔案未傳完")
                return self.send(
                    dict(name=archive.load(self.server.station, self.path[1:], blob))
                )
            if not 0 < n <= 1000000:
                raise ValueError()
            self.server.station.control(json.loads(self.rfile.read(n)))
            self.send(dict(ok=True))
        except Exception as e:
            self.send(dict(error=str(e) or "設定無效"), code=400)

    def do_GET(self):
        try:
            self.route()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            self.send(dict(error=str(e)), code=400)

    def route(self):
        if self.headers.get("Host") != self.server.host:
            return self.send({}, code=403)
        url = urlsplit(self.path)
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        path = url.path
        st = self.server.station
        if path in [
            "/",
            "/app.js",
            "/style.css",
            "/lesson.html",
            "/lesson.js",
            "/lesson.json",
            "/lab.html",
            "/lab.js",
        ]:
            file = BASE / "web" / (path[1:] or "index.html")
            return self.send(file, mimetypes.guess_type(file)[0] + "; charset=utf-8")
        if path == "/info":
            return self.send(dict(ports=ports(), maps=maps(), sessions=st.sessions()))
        if path == "/map" and q["file"] in maps():
            return self.send(MAP / q["file"], "image/bmp")
        status = st.status()
        name = q.get("session", status["active"])
        if path == "/state" and not name:
            return self.send(dict(status=status, rows=[]))
        if name not in st.sessions():
            return self.send({}, code=404)
        folder = st.root / name
        if path == "/index":
            return self.send(folder / "index.csv", "text/csv", name=name + "-index.csv")
        if path == "/balloonreceiver":
            interval = int(q.get("interval", 1))
            content = br_export.export_folder(folder, interval, int(q.get("temp", 18)))
            return self.send(
                content, "application/zip", name=f"{name}-BR-{interval}s.zip"
            )
        if path == "/raw":
            return self.send(
                folder / "rx.bin", "application/octet-stream", name=name + ".bin"
            )
        db = sqlite3.connect(folder / "events.db")
        try:
            if path == "/reconstructed":
                import recovery
                return self.send(
                    recovery.reconstructed(db), "application/octet-stream",
                    name=name + "-reconstructed.bin",
                )
            if path == "/csv":
                return self.send(
                    export(db, q["kind"]),
                    "text/csv",
                    name=name + "-" + q["kind"] + ".csv",
                )
            if path != "/state":
                return self.send({}, code=404)
            count = db.execute("select max(id) from samples").fetchone()[0] or 0
            end = max(1, min(int(q.get("end", count)), count))
            rows = [
                json.loads(r[0])
                for r in db.execute(
                    "select s from samples where id between ? and ? order by id",
                    (end - 239, end),
                )
            ]
            trail = db.execute(
                "select id,lat,lon from trail where id<=? order by id", (end,)
            ).fetchall()
            for item in rows[:-1]:
                for key in ("hex", "types", "seq", "fresh", "stats"):
                    item.pop(key, None)
            upcoming = [
                x[0]
                for x in db.execute(
                    "select t from samples where id>? order by id limit 256", (end,)
                )
            ]
            deltas = [
                max(0.001, b - a)
                for a, b in zip(
                    ([rows[-1]["wall"]] if rows else []) + upcoming, upcoming
                )
            ]
            cfg = json.loads((folder / "config.json").read_text())
            if rows and "revision" in rows[-1]:
                cfg = json.loads(
                    db.execute(
                        "select config from settings where first_id=?",
                        (rows[-1]["revision"],),
                    ).fetchone()[0]
                )
            logs = db.execute(
                "select * from logs order by rowid desc limit 30"
            ).fetchall()
            self.send(
                dict(
                    status=status,
                    deltas=deltas,
                    rows=rows,
                    trail=trail,
                    count=count,
                    session=name,
                    logs=logs,
                    config=cfg,
                )
            )
        finally:
            db.close()


def serve(root, port):
    st = Station(root)
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.station = st
    server.host = "127.0.0.1:" + str(server.server_port)
    st.start("sim")
    worker = threading.Thread(target=st.worker, daemon=True)
    worker.start()
    print("http://" + server.host, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        st.stop.set()
        worker.join()
        st.start("idle")
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", default=Path.home() / "Satellight-Missions")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    serve(args.root, args.port)

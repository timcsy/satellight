// Read-only boundary for the hosting page. Do not expose mutable receiver state.
window.station = Object.freeze({
  snapshot() {
    if (!data.session || !r.v) return null;
    const values = {};
    const source = cache.get(data.session)?.mode;
    const converted = textMode && !isLegacy();
    for (const [key, value] of Object.entries(v)) {
      const at = r.ts?.[key];
      const missing = !Number.isFinite(value) || at == null;
      const face = /^(Top|Bottom|A|B|C)[RGBC]$/.exec(key);
      const gps = [
        "latitude",
        "longitude",
        "altitude_msl_m",
        "satellites",
      ].includes(key);
      const quality = missing
        ? "missing"
        : stale(key)
          ? "stale"
          : gps && (!v.fix || stale("fix"))
            ? "invalid"
            : face && v[face[1] + "Quality"] & 2
              ? "saturated"
              : "ok";
      values[key] = {
        value: missing ? null : value,
        at: converted ? r.bucketMs / 1000 : (at ?? null),
        quality,
      };
    }
    return {
      id: data.session,
      source,
      replay: !!session,
      timeBasis: converted
        ? "window"
        : source === "sim"
          ? "simulation"
          : data.config?.brLive || source === "serial" || source === "indexed"
            ? "receive"
            : "reconstructed",
      view: converted ? "converted" : "received",
      time: r.wall,
      sample: r.id,
      packets: r.total,
      stats: { ...r.stats },
      values,
    };
  },
  async local() {
    await ready;
    return [...new Set([...cache.keys(), ...(db ? await db.list() : [])])]
      .sort()
      .reverse();
  },
  async capture(id) {
    const rec = await restore(id);
    return {
      id,
      source: rec.mode,
      start: rec.start,
      settings: structuredClone(rec.config),
      size: () => rec.len,
      // Keep the original receive boundaries even for large imported files.
      read(pos, limit = 262144) {
        let lo = 0,
          hi = rec.index.length;
        while (lo < hi) {
          const m = (lo + hi) >> 1;
          if (rec.index[m][1] + rec.index[m][2] <= pos) lo = m + 1;
          else hi = m;
        }
        const out = new Uint8Array(Math.min(limit, rec.len - pos)),
          idx = [];
        let n = 0;
        for (
          let i = lo;
          i < rec.index.length && n < out.length && idx.length < 1024;
          i++
        ) {
          const [t, offset, length, segment] = rec.index[i],
            skip = pos + n - offset;
          // Prefer complete receive records at the end of a batch.
          if (n && length - skip > out.length - n) break;
          const size = Math.min(length - skip, out.length - n);
          if (size <= 0) throw Error("接收索引長度錯誤");
          out.set(rec.chunks[i].subarray(skip, skip + size), n);
          idx.push([t, pos + n, size, segment, offset]);
          n += size;
        }
        return { bytes: out.slice(0, n), idx };
      },
    };
  },
  download(id, bytes, index, settings, meta) {
    sendFile(
      id + ".zip",
      zip({
        "rx.bin": bytes,
        "index.csv": csv([["unix", "offset", "length", "segment"], ...index]),
        "settings.json": JSON.stringify(settings, null, 2),
        "manifest.json": JSON.stringify(meta, null, 2),
      }),
    );
  },
});

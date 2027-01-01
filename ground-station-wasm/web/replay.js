const el = (id) => document.getElementById(id);
async function playback() {
  const data = replayData;
  let groups, index, timer, rate, total;
  function stop() {
    clearInterval(timer);
    timer = null;
    el("play").textContent = "播放";
  }
  function step() {
    const block = groups[index++].join("\r\n") + "\r\n";
    total += block.length;
    const box = el("stream");
    box.textContent += block;
    box.scrollTop = box.scrollHeight;
    el("count").textContent = `${index} / ${groups.length} 組 · ${total} bytes`;
    if (index === groups.length) stop();
  }
  function reset() {
    stop();
    rate = Number(el("rate").value);
    groups = data[rate];
    index = total = 0;
    el("stream").textContent = "";
    step();
  }
  function play() {
    if (timer) return stop();
    if (index === groups.length) reset();
    timer = setInterval(step, rate * 1000);
    el("play").textContent = "暫停";
  }
  el("play").onclick = play;
  el("rate").onchange = reset;
  el("reset").onclick = () => {
    reset();
    play();
  };
  reset();
}
playback().catch(
  () => (el("count").textContent = "回放資料讀取失敗，請從地面站開啟。"),
);

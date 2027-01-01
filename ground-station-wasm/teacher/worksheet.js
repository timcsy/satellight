const sheet = document.createElement("section");
sheet.innerHTML =
  '<h2>工作坊 · 原程式檢核</h2><p>先在 Arduino 完成原題，再用這裡的情境預測輸出。提交後才會顯示核對結果。</p><select id="exercise"></select><pre id="prompt"></pre><label>程式版本<input id="revision"></label><label>作答<input id="attempt"></label><label>觀察<input id="memo"></label><button id="mark">核對</button><button id="record">下載作答紀錄</button><p id="evaluation"></p>';
document.querySelector("main").append(sheet);
const answers = [];
questions.forEach(([unit], i) =>
  el("exercise").add(new Option(unit + " · " + (i + 1), i)),
);
el("exercise").onchange = () => {
  el("prompt").textContent = questions[+el("exercise").value][1];
  el("evaluation").textContent = el("attempt").value = "";
};
el("exercise").onchange();
el("mark").onclick = () => {
  const [unit, prompt, expected] = questions[+el("exercise").value],
    answer = el("attempt").value.trim();
  if (!answer) return;
  const ok = answer === expected;
  answers.push({
    time: new Date().toISOString(),
    unit,
    prompt,
    answer,
    ok,
    version: el("revision").value,
    note: el("memo").value,
  });
  el("evaluation").textContent = ok
    ? "正確"
    : "請再核對順序、單位、有效狀態與小數位。";
};
el("record").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(answers, null, 2)]));
  a.download = "workshop.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

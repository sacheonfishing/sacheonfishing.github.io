// 매일 쌓는 기록(history.json, stats.json)을 달마다 따로 docs/monthly/ 에 남깁니다. 요청은 보내지 않아요.
//   2026-12.json          현황판에서 지난 달을 볼 때 쓰는 자료
//   2026-12.csv           날짜별 출조 인원·배 수·어종별 인원 (엑셀로 열림)
//   2026-12-boats.csv     날짜별·배별 출조 인원
//   2026-12-national.csv  날짜별 전국 지역·어종별 인원
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DOCS = join(dirname(fileURLToPath(import.meta.url)), "docs"), DIR = join(DOCS, "monthly");
const read = f => existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
const hist = read(join(DOCS, "history.json")), stats = read(join(DOCS, "stats.json"));
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const WD = "일월화수목금토";
const wd = d => WD[new Date(d + "T12:00:00Z").getUTCDay()];
const cell = v => { let s = String(v ?? ""); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (f, rows) => writeFileSync(join(DIR, f), "\ufeff" + rows.map(r => r.map(cell).join(",")).join("\r\n") + "\r\n", "utf8");   // 엑셀 한글 깨짐 방지

mkdirSync(DIR, { recursive: true });
const past = o => Object.keys(o || {}).filter(d => d <= today);   // 아직 안 온 날은 예약이 바뀌므로 뺌
const months = new Set([...past(hist.days), ...past(stats.days)].map(d => d.slice(0, 7)));
for (const m of months) {
  const f = join(DIR, `${m}.json`), rec = { days: {}, tide: {}, national: {}, ...read(f) };
  for (const d of past(hist.days)) if (d.startsWith(m)) { rec.days[d] = hist.days[d]; if (hist.tide?.[d]) rec.tide[d] = hist.tide[d]; }
  for (const d of past(stats.days)) if (d.startsWith(m)) rec.national[d] = stats.days[d];
  writeFileSync(f, JSON.stringify(rec), "utf8");

  const ds = Object.keys(rec.days).sort(), sum = {};
  for (const d of ds) for (const [k, n] of Object.entries(rec.days[d].fish || {})) sum[k] = (sum[k] || 0) + n;
  const fish = Object.keys(sum).sort((a, b) => sum[b] - sum[a]);
  const shipsOf = (d, k) => Object.values(rec.days[d].boats || {}).filter(b => b[2] === k && b[3] > 0).length;
  csv(`${m}.csv`, [
    ["날짜", "요일", "물때", "출조 인원", "출조 배", "취소된 배", ...fish.flatMap(k => [`${k} 인원`, `${k} 배`])],
    ...ds.map(d => { const r = rec.days[d]; return [d, wd(d), rec.tide[d] || "", r.ppl, Object.values(r.boats || {}).filter(b => b[3] > 0).length, r.cancel, ...fish.flatMap(k => [r.fish?.[k] || 0, shipsOf(d, k)])]; }),
  ]);
  csv(`${m}-boats.csv`, [["날짜", "배", "항구", "어종", "출조 인원", "정원"], ...ds.flatMap(d => Object.values(rec.days[d].boats || {}).sort((a, b) => b[3] - a[3]).map(b => [d, ...b]))]);
  csv(`${m}-national.csv`, [["날짜", "지역", "어종", "출조 인원"], ...Object.keys(rec.national).sort().flatMap(d => Object.entries(rec.national[d]).flatMap(([r, o]) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, n]) => [d, r, k, n])))]);
}
const list = readdirSync(DIR).filter(f => /^\d{4}-\d\d\.json$/.test(f)).map(f => f.slice(0, 7)).sort().reverse();
writeFileSync(join(DIR, "index.json"), JSON.stringify(list), "utf8");
console.log("월별 기록:", list.join(", "));

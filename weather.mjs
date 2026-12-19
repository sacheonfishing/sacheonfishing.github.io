// 기상청 날씨누리에서 삼천포 앞바다(경남서부남해앞바다) 예보와 해상 특보를 받아 docs/weather.json 으로 저장합니다.
// 한 번에 세 장만 받고, 10분마다 돌립니다. 특보·예보가 그대로면 50분에 한 번만 저장합니다. 직접 돌려보려면: node weather.mjs
import https from "node:https";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ZONE = "경남서부남해앞바다", ZONE_UP = "남해동부앞바다";      // 삼천포가 들어가는 구역과 그 상위 구역
const FAR = ["남해동부안쪽먼바다"], FAR_UP = "남해동부먼바다";       // 앞바다 바로 바깥
const LAND = "사천시", LAND_UP = "경상남도";                         // 강풍특보는 육지 구역으로 나옴
const KINDS = ["풍랑", "강풍", "태풍", "폭풍해일"];
const Q = "topArea=12B20000&midArea=12B20100&btmArea=12B20101&unit=m%2Fs";
const BASE = "https://www.weather.go.kr/w/";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "docs", "weather.json");

const get = path => new Promise((ok, fail) => {
  const req = https.get(BASE + path, { headers: { "User-Agent": "Mozilla/5.0 (sacheon-fishing board)", "X-Requested-With": "XMLHttpRequest" }, timeout: 30000 }, res => {
    let b = ""; res.setEncoding("utf8");
    res.on("data", c => (b += c));
    res.on("end", () => res.statusCode === 200 ? ok(b) : fail(new Error(`HTTP ${res.statusCode} ${path.split("?")[0]}`)));
  });
  req.on("timeout", () => req.destroy(new Error("시간 초과")));
  req.on("error", fail);
});
const text = h => h.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const cells = tr => [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => text(m[1]));
const range = s => { const n = (s.match(/\d+(?:\.\d+)?/g) || []).map(Number); return n.length ? [n[0], n.at(-1)] : null; };

const kst = new Date(Date.now() + 9 * 3600e3);
const iso = d => d.toISOString().slice(0, 10);
const plus = n => iso(new Date(kst.getTime() + n * 86400e3));
// "20일" 처럼 날짜 숫자만 있을 때 가까운 날짜로 바꿈
const byDay = n => { for (let i = -1; i <= 12; i++) if (Number(plus(i).slice(8)) === n) return plus(i); };
const byMonthDay = (m, d) => { for (let i = -1; i <= 14; i++) { const s = plus(i); if (Number(s.slice(5, 7)) === m && Number(s.slice(8)) === d) return s; } };

// 오늘~4일: 오전·오후 바람과 파고
export function parseShort(html) {
  const days = {};
  let cur = null, sky = [];
  for (const [, tr] of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const c = cells(tr);
    if (c.length < 4) continue;
    if (c.length === 5) {
      cur = byDay(Number(/(\d+)일/.exec(c[0])?.[1]));
      sky = [...tr.matchAll(/title="([^"]+)"/g)].map(m => m[1]);
    }
    const [half, dir, wind, wave] = c.slice(-4);
    if (!cur || !/오전|오후/.test(half)) continue;
    const k = half === "오전" ? "am" : "pm";
    (days[cur] ??= {})[k] = { sky: sky.length > 1 ? sky[k === "am" ? 0 : 1] : sky[0] || "", dir, wind: range(wind), wave: range(wave) };
  }
  return days;
}
// 5일~10일: 파고만
export function parseMid(html) {
  const days = {};
  for (const m of text(html).matchAll(/(\d+)\. (\d+)\([일월화수목금토]\) ?(오전|오후)? 날씨: ([^,]+), 최저파고: ([\d.]+)m, 최고파고: ([\d.]+)m/g)) {
    const d = byMonthDay(+m[1], +m[2]);
    if (d) (days[d] ??= {})[m[3] === "오전" ? "am" : m[3] === "오후" ? "pm" : "day"] = { sky: m[4], wave: [+m[5], +m[6]] };
  }
  return days;
}
// "남해동부앞바다(부산앞바다,거제시동부앞바다),남해서부먼바다" → [[상위, [세부…]], …]
const areas = s => [...s.matchAll(/([^,()]+)(?:\(([^)]*)\))?/g)].map(m => [m[1].trim(), m[2] ? m[2].split(",").map(x => x.trim()) : []]).filter(a => a[0]);
export function parseWarn(html) {
  const out = [];
  for (const [, tr] of html.matchAll(/<tr data-type[^>]*>([\s\S]*?)<\/tr>/g)) {
    const [kind, level, area, at, from, to] = cells(tr);
    if (!KINDS.includes(kind)) continue;
    const hit = (name, up) => areas(area).some(([a, sub]) => a === name || sub.includes(name) || (a === up && !sub.length));
    const where = hit(ZONE, ZONE_UP) ? "near" : hit(LAND, LAND_UP) ? "land" : FAR.some(f => hit(f, FAR_UP)) ? "far" : "";
    if (where) out.push({ kind, level: level === "예비" ? "예비특보" : level, where, at, from, to: to || "" });
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [short, mid, warn] = await Promise.all([get(`wnuri-sfct/today/short-term.do?${Q}`), get(`wnuri-sfct/today/mid-term.do?${Q}`), get("wnuri-fct2021/weather/warning.do")]);
  if (!short.includes(ZONE) || !/특보/.test(warn)) throw new Error("기상청 화면 형식이 바뀐 것 같음");
  const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {}, old = prev.days || {};
  const a = parseShort(short), b = parseMid(mid), days = {};
  if (!Object.keys(a).length) throw new Error("예보를 못 읽음");
  for (const d of new Set([...Object.keys(old), ...Object.keys(b), ...Object.keys(a)])) {
    if (d < plus(0)) continue;
    // 오늘 오전처럼 지나서 빠진 칸은 앞서 받은 값을 남김
    days[d] = a[d] ? { ...(old[d]?.am?.wind ? { am: old[d].am } : {}), ...a[d] } : b[d] || old[d];
  }
  const s = kst.toISOString();
  const out = { updated: `${s.slice(0, 10)} ${s.slice(11, 16)}`, zone: ZONE, warn: parseWarn(warn), days: Object.fromEntries(Object.entries(days).sort()) };
  const same = JSON.stringify([prev.warn, prev.days]) === JSON.stringify([out.warn, out.days]);
  const age = prev.updated ? (Date.now() - Date.parse(prev.updated.replace(" ", "T") + ":00+09:00")) / 60e3 : Infinity;
  if (same && age < 50) console.log("바뀐 것 없음, 저장 안 함");
  else writeFileSync(OUT, JSON.stringify(out), "utf8");
  console.log(`예보 ${Object.keys(days).length}일, 특보 ${out.warn.length}건`, JSON.stringify(out.warn));
}

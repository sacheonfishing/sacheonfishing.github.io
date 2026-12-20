// 기상청 날씨누리에서 삼천포 앞바다(경남서부남해앞바다) 예보와 해상 특보를 받아 docs/weather.json 으로 저장합니다.
// 한 번에 네 장만 받고, 10분마다 돌립니다. 특보·예보가 그대로면 50분에 한 번만 저장합니다. 직접 돌려보려면: node weather.mjs
import https from "node:https";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// 특보구역은 이름이 아니라 기상청 구역 코드로 찾습니다. 공식 이름은 기상청 구역 지도에서 일주일마다 새로 받아옵니다.
// near: 삼천포가 들어가는 앞바다, land: 사천 육상(강풍), far: 앞바다 바로 바깥 먼바다
// up 은 예비특보 표에서 세부 구역 없이 상위 구역으로만 나올 때 쓰는 이름
export const ZONES = [
  { where: "near", code: "S1311200", name: "경남서부남해앞바다", up: "남해동부앞바다" },
  { where: "land", code: "L1082100", name: "사천시", up: "경상남도" },
  { where: "far", code: "S1312030", name: "남해동부안쪽먼바다", up: "남해동부먼바다" },
];
const KINDS = { V: "풍랑", W: "강풍", T: "태풍", O: "폭풍해일" };
const LEVELS = { 2: "주의보", 3: "경보" };
const Q = "topArea=12B20000&midArea=12B20100&btmArea=12B20101&unit=m%2Fs";
const BASE = "https://www.weather.go.kr/";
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
// 특보 표(이름으로 나옴): 예비특보와 해제예고는 여기에만 있음
export function parseWarn(html, zones = ZONES) {
  const out = [];
  for (const [, tr] of html.matchAll(/<tr data-type[^>]*>([\s\S]*?)<\/tr>/g)) {
    const [kind, level, area, at, from, to] = cells(tr);
    if (!Object.values(KINDS).includes(kind)) continue;
    for (const { where, name, up } of zones)
      if (areas(area).some(([a, sub]) => a === name || sub.includes(name) || (a === up && !sub.length)))
        out.push({ kind, level: level === "예비" ? "예비특보" : level, where, name, at, from, to: to || "" });
  }
  return out;
}
// 구역 코드로 나오는 발효 목록이 기준. 표는 예비특보·해제예고를 채우고, 어느 한쪽에만 있어도 빠뜨리지 않음
export function mergeWarn(list, table, zones = ZONES) {
  const tm = s => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)} ${s.slice(8, 10)}:${s.slice(10, 12)}`;
  const out = [];
  for (const { where, code, name } of zones) {
    const rows = table.filter(x => x.where === where), done = new Set();
    for (const x of list.filter(x => x.regId === code && KINDS[x.wrn] && LEVELS[x.lvl] && !/해제/.test(x.cmd || ""))) {
      const kind = KINDS[x.wrn], level = LEVELS[x.lvl];
      done.add(kind);
      out.push({ kind, level, where, name, at: tm(x.tmFc), from: tm(x.tmEf), to: rows.find(r => r.kind === kind && r.level === level)?.to || "" });
    }
    out.push(...rows.filter(r => r.level === "예비특보" || !done.has(r.kind)));
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {}, old = prev.days || {};
  // 구역 이름: 일주일마다, 또는 코드가 바뀌었을 때 새로 받음
  let zoneNames = prev.zoneNames;
  if (!zoneNames || zoneNames.at < plus(-7) || ZONES.some(z => !zoneNames[z.code])) {
    try {
      const map = JSON.parse(await get("wnuri-map/data/boundary/wrnArea.geojson")).features.map(f => f.properties);
      const fresh = { at: plus(0) };
      for (const z of ZONES) {
        const p = map.find(p => p.regid === z.code);
        if (!p) console.log(`::warning::특보구역 코드 ${z.code}(${z.name})가 기상청 지도에서 사라짐. 구역 개편을 확인해야 함`);
        fresh[z.code] = p?.regko_fullname || zoneNames?.[z.code] || z.name;
      }
      zoneNames = fresh;
    } catch (e) { console.log("구역 이름을 못 받아 앞서 쓰던 이름 사용:", e.message); }
  }
  const zones = ZONES.map(z => ({ ...z, name: zoneNames?.[z.code] || z.name })), ZONE = zones[0].name;
  const [short, mid, warn, coded] = await Promise.all([get(`w/wnuri-sfct/today/short-term.do?${Q}`), get(`w/wnuri-sfct/today/mid-term.do?${Q}`), get("w/wnuri-fct2021/weather/warning.do"),
    get("wgis-nuri/wrn?date=").then(JSON.parse).then(j => { if (!Array.isArray(j)) throw new Error("목록 아님"); return j; }).catch(e => { console.log("::warning::코드 특보를 못 받아 표만 사용:", e.message); return []; })]);
  if (!short.includes(ZONE) || !/특보/.test(warn)) throw new Error("기상청 화면 형식이 바뀐 것 같음");
  const a = parseShort(short), b = parseMid(mid), days = {};
  if (!Object.keys(a).length) throw new Error("예보를 못 읽음");
  for (const d of new Set([...Object.keys(old), ...Object.keys(b), ...Object.keys(a)])) {
    if (d < plus(0)) continue;
    // 오늘 오전처럼 지나서 빠진 칸은 앞서 받은 값을 남김
    days[d] = a[d] ? { ...(old[d]?.am?.wind ? { am: old[d].am } : {}), ...a[d] } : b[d] || old[d];
  }
  const s = kst.toISOString();
  const out = { updated: `${s.slice(0, 10)} ${s.slice(11, 16)}`, zone: ZONE, zoneNames, warn: mergeWarn(coded, parseWarn(warn, zones), zones), days: Object.fromEntries(Object.entries(days).sort()) };
  const same = JSON.stringify([prev.warn, prev.days, prev.zoneNames]) === JSON.stringify([out.warn, out.days, out.zoneNames]);
  const age = prev.updated ? (Date.now() - Date.parse(prev.updated.replace(" ", "T") + ":00+09:00")) / 60e3 : Infinity;
  if (same && age < 50) console.log("바뀐 것 없음, 저장 안 함");
  else writeFileSync(OUT, JSON.stringify(out), "utf8");
  console.log(`예보 ${Object.keys(days).length}일, 특보 ${out.warn.length}건`, JSON.stringify(out.warn));
}

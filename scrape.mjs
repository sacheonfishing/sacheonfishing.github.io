// 선상24 화면이 쓰는 목록 JSON(api.sunsang24.com/ship/list)에서
// 경남 사천 지역 출조를 오늘부터 다음 주 일요일까지(8~14일치) 받아 docs/data.json 으로 저장합니다.
// GitHub Actions 에서 1시간마다 실행됩니다. 직접 돌려보려면: node scrape.mjs
// 공식 공개 API가 아니라서 선상24가 주소나 형식을 바꾸면 고쳐야 할 수 있어요.
import https from "node:https";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MIN_DAYS = 7;             // 오늘부터 최소 며칠치, 여기에 다음 주 일요일까지 이어서 받음
const AREA = "삼천포인근";       // 선상24 지역 필터 값 (/ship/filter/ 의 area 목록)
const REGION_SI = "사천";        // 그중 ship.area_sub 가 이 값인 배만 남김 (남해군 배 제외)
const API = "https://api.sunsang24.com/ship/list";
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "docs", "data.json");

const STATUS = { END: "마감", CANCEL: "취소", CHECK: "점검" };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// fetch() 는 선상24 서버가 403으로 막아서 https 모듈을 씀
function getJSON(url) {
  return new Promise((ok, fail) => {
    const req = https.get(url, {
      headers: { "User-Agent": "Mozilla/5.0 (sacheon-fishing board)", "Accept": "application/json", "Referer": "https://www.sunsang24.com/" },
      timeout: 30000,
    }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", c => (body += c));
      res.on("end", () => {
        if (res.statusCode !== 200) return fail(new Error(`HTTP ${res.statusCode}`));
        try { ok(JSON.parse(body)); } catch (e) { fail(new Error("JSON 아님: " + body.slice(0, 80))); }
      });
    });
    req.on("timeout", () => req.destroy(new Error("시간 초과")));
    req.on("error", fail);
  });
}

async function getPage(ds, page) {
  const q = new URLSearchParams({ type: "general", page, sdate: `${ds},${ds}`, area: AREA });
  for (let i = 1; ; i++) {
    try { return await getJSON(`${API}?${q}`); }
    catch (e) { if (i >= 3) throw e; await sleep(2000 * i); }
  }
}

const hm = t => (t || "").slice(0, 5);

function toRow(x) {
  if (!x.schedule_no || !x.stime || !x.fish_type) return null;   // 일정 없이 배만 올라온 항목(전화 예약 등)
  if (x.ship?.area_sub !== REGION_SI) return null;
  const code = x.schedule_status_code;
  const left = Number(x.remain_embarkation_num) || 0;
  const st = code === "ING" ? (left > 0 ? left : "마감") : (STATUS[code] || x.schedule_status_name || "?");
  return {
    name: x.ship.name,
    port: x.port_name || "",
    cap: Number(x.embarkation_num) || 0,
    sp: String(x.fish_type).split(",").map(s => s.trim()).filter(Boolean),
    how: String(x.fishing_method || "").split(",").map(s => s.trim()).filter(Boolean).join(" "),
    dep: hm(x.stime),
    arr: hm(x.etime),
    st,
    price: Number(x.price) || null,
    id: x.schedule_no,
    ship: x.ship.no,   // 배 페이지: https://www.sunsang24.com/ship/list/?ship_no=번호&sdate=날짜
  };
}

async function scrapeDay(ds) {
  const seen = new Map();
  let total = null, got = 0;
  for (let page = 1; page <= 40; page++) {
    const d = await getPage(ds, page);
    total ??= d.total;
    const list = d.list || [];
    if (!list.length) break;
    got += list.length;
    for (const x of list) { const r = toRow(x); if (r) seen.set(r.id, r); }
    if (got >= total) break;
    await sleep(1500);   // 선상24 서버에 부담 안 주게 쉬어가며 받기
  }
  const rows = [...seen.values()].sort((a, b) => a.dep.localeCompare(b.dep) || a.name.localeCompare(b.name, "ko"));
  return { rows, total: rows.length };
}

function kstNow() {
  const n = new Date(Date.now() + 9 * 3600e3);
  const p = v => String(v).padStart(2, "0");
  return {
    date: i => { const d = new Date(n.getTime() + i * 86400e3); return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`; },
    stamp: `${n.getUTCFullYear()}-${p(n.getUTCMonth() + 1)}-${p(n.getUTCDate())} ${p(n.getUTCHours())}:${p(n.getUTCMinutes())}`,
  };
}

const now = kstNow();
let old = {};
if (existsSync(OUT)) { try { old = JSON.parse(readFileSync(OUT, "utf8")).days || {}; } catch { old = {}; } }

const days = {}, totals = {};
let ok = 0;
// 7일 뒤 날짜가 들어간 주의 일요일까지 (금요일이면 열흘, 월요일이면 2주 가까이)
const wd7 = new Date(now.date(MIN_DAYS - 1) + "T12:00:00Z").getUTCDay();
const DAYS = MIN_DAYS + (7 - wd7) % 7;
for (let i = 0; i < DAYS; i++) {
  const ds = now.date(i);
  try {
    const { rows, total } = await scrapeDay(ds);
    days[ds] = rows; totals[ds] = total; ok++;
    console.log(`  ${ds}: ${rows.length}건`);
    await sleep(3000);
  } catch (e) {
    console.log(`  ${ds} 실패: ${e.message}`);
    if (old[ds]) days[ds] = old[ds];   // 실패하면 이전 자료 유지
  }
}
if (!ok) { console.log("하루도 못 가져와서 저장하지 않습니다."); process.exit(1); }
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ updated: now.stamp, region: REGION_SI, source: "sunsang24 api", totals, days }, null, 1), "utf8");
console.log("저장 완료");

// ── 통계용 기록 쌓기: 날짜마다 마지막으로 본 출조 현황을 docs/history.json 에 남김 ──
// 선상24는 지난 날짜를 주지 않아서, 매번 받은 값을 쌓아 두면 지난 날짜는 그날 마지막 값으로 굳어요.
const HIST = join(HERE, "docs", "history.json");
const hist = existsSync(HIST) ? JSON.parse(readFileSync(HIST, "utf8")) : {};
hist.days ??= {}; hist.tide ??= {};
// 나가는 배: 자리가 남았거나(숫자) 마감된 배. 취소·점검·기상악화 등은 뺌
const live = r => typeof r.st === "number" || r.st === "마감";
const ppl = r => live(r) ? Math.max(0, r.cap - (typeof r.st === "number" ? r.st : 0)) : 0;
for (const [ds, rows] of Object.entries(days)) {
  const fish = {}, boats = {};
  let p = 0, ships = 0, cancel = 0;
  for (const r of rows) {
    if (r.st === "취소" || r.st === "기상악화") cancel++;
    const n = ppl(r);
    if (!live(r)) continue;
    ships++; p += n;
    if (n) fish[r.sp[0]] = (fish[r.sp[0]] || 0) + n;
    boats[r.ship] = [r.name, r.port, r.sp[0], n, r.cap];   // 이름, 항구, 어종, 출조 인원, 정원
  }
  hist.days[ds] = { ppl: p, ships, cancel, fish, boats };
}
// 물때: 배 한 척의 이번 달·다음 달 일정에 붙은 물때를 씀 (요청 1~2번)
try {
  const one = Object.values(days).flat().find(r => r.ship)?.ship;
  const months = [...new Set(Object.keys(days).map(d => d.slice(0, 7).replace("-", "")))];
  for (const ym of months) {
    await sleep(1500);
    const list = await getJSON(`https://api.sunsang24.com/ship/schedule_fleet_list/${one}/${ym}?simple=&possible=&eyyyymm=`);
    for (const x of Array.isArray(list) ? list : []) if (x.sdate && x.tide_water) hist.tide[x.sdate] = x.tide_water;
  }
} catch (e) { console.log("물때 실패:", e.message); }
// 90일 지난 기록은 지움
const keep = now.date(-90);
for (const k of Object.keys(hist.days)) if (k < keep) delete hist.days[k];
for (const k of Object.keys(hist.tide)) if (k < keep) delete hist.tide[k];
hist.updated = now.stamp;
writeFileSync(HIST, JSON.stringify(hist), "utf8");
console.log("기록 저장:", Object.keys(hist.days).length, "일");

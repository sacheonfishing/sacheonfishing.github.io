// 선상24 조황정보 글에서 배별 최근 조황(마릿수)을 뽑아 docs/reports.json 에 저장합니다.
// 서버 부담을 줄이려고 한 번 돌 때 배 MAX_SHIPS 척만, 요청마다 GAP 만큼 쉬며 받습니다.
// 새 조황 글이 올라온 배부터 먼저 받고, 나머지는 여러 번에 걸쳐 돌아가며 채웁니다.
// scrape.mjs 가 끝난 뒤 실행: node reports.mjs
import https from "node:https";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const AREA = "삼천포인근";
const MAX_SHIPS = Number(process.env.MAX_SHIPS || 12);   // 한 번에 확인할 배 수
const GAP = 4000;                                         // 요청 사이 쉬는 시간(ms)
const KEEP_DAYS = 14;                                      // 이보다 오래된 조황은 안 씀
const API = "https://api.sunsang24.com/ship/fish_board_list";
const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, "docs", "data.json");
const OUT = join(HERE, "docs", "reports.json");
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
        try { ok(JSON.parse(body)); } catch { fail(new Error("JSON 아님")); }
      });
    });
    req.on("timeout", () => req.destroy(new Error("시간 초과")));
    req.on("error", fail);
  });
}
const list = q => getJSON(`${API}?${new URLSearchParams({ is_map_mode: "false", sub_ship: "", ...q })}`);

// 글에서 마릿수 뽑기: "50수~30~20수" → 20~50수, "장원 90수" → 장원 90수, "80여수" → 80수
export function catchOf(text) {
  const t = String(text || "").replace(/\s+/g, " ").slice(0, 400);
  // 글에서 처음 나오는 마릿수 표현 하나만 씀 (뒤쪽은 다른 어종일 수 있어서)
  const total = /(?:=|총|합계)\s*(\d{1,3})\s*(?:여\s*)?(?:수|마리)/.exec(t);   // "56+8=64수", "총 15수"
  if (total && +total[1] > 0 && +total[1] <= 500) return "총 " + Number(total[1]) + "수";
  const chain = /(\d{1,3})\s*(?:여\s*)?수?\s*[~∼\-]\s*(\d{1,3})(?:\s*(?:여\s*)?수?\s*[~∼\-]\s*(\d{1,3}))?\s*(?:여\s*)?(?:수|마리)/.exec(t);
  const one = /(장원|1등|최고|최대)?\s*(\d{1,3})\s*(?:여\s*)?(?:수|마리)/.exec(t);
  if (chain && (!one || chain.index <= one.index)) {
    const n = chain.slice(1).filter(Boolean).map(Number).filter(n => n > 0 && n <= 500);
    if (n.length) { const lo = Math.min(...n), hi = Math.max(...n); return lo === hi ? hi + "수" : `${lo}~${hi}수`; }
  }
  if (one) { const n = Number(one[2]); if (n > 0 && n <= 500) return (one[1] ? one[1] + " " : "") + n + "수"; }
  return "";
}

const now = new Date(Date.now() + 9 * 3600e3);
const today = now.toISOString().slice(0, 10);
const cutoff = new Date(now.getTime() - KEEP_DAYS * 86400e3).toISOString().slice(0, 10);

const cache = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { ships: {} };
cache.ships ??= {};
const ships = new Set(Object.values(JSON.parse(readFileSync(DATA, "utf8")).days).flat().map(r => r.ship).filter(Boolean));

// 1) 지역 조황 목록(제목만)에서 최근 3일 안에 새 글을 올린 배 찾기
const newest = {};
const since = new Date(now.getTime() - 3 * 86400e3).toISOString().slice(0, 10);
for (let page = 1; page <= 6; page++) {
  try {
    const d = await list({ page, ship_no: 0, area: AREA });
    for (const x of d.list || []) if (x.ship?.no && !(newest[x.ship.no] > x.no)) newest[x.ship.no] = x.no;
    const last = d.list?.at(-1)?.insert_dt?.slice(0, 10);
    if (!last || last < since) break;
  } catch (e) { console.log("지역 조황 목록 실패:", e.message); break; }
  await sleep(GAP);
}

// 2) 확인할 배 고르기: 새 글이 있는 배 → 한 번도 안 본 배 → 오래전에 본 배
const pick = [...ships].map(no => {
  const c = cache.ships[no];
  const fresh = newest[no] && (!c || (c.seen || 0) < newest[no]);
  return { no, rank: fresh ? 0 : !c ? 1 : 2, checked: c?.checked || "" };
}).filter(s => s.rank < 2 || s.checked < today)
  .sort((a, b) => a.rank - b.rank || a.checked.localeCompare(b.checked))
  .slice(0, MAX_SHIPS);

// 3) 배별 조황 목록(본문 앞부분 포함) 1쪽만 받아서 최근 마릿수 찾기
let done = 0;
for (const { no } of pick) {
  try {
    const d = await list({ page: 1, ship_no: no });
    const posts = (d.list || []).filter(x => (x.insert_dt || "") >= cutoff);
    let hit = null;
    for (const x of posts) {
      const c = catchOf(`${x.contents || ""} ${x.title || ""}`);
      if (c) { hit = { date: x.insert_dt.slice(0, 10), fish: x.fish_type || "", catch: c, id: x.no }; break; }
    }
    cache.ships[no] = { checked: today, seen: Math.max(...(d.list || []).map(x => x.no), 0), last: hit };
    done++;
    console.log(`  ${d.list?.[0]?.ship?.name || no}: ${hit ? hit.date + " " + hit.catch : "최근 마릿수 없음"}`);
  } catch (e) {
    console.log(`  ${no} 실패: ${e.message}`);
    if (/HTTP 4/.test(e.message)) break;   // 막히면 바로 멈춤
  }
  await sleep(GAP);
}

cache.updated = `${today} ${now.toISOString().slice(11, 16)}`;
writeFileSync(OUT, JSON.stringify(cache), "utf8");
console.log(`조황 저장 완료: 이번에 ${done}척 확인, 전체 ${Object.keys(cache.ships).length}척 보관`);

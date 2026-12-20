# 사천·삼천포 출조 현황판

선상24(sunsang24.com)에 올라온 사천 지역 선상낚시 출조를 3시간마다(한국시간 5시~20시) 받아서
어종별로 배 이름, 항구, 정원, 출항 시간, 남은 자리를 보여주는 페이지입니다.

- `scrape.mjs` : 선상24 목록 JSON(`api.sunsang24.com/ship/list`)에서 오늘부터 다음 주 일요일까지(8~14일치) 받아 `docs/data.json`에 저장 (Node.js만 있으면 됨, 추가 설치 없음)
- `weather.mjs` : 10분마다 기상청에서 삼천포 앞바다(경남서부남해앞바다) 바람·파고 예보와 특보(구역 코드 S1311200 기준)를 받아 `docs/weather.json`에 저장. `.github/workflows/weather.yml`이 실행
- `monthly.mjs` : 쌓인 출조 기록을 달마다 `docs/monthly/`에 엑셀용 CSV로 남김 (날짜별, 배별, 전국)
- `national.mjs` : 하루 한 번 새벽에 전국 지역별·어종별 출조 인원 합계만 받아 `docs/stats.json`에 쌓음 (20초에 한 번씩, 막히면 그날은 건너뜀). `.github/workflows/national.yml`이 실행
- `reports.mjs` : 배별 선상24 조황 글에서 최근 마릿수를 뽑아 `docs/reports.json`에 저장 (한 번에 12척씩, 요청마다 4초 쉼)
- `docs/index.html` : 손님이 보는 현황판 페이지
- `.github/workflows/update.yml` : 3시간마다 `scrape.mjs`를 자동 실행하는 설정

## 처음 설정 (GitHub에서 한 번만)

1. **Settings → Pages**: Source **Deploy from a branch**, Branch **main**, 폴더 **/docs** → Save
   - 1~2분 뒤 나오는 주소(지금은 `https://sacheonfishing.github.io/`)가 손님에게 줄 링크
2. **Settings → Actions → General → Workflow permissions**: **Read and write permissions** → Save
3. **Actions** 탭 → **출조 현황 자동 갱신** → **Run workflow** 로 첫 실행

## 알아둘 점

- 선상24가 공식으로 공개한 API가 아니라 화면이 쓰는 주소라서, 선상24가 바꾸거나 막으면 고쳐야 합니다.
- GitHub가 바쁠 때는 예약 실행이 몇십 분 늦게 돌기도 합니다. 급하면 Actions 탭에서 Run workflow.
- 저장소에 60일 동안 아무 변화가 없으면 GitHub가 자동 실행을 멈춥니다. 그러면 Actions 탭에서 다시 켜면 됩니다.
- 일정 없이 전화로만 예약받는 배는 나오지 않습니다.
- 가져올 날짜 수는 `scrape.mjs` 맨 위의 `DAYS = 7`, 지역은 `AREA`·`REGION_SI`를 바꾸면 됩니다.
- 직접 돌려보기: `node scrape.mjs`

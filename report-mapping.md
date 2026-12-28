# BY 리포트 집계 기준

## 매체 원본

[BY 원본 시트](https://docs.google.com/spreadsheets/d/1qkidRrX-ak8JMXH_o95m8aO5uTx9coL-dApn-uwNEIg/edit)에서 통합 RAW로 가져온 데이터를 사용한다. [통합 RAW 및 미디어믹스](https://docs.google.com/spreadsheets/d/1AJpOzH3wc3NNxpgaJXPE5F7bshoqLM8L5B9bbadDHK4/edit)의 ID는 server.js의 campaignSheet.spreadsheetId에서 관리한다.

- 원본의 네이버SA의 사본 탭은 통합 문서의 네이버SA_BY 탭에 연결된다.
- 통합 A5001의 IMPORTRANGE 참조 범위는 네이버SA의 사본!A5001:Z9000이다. 이전 구간은 5000행에서 끝난다. 원본이 9000행을 넘기 전에 범위를 확장한다.
- Sales로 분류된 네이버SA는 PERF의 NV - SA에 연결한다. 브랜드검색과 쇼핑검색은 별도로 집계한다.
- 매체 성과의 주차는 월요일부터 일요일까지이며 월별은 달력 월 기준이다. 선택한 기간 안의 데이터만 합산한다.

## 월별 미디어믹스와 매체 점검

- 통합 RAW의 `미디어믹스!A:AA`에서 캠페인별 시작 일과 종료 일을 확인한다. Sales와 월 단위 행으로 분리된 캠페인은 조회 종료일의 월에 해당하는 계획만 표시한다. 해당 월에 일찍 종료된 매체도 포함한다. 여러 달에 걸쳐 집행되는 계획은 기존 기간 필터를 유지한다.
- 업무 히스토리의 매체 점검은 브랜드별로 원본 탭을 매체에 연결한다. 네이버 SA·브랜드검색·쇼핑검색은 네이버 SA로, 구글 SA·PMAX·디맨드젠·유튜브는 구글로 묶는다. 세부 리포트의 분류는 유지한다.
- 전월과 7일 단위 비교에서 양쪽 광고비가 각각 10만원 이상이고 지표 변동률이 30% 이상인 항목을 선별한다. 매체 ROAS와 GA ROAS는 각 매출 합계를 광고비 합계로 나누어 백분율로 표시한다.

## 소재 이미지 매칭

게재보고 주소는 server.js의 creativeDecks에서 관리한다. 캠페인, 매체, 광고명 순으로 data/campaign-creative-preview/manifest.json에서 이미지를 찾고, provenance.json에 슬라이드 번호와 광고명 근거를 기록한다.

- Sales의 COL_Sales_L과 COL_Sales_K는 Sales 게재보고 3번 슬라이드의 공통 이미지에서 각각 왼쪽과 오른쪽을 사용한다.
- Sales의 메타 VID_Sales_C는 12월 게재보고 2번 슬라이드에서 두 지면을 함께 보여 주는 원본 이미지 `f302d418404d5681.png`에 연결한다.
- Sales로 집계된 소재 중 Diafuse, Stonemaster, Toughshield의 메타 광고명과 일치하고 출처가 확인된 9건은 해당 게재보고 이미지를 재사용했다. sourceCampaign에 원본 캠페인을 기록했다.
- 로컬에 .dashboard-data/campaign-creative-preview/manifest.json이 있으면 기본 매핑보다 우선한다. 새 매핑을 배포할 때는 저장소 기본 목록과 이미지 파일을 함께 갱신한다.

## BK 책가방 분류와 게재보고

01·02·03·06에서 BK 원본 캠페인명에 Bag이 포함되면(대소문자 무관) 광고 세트명의 저학년·고학년에 따라 책가방(저학년)·책가방(고학년)으로 분리한다. 학년이 확인되지 않는 행은 WinterKids에 유지한다. 04 미디어믹스는 기존 통합 분류를 유지한다.

소재 이미지는 세 캠페인 모두 WinterKids의 매체·광고명 매핑을 사용한다.

- [키즈 책가방](https://docs.google.com/presentation/d/1L7Eit3nFS1z3xKGyVBdSYu0K6R6EWjh7nUu1rWs9Tgo/edit)
- [키즈 26FW](https://docs.google.com/presentation/d/1g03epRLbyk_vjIbWsWAUyj7kdA6TB8RNPqp36KCkTgg/edit)
- [BK 운영](https://docs.google.com/presentation/d/1GsGFf0HZq88eny7B73q2gBIC4MRbDLb88myHuJ1fThk/edit)

BK 운영 71쪽 오른쪽 두 이미지는 왼쪽부터 CRSL_Sales_O_3, CRSL_Sales_O_4에 연결한다. 73쪽 VID_WinterKids_SOD는 VID_Sales_SOD에 연결한다. 74쪽 가운데와 오른쪽 이미지는 각각 IMG_Sales_BAG_2, IMG_Sales_BAG_3에 연결한다. 이 5건은 집행 기간과 배치를 대조해 담당자 확인을 받았다.

## GA 리포트

GA4 탐색의 CRM은 대시보드의 PERF에 해당한다. 선택한 BY 사업부·캠페인 조건에 맞는 수동 캠페인으로 유입된 사용자 중 PERF, MKT를 각각 방문한 사용자와 두 그룹의 교집합을 구한다. 조건은 서로 다른 세션에서 충족할 수 있다. 각 그룹은 해당 사용자의 조회 기간 전체 세션을 집계한다.

User-ID를 우선 적용하며 같은 세션의 첫 로그인 이전 이벤트는 첫 로그인 ID에 연결한다. 그 외 ID가 없는 이벤트는 기기 ID를 사용한다. BigQuery 집계는 GA4 탐색 수치와 차이가 날 수 있다.

## BY 사업부와 캠페인 분류

- GA 리포트는 BY로 시작하는 UTM만 조회한다. MKT를 우선 분류하고 PERF 또는 _EC_가 포함되면 PERF로 집계한다. 두 사업부 모두 해당하지 않는 세션은 성과에서 제외한다.
- Hima WSP, Stonemaster, Diafuse, Toughshield, InvisibleWhite, Skyweb에 해당하지 않는 BY 광고 UTM은 Sales로 집계한다. GA 분류식은 ga-campaign.js에서 관리한다.
- BY_PERF_261118_ALL_conversion_MT_RTG는 Hima WSP의 PERF 메타 전환으로 분류한다. BY_MKT_261216_Hima_traffic_MT_display는 Hima WSP의 MKT 메타 트래픽에 포함한다. 매체 원본의 분류 코드는 campaign-workbook.js에 있다.

## BY 게재보고 및 신규 이미지 연결

- [Sales](https://docs.google.com/presentation/d/1JziKDGuZUi0LZlZEYp0N4rwQ57zNy7g8pXVD4NCnFOU/edit)
- [InvisibleWhite](https://docs.google.com/presentation/d/1s-jPg8bTtpPxNs0Ai1SQqmTv3WrqueSUbEv_JBJNQqo/edit)
- [Diafuse](https://docs.google.com/presentation/d/1d61VFxYv_5m21GVgGNE8XYBqZwrSkC78XeTHtVWlCkg/edit)
- [Skyweb](https://docs.google.com/presentation/d/1NJyTW_fIx1nPQt_MOSv8NLwqjvDGrUt218mnAKWFNDk/edit)
- [Stonemaster](https://docs.google.com/presentation/d/1k_NGT85xrqGx2eYfGsFDhUMDzo7YEiPM6LvVZcKUveM/edit)
- [Hima WSP](https://docs.google.com/presentation/d/1lcZaWrgI47oyXOtup0JgBQ-TbZZaz3Gs1QqLnmnKzu8/edit)
- [Toughshield](https://docs.google.com/presentation/d/1BoM2N6REsqhCwlbBxREzyxX14TTvk7Uw_QqA_tRy8OY/edit)

로컬 목록에서 찾지 못하면 저장소의 기본 목록을 확인한다. 미등록 소재는 리포트 조회 시 연결된 게재보고에서 매체와 광고명, 이미지 위치를 대조한다. 후보가 충돌하면 미매칭으로 남긴다. 조회 성공 시 5분 동안 결과를 재사용한다.

스톤마스터 선판매 8건은 다른 보고서의 이미지 번호와 게재 시점, 배치 순서를 근거로 추정한 매핑이다. provenance.json의 matchBasis와 slide에서 근거를 확인할 수 있다.

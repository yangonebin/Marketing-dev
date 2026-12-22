# BY 리포트 집계 기준

## 매체 원본

[BY 원본 시트](https://docs.google.com/spreadsheets/d/1qkidRrX-ak8JMXH_o95m8aO5uTx9coL-dApn-uwNEIg/edit)에서 통합 RAW로 가져온 데이터를 사용한다. 통합 문서 ID는 server.js의 campaignSheet.spreadsheetId에서 관리한다.

- 원본의 네이버SA의 사본 탭은 통합 문서의 네이버SA_BY 탭에 연결된다.
- 통합 A5001의 IMPORTRANGE 참조 범위는 네이버SA의 사본!A5001:Z9000이다. 이전 구간은 5000행에서 끝난다. 원본이 9000행을 넘기 전에 범위를 확장한다.
- Sales로 분류된 네이버SA는 PERF의 NV - SA에 연결한다. 브랜드검색과 쇼핑검색은 별도로 집계한다.
- 매체 성과의 주차는 월요일부터 일요일까지이며 월별은 달력 월 기준이다. 선택한 기간 안의 데이터만 합산한다.

## 소재 이미지 매칭

게재보고 주소는 server.js의 creativeDecks에서 관리한다. 캠페인, 매체, 광고명 순으로 data/campaign-creative-preview/manifest.json에서 이미지를 찾고, provenance.json에 슬라이드 번호와 광고명 근거를 기록한다.

- Sales의 COL_Sales_L과 COL_Sales_K는 Sales 게재보고 3번 슬라이드의 공통 이미지에서 각각 왼쪽과 오른쪽을 사용한다.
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

GA4 탐색의 CRM은 대시보드의 PERF에 해당한다. 조회 기간에 세션 수동 캠페인 이름에 BY가 포함된 사용자 중 PERF, MKT를 각각 방문한 사용자와 두 그룹의 교집합을 구한다. 조건은 서로 다른 세션에서 충족할 수 있다. 각 그룹은 해당 사용자의 조회 기간 전체 세션을 집계한다.

User-ID를 우선 적용하며 같은 세션의 첫 로그인 이전 이벤트는 첫 로그인 ID에 연결한다. 그 외 ID가 없는 이벤트는 기기 ID를 사용한다. BigQuery 집계는 GA4 탐색 수치와 차이가 날 수 있다.

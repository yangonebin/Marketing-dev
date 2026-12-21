# BY 리포트 집계 기준

## 매체 원본

[BY 원본 시트](https://docs.google.com/spreadsheets/d/1qkidRrX-ak8JMXH_o95m8aO5uTx9coL-dApn-uwNEIg/edit)에서 통합 RAW로 가져온 데이터를 사용한다. 통합 문서 ID는 server.js의 campaignSheet.spreadsheetId에서 관리한다.

- 원본의 네이버SA의 사본 탭은 통합 문서의 네이버SA_BY 탭에 연결된다.
- 통합 A5001의 IMPORTRANGE 참조 범위는 네이버SA의 사본!A5001:Z9000이다. 이전 구간은 5000행에서 끝난다. 원본이 9000행을 넘기 전에 범위를 확장한다.
- Sales로 분류된 네이버SA는 PERF의 NV - SA에 연결한다. 브랜드검색과 쇼핑검색은 별도로 집계한다.
- 매체 성과의 주차는 월요일부터 일요일까지이며 월별은 달력 월 기준이다. 선택한 기간 안의 데이터만 합산한다.

## GA 리포트

GA4 탐색의 CRM은 대시보드의 PERF에 해당한다. 조회 기간에 세션 수동 캠페인 이름에 BY가 포함된 사용자 중 PERF, MKT를 각각 방문한 사용자와 두 그룹의 교집합을 구한다. 조건은 서로 다른 세션에서 충족할 수 있다. 각 그룹은 해당 사용자의 조회 기간 전체 세션을 집계한다.

User-ID를 우선 적용하며 같은 세션의 첫 로그인 이전 이벤트는 첫 로그인 ID에 연결한다. 그 외 ID가 없는 이벤트는 기기 ID를 사용한다. BigQuery 집계는 GA4 탐색 수치와 차이가 날 수 있다.

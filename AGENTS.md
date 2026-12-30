# Marketing Dashboard - Codex Rules

## 목적
이 저장소는 마케팅 담당자가 광고 성과를 확인하고 분석하는 내부 대시보드다.

## 기본 원칙
- 기존 기능을 임의로 삭제하지 않는다.
- 사용자가 요청하지 않은 대규모 리팩터링은 하지 않는다.
- API Key, 비밀번호, 토큰을 코드에 직접 저장하지 않는다.
- UI 변경 후 빌드 오류가 없는지 확인한다.
- 데이터 계산식을 변경할 때는 기존 지표 정의를 먼저 확인한다.
- main 또는 develop 브랜치에 직접 push하지 않는다.

## Git 작업 규칙
- 실제 서비스: main
- 공용 테스트: develop
- 개별 작업: work/<작업자>/<작업명>

## 지표 기본 정의
- CTR = 클릭 / 노출 * 100
- CPC = 광고비 / 클릭
- CVR = 전환 / 클릭 * 100
- CPA = 광고비 / 전환
- ROAS = 전환매출 / 광고비 * 100
- 통합 ROAS는 매체별 ROAS 평균이 아니라 SUM(매출) / SUM(광고비) * 100으로 계산한다.

## 블랙야크 BigQuery 데이터 조회

### 가장 먼저 확인할 사항
- 블랙야크 데이터 조회 요청은 브라우저의 Google Cloud 콘솔 로그인이나 별도 BigQuery 플러그인부터 찾지 않는다.
- Marketing Dev Launcher가 관리하는 서비스 계정 JSON을 사용해 BigQuery REST API에 직접 POST 요청한다.
- 인증 파일의 기본 경로는 `C:\Users\USER\MarketingDev\secrets\sa-blackyak-61217_bigquery_key.json`이다.
- 인증 구현의 기준 코드는 `C:\Users\USER\MarketingDev\repo\server.js`의 `getGoogleAccessToken` 및 BigQuery 조회 부분이다.
- JSON의 private key, access token, client email 등 인증 정보는 터미널 출력, 답변, 로그, 커밋에 노출하지 않는다.

### BigQuery 연결 정보
- GCP 프로젝트: `planar-method-169102`
- 데이터셋: `61217_blackyak`
- 기본 광고 매체 뷰: `planar-method-169102.61217_blackyak.blackyak_media_data_view`
- BigQuery 리전: `asia-northeast3`
- OAuth scope: `https://www.googleapis.com/auth/bigquery.readonly`
- OAuth 토큰 URL: `https://oauth2.googleapis.com/token`
- 쿼리 POST URL: `https://bigquery.googleapis.com/bigquery/v2/projects/planar-method-169102/queries`
- 요청 본문은 `useLegacySql: false`, `location: "asia-northeast3"`를 사용한다.

### 인증 및 요청 순서
1. 서비스 계정 JSON을 읽는다. 파일 내용 자체는 출력하지 않는다.
2. 서비스 계정의 `client_email`과 `private_key`로 RS256 JWT assertion을 만든다.
3. OAuth 토큰 URL에 JWT bearer grant를 POST하여 access token을 받는다.
4. access token을 `Authorization: Bearer ...` 헤더에 넣어 BigQuery queries URL로 SQL을 POST한다.
5. `response.ok`, `errors`, `jobComplete`를 확인한 뒤 결과를 집계한다.
6. 작업용 스크립트를 만들었다면 저장소에 남기지 말고 제거하며, 완료 전 `git status --short`로 확인한다.

### 날짜와 비용 집계 규칙
- 사용자가 `어제`라고 하면 현재 대화의 한국시간(`Asia/Seoul`) 기준 날짜를 명시적으로 계산하여 SQL의 `DATE 'YYYY-MM-DD'`로 고정한다.
- 광고비는 기본적으로 `SUM(cost)`로 계산한다.
- 매체명은 추측하지 말고 먼저 해당 날짜의 `media`, `campaign_type`별 집계를 조회하여 실제 저장값을 확인한다.
- 네이버 SA의 실제 `media` 값은 `네이버 SA`다. 전체 비용은 파워링크와 브랜드검색 등 모든 `campaign_type`을 포함해 합산한다.
- 네이버 GFA는 별도 매체이므로 네이버 SA 집계에 포함하지 않는다.

대표 SQL:

```sql
SELECT
  CAST(datestamp AS STRING) AS date,
  media,
  SUM(cost) AS total_cost
FROM `planar-method-169102.61217_blackyak.blackyak_media_data_view`
WHERE datestamp = DATE '2026-08-24' -- 요청 날짜로 변경
  AND media = '네이버 SA'
GROUP BY datestamp, media;
```

세부 유형까지 검증할 때:

```sql
SELECT
  campaign_type,
  COUNT(*) AS row_count,
  SUM(cost) AS total_cost
FROM `planar-method-169102.61217_blackyak.blackyak_media_data_view`
WHERE datestamp = DATE '2026-08-24' -- 요청 날짜로 변경
  AND media = '네이버 SA'
GROUP BY campaign_type
ORDER BY total_cost DESC;
```

### 접근 오류 처리
- 샌드박스에서 인증 JSON 읽기 또는 외부 POST가 `EPERM`, DNS, 네트워크 오류로 막히면 같은 읽기 전용 요청을 권한 승인과 함께 다시 실행한다.
- 권한 요청에는 서비스 계정 JSON을 읽어 BigQuery에 읽기 전용 요청을 보낸다는 점을 명확히 적는다.
- 인증 파일이 실제로 없을 때만 사용자에게 경로나 설정을 다시 묻는다. 브라우저 로그인을 먼저 요구하지 않는다.
- 조회 결과가 없으면 0원으로 단정하기 전에 날짜, `media` 실제 값, 데이터 적재 완료 여부를 확인한다.

## 작업 완료 전
1. 변경 파일을 확인한다.
2. 가능한 경우 빌드/테스트를 수행한다.
3. 사용자가 이해하기 쉬운 한국어로 변경 내용을 요약한다.


<!-- MARKETING-DEV-DEVELOPMENT-PRODUCTION-BEGIN -->
## 개발 저장소와 실제 운영 환경의 구분
이 프로젝트는 블랙야크 광고 성과 대시보드이며, 개발·공용 테스트·실제 서비스가 서로 다른 환경이다. 새로운 Codex 세션에서도 다음 구조를 반드시 이해하고 작업한다.
| 구분 | 위치 | 역할 |
|---|---|---|
| 개발 원격 저장소 | https://github.com/yangonebin/Marketing-dev | 우리 팀의 코드 작성, 개별 작업 저장, 공용 테스트, 소스 릴리스 확정 |
| 개발 로컬 기준 저장소 | 일반적으로 `%USERPROFILE%\MarketingDev\repo` | Launcher가 관리하는 개발 저장소 |
| 개인 작업 폴더 | 일반적으로 `%USERPROFILE%\MarketingDev\workspaces\<작업폴더>` | 실제 기능 개발 위치. Launcher가 작업별로 지정 |
| 공용 미리보기 | Launcher의 `_shared-develop-preview` 등 | 개발 저장소 develop을 로컬에서 확인하는 용도 |
| 실제 운영 원격 저장소 | https://github.com/emnet-adver/61217_blackyak | 개발팀이 관리하는 운영 배포 코드 |
| 실제 서비스 | 개발팀이 관리하는 Google Cloud Run | 실제 사용자가 접속하는 웹사이트. 운영 저장소 main 반영 후 배포 상태를 별도로 확인 |
- 개발 저장소 main은 승인된 개발 소스의 기준이며, 그 자체가 실제 운영 서버는 아니다.
- localhost 또는 127.0.0.1은 현재 PC의 실행 환경이다. 기본 미리보기 포트는 기존 Launcher 기준 5173이지만 실제 설정을 확인한다. 실제 서비스 주소, 외부 공유 주소, Google Cloud 프로젝트 주소와 혼동하지 않는다.
- GitHub 저장소 URL도 실제 서비스 URL이 아니다. 서비스 도메인, Cloud Run 프로젝트·서비스·리전·트리거는 배포 담당자가 확인한 현재 값을 사용한다. 확인되지 않은 주소나 인프라 정보를 추측하지 않는다.
- Launcher는 로컬 작업과 미리보기를 관리하는 도구이며 Cloud Run에서 대시보드를 실행하는 구성 요소가 아니다. 대시보드 작업과 Launcher 자체 업데이트는 별도 작업으로 다룬다.
## 새 세션에서 가장 먼저 할 일
1. 저장소 루트의 AGENTS.md 및 현재 작업 경로에 적용되는 하위 AGENTS.md를 읽고, 저장소 및 운영 환경 관련 작업이면 docs/DEPLOYMENT.md도 읽는다.
2. 파일을 수정하기 전에 현재 경로·저장소·브랜치·변경 상태를 확인한다.
   ```powershell
   git rev-parse --show-toplevel
   git branch --show-current
   git status --short --branch
   ```
   원격 저장소도 확인하되 URL에 포함된 인증 정보가 출력되지 않도록 한다.
3. Launcher가 지정한 예상 작업 폴더 및 work 브랜치가 실제 결과와 일치하는지 확인한다. 브랜치나 경로가 다르면 수정하지 않고 사용자에게 알린다.
4. 사용자가 지정한 Launcher 작업 폴더에서만 개발한다. 임의의 별도 Codex worktree, 기준 repo, 다른 팀원의 workspace, 공용 테스트 폴더에서 기능 코드를 수정하지 않는다. 이관을 위한 별도 격리 폴더는 승인된 운영 이관 작업에만 사용한다.
5. 이미 수정된 파일은 사용자 또는 다른 작업자의 변경일 수 있다. 내용을 확인하고 보존한다. 임의로 reset, checkout/restore로 덮기, clean, stash, 삭제하지 않는다.
6. 작업 전 현재 이해한 내용을 짧게 보고한다: 작업 폴더, 현재 브랜치, 대상 저장소, 개발/미리보기/운영 중 어느 범위인지. 모르는 항목은 실제 상태를 조회하거나 질문한다.
## Git 작업 흐름과 승인 범위
개발 저장소에서 일반적인 작업 순서는 다음과 같다.
`work/<작업자>/<작업명>` → PR → `develop` → 공용 테스트 및 승인 → PR → `main`
- 개별 작업은 지정된 work 브랜치에서 저장한다. work에서 main으로 바로 병합하지 않는다.
- main 또는 develop에 직접 push하지 않는다. 강제 push, 미러링, 이력 강제 변경, 원격 브랜치 일괄 삭제를 하지 않는다.
- 작업 완료, 로컬 테스트 성공, work 브랜치 push, PR 생성, develop 병합, main 병합, 실제 운영 이관은 서로 다른 단계이다. 사용자가 승인한 범위까지만 진행한다.
- 실험 기능, 디자인 개편, 모바일 전용 개발 등에서 사용자가 develop 병합 보류를 요청한 경우에는 work 브랜치에서 독립 테스트까지만 진행한다. 이후 승인 없이 PR 병합, 실제 운영 저장소 수정, 배포, DNS 변경을 하지 않는다.
- 현재 작업과 관계없는 Launcher 수정, 권한 추가, 배포 설정 수정, 대규모 리팩터링을 함께 진행하지 않는다.
- 공동 편집 잠금이 남아 있는 경우 소유자·작업 브랜치·잠금 ID를 확인한다. 자신의 작업 종료는 자신의 활동/잠금에만 적용하며 다른 작업자의 새 잠금을 삭제하거나 전체 작업 이력을 초기화하지 않는다.
## 모바일 및 별도 서비스 개발
- 모바일 UI 작업 역시 처음에는 현재 지정된 개발 work 브랜치와 localhost에서 진행한다. 운영 서버를 수정하는 작업으로 해석하지 않는다.
- 사용자가 기존 기능 유지 및 PC 화면 보존을 요청하면, 기존 PC 화면·URL·데이터·지표 계산·API·인증·편집 기능을 보존한다. 모바일 화면에 필요한 메뉴, 카드 배열, 표, 필터 등 표현 및 사용성만 분리 개선한다.
- 로컬에서 모바일 화면을 확인하는 방식(예: /mobile 경로, 모바일 전용 로컬 진입점)은 현 코드와 사용자 요청을 확인해 정한다. 예시 경로를 이미 구현된 기능으로 간주하지 않는다.
- 향후 `m.<실제서비스도메인>`을 원하는 경우에도 개발 PC의 localhost에 단순히 m.을 붙이는 작업이 아니다. 같은 Cloud Run 서비스의 호스트별 분기/경로 구성인지 별도 모바일 서비스인지, 도메인 보유 여부, DNS·HTTPS·라우팅·인증·쿠키·API 구성을 개발팀과 확인한 후 결정한다.
- 기존 PC 도메인 및 서비스에는 승인 없이 자동 리다이렉트, DNS 변경, 새 Cloud Run 서비스나 외부 접근 허용을 적용하지 않는다.
- 실제 서비스 주소를 아직 모르더라도 로컬 UI 구현과 기능 비교는 진행할 수 있다. 실제 배포 설계에 주소가 필요한 시점에 확인한다.
- 독립 브랜치로 개발하는 모바일 화면의 변경 사항을 장기간 유지할 경우, 최신 PC 기능을 어떻게 반영할지 및 공통 로직을 어떻게 유지할지 별도로 검토한다. PC 화면과 기능의 무단 분기를 만들지 않는다.
## 패키지·실행 버전·권한·운영 호환성
- 새 외부 패키지가 실행 시 필요하면 dependencies 및 package-lock.json에 반영한다. node_modules가 있다는 이유만으로 의존성이 정상 설치되었다고 가정하지 않는다.
- 기존 개발 PC와 실제 운영 Node.js 버전이 다를 수 있다. 이전 이관 시 개발 PC는 Node.js 24, 운영 Dockerfile은 Node.js 20을 사용했다. 현재 운영 버전은 이관 전에 실제 Dockerfile로 다시 확인한다.
- 운영 버전에서 지원하지 않는 최신 API를 도입하지 않는다. 과거 Map.groupBy() 때문에 Node.js 20 테스트가 실패한 사례가 있으므로, 운영 버전에서 실제 테스트한다.
- 변경된 환경변수 **이름**, Google API 호출 및 OAuth scope, 신규 읽기/쓰기, 클라우드 영속 저장 방식, 외부 네트워크 호출을 사전에 확인한다. 새 쓰기 기능이 있다면 실제 운영 서비스 계정의 대상 리소스 권한 및 인증 방식이 맞는지 배포 전에 확인한다.
- 개발용 서비스 계정 JSON, API Key, OAuth 토큰, 비밀번호는 Git, 로그, 답변, 문서에 넣지 않는다. 기존 AGENTS.md의 BigQuery 인증·보안·집계 규칙을 준수한다.
- 운영 계정 권한, Cloud Run 서비스 계정, 환경변수, 스프레드시트 공유 설정, 인프라를 임의로 변경하지 않는다.
## 실제 운영 저장소로의 이관
사용자가 이관을 명시적으로 요청했고 개발 main이 검증된 상태일 때만 진행한다. 자세한 체크리스트와 절차는 docs/DEPLOYMENT.md를 따른다.
- 운영 저장소는 별도 저장소이며 사용하는 GitHub 로그인 계정/권한이 다를 수 있다. 인증을 확인하되 기존 로그인이나 전역 Git 설정을 임의로 변경하지 않는다.
- 최신 개발 main, 운영 main·develop, 직전 성공 이관의 개발 원본 SHA를 확인한다. 이전 운영 전용 변경을 보존하고 새 개발 변경분만 별도 이관 폴더/운영 work 브랜치에 반영한다.
- 운영 `Dockerfile`, `auth.js`와 추가 운영 전용 설정은 보호한다. 개발에서 보호 파일이 변경되거나 별도 운영 변경이 발견되면 중단하여 검토한다.
- 소재 이미지, 매핑 데이터, 필요한 추적 산출물 등을 파일 유형만을 이유로 제외하지 않는다. 바이너리 포함 변경과 삭제 여부를 전체 검증한다.
- Push/PR 전에 신규 의존성·Node 호환성·권한·환경변수·배포 차이를 먼저 설명하고 필요한 확인을 마친다. 준비 단계에서 예기치 않은 차이가 있으면 중단한다.
- 운영 work → PR → 운영 develop → 검증 및 승인 → PR → 운영 main → Cloud Run 배포 확인 순서로 진행한다. develop 병합이 실제 배포를 유발하는지 여부도 현재 트리거를 확인한다.
- main/develop 직접 push, 운영 코드 전체 강제 덮어쓰기, 강제 이력 변경은 금지한다.
- GitHub main 병합 성공은 배포 완료와 같지 않다. 배포 리비전과 실제 서비스 동작을 확인한 이후에만 운영 반영 완료라고 보고한다.
## 작업 완료 보고
현재 작업을 마칠 때 다음 항목을 확인하고 한국어로 간결하게 요약한다.
- 변경 파일과 변경 기능, 기존 기능 보존 여부
- 빌드/테스트/실제 미리보기 결과, 아직 확인하지 못한 사항
- 현재 브랜치·커밋·PR·병합·배포 상태를 구분
- 신규 패키지/환경변수/권한 및 실제 운영 호환성 관련 위험과 후속 조치
- 사용자 승인 없이 수행하지 않은 단계와 다음에 이어서 진행할 방법
영구 규칙은 AGENTS.md에, 상세 배포 절차는 docs/DEPLOYMENT.md에 둔다. 특정 작업의 임시 상태는 작업 브랜치의 별도 인수인계 메모로 관리하고, 날짜나 이전 SHA를 최신 값으로 단정하지 않는다.
<!-- MARKETING-DEV-DEVELOPMENT-PRODUCTION-END -->

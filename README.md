# Marketing Dashboard

## 로그인 및 데이터 인증 설정

고정 내부 계정으로 로그인하면 기존 대시보드를 이용할 수 있습니다. 로그인은 8시간 유지되며 서버 재시작 시 해제됩니다. 비밀번호는 서버에서 해시로 검증하며 계정 DB는 사용하지 않습니다.

초기 계정은 `emnet`, `blackyak` 두 개입니다. 초기 비밀번호는 별도로 전달된 값을 사용합니다. **내 계정**에서 현재 비밀번호를 확인한 후 본인의 아이디 또는 비밀번호를 변경할 수 있습니다. 변경하면 해당 계정의 모든 로그인이 해제됩니다. 변경 내역은 Git에서 제외되는 `.dashboard-data/accounts.json`에 해시로 저장됩니다. 서버 이관 시 이 파일도 안전하게 이전해야 변경한 계정 정보가 유지됩니다. 이전하지 않으면 초기 계정으로 시작합니다.

Google 데이터는 서버가 서비스 계정으로 조회합니다. 로컬 Launcher에서는 `GOOGLE_APPLICATION_CREDENTIALS`에 서버의 JSON 파일 경로를 지정합니다. 기존에 등록된 `.dashboard-data/google-credentials.json`은 이전 설치를 위해 보조 경로로 읽지만, 브라우저에서 새 인증 파일을 업로드할 수는 없습니다. 인증 파일과 토큰은 브라우저로 반환되지 않습니다.

Cloud Run에서는 런타임 서비스 계정에 Sheets 읽기 및 BigQuery 조회 권한을 부여하고, 대상 비공개 시트를 해당 서비스 계정과 공유하세요. 이때 JSON 키 파일 없이 메타데이터 서버의 토큰을 사용합니다. `.dashboard-data/accounts.json`의 계정 변경을 유지하려면 지속 저장소가 필요합니다. HTTPS 운영 서버에서는 `DASHBOARD_SECURE_COOKIE=true`를 설정하세요.

Marketing Dev Launcher로 관리하는 마케팅 자동화 대시보드 프로젝트입니다.

- production: main
- shared test: develop
- feature work: work/<person>/<task>

## 실행 방법

작업폴더에서 의존성을 설치한 뒤 테스트용 대시보드를 실행합니다.

```powershell
npm ci
npm run dev
```

기본 미리보기 주소는 `http://localhost:5173`입니다.

소재별 리포트는 게재보고가 연결된 캠페인에서 통합용 raw 시트의 메타 및 유튜브 영상 성과를 보여줍니다. 저장소의 `data/campaign-creative-preview/`에 썸네일 이미지와 광고명 매핑(`manifest.json`)이 포함되어 있어 다른 컴퓨터에서도 별도 복사 없이 표시됩니다. `.dashboard-data/campaign-creative-preview/manifest.json`이 있는 환경은 해당 폴더의 로컬 이미지와 매핑을 우선 사용합니다.

같은 폴더의 `provenance.json`에서 매칭 근거가 기록된 소재의 게재보고 슬라이드 번호와 광고명 표기를 확인할 수 있습니다.

01·02·04·05는 [대시보드 통합용 raw](https://docs.google.com/spreadsheets/d/1AJpOzH3wc3NNxpgaJXPE5F7bshoqLM8L5B9bbadDHK4/edit)의 `_BY`와 `_BK` 매체 탭에서 성과를 읽습니다. `MIX_BY`와 `MIX_BK`는 성과 집계에서 제외합니다. 광고비는 `소진금액(수수료포함)`, GA 성과는 `세션`, `전환`, `매출액` 열을 사용합니다. 04·05의 캠페인 분류와 목표는 같은 파일의 `미디어믹스`와 `UTM 누적(26FW~)`을 참조합니다. 04에서 원본 시트에 없는 사용자·세션 시간·이벤트 지표는 `–`로 표시합니다. 서버 서비스 계정에 통합 시트의 뷰어 권한이 필요하며 조회 결과는 5분간 캐시합니다.

Marketing Dev Launcher처럼 실행 시 `-p` 또는 `--port`로 미리보기 포트를 전달하는 경우에도 해당 포트를 사용합니다.

### 블랙야크 봇 지표 조회

“어제 전체 매체 광고비”는 합계를, “어제 매체별 광고비, 클릭, 구매, 매출, ROAS”는 합계와 매체별 표를 표시합니다. 매체 목록은 대시보드 통합용 raw 구글 시트의 유효한 매체 탭에서 읽으므로 새 탭도 캐시가 갱신되면 조회할 수 있습니다. 날짜는 한국시간 기준이며 광고비는 수수료 포함 소진금액, 클릭은 링크 클릭, 구매와 매출은 매체 구매전환과 구매전환매출액을 사용합니다. GA 구매나 GA 매출을 지정하면 GA 전환과 매출액 열을 사용합니다. ROAS는 해당 매출 합계 ÷ 광고비 합계 × 100입니다. 단일 기간 조회와 기존 두 기간 캠페인 비교 모두 대시보드와 같은 시트 캐시를 재사용합니다.

기본 질문은 서버에서 해석하므로 OpenAI API 호출이 발생하지 않습니다. Sheets API 읽기 자체에는 추가 요금이 없으며 사용량 한도가 적용됩니다. 다른 표현을 GPT로 해석하려면 Launcher가 실행하는 서버 환경에 `OPENAI_API_KEY`를 설정하고 미리보기를 재시작합니다. 기본 모델은 `gpt-6-luna`이며 Responses API의 구조화 출력을 지원하는 모델로 바꾸려면 `OPENAI_REPORT_MODEL`을 설정합니다. GPT는 질문과 허용된 매체 목록으로 조회 조건만 해석하고, 실적 데이터 조회와 집계는 서버에서 처리합니다. Responses API 사용량은 ChatGPT 구독과 별도로 과금됩니다. [Google Sheets API 사용량 한도](https://developers.google.com/workspace/sheets/api/limits) · [OpenAI API 요금 안내](https://developers.openai.com/api/docs/pricing)

지표 계산 테스트는 아래 명령으로 실행합니다.

```powershell
npm test
```

이 프로젝트는 별도 번들링이 필요 없는 정적 대시보드입니다. 배포 전 빌드 검증은 아래 명령으로 실행하며 지표 테스트도 함께 확인합니다.

```powershell
npm run build
```

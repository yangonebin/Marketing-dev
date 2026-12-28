# 공용 미리보기 설치 및 배포

Launcher v1.0.0의 Start-MarketingDev.cmd와 같은 폴더에 MarketingDevLauncher.ps1이 있다. 공용 테스트에서 develop 동기화 후 실행하는 기본 명령은 `npm run dev`다. 구버전은 node_modules가 없을 때 npm install을 실행하고 폴더가 있으면 검사를 생략한다.

## Launcher 관리자가 배포할 때

1. Launcher를 종료하고 v1.0.0 배포 소스 사본을 준비한다. 설정이나 사용자 파일을 배포본에 포함하지 않는다.
2. PowerShell에서 사본 폴더로 이동하고 아래 명령의 패치 경로를 실제 경로로 바꾼다. 첫 명령이 실패하면 적용하지 않고 버전 차이를 먼저 확인한다.

```powershell
git apply --check --ignore-space-change C:\path\to\launcher-v1.0.0.patch
git apply --ignore-space-change C:\path\to\launcher-v1.0.0.patch
```

3. 변경된 MarketingDevLauncher.ps1을 팀 배포본에 반영한다. 각 PC는 Launcher 종료 후 해당 파일만 업데이트하고 config.json과 인증 설정을 유지한다.
4. develop 병합 후 기존 미리보기를 종료하고 공용 테스트를 다시 실행한다. 새 버전 커밋과 로그인, 소재 이미지, GA 필터, 이미지 포함 엑셀을 확인한다. 설치 실패 시 npm 오류를 해결한 뒤 다시 실행한다.

패치된 Launcher는 해당 작업폴더에서 `npm run preview:prepare`를 먼저 실행한다. 대시보드의 predev도 같은 검사를 실행하므로 구버전 Launcher의 기본 명령에서도 누락을 복구한다. 최초 준비, 두 패키지 파일 중 하나의 변경, 설치 버전 불일치, fflate 압축 검사 실패 시 npm ci로 재설치한다. npm ci는 해당 폴더의 기존 node_modules를 교체한다. 정상 검증 후에만 node_modules에 확인값을 기록한다.

## 운영 이관 전 확인

운영 Dockerfile에서 package.json과 package-lock.json을 복사한 뒤 npm ci --omit=dev로 설치할 수 있어야 한다. 최종 이미지에 설치된 node_modules와 preview-deck.js, report-export.js, ga-campaign.js, data/campaign-creative-preview를 포함하고 로컬 node_modules가 덮어쓰지 않는지 확인한다. 운영 실행 명령은 node server.js로 검증했다. 이 명령은 설치 작업을 하지 않는다. 실제 Docker 빌드와 PORT 환경변수에 따른 기동, 인증 후 브라우저용 fflate 파일 제공 여부를 확인한 뒤 이관한다.

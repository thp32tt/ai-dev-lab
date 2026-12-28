# PC-OFF 설치 및 운영 안내

**직원 PC를 끄는 제품이 아니라, 끌 때가 됐다고 알려주는 제품입니다.** 직원이 연장을 신청하면 관리자가 중앙에서 승인하거나 반려합니다. 승인된 시간에 맞춰 다시 안내할 뿐입니다. 시스템 종료, 로그오프, 화면 잠금 명령은 서버에서 내려보내지 않습니다. 실제 종료는 직원이 문서를 저장하고 Windows **시작 → 전원 → 시스템 종료**에서 직접 합니다.

**준비 순서:** ① 중앙 서버 한 대 설치 → ② 관리자·직원 PC 등록 → ③ 직원에게 서버 주소와 해당 PC 토큰만 전달 → ④ 직원이 PCOff.exe 실행. 실제 운영은 사내 HTTPS 주소를 쓰세요. 서버와 직원이 같은 PC인 단독 시연만 HTTP 루프백을 허용합니다.

## 1. Windows 한 대에서 먼저 시연하기

1. ZIP 전체를 개인 쓰기가 가능한 고정 폴더(예: 사용자 문서 아래 PCOff)에 **압축 해제**합니다. ZIP 안에서 곧바로 실행하면 안 됩니다.
2. Windows 10/11 x64, **64비트 Python 3.12**와 py 런처가 필요합니다(중앙 서버용). 직원 클라이언트에는 Python이 필요 없습니다. PowerShell에서 압축을 푼 최상위 폴더를 엽니다. 이후 명령은 프롬프트 없이 복사할 수 있습니다.
3. 다음은 실습용 *새 DB*를 만들고 계정을 등록합니다. 같은 DB에 같은 계정을 반복 등록하지 마세요. 예시 직원/부서/PC 이름은 실제 등록 시 바꿉니다. 관리 비밀번호는 프롬프트에만 입력합니다.

```powershell
py -3.12 -c "import struct; assert struct.calcsize('P') == 8, '64-bit Python required'"
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --no-index --find-links=.\packaging\wheels --require-hashes -r .\packaging\requirements.lock
.\.venv\Scripts\python.exe -m pip check
$DataDir = Join-Path $env:LOCALAPPDATA 'PCOffServerDemo'
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$env:PCOFF_DB = Join-Path $DataDir 'pcoff.sqlite3'
$env:PCOFF_LOCAL_HTTP = '1'
.\.venv\Scripts\python.exe .\server\manage.py add-user admin --role admin
.\.venv\Scripts\python.exe .\server\manage.py add-user teamlead --role manager --department PILOT
.\.venv\Scripts\python.exe .\server\manage.py add-device EMP001 --name "테스트 직원" --department PILOT --device PC-01
```

4. 마지막 출력의 **토큰은 해당 직원 PC에만** 전달합니다. 장치 ID는 회수 시 필요하니 관리자 측에 기록하세요. 스크린샷·채팅방·문서에 토큰을 남기지 마세요. 이어서 **같은 PowerShell 창**에서 서버를 시작합니다. 이 창에서 Ctrl+C를 누르면 서버만 종료됩니다.

```powershell
Push-Location .\server
..\.venv\Scripts\waitress-serve.exe --listen=127.0.0.1:17820 --threads=4 --max-request-body-size=65536 --call pcoff_api:create_app
Pop-Location
```

5. 웹 브라우저에서 `http://127.0.0.1:17820/` 접속 후 관리자 로그인. **같은 PC**에서 `client\bin\PCOff.exe`를 열고 서버 주소 `http://127.0.0.1:17820`와 토큰 입력 → 연결. 이 주소는 다른 직원의 PC에서 중앙 서버를 가리키지 않습니다.
6. 근무일·신청 가능한 시각에 직원 앱에서 **30분과 사유 입력 → 연장 신청**. 관리자 화면에 들어온 신청을 승인하고, 직원 화면의 상태와 승인 종료 시각이 바뀌는지 확인합니다. 반려·만료는 허용 시간을 늘리지 않습니다. 근무일이 아니거나 당일 최대 연장 한도를 넘겨 늦게 신청하면 정상적으로 거절됩니다. 데이터를 되돌리거나 실제 업무 PC의 시계를 바꾸지 말고 전용 테스트 DB에서 정책을 조정하세요.

**재실행할 때:** 3번 명령의 설치/계정 생성은 반복하지 않습니다. 다음 블록을 ZIP 최상위에서 새 PowerShell에 입력하세요. OS 자동 시작 또는 서비스 등록은 하지 않습니다.

```powershell
$env:PCOFF_DB = Join-Path $env:LOCALAPPDATA 'PCOffServerDemo\pcoff.sqlite3'
$env:PCOFF_LOCAL_HTTP = '1'
Push-Location .\server
..\.venv\Scripts\waitress-serve.exe --listen=127.0.0.1:17820 --threads=4 --max-request-body-size=65536 --call pcoff_api:create_app
Pop-Location
```

## 2. N100 등 Linux x64 서버에 Docker로 설치

관리자 확인 후 빈 전용 배포 디렉터리에서 진행합니다. 기존 N100 서비스·볼륨·포트는 자동 변경하지 않습니다. Docker Engine, Compose v2, 최신 BuildKit, x86_64가 필요합니다. Python 의존성은 ZIP에 포함되며 최초 Docker 기본 이미지(`python:3.12-slim-bookworm`)는 인터넷 또는 사내 레지스트리/반입 이미지가 필요합니다. 운영 시 사내 검증한 이미지 다이제스트로 고정하세요. 아래는 최상위 폴더에서 실행합니다.

```bash
docker compose -f packaging/docker/compose.yaml config
docker compose -f packaging/docker/compose.yaml build
docker compose -f packaging/docker/compose.yaml up -d
docker compose -f packaging/docker/compose.yaml ps
curl -fsS http://127.0.0.1:17820/healthz
docker compose -f packaging/docker/compose.yaml exec server python manage.py add-user admin --role admin
docker compose -f packaging/docker/compose.yaml exec server python manage.py add-user teamlead --role manager --department PILOT
docker compose -f packaging/docker/compose.yaml exec server python manage.py add-device EMP001 --name "테스트 직원" --department PILOT --device PC-01
```

- **다른 PC가 접속하려면** 사내 DNS와 기존 HTTPS 리버스 프록시를 설정합니다. TLS 인증서는 사내 Windows가 신뢰하는 CA로 발급하고 SAN에 실제 내부 DNS 이름을 넣으세요. Caddy 예시는 `packaging/docker/Caddyfile.example`입니다. 사내 호스트명·인증서/키 경로를 바꾼 후 기존 프록시 운영자가 검토하여 적용하세요. 같은 서버의 프록시는 `127.0.0.1:17820`으로 전달합니다. 다른 컨테이너의 127.0.0.1은 그 컨테이너 자신이므로 그대로 쓰지 마세요. 공개 터널이나 인터넷 포트포워딩을 만들지 마세요.
- Compose는 호스트의 **127.0.0.1**에만 포트를 엽니다. HTTP 원본 포트를 LAN으로 개방하거나 `PCOFF_LOCAL_HTTP=1`을 실서버에 켜지 마세요. Docker 볼륨은 사용자 UID 10001의 전용 SQLite 디렉터리입니다. SQLite WAL 파일도 이 로컬 디스크에서 관리합니다. NAS·SMB에 DB를 열어놓거나 여러 서버가 같은 DB를 공유하지 마세요.
- 관리자 브라우저와 직원 프로그램에 **같은 사내 HTTPS 주소**를 사용합니다. 클라이언트 인증서 오류는 인증서 체인, DNS 이름과 PC 시간부터 확인합니다. 인증서 검사를 끄지 마세요.
- 운영 로그는 헤더·요청 본문·인증정보를 남기지 않도록 관리하세요. 로그·DB·백업에는 접근 제한과 보관/파기 기준을 별도로 적용합니다. 알림 표시나 닫기 기록은 실제 퇴근 시간 또는 실제 전원 종료 증명이 아닙니다.
- 중지: `docker compose -f packaging/docker/compose.yaml stop`. 재실행: `docker compose -f packaging/docker/compose.yaml up -d`. **볼륨까지 삭제하는 down -v는 사용하지 않습니다.** 단일 서버 시범 운영 구성이며 고가용성/자동 장애 전환과 SSO는 포함하지 않습니다.

### Windows를 중앙 서버로 쓸 경우

Windows 실습과 같은 venv 방식으로 설치하되 **운영 계정·ACL로 보호된 별도 영구 DB**를 `PCOFF_DB`에 지정하고 `PCOFF_LOCAL_HTTP`는 해제합니다. 아래는 관리자 또는 전용 운영 계정이 ZIP 최상위에서 실행하는 예입니다. 데이터 디렉터리는 미리 제한된 ACL로 준비하세요. 사내 HTTPS 프록시 설정은 위와 같습니다. 서버 계정만 DB 폴더에 쓰도록 하고 여러 사람이 같은 계정으로 실행하지 마세요.

```powershell
Remove-Item Env:PCOFF_LOCAL_HTTP -ErrorAction SilentlyContinue
$env:PCOFF_DB = Join-Path $env:ProgramData 'PCOffServer\pcoff.sqlite3'
if (-not (Test-Path -LiteralPath (Split-Path -Parent $env:PCOFF_DB) -PathType Container)) { throw 'Create and secure the server data folder first.' }
.\.venv\Scripts\python.exe .\server\manage.py add-user admin --role admin
Push-Location .\server
..\.venv\Scripts\waitress-serve.exe --listen=127.0.0.1:17820 --threads=4 --max-request-body-size=65536 --call pcoff_api:create_app
Pop-Location
```

이 명령은 서버만 포그라운드로 실행합니다. 운영 서비스로 등록하려면 서버 운영자의 기존 승인된 서비스 관리자에 같은 명령·작업 폴더·DB 환경변수를 등록하고, 재부팅 후 복구를 점검하세요. 직원 PC에는 서비스를 설치하지 않습니다.

## 3. 직원 PC 설치·업데이트·제거

- 관리자 권한이나 별도 런타임 없이 `client\bin\PCOff.exe`를 실행합니다. 회사에서 배포한 해시를 우선 확인하세요. 파일이 서명되지 않았다면 보안 정책을 우회하지 말고 보안팀의 검토/서명 후 배포하세요. 직원에게는 EXE와 안내만 전달하고 서버 DB·등록 명단·백업 등은 전달하지 않습니다.
- 서버 주소와 개인 장치 토큰을 저장합니다. 토큰은 Windows 사용자 계정에 묶어 DPAPI로 보관합니다. 다른 PC/계정으로 설정 폴더를 복사하지 마세요. **최소화는 알림 유지, 앱 종료는 알림 중단**입니다. 절전·전원 종료 상태에서는 알림을 띄울 수 없습니다.
- **로그인 시 자동 실행은 선택 사항**입니다. 기본 설치는 아무것도 등록하지 않습니다. 직원이 원하면 `Win+R → shell:startup` 폴더에 해당 EXE의 바로가기를 직접 넣고, 필요 없을 때 바로가기만 지워도 됩니다. 또는 전체 ZIP 구조를 유지한 경우 배포 폴더에서 아래 스크립트로 현재 Windows 사용자에게만 등록할 수 있습니다. 조직의 스크립트 정책이 차단하면 정책을 낮추지 마세요.

```powershell
.\packaging\windows\StartupShortcut.ps1 -Action Install
.\packaging\windows\StartupShortcut.ps1 -Action Status
```

- 업데이트 때는 앱을 종료하고 같은 경로에 검증된 새 EXE를 복사합니다. 서버는 먼저 백업하고, 기존 DB 호환 여부를 별도 복구 복사본에서 확인합니다.
- 제거: 앱 종료 → 등록한 바로가기 제거 → 실행 파일 삭제. 아래는 이 스크립트가 등록한 바로가기만 지우며 직원 기록·설정은 건드리지 않습니다. 전체 제거 시 해당 직원의 `%LOCALAPPDATA%\PCOffNotifier`를 확인하고 관리자가 서버에서 해당 장치 토큰을 폐기하세요.

```powershell
.\packaging\windows\StartupShortcut.ps1 -Action Remove
```

폐기(관리 서버에서, 등록 때 기록한 장치 ID를 프롬프트에 입력):

```bash
read -r -p '장치 ID: ' DEVICE_ID
docker compose -f packaging/docker/compose.yaml exec server python manage.py revoke-device "$DEVICE_ID"
```

## 4. 백업과 복구

가동 중인 SQLite DB 파일 하나만 파일 복사하면 `-wal`의 최신 승인 내역을 빠뜨릴 수 있습니다. 동봉한 `ops/db_snapshot.py`는 SQLite 온라인 백업으로 스냅샷을 만든 뒤 `integrity_check`를 실시합니다. 기존 파일/동반 파일은 덮어쓰지 않습니다. **이 백업은 암호화 파일이 아닙니다.** 사내 암호화 저장소와 접근 제한 폴더에 보관하고 운영 볼륨 밖에 사본을 둡니다.

Docker 서버에서 백업(기본 DB를 쓰는 예):

```bash
umask 077
mkdir -p ./private-backups
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="backup-$STAMP.sqlite3"
docker compose -f packaging/docker/compose.yaml exec -T server python ops/db_snapshot.py backup /data/pcoff.sqlite3 "/data/$BACKUP" &&
docker compose -f packaging/docker/compose.yaml cp "server:/data/$BACKUP" "./private-backups/$BACKUP" &&
python3 packaging/ops/db_snapshot.py verify "./private-backups/$BACKUP"
```

복구 연습: 운영 DB를 덮지 않고 **새 파일**로 만듭니다. 아래 예는 앞 단계에서 만든 `BACKUP` 사본이 여전히 볼륨에 있을 때입니다. 실제 볼륨 유실 시 서비스 재개 전에 별도 복구 볼륨을 만들고 보호된 사본을 UID 10001이 읽을 수 있게 반입한 후 진행하세요.

```bash
RESTORED="restored-$(date +%Y%m%d-%H%M%S).sqlite3"
docker compose -f packaging/docker/compose.yaml stop server
docker compose -f packaging/docker/compose.yaml run --rm --no-deps server python ops/db_snapshot.py restore-new "/data/$BACKUP" "/data/$RESTORED"
```

계정·승인 이력이 맞는지 확인한 다음에만 새 DB 이름을 Compose 환경의 `PCOFF_DB_FILENAME`에 영구 지정하고 서비스를 올리세요(기본값은 `pcoff.sqlite3`). 임시 셸 환경만 바꾸면 다음 재생성 때 예전 DB로 돌아갑니다. 스냅샷 이후의 승인·토큰 폐기 내역은 복구되지 않으므로 재조정하고, 철회됐던 토큰은 재폐기하세요.

Windows 실습 DB 백업(동일 사용자, ZIP 최상위):

```powershell
$SourceDb = Join-Path $env:LOCALAPPDATA 'PCOffServerDemo\pcoff.sqlite3'
$CopyDb = Join-Path (Split-Path $SourceDb) ("backup-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + ".sqlite3")
.\.venv\Scripts\python.exe .\packaging\ops\db_snapshot.py backup $SourceDb $CopyDb
.\.venv\Scripts\python.exe .\packaging\ops\db_snapshot.py verify $CopyDb
```

## 5. 파일과 검증 범위

- `requirements.lock` / `wheels/`: Linux glibc x86_64와 Windows x64의 **CPython 3.12**용. Flask/Waitress와 의존성 wheel은 원본 그대로이며 각 wheel의 `.dist-info`에 라이선스가 들어 있습니다. 다른 OS·아키텍처·Python 버전으로 바꾸면 별도 빌드와 검증이 필요합니다.
- `docker/`: 서버 Dockerfile, Compose 및 선택적 HTTPS 프록시 예시. 비밀번호·장치 토큰·TLS 개인 키는 배포본에 없습니다.
- `windows/StartupShortcut.ps1`: 선택적 현재 사용자 자동 실행 등록/상태 확인/제거. 서비스·예약 작업·레지스트리를 등록하지 않습니다.
- `tests/`: 실제 직원 PC나 운영 서버를 건드리지 않는 패키징 테스트. 최상위에서 `python -m unittest discover -s packaging/tests -v`로 실행합니다.
- Windows 실기기 알림, 인증서 신뢰 경로, 절전 복귀, 관리 승인 시각 갱신, 재로그인, 복구 훈련은 **전용 테스트 PC 한 대**에서 운영 전 확인하세요. 코드 검증과 실제 사내 환경 인수시험은 구분해야 합니다.

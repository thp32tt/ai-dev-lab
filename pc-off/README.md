# GitHub 소스 전용 저장소

이 폴더는 PC-OFF v1.0 시범 운영판의 소스·검증 코드·문서입니다. EXE, 오프라인 wheel, 실제 DB, 인증정보 및 캡처 이미지는 Git에 포함하지 않습니다. 원본 배포 ZIP 기준 SHA-256: `7c82edc84129d7505bee9627fa992f43949500341a7141ff8905b37fc7a344c3`.

## 소스에서 시작

Python 3.12 x64 환경에서 온라인 의존성을 검증 설치하려면:

```bash
python -m venv .venv
# Linux: source .venv/bin/activate
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
python -m pip install --require-hashes -r packaging/requirements.lock
python -m unittest discover -s server -v
python qa/acceptance.py
```

Windows EXE는 [client/README.md](client/README.md)의 Go 빌드 명령으로 생성합니다. 오프라인/도커 배포에는 원래 배포 ZIP의 `packaging/wheels/`에 있는 해시 검증 wheel 10개가 필요합니다. `packaging/SHA256SUMS` 및 `requirements.lock`은 해당 배포 ZIP의 검증 기준이며, wheel이 없는 Git 소스 상태에서는 배포물 전체 검사 한 건이 통과하지 않는 것이 정상입니다.

아래는 완전한 ZIP 배포판의 안내입니다.

---

# PC-OFF v1.0 (사내 시범 운영판)

퇴근 시간 알림과 근무시간 연장 신청·승인을 위한 중앙 서버/관리 웹/Windows PC 프로그램입니다. **자동·강제 종료, 화면 잠금 또는 직원 활동 감시는 하지 않습니다.**

## 처음 시작

- [설치·운영 안내](packaging/README.ko.md): Windows 한 대에서 시연, 중앙 서버 Windows/Linux Docker 설치, 관리자/PC 등록, 직원에게 전달할 정보, 백업 및 복구.
- [실제 Windows 인수검사](qa/Windows-인수검사.md): 사내 시험 PC에서 확인할 체크리스트.
- [보안 운영 기준](security-tests/SECURITY.ko.md): 부서별 권한, TLS, 보관, 기기 폐기 등.
- [설계](docs/DESIGN-KO.md): 확정된 알림 및 수동 종료 범위.

## 파일 구성

- `client/bin/PCOff.exe`: Windows 10/11 x64 직원용 실행 파일. 별도 Python/Go 설치 없이 실행. 서버 주소와 해당 직원 PC 토큰이 필요합니다.
- `server/`: 중앙 서버와 한국어 승인 웹(루트 주소 /).
- `packaging/`: Python 3.12 x64 오프라인 의존성, Docker, TLS 예시, 선택형 자동 시작, 백업 도구.
- `qa/`, `security-tests/`, `docs/`: 시험 코드 및 운영 자료.

## 동작 예시

기본 평일 08:30~17:30. 17:15·17:25·17:30에 알림. 직원이 30분 연장 신청 → 부서 관리자가 승인 → 18:00까지 안내 시각 이동. 거절/미승인은 연장되지 않습니다. 연결 장애 시에는 마지막 확인한 일정이 제한적으로 표시되며 강제 동작은 없습니다.

실제 Windows 단말과 사내 인증서/네트워크 배포는 아직 검증하지 않은 **시범 운영판**입니다. 운영 반입 전 코드서명, 사내 규정 검토, 단말·부서 권한 등록, 통합 인수검사가 필요합니다. 출퇴근·급여 기록으로 사용하지 마세요.

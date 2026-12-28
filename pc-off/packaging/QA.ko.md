# 운영 패키지 검증 메모

초기 배포 묶음 대상으로 확인:

- 배포물 10개 원본 wheel의 ZIP CRC, 포함 라이선스 및 전체 SHA-256을 lock 파일과 대조했습니다. Linux x86_64 CPython 3.12에서 빈 가상환경을 새로 만들고 인터넷 없이 --no-index --require-hashes 설치, pip check를 통과했습니다. Windows용 wheel은 파일 검증만 했고 Windows 서버에 직접 설치하진 않았습니다.
- 위 환경에 서버·웹 UI를 배포 형식으로 배치해, 임시 DB와 루프백 임의 포트에서 실제 Waitress를 시작한 후 /healthz, /, /ui-assets/ui.css, /ui-assets/ui.mjs 응답을 확인했습니다. enforce:false를 확인하고 프로세스와 임시 DB는 정리했습니다. 운영 서버 및 직원 PC에는 접근하거나 설치하지 않았습니다.
- 패키징 회귀 테스트 7개: wheel 검증, Compose 정적 안전값, 선택형 바로가기 스크립트 안전값, 설명서 경로, SQLite WAL 활성 중 온라인 백업/새 파일 복구, 기존 파일/동반 파일 보호, 누락/손상 DB 처리. 이 테스트는 Python 표준 라이브러리로 실행 가능합니다.
- Docker 엔진·Compose·Caddy, Windows PowerShell GUI 환경이 없어 실제 컨테이너 시작/보안 인증서 연결/Windows 바로가기 등록은 실행하지 않았습니다. 등록 시 화면이 보이는 현재 사용자 시작프로그램 바로가기 하나만 만듭니다.
- 본 ZIP으로 사내 전체 배포 전, qa/Windows-인수검사.md와 함께 전용 시험 PC 한 대에서 실제 화면 알림·신청과 서버 승인·반려, 연결 단절, 복구 뒤 재연결, 재로그인 후 동작을 확인하세요. 운영 API 자격증명·실사용 DB·개인 키는 이 배포 폴더에 저장하지 않습니다.

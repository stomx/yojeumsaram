## 실행 방법

VS Code 터미널(파워셸)에서 레포 루트(`TD-SW`) 기준으로 실행합니다.

### 전체 실행 (리사이즈/넘버링 + 복사)

오늘(260114) 기준:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File morninggallery-run.ps1 -BaseFolder "C:\Users\hazo\OneDrive\Desktop\251209-mg" -DateFolder 260114
```

### 복사만 다시 실행

이미 넘버링이 끝났을 때:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File morninggallery-run.ps1 -BaseFolder "C:\Users\hazo\OneDrive\Desktop\251209-mg" -DateFolder 260114 -SkipForImage
```

### 다른 날짜 실행

예시: 260115

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File morninggallery-run.ps1 -BaseFolder "C:\Users\hazo\OneDrive\Desktop\251209-mg" -DateFolder 260115
```

# Web Application

Next.js 15 기반의 웹 애플리케이션입니다. 이 프로젝트는 Feature-Sliced Design (FSD) 아키텍처 방법론을 적용하여 구성되었습니다.

## 🏗️ Feature-Sliced Design (FSD) 구조

이 프로젝트는 [Feature-Sliced Design](https://feature-sliced.design/) 아키텍처 방법론을 따릅니다.

### 📁 현재 디렉토리 구조

```
apps/web/
├── app/                 # Next.js App Router (v13+) 페이지 경로
│   ├── favicon.ico
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx
├── src/                 # FSD 구조의 메인 폴더
├── public/              # 정적 파일
├── package.json
├── tsconfig.json
├── next.config.ts
└── postcss.config.mjs
```

### 🎯 FSD 레이어 구조 (추천)

FSD는 7개의 레이어로 구성되며, 각 레이어는 특정한 책임과 의존성을 가집니다:

```
src/
├── 📁 app/              # 앱 레벨 설정 (전역 설정, 프로바이더 등)
├── 📁 pages/            # 페이지 컴포넌트 (라우트별 화면)
├── 📁 widgets/          # 독립적인 UI 블록 (재사용 가능한 복합 컴포넌트)
├── 📁 features/         # 비즈니스 기능 (사용자 인터랙션)
├── 📁 entities/         # 비즈니스 엔티티 (도메인 모델)
└── 📁 shared/           # 재사용 가능한 공통 코드
```

### 📋 각 레이어 설명

#### 📁 shared

- **목적**: 앱의 기반이 되는 공통 코드
- **포함**: API 클라이언트, UI 킷, 유틸리티, 설정
- **구조**:
  ```
  shared/
  ├── api/       # API 클라이언트 및 요청 함수
  ├── ui/        # 공통 UI 컴포넌트 (버튼, 인풋 등)
  ├── lib/       # 유틸리티 라이브러리 (날짜, 검증 등)
  ├── config/    # 환경 변수, 전역 설정
  ├── routes/    # 라우트 상수 및 패턴
  └── i18n/      # 번역 설정 및 공통 문자열
  ```

#### 📁 entities

- **목적**: 비즈니스 도메인의 핵심 엔티티
- **포함**: 데이터 모델, API 요청, 엔티티별 UI
- **예시**: `user/`, `product/`, `order/`

#### 📁 features

- **목적**: 사용자가 수행하는 주요 기능과 인터랙션
- **포함**: 비즈니스 로직, 폼, 인터랙션 컴포넌트
- **예시**: `auth/`, `search/`, `cart/`

#### 📁 widgets

- **목적**: 여러 페이지에서 재사용되는 큰 UI 블록
- **포함**: 헤더, 사이드바, 피드 등 복합 컴포넌트
- **예시**: `header/`, `sidebar/`, `product-list/`

#### 📁 pages

- **목적**: 라우트별 페이지 컴포넌트
- **포함**: 페이지 UI, 데이터 페칭, 로딩/에러 상태
- **예시**: `home/`, `profile/`, `product-detail/`

#### 📁 app

- **목적**: 앱 전역 설정 및 초기화
- **포함**: 프로바이더, 글로벌 스타일, 라우터 설정
- **구조**:
  ```
  app/
  ├── providers/ # React Context, 상태 관리 프로바이더
  ├── styles/    # 글로벌 CSS
  └── config/    # 앱 수준 설정
  ```

### 🔄 Next.js와 FSD 통합

이 프로젝트는 Next.js App Router를 사용하므로 다음과 같은 구조를 따릅니다:

#### 권장 구조

```
apps/web/
├── app/                 # Next.js App Router 폴더
│   ├── layout.tsx       # 루트 레이아웃
│   ├── page.tsx         # 홈 페이지
│   └── [route]/         # 동적 라우트
├── src/                 # FSD 구조
│   ├── app/             # FSD app 레이어
│   ├── pages/           # FSD pages 레이어
│   ├── widgets/
│   ├── features/
│   ├── entities/
│   └── shared/
└── public/
```

### 📝 세그먼트 구조

각 슬라이스는 다음과 같은 세그먼트로 구성될 수 있습니다:

```
feature-name/
├── ui/          # UI 컴포넌트
├── model/       # 상태 관리, 비즈니스 로직
├── api/         # API 요청 함수
├── lib/         # 로컬 유틸리티
├── config/      # 로컬 설정
└── index.ts     # Public API (진입점)
```

### 🔒 Import 규칙

FSD의 핵심 규칙:

- **상위 레이어는 하위 레이어만 import 가능**
- **같은 레이어 내 슬라이스 간 직접 import 금지**
- **Public API를 통한 접근 권장**

```typescript
// ✅ 올바른 예시
import { Button } from "shared/ui";
import { User } from "entities/user";
import { LoginForm } from "features/auth";

// ❌ 잘못된 예시
import { UserCard } from "entities/user/ui/card"; // Private API 접근
import { ProfileForm } from "features/profile"; // 같은 레이어 간 import
```

## 🚀 개발 시작하기

### 설치

```bash
pnpm install
```

### 개발 서버 실행

```bash
pnpm dev
```

### 빌드

```bash
pnpm build
```

## 🛠️ 기술 스택

- **Framework**: Next.js 15
- **Language**: TypeScript
- **Styling**: Tailwind CSS v4
- **Package Manager**: pnpm
- **Architecture**: Feature-Sliced Design

## 📚 참고 자료

- [Feature-Sliced Design 공식 문서](https://feature-sliced.design/)
- [FSD with Next.js 가이드](https://feature-sliced.design/docs/guides/tech/with-nextjs)
- [Next.js 공식 문서](https://nextjs.org/docs)

## 🌐 LibreTranslate (로컬 번역 서버)

이 앱은 번역 호출을 클라이언트에서 직접 하지 않고, 반드시 서버 프록시 API인 `/api/translate`를 통해 LibreTranslate로 전달합니다.

### 로컬 실행 (Docker)

1. Docker Desktop 설치 후 실행

2. 레포 루트에서 LibreTranslate 컨테이너 실행

```bash
docker compose up -d libretranslate
```

3. `apps/ys/.env`의 `LIBRETRANSLATE_URL`이 `http://localhost:5000/translate`로 설정되어 있는지 확인

4. Next.js dev 서버 재시작

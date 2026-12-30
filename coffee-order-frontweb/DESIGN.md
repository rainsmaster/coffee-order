---
name: 허다방
description: 팀 음료 주문을 모아 대표의 투썸 장바구니에 담는 서비스의 화면 기준
colors:
  brand: "#304c40"
  brand-soft: "#e8efeb"
  surface: "#ffffff"
  surface-muted: "#f4f0ed"
  text: "#000000"
  text-secondary: "#4c4542"
  border: "#00000014"
  border-emphasized: "#d9d3cf"
  success: "#2f7d33"
  error: "#c0262c"
typography:
  headline:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 700
    lineHeight: 1.4
  title:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 500
  body:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
rounded:
  element: "10px"
  container: "12px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "8": "32px"
  "11": "44px"
  "12": "48px"
components:
  button-order:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.surface}"
    rounded: "{rounded.element}"
    height: "{spacing.12}"
  option-chip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.element}"
    height: "{spacing.11}"
  option-chip-selected:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.surface}"
  search-field:
    backgroundColor: "{colors.surface-muted}"
    rounded: "{rounded.container}"
    height: "{spacing.12}"
---

# Design System: 허다방

## Overview

- 방향: 메뉴판처럼 한눈에 훑고 바로 담는 화면
- 적용 범위: 주문 화면과 공용 창. 내역, 설정, 건의 화면은 이전 모양이며 같은 기준으로 바꿀 대상
- 구현 기준: Astryx 컴포넌트와 `heodabang` 테마. 테마 값은 `themes/heodabang/`, 앱 토큰은 `src/styles/tokens.css`

**Key Characteristics:**

- 흰 바탕에 짙은 녹색 한 가지만 강조색으로 사용
- 상자 대신 얇은 선과 여백으로 구분
- 첫 화면에서 메뉴 목록이 바로 시작. 제목, 순서 안내, 광고 문구를 위에 두지 않음
- 고른 메뉴의 가격과 담기 단추는 항상 보임

## Colors

### Primary

- **짙은 녹색** (`#304c40`, `--color-accent`): 주된 단추(담기, 확인, 로그인), 고른 옵션, 고른 분류의 밑줄, 휴대폰 이동 막대의 현재 화면. 장식에는 쓰지 않음
- **옅은 녹색** (`#e8efeb`, `--color-brand-soft`): 고른 메뉴 줄의 바탕

### Neutral

- **흰색** (`#ffffff`, `--color-background-surface`): 화면과 창의 바탕
- **따뜻한 회색** (`#f4f0ed`, `--color-background-muted`): 찾기 칸, 사진 자리
- **옅은 회색** (`#0000000f`, `--color-neutral`): 보조 단추, PC 이동 막대의 현재 화면
- **본문 글자** (`#000000`), **보조 글자** (`#4c4542`, `--color-text-secondary`)

### 상태

- **녹색 점** (`#2f7d33`, `--color-icon-success`): 영업 중, 로그인한 대표, 팀 주문서 저장, 담기 완료
- **회색 점**: 확인 전, 닫힘, 로그인하지 않은 대표, 담지 않음, 바꾸기 전 메뉴. 주문 결과 창에서 확인하거나 담는 동안에는 깜박임
- **빨강** (`#c0262c`): 선택하지 않은 필수 옵션, 담기 실패. 색만 쓰지 않고 글자를 함께 표시

## Typography

- 글꼴: Pretendard Variable 한 가지. 크기와 굵기로만 구분
- 1,024px 미만 터치 화면은 Astryx 가 글자를 한 단계 키움. 아래의 휴대폰 크기가 이 값

### Hierarchy

- **Headline** (600~700, 휴대폰 22px, PC 20px): 주문자 줄, 고른 메뉴 이름, 창 제목
- **Title** (500, 16px): 메뉴 이름
- **Body** (400, 휴대폰 16px, PC 14px): 본문. 옵션 단추는 같은 크기에 500, 고르면 600
- **Label** (400, 휴대폰 14px, PC 12px): 보조 설명. 목록의 가격은 휴대폰과 1,024px 이상 모두 14px
- 예상 가격은 굵게(700), 숫자 폭을 고정(`hasTabularNumbers`)
- 한글은 낱말 중간에서 줄을 바꾸지 않음(`word-break: keep-all`). Astryx 창은 글자 규칙을 초기화하므로 `tokens.css` 에서 따로 지정

## Layout

- 본문 최대 폭 1,200px, 휴대폰 좌우 여백 16px
- 768px 미만: 아래쪽 이동 막대. 이상: 위쪽 이동 막대
- 1,024px 미만: 메뉴를 고르면 아래에서 옵션 창이 올라옴. 이상: 목록 오른쪽에 고정(23rem)
- 1,200px 이상: 메뉴 줄 2열
- 간격은 `--spacing-*` 만 사용. 주문 화면의 묶음 사이 8px, 창과 담기 영역 안 12px, 바깥 여백 16px

## Elevation & Depth

- 평면. 구분은 1px 선(`--color-border`)
- 그림자는 화면 위에 뜨는 창에만 사용(Astryx 기본값)

## Shapes

- 단추, 옵션, 목록 사진 10px. 찾기 칸, 창 안의 사진 12px
- 상자 안에 상자를 겹치지 않음

## Components

### 메뉴 줄

- `List`, `ListItem`. 사진 56px, 이름, 오른쪽 가격. 줄 높이 72px 이상. 찾은 결과에는 이름 아래에 분류 표시
- 누르는 줄의 목록은 `edge="outset"`, 창 안의 읽기 전용 목록은 `edge="flush"`
- 품절은 사진과 이름을 흐리게 하고 가격 자리에 `품절` 표시. 누르면 품절 안내

### 옵션 단추

- `ToggleButtonGroup`. 테두리 1px, 고르면 짙은 녹색 바탕에 흰 글자
- 고르지 않은 필수 옵션은 이름 아래에 `선택 필요` 표시

### 담기 영역

- 예상 가격, 담기 단추, 담기는 곳을 한 묶음으로 표시. 대표가 한 명이면 대표 이름까지 표시
- 옵션이 길어도 아래에 고정. 가격 줄의 높이는 바뀌지 않으며, 판매하지 않는 조합처럼 안내가 필요할 때만 위에 추가

### 창

- 공용 `src/components/Modal.js` 사용. 주문 화면의 입력 창은 `purpose="form"` 으로 열어 바깥을 눌러도 닫히지 않음. 다른 화면의 입력 창은 맞출 대상
- 제목은 고정하고 내용만 스크롤. 창 안에 스크롤 영역을 하나 더 만들지 않음
- 저장하는 동안에는 창을 닫지 않고 누른 단추에 진행 표시. 저장이 끝나면 다음 창으로 바꿈
- 주문 결과는 팀 주문서와 투썸 장바구니를 두 줄로 나눠 표시. 저장하면 바로 열어 담을 곳 확인과 담기의 진행 상황을 보여 주고, 장바구니에 담아 둔 메뉴를 바꿨으면 `바꾸기 전 메뉴` 줄 추가

## Do's and Don'ts

### Do:

- **Do** 목록은 줄로 표시. 상자로 감싼 목록 금지
- **Do** 단추 글자는 누르면 생기는 일을 표시(`장바구니에 담기`, `주문서에 담기`)
- **Do** 오류에는 이유와 다음 행동을 함께 표시
- **Do** 확인 전이거나 확인하지 못한 상태는 닫힘, 없음과 다른 말로 표시
- **Do** 휴대폰에서 누르는 곳은 44px 이상. 옵션 단추 44px, 담기 단추 48px 는 PC 도 같음
- **Do** 새 화면 규칙은 화면별 CSS, 여러 화면이 쓰는 규칙은 `src/App.css` 나 `src/styles/` 에 작성

### Don't:

- **Don't** 제목 위에 작은 영문 문구나 장식 라벨 추가
- **Don't** 상자 한쪽에만 색 막대 추가
- **Don't** 장식용 그림자, 그러데이션, 블러 추가
- **Don't** 이모지나 유니코드 기호를 아이콘으로 사용. Astryx `Icon` 사용
- **Don't** 토큰이 있는 값에 색상 코드나 px 직접 입력
- **Don't** 읽지 않아도 되는 안내 문장을 화면에 상시 표시

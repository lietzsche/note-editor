# 마지막 작업 위치 자동 복원 & 고정 노트 바로가기 설계

## 배경 및 문제

1. **재진입 시 작업 흐름 단절**: 앱이 URL 상태를 갖지 않고 마지막 위치를 저장하지 않아, 재진입·새로고침·계정 전환마다 무조건 시작 노트로 되돌아갔다.
2. **특정 그룹(시작 그룹)에서 탭 복귀·새로고침 시 노트 선택 해제 버그**: `visibilitychange` 자동 새로고침 또는 수동 새로고침이 `loadNotes(..., { preferCache: false })`로 목록을 일시적으로 `[]`로 비우는 동안, `NotesPage`의 그룹 가시성 검사 `useEffect`가 `notesLoadState === "ready"`를 확인하지 않고 `clearSelectedNoteView()`를 호출해 열려 있던 노트가 강제 해제되었다.
3. **규칙 복잡도 누적**: `startup_note_id`와 `startup_group_id`를 독립 설정으로 두면서 `crossGroupStartupNoteIdRef`, `startupAutoOpenHandledRef` 등 예외 플래그가 늘어나 동작을 예측하기 어려워졌다.

## 검토한 대안

- **방향 A (채택)**: 마지막 보던 그룹·노트 자동 복원(계정별) + 시작 그룹 UI 제거 + 기존 시작 노트를 1클릭 수동 이동용 "고정 노트"로 단순화.
- **방향 B**: URL 기반 상태(`/notes/:id`, `/groups/:id`)로 전면 전환. 모바일 뒤로가기 스택과 라우팅 변경 범위가 커서 현 단계에서는 과함.
- **방향 C**: 시작 지점 1슬롯 통합 + 로그인 시 1회만 적용. "첫 진입 vs 복귀" 세션 경계 규칙이 여전히 남아 복잡도가 유지됨.

## 설계 요약

1. **계정별 마지막 작업 위치 자동 복원 (`src/lib/lastWorkspaceState.ts`)**
   - `note-editor:last-workspace:<accountKey>` 키에 `{ groupId, noteId }`를 저장한다.
   - 휴지통(`__trash__`)과 삭제된 노트는 마지막 작업 위치로 덮어쓰지 않는다.
   - 초기 복원이 완료된 뒤에만 저장을 활성화해 로딩 중 `noteId: null`로 덮어쓰는 경쟁 조건을 방지한다.
   - 저장된 그룹이 삭제됐으면 전체 노트(`null`)로 폴백하고, 저장된 노트가 다른 그룹으로 이동됐으면 해당 노트의 그룹으로 자연스럽게 전환한다.
2. **고정 노트 1클릭 바로가기**
   - 자동 강제 이동 로직(`startupAutoOpenHandledRef`, `crossGroupStartupNoteIdRef`)과 시작 그룹 UI를 제거한다.
   - 기존 `startup_note_id` API/DB 컬럼을 그대로 활용해 서버 동기화를 유지하면서, 노트 목록 헤더에 1클릭 "고정 노트로 이동" 버튼을 제공한다.
   - 고정 노트가 다른 그룹에 있으면 클릭 시 해당 그룹으로 함께 전환해 목록과 에디터를 일치시킨다.
3. **새로고침·탭 복귀 시 노트 풀림 버그 수정**
   - `shouldClearSelectedNoteWhenMissingFromGroup` 순수 함수로 `notesLoadState === "ready"`일 때만 그룹 이탈 해제를 허용한다.
   - `handleRefreshNotes`가 `preferCache: true`로 네트워크 새로고침을 수행해 목록이 `[]`로 깜빡이지 않도록 한다.

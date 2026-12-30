// API Base URL 설정
// 프로덕션: 상대 경로 사용 (Spring Boot와 같은 서버)
// 개발: localhost:8080 (프록시 사용)
const API_BASE_URL = process.env.REACT_APP_API_URL || '/api';

// 공통 Fetch 함수
const fetchAPI = async (url, options = {}) => {
  try {
    const response = await fetch(`${API_BASE_URL}${url}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      // timestamp 가 있으면 Spring 기본 오류 응답이라 error 에 영문 상태 이름만 들어 있다
      throw Object.assign(new Error((!error.timestamp && error.error) || `서버에서 정상 응답을 받지 못했습니다. (HTTP ${response.status})`),
        { detail: error.message, status: response.status });
    }

    // 204 No Content 또는 빈 응답 처리
    if (response.status === 204) {
      return null;
    }

    const text = await response.text();
    if (!text) {
      return null;
    }

    return JSON.parse(text);
  } catch (error) {
    console.error('API Error:', error);
    // 연결이 끊기면 fetch 가 영문 TypeError 를 던진다. 화면에 그대로 보이지 않게 바꾼다
    throw error instanceof TypeError ? new Error('서버와 통신하지 못했습니다. 인터넷 연결을 확인해주세요.') : error;
  }
};

// ==================== Department API ====================
// 부서 목록은 브라우저와 Cloudflare 가 60초 저장한다. 부서를 고친 뒤에는 주소를 바꿔 옛 목록이 나오지 않게 한다
let departmentsQuery = '';
const changeDepartment = (url, options) => fetchAPI(url, options)
  .finally(() => { departmentsQuery = `?t=${Date.now()}`; });

export const departmentAPI = {
  // 전체 부서 조회
  getAll: () => fetchAPI(`/departments${departmentsQuery}`),

  // ID로 조회
  getById: (id) => fetchAPI(`/departments/${id}`),

  // 부서 생성
  create: (department) => changeDepartment('/departments', {
    method: 'POST',
    body: JSON.stringify(department),
  }),

  // 부서 수정
  update: (id, department) => changeDepartment(`/departments/${id}`, {
    method: 'PUT',
    body: JSON.stringify(department),
  }),

  // 부서 삭제
  delete: (id) => changeDepartment(`/departments/${id}`, {
    method: 'DELETE',
  }),
};

// ==================== Team API ====================
export const teamAPI = {
  // 전체 팀원 조회 (부서별 필터링)
  getAll: (departmentId) => fetchAPI(departmentId ? `/teams?departmentId=${departmentId}` : '/teams'),

  // 팀원 생성
  create: (team) => fetchAPI('/teams', {
    method: 'POST',
    body: JSON.stringify(team),
  }),

  // 팀원 수정
  update: (id, team) => fetchAPI(`/teams/${id}`, {
    method: 'PUT',
    body: JSON.stringify(team),
  }),

  // 팀원 삭제
  delete: (id) => fetchAPI(`/teams/${id}`, {
    method: 'DELETE',
  }),
};

// ==================== Order API ====================
export const orderAPI = {
  // 오늘 주문 조회 (부서별 필터링)
  getToday: (departmentId, options = {}) => fetchAPI(departmentId ? `/orders/today?departmentId=${departmentId}` : '/orders/today', options),

  // 특정 날짜 주문 조회 (부서별 필터링)
  getByDate: (date, departmentId) => {
    const params = new URLSearchParams({ date });
    if (departmentId) params.append('departmentId', departmentId);
    return fetchAPI(`/orders?${params.toString()}`);
  },

  // 주문 생성
  create: (order) => fetchAPI('/orders', {
    method: 'POST',
    body: JSON.stringify(order),
  }),

  // 주문 수정
  update: (id, order) => fetchAPI(`/orders/${id}`, {
    method: 'PUT',
    body: JSON.stringify(order),
  }),

  // 주문 삭제
  delete: (id) => fetchAPI(`/orders/${id}?removeFromCart=true`, {
    method: 'DELETE',
  }),

  // 특정 팀원의 최근 주문 조회
  getLatestByTeam: (teamId) => fetchAPI(`/orders/team/${teamId}/latest`),
};

// ==================== Twosome Menu API ====================
export const twosomeMenuAPI = {
  // 전체 메뉴 조회 (중분류별 그룹화, 매장 메뉴 기준)
  getAll: (options = {}) => fetchAPI('/twosome-menus', options),
};

// ==================== Twosome Store Integration API (PoC) ====================
const repTokenHeaderIfAny = () => {
  const token = localStorage.getItem('repToken');
  return token ? { 'X-Rep-Token': token } : {};
};

export const twosomeStoreAPI = {
  // 세션 상태 조회
  getSession: () => fetchAPI('/twosome/session'),

  // 연동 상태 패널 (세션 + 유형별 지표 + 최근 이벤트)
  getHealth: () => fetchAPI('/twosome/health'),

  // 캡차 발급
  requestCaptcha: () => fetchAPI('/twosome/auth/captcha', {
    method: 'POST',
    headers: adminTokenHeader(),
  }),

  // 로그인
  login: (loginData) => fetchAPI('/twosome/auth/login', {
    method: 'POST',
    headers: adminTokenHeader(),
    body: JSON.stringify(loginData),
  }),

  // 로그아웃
  logout: () => fetchAPI('/twosome/auth/logout', {
    method: 'POST',
    headers: adminTokenHeader(),
  }),

  // 자동 재로그인 (캡차 OCR + 관리자 자격증명)
  autoLogin: () => fetchAPI('/twosome/auth/auto-login', {
    method: 'POST',
    headers: adminTokenHeader(),
  }),

  // 매장 메뉴로 메뉴 DB 새로고침
  refreshMenu: () => fetchAPI('/twosome/menu/refresh', {
    method: 'POST',
    headers: adminTokenHeader(),
  }),

  // 대표별 장바구니의 퍼스널 옵션(커스텀) 명세 조회 (읽기 전용)
  getCartCustomList: (cartNo, cartDtlNo, targetRepMemberId) => fetchAPI('/rep/twosome/cart/custom-list', {
    method: 'POST',
    headers: repTokenHeaderIfAny(),
    body: JSON.stringify({ cartNo, cartDtlNo, targetRepMemberId }),
  }),

  // 메뉴 옵션 그룹 조회 (저장된 옵션은 세션 없이, 없으면 관리자나 대표 세션으로 상세 페이지를 읽음)
  getMenuOptions: (menuCd, midCd) => fetchAPI(`/twosome/menus/${menuCd}/options${midCd ? `?midCd=${encodeURIComponent(midCd)}` : ''}`, {
    headers: repTokenHeaderIfAny(),
  }),

  // 옵션 그룹 의존성 조회 (선택한 옵션 기준 미선택 그룹의 가능 선택지, 읽기 전용)
  getAvailableOptions: (menuCd, opts, groupOptCds) => fetchAPI('/twosome/menus/available-options', {
    method: 'POST',
    headers: repTokenHeaderIfAny(),
    body: JSON.stringify({ menuCd, opts, groupOptCds }),
  }),

  // 투썸 퍼스널 옵션(커스텀) 목록 조회 (변형 메뉴 코드 기준, 수량형+선택형)
  getMenuCustomOptions: (variantMenuCd) => fetchAPI('/twosome/menus/custom-options', {
    method: 'POST',
    headers: repTokenHeaderIfAny(),
    body: JSON.stringify({ menuCd: variantMenuCd }),
  }),

  // 선택 옵션의 변형 메뉴 코드 조회 (예상 가격 포함)
  resolveVariant: (menuCd, opts) => fetchAPI('/twosome/menus/resolve-variant', {
    method: 'POST',
    headers: repTokenHeaderIfAny(),
    body: JSON.stringify({ menuCd, opts }),
  }),

  // 매장 상세 정보 (영업시간/시설 태그, 세션 불필요)
  getStoreInfo: () => fetchAPI('/twosome/store-info'),

  // 최근 메뉴 새로고침 diff 리포트 (없으면 빈 객체)
  getMenuRefreshDiff: () => fetchAPI('/twosome/menu-refresh/diff'),
};

// ==================== Admin API (설정의 관리자 탭) ====================
const adminTokenHeader = () => ({
  'X-Admin-Token': localStorage.getItem('adminToken') || '',
});

export const adminAPI = {
  login: (password) => fetchAPI('/admin/login', {
    method: 'POST',
    body: JSON.stringify({ password }),
  }),

  // 팀 대표 목록 (PIN 관련 값 미포함)
  getReps: () => fetchAPI('/admin/reps', { headers: adminTokenHeader() }),

  createRep: (data) => fetchAPI('/admin/reps', {
    method: 'POST',
    headers: adminTokenHeader(),
    body: JSON.stringify(data),
  }),

  updateRep: (id, data) => fetchAPI(`/admin/reps/${id}`, {
    method: 'PUT',
    headers: adminTokenHeader(),
    body: JSON.stringify(data),
  }),

  deleteRep: (id) => fetchAPI(`/admin/reps/${id}`, {
    method: 'DELETE',
    headers: adminTokenHeader(),
  }),

  verifyRepTwosome: (id) => fetchAPI(`/admin/reps/${id}/twosome/verify`, {
    method: 'POST',
    headers: adminTokenHeader(),
  }),

  getReleaseNotes: () => fetchAPI('/admin/release-notes', { headers: adminTokenHeader() }),

  createReleaseNote: (data) => fetchAPI('/admin/release-notes', {
    method: 'POST',
    headers: adminTokenHeader(),
    body: JSON.stringify(data),
  }),

  updateReleaseNote: (id, data) => fetchAPI(`/admin/release-notes/${id}`, {
    method: 'PUT',
    headers: adminTokenHeader(),
    body: JSON.stringify(data),
  }),
};

// ==================== Rep API (팀 대표) ====================
const repTokenHeader = () => ({
  'X-Rep-Token': localStorage.getItem('repToken') || '',
});

const repTargetQuery = (targetRepMemberId) => targetRepMemberId
  ? `targetRepMemberId=${encodeURIComponent(targetRepMemberId)}`
  : '';

export const repAPI = {
  list: (departmentId) => fetchAPI(departmentId ? `/reps?departmentId=${departmentId}` : '/reps'),

  register: (teamId, pin) => fetchAPI('/rep/register', {
    method: 'POST',
    body: JSON.stringify({ teamId, pin }),
  }),

  login: (memberId, pin) => fetchAPI('/rep/login', {
    method: 'POST',
    body: JSON.stringify({ memberId, pin }),
  }),

  changePin: (currentPin, newPin) => fetchAPI('/rep/pin/change', {
    method: 'POST',
    headers: repTokenHeader(),
    body: JSON.stringify({ currentPin, newPin }),
  }),

  me: () => fetchAPI('/rep/me', { headers: repTokenHeader() }),

  registerTwosomeAccount: (twosomeId, twosomePw) => fetchAPI('/rep/twosome/account', {
    method: 'POST',
    headers: repTokenHeader(),
    body: JSON.stringify({ twosomeId, twosomePw }),
  }),

  twosomeCaptcha: () => fetchAPI('/rep/twosome/captcha', {
    method: 'POST',
    headers: repTokenHeader(),
  }),

  twosomeLogin: (contextId, answerCd, loginId, loginPwd) => fetchAPI('/rep/twosome/login', {
    method: 'POST',
    headers: repTokenHeader(),
    body: JSON.stringify({ contextId, answerCd, loginId, loginPwd }),
  }),

  twosomeLogout: () => fetchAPI('/rep/twosome/logout', {
    method: 'POST',
    headers: repTokenHeader(),
  }),

  twosomeSession: () => fetchAPI('/rep/twosome/session', { headers: repTokenHeader() }),

  getTwosomeOrders: (options = {}) => fetchAPI('/rep/twosome/orders', {
    ...options,
    headers: { ...repTokenHeader(), ...options.headers },
  }),

  refreshTwosomeOrders: (options = {}) => fetchAPI('/rep/twosome/orders/refresh', {
    ...options,
    method: 'POST',
    headers: { ...repTokenHeader(), ...options.headers },
  }),

  resetTwosomeOrders: (options = {}) => fetchAPI('/rep/twosome/orders/reset', {
    ...options,
    method: 'POST',
    headers: { ...repTokenHeader(), ...options.headers },
  }),

  repAddToCart: (targetRepMemberId, items) => fetchAPI('/rep/twosome/cart/add', {
    method: 'POST',
    headers: repTokenHeader(),
    body: JSON.stringify({ targetRepMemberId, items }),
  }),

  repGetCart: (targetRepMemberId, options = {}) => fetchAPI(`/rep/twosome/cart?${repTargetQuery(targetRepMemberId)}`, {
    ...options,
    headers: { ...repTokenHeader(), ...options.headers },
  }),

  repRemoveCartItem: (cartNo, cartDtlNo, targetRepMemberId) => fetchAPI(`/rep/twosome/cart/items/${cartNo}?cartDtlNo=${encodeURIComponent(cartDtlNo)}&${repTargetQuery(targetRepMemberId)}`, {
    method: 'DELETE',
    headers: repTokenHeader(),
  }),

  repAdjustCartItemQty: (cartNo, cartDtlNo, qty, cstmInfo, expectedQty, targetRepMemberId) => fetchAPI(`/rep/twosome/cart/items/${cartNo}/qty?${repTargetQuery(targetRepMemberId)}`, {
    method: 'PUT',
    headers: repTokenHeader(),
    body: JSON.stringify({ cartDtlNo, qty, cstmInfo, expectedQty }),
  }),

  repClearCart: (targetRepMemberId) => fetchAPI(`/rep/twosome/cart/clear?${repTargetQuery(targetRepMemberId)}`, {
    method: 'POST',
    headers: repTokenHeader(),
  }),
};

export const releaseNoteAPI = {
  latest: () => fetchAPI('/release-notes/latest'),
  getPublished: () => fetchAPI('/release-notes'),
  getById: (id) => fetchAPI(`/release-notes/${id}`),
};

// ==================== Suggestion API ====================
export const suggestionAPI = {
  // 목록 조회 (페이징)
  getList: (page = 0) => fetchAPI(`/suggestions?page=${page}`),

  // 상세 조회
  getById: (id) => fetchAPI(`/suggestions/${id}`),

  // 작성
  create: (suggestion) => fetchAPI('/suggestions', {
    method: 'POST',
    body: JSON.stringify(suggestion),
  }),

  // 수정
  update: (id, suggestion) => fetchAPI(`/suggestions/${id}`, {
    method: 'PUT',
    body: JSON.stringify(suggestion),
  }),

  // 삭제
  delete: (id, password) => fetchAPI(`/suggestions/${id}`, {
    method: 'DELETE',
    body: JSON.stringify({ password }),
  }),

  // 고정/해제 (관리자)
  togglePin: (id, adminPassword) => fetchAPI(`/suggestions/${id}/pin`, {
    method: 'POST',
    body: JSON.stringify({ adminPassword }),
  }),

  // 댓글 목록 조회
  getComments: (suggestionId) => fetchAPI(`/suggestions/${suggestionId}/comments`),

  // 댓글 작성
  createComment: (suggestionId, comment) => fetchAPI(`/suggestions/${suggestionId}/comments`, {
    method: 'POST',
    body: JSON.stringify(comment),
  }),

  // 댓글 수정
  updateComment: (commentId, comment) => fetchAPI(`/suggestions/comments/${commentId}`, {
    method: 'PUT',
    body: JSON.stringify(comment),
  }),

  // 댓글 삭제
  deleteComment: (commentId, password) => fetchAPI(`/suggestions/comments/${commentId}`, {
    method: 'DELETE',
    body: JSON.stringify({ password }),
  }),
};


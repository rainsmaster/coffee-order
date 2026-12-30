import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import ManagePage from './ManagePage';
import { adminAPI, teamAPI, twosomeStoreAPI } from '../services/api';

let mockDepartment;
jest.mock('../context/DepartmentContext', () => ({
  useDepartment: () => ({
    selectedDepartment: mockDepartment,
    selectedDepartmentId: mockDepartment.id,
    setSelectedDepartment: jest.fn(),
    refreshDepartments: jest.fn(),
  }),
}));

jest.mock('./AdminPage', () => function MockAdminPage() {
  return <section>대표 관리 화면</section>;
});

jest.mock('../services/api', () => ({
  teamAPI: { getAll: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
  departmentAPI: { getAll: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
  adminAPI: { login: jest.fn() },
  twosomeStoreAPI: {
    getStoreInfo: jest.fn(), getHealth: jest.fn(), getMenuRefreshDiff: jest.fn(), getSession: jest.fn(),
    requestCaptcha: jest.fn(), login: jest.fn(), logout: jest.fn(),
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  mockDepartment = { id: 1, name: 'MSA TF' };
  teamAPI.getAll.mockResolvedValue([{ id: 1, name: '김대표' }]);
  twosomeStoreAPI.getStoreInfo.mockResolvedValue({ ordTime: '08:00 ~ 20:00' });
  twosomeStoreAPI.getHealth.mockResolvedValue({});
  twosomeStoreAPI.getMenuRefreshDiff.mockResolvedValue({});
  twosomeStoreAPI.getSession.mockResolvedValue({ status: 'NONE' });
  adminAPI.login.mockResolvedValue({ token: 'admin-token' });
});

test('설정 탭을 전환하고 관리자 비밀번호로 로그인한다', async () => {
  render(<ManagePage initialTab="team" />);

  expect(await screen.findByText('팀원 목록 (MSA TF)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '매장·주문 안내' }));
  expect(await screen.findByRole('heading', { name: '매장·주문 안내 (MSA TF)' })).toBeInTheDocument();
  expect(twosomeStoreAPI.getStoreInfo).toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: '관리자' }));
  fireEvent.change(await screen.findByLabelText('관리자 비밀번호'), { target: { value: 'test-password' } });
  fireEvent.click(screen.getByRole('button', { name: '로그인' }));

  expect(await screen.findByText('관리자 설정')).toBeInTheDocument();
  expect(adminAPI.login).toHaveBeenCalledWith('test-password');
  expect(localStorage.getItem('adminToken')).toBe('admin-token');
});

test('부서를 바꾸면 이전 부서 팀원을 비우고 늦게 온 응답은 버린다', async () => {
  let finishLate;
  teamAPI.getAll.mockImplementation((departmentId) => (departmentId === 1
    ? Promise.resolve([{ id: 1, name: '김대표' }])
    : new Promise((resolve) => { finishLate = resolve; })));
  const { rerender } = render(<ManagePage initialTab="team" />);
  expect(await screen.findByText('김대표')).toBeInTheDocument();

  mockDepartment = { id: 2, name: '새 부서' };
  rerender(<ManagePage initialTab="team" />);
  expect(await screen.findByText('팀원 목록 (새 부서)')).toBeInTheDocument();
  expect(screen.queryByText('김대표')).not.toBeInTheDocument();

  mockDepartment = { id: 1, name: 'MSA TF' };
  rerender(<ManagePage initialTab="team" />);
  expect(await screen.findByText('김대표')).toBeInTheDocument();
  await act(async () => finishLate([{ id: 9, name: '새 부서원' }]));
  expect(screen.queryByText('새 부서원')).not.toBeInTheDocument();
});

test('이름을 비우면 저장하지 않고 저장 중에 다시 눌러도 한 번만 등록한다', async () => {
  let finish;
  teamAPI.create.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  render(<ManagePage initialTab="team" />);
  fireEvent.click(await screen.findByRole('button', { name: '+ 팀원 추가' }));
  const name = screen.getByPlaceholderText('이름을 입력하세요');
  const save = screen.getByRole('button', { name: '저장' });

  fireEvent.change(name, { target: { value: '  ' } });
  fireEvent.click(save);
  expect(await screen.findByText('이름을 입력해주세요.')).toBeInTheDocument();
  expect(teamAPI.create).not.toHaveBeenCalled();

  fireEvent.change(name, { target: { value: '새 팀원' } });
  fireEvent.click(save);
  fireEvent.click(save);
  await act(async () => finish({ id: 2 }));
  expect(teamAPI.create).toHaveBeenCalledTimes(1);
});

test('매장 정보를 읽지 못해도 마지막 메뉴 갱신 결과는 보여준다', async () => {
  twosomeStoreAPI.getStoreInfo.mockRejectedValue(new Error('HTTP error! status: 502'));
  twosomeStoreAPI.getMenuRefreshDiff.mockResolvedValue({ executedAt: '2026-12-29T08:30:00', success: true });
  render(<ManagePage initialTab="settings" />);

  expect(await screen.findByText('2026-12-29 08:30 · 성공')).toBeInTheDocument();
});

test('투썸 로그인에 실패하고 새 캡차도 받지 못하면 실패 사유를 알리고 이미 쓴 캡차를 남기지 않는다', async () => {
  localStorage.setItem('adminToken', 'admin-token');
  twosomeStoreAPI.requestCaptcha
    .mockResolvedValueOnce({ contextId: 'captcha', imageBase64: 'data:image/png;base64,abc' })
    .mockRejectedValue(new Error('Failed to fetch'));
  twosomeStoreAPI.login.mockResolvedValue({ status: 'FAILED', message: '캡차가 맞지 않습니다.' });
  render(<ManagePage initialTab="admin" />);
  fireEvent.click(await screen.findByRole('button', { name: '로그인' }));

  await screen.findByAltText('캡차');
  fireEvent.change(screen.getByPlaceholderText('투썸하트 아이디'), { target: { value: 'saved' } });
  fireEvent.change(screen.getByPlaceholderText('비밀번호'), { target: { value: 'secret' } });
  const answer = screen.getByPlaceholderText('이미지의 숫자 6자리 입력');
  fireEvent.change(answer, { target: { value: '111111' } });
  fireEvent.click(screen.getByRole('button', { name: '로그인' }));

  expect(await screen.findByText('캡차를 불러오지 못했습니다.')).toBeInTheDocument();
  expect(screen.getByText('캡차가 맞지 않습니다.')).toBeInTheDocument();
  expect(screen.queryByAltText('캡차')).not.toBeInTheDocument();
  expect(answer).toHaveValue('');
});

test('투썸 로그인과 로그아웃 요청이 실패하면 서버가 알려준 사유를 보여준다', async () => {
  localStorage.setItem('adminToken', 'admin-token');
  const failure = (detail) => Object.assign(new Error('TWOSOME_INTEGRATION_ERROR'), { detail });
  twosomeStoreAPI.requestCaptcha.mockResolvedValue({ contextId: 'captcha', imageBase64: 'data:image/png;base64,abc' });
  twosomeStoreAPI.login.mockRejectedValue(failure('투썸 로그인 응답이 늦습니다.'));
  twosomeStoreAPI.logout.mockRejectedValue(failure('투썸 로그아웃 응답이 늦습니다.'));
  const { unmount } = render(<ManagePage initialTab="admin" />);
  fireEvent.click(await screen.findByRole('button', { name: '로그인' }));
  await screen.findByAltText('캡차');
  fireEvent.change(screen.getByPlaceholderText('투썸하트 아이디'), { target: { value: 'saved' } });
  fireEvent.change(screen.getByPlaceholderText('비밀번호'), { target: { value: 'secret' } });
  fireEvent.change(screen.getByPlaceholderText('이미지의 숫자 6자리 입력'), { target: { value: '111111' } });
  fireEvent.click(screen.getByRole('button', { name: '로그인' }));
  expect(await screen.findByText('투썸 로그인 응답이 늦습니다.')).toBeInTheDocument();
  unmount();

  twosomeStoreAPI.getSession.mockResolvedValue({ status: 'ACTIVE', remainingMinutes: 30 });
  render(<ManagePage initialTab="admin" />);
  fireEvent.click(await screen.findByRole('button', { name: '로그아웃' }));
  expect(await screen.findByText('투썸 로그아웃 응답이 늦습니다.')).toBeInTheDocument();
});

test('캡차를 요청할 때 관리자 로그인이 만료됐으면 알리고 관리자 로그인을 해제한다', async () => {
  localStorage.setItem('adminToken', 'admin-token');
  twosomeStoreAPI.requestCaptcha.mockRejectedValue(Object.assign(
    new Error('ADMIN_AUTH_FAILED'), { detail: '관리자 로그인이 필요합니다.' }));
  render(<ManagePage initialTab="admin" />);
  fireEvent.click(await screen.findByRole('button', { name: '로그인' }));

  expect(await screen.findByText('관리자 로그인이 필요합니다.')).toBeInTheDocument();
  expect(localStorage.getItem('adminToken')).toBeNull();
});

test('마지막 성공 뒤에 실패한 항목은 확인이 필요하다고 표시한다', async () => {
  localStorage.setItem('adminToken', 'admin-token');
  twosomeStoreAPI.getHealth.mockResolvedValue({ indicators: [
    { eventType: 'CART_ADD_SUCCESS', lastSuccessAt: '2026-12-29T09:00:00' },
    { eventType: 'CART_ADD_FAIL', lastFailureAt: '2026-12-29T10:00:00' },
    { eventType: 'MENU_SYNC_SUCCESS', lastSuccessAt: '2026-12-29T08:30:00' },
    { eventType: 'MENU_SYNC_FAIL', lastFailureAt: '2026-12-28T08:30:00' },
    { eventType: 'MENU_OPTION_SYNC_FAIL', lastFailureAt: '2026-12-29T07:50:00' }, // 한 번도 성공하지 못했다
  ] });
  render(<ManagePage initialTab="admin" />);

  expect((await screen.findByText('장바구니')).closest('.health-row')).toHaveTextContent('[확인필요]');
  expect(screen.getByText('메뉴 배치').closest('.health-row')).toHaveTextContent('[정상]');
  expect(screen.getByText('메뉴 옵션').closest('.health-row')).toHaveTextContent('[확인필요]');
});

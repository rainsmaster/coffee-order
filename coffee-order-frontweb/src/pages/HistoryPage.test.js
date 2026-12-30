import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import HistoryPage from './HistoryPage';
import { orderAPI, teamAPI, repAPI } from '../services/api';

jest.mock('../services/api', () => ({
  orderAPI: { getByDate: jest.fn(), delete: jest.fn() },
  teamAPI: { getAll: jest.fn() },
  repAPI: { list: jest.fn() },
}));

jest.mock('../context/DepartmentContext', () => ({
  useDepartment: () => ({ selectedDepartmentId: 7 }),
}));

let mockOrdersChange;
jest.mock('../components/LiveCartPanel', () => {
  const React = require('react');
  return function MockLiveCartPanel({ onOrdersChange }) {
    mockOrdersChange = onOrdersChange;
    return React.createElement('section', { id: 'live-cart-section' },
      React.createElement('h2', null, '실시간 장바구니'));
  };
});

const orders = [
  {
    id: 1, teamId: 10, teamName: '허규선', menuName: '아메리칸노', personalOption: '아이스 · 라지',
    twosomeMenuCode: 'A', twosomeMenuCategory: '커피', cartReflectedAt: null,
  },
  {
    id: 2, teamId: 10, teamName: '허규선', menuName: '카페라떼', personalOption: '핫 · 레귤러',
    twosomeMenuCode: 'B', twosomeMenuCategory: '커피', cartReflectedAt: '2026-11-10T10:00:00', cartReflectedBy: 2,
  },
];

beforeEach(() => {
  jest.clearAllMocks();
  orderAPI.getByDate.mockResolvedValue(orders);
  teamAPI.getAll.mockResolvedValue([{ id: 10, name: '허규선' }, { id: 11, name: '미주문자' }]);
  repAPI.list.mockResolvedValue([{ id: 2, name: '박성훈' }]);
});

test('탭 없이 장바구니·개인별 주문·메뉴 집계를 함께 보여준다', async () => {
  render(<HistoryPage onOrderClick={jest.fn()} />);

  expect(await screen.findByRole('heading', { name: '개인별 주문 내역 (2건)' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '실시간 장바구니' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '메뉴·옵션별 주문 집계' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '허규선 · 2건' })).toBeInTheDocument();
  expect(screen.getByText('미주문 (1명)')).toBeInTheDocument();
  expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  expect(screen.getAllByRole('link')).toHaveLength(3);
});

test('날짜를 바꿔도 두 기록 영역이 유지되고 과거 주문은 취소할 수 없다', async () => {
  render(<HistoryPage onOrderClick={jest.fn()} />);
  expect(await screen.findByRole('heading', { name: '개인별 주문 내역 (2건)' })).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('날짜 선택'), { target: { value: '2026-11-01' } });

  await waitFor(() => expect(orderAPI.getByDate).toHaveBeenLastCalledWith('2026-11-01', 7));
  expect(await screen.findByRole('heading', { name: '개인별 주문 내역 (2건)' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '메뉴·옵션별 주문 집계' })).toBeInTheDocument();
  const cancelButtons = await screen.findAllByRole('button', { name: '주문 취소' });
  expect(cancelButtons[0]).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(cancelButtons[0]);
  expect(orderAPI.delete).not.toHaveBeenCalled();
});

test('옵션까지 비어 있는 주문만 메뉴를 다시 고르도록 안내한다', async () => {
  orderAPI.getByDate.mockResolvedValue([
    { ...orders[0], id: 3, variantMenuCd: null, variantOpts: '010I,051T' }, // 대표 연동이 없을 때 저장한 주문은 담을 때 확인한다
    { ...orders[0], id: 4, variantMenuCd: null, variantOpts: null },
  ]);
  render(<HistoryPage onOrderClick={jest.fn()} />);

  expect(await screen.findAllByText(/투썸 장바구니 미반영/)).toHaveLength(2);
  expect(screen.getAllByText(/메뉴를 다시 골라주세요/)).toHaveLength(1);
});

test('바꾼 날짜의 조회에 실패하면 이전 날짜의 주문을 남기지 않는다', async () => {
  render(<HistoryPage onOrderClick={jest.fn()} />);
  expect(await screen.findByRole('heading', { name: '개인별 주문 내역 (2건)' })).toBeInTheDocument();
  orderAPI.getByDate.mockRejectedValue(new Error('HTTP error! status: 502'));

  fireEvent.change(screen.getByLabelText('날짜 선택'), { target: { value: '2026-11-01' } });

  expect(await screen.findByText('주문 내역을 불러오지 못했습니다.')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '개인별 주문 내역 (확인 못 함)' })).toBeInTheDocument();
  expect(screen.getByText('주문 내역을 불러오지 못했습니다. 화면을 새로고침해주세요.')).toBeInTheDocument();
  expect(screen.queryByText(/미주문/)).not.toBeInTheDocument(); // 읽지 못한 것을 주문하지 않은 것으로 보이지 않는다
});

test('자동 확인에서 오늘 주문을 읽으면 조회 실패 표시를 지운다', async () => {
  orderAPI.getByDate.mockRejectedValue(new Error('HTTP error! status: 502'));
  render(<HistoryPage onOrderClick={jest.fn()} />);
  expect(await screen.findByRole('heading', { name: '개인별 주문 내역 (확인 못 함)' })).toBeInTheDocument();

  act(() => mockOrdersChange([]));

  expect(screen.getByRole('heading', { name: '개인별 주문 내역 (0건)' })).toBeInTheDocument();
});

test('이미 다른 날짜를 보고 있으면 늦게 온 이전 날짜의 실패를 알리지 않는다', async () => {
  let failFirst;
  orderAPI.getByDate
    .mockReturnValueOnce(new Promise((resolve, reject) => { failFirst = reject; }))
    .mockResolvedValue(orders);
  render(<HistoryPage onOrderClick={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('날짜 선택'), { target: { value: '2026-11-01' } });
  expect(await screen.findByRole('heading', { name: '개인별 주문 내역 (2건)' })).toBeInTheDocument();

  await act(async () => failFirst(new Error('HTTP error! status: 502')));

  expect(screen.queryByText('주문 내역을 불러오지 못했습니다.')).not.toBeInTheDocument();
});

test('늦게 온 이전 날짜의 응답이 지금 보는 날짜를 덮지 않는다', async () => {
  let finishFirst;
  orderAPI.getByDate
    .mockReturnValueOnce(new Promise((resolve) => { finishFirst = resolve; }))
    .mockResolvedValue([orders[0]]);
  render(<HistoryPage onOrderClick={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('날짜 선택'), { target: { value: '2026-11-01' } });
  expect(await screen.findByRole('heading', { name: '개인별 주문 내역 (1건)' })).toBeInTheDocument();

  await act(async () => finishFirst(orders));

  expect(screen.getByRole('heading', { name: '개인별 주문 내역 (1건)' })).toBeInTheDocument();
});

test('주문을 취소하면 장바구니에서 뺀 결과를 함께 알린다', async () => {
  let finish;
  orderAPI.delete.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  render(<HistoryPage onOrderClick={jest.fn()} />);

  fireEvent.click((await screen.findAllByRole('button', { name: '주문 취소' }))[1]);
  fireEvent.click(await screen.findByRole('button', { name: '확인' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '주문 취소' })).not.toBeInTheDocument());
  finish({ cartNotice: "박성훈 장바구니에서 '카페라떼' 1개를 뺐습니다." });

  expect(await screen.findByText("로컬 주문 기록을 취소했습니다. 박성훈 장바구니에서 '카페라떼' 1개를 뺐습니다."))
    .toBeInTheDocument();
  expect(orderAPI.delete).toHaveBeenCalledWith(2);
});

test('취소 응답을 못 받으면 내역을 다시 읽고 확인을 안내한다', async () => {
  orderAPI.delete.mockRejectedValue(new Error('Failed to fetch'));
  render(<HistoryPage onOrderClick={jest.fn()} />);

  fireEvent.click((await screen.findAllByRole('button', { name: '주문 취소' }))[1]);
  fireEvent.click(await screen.findByRole('button', { name: '확인' }));

  expect(await screen.findByText('주문 취소 결과를 확인하지 못했습니다. 주문 내역과 실제 장바구니를 확인해주세요.'))
    .toBeInTheDocument();
  expect(orderAPI.getByDate).toHaveBeenCalledTimes(2);
});
